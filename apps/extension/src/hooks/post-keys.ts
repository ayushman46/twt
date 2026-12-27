/**
 * The one-key shortcuts for a post. `runPostKey` is what each letter does to one post, through the undoable
 * operations of lib/library-ops; `usePostKeys` adds J / K and the arrows for a page that lists posts as plain
 * buttons with `data-id` (Home, Insights).
 */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { archivePosts, focusPost, readPosts, removePosts, starPosts } from '@/lib/library-ops';
import type { Bookmark } from '@/lib/types';
import { firstOnScreen, focusCard } from '@/components/library/use-place';
import { scrollToSee, stickyBottom } from '@/components/VirtualMasonry';
import { inOverlay, isControlTarget, isTypingTarget, useUi } from '@/store/ui';
import { KeyHold } from './key-hold';

/** Runs a letter on `post`; false when the letter means nothing for a post. `leave`: go on to the next one, as this one is about to go. `hold`: E and D may be part of a word. */
export function runPostKey(key: string, post: Bookmark, leave: () => void, hold: KeyHold): boolean {
  switch (key) {
    case 'o':
      window.open(post.url, '_blank', 'noopener');
      return true;
    case 's':
      void starPosts([post]);
      return true;
    case 'r':
      void readPosts([post]);
      return true;
    case 'e':
      hold.hold(key, () => {
        leave();
        void archivePosts([post], !post.archived);
      });
      return true;
    case 'd':
      hold.hold(key, () => {
        leave();
        void removePosts([post.id]);
      });
      return true;
    case 'c':
    case 't':
    case 'm':
    case 'n': {
      const ui = useUi.getState();
      if (ui.activeId !== post.id) ui.openDetail(post.id);
      ui.requestEditor(key === 'c' ? 'category' : key === 't' ? 'tag' : key === 'm' ? 'collection' : 'note', 'detail');
      return true;
    }
  }
  return false;
}

/** The last listed post the reader was on, and its index then. */
export interface Place {
  id: string;
  index: number;
}

/**
 * Where a reader stands whose post is not in the list: between two posts. The next is at the returned index, the
 * previous one before it. Right after the last listed post (a post opened from "Related"), or where that post was if
 * it has left the list. Previous and Next in DetailPanel go by the same rule.
 */
export function gapAt(items: ReadonlyArray<{ id: string }>, last: Place | null): number {
  if (!last) return 0;
  const now = items.findIndex((b) => b.id === last.id);
  return now >= 0 ? now + 1 : Math.min(last.index, items.length);
}

const cardOf = (id: string) => document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`);

/** Scroll no further than it takes to see the whole post, clear of the bars; the beginning of one that is taller than the room. */
function reveal(id: string) {
  const r = cardOf(id)?.getBoundingClientRect();
  if (!r) return;
  const by = scrollToSee(r.top, r.bottom, stickyBottom());
  if (by) window.scrollBy({ top: by, behavior: 'instant' });
}

/**
 * Shortcuts for the open post, or for the one that has focus. `items`: the posts of the page in reading order.
 * `byId`: the library, for an open post that is not one of them. Without `items` the letters still work on the open post,
 * and moving is left to the page.
 */
export function usePostKeys(items: Bookmark[], byId: ReadonlyMap<string, Bookmark>, singleKeys: boolean) {
  const live = useRef({ items, byId });
  live.current = { items, byId };
  const open = useUi((s) => s.activeId);
  const place = useRef<Place | null>(null);
  useEffect(() => {
    const index = open ? items.findIndex((b) => b.id === open) : -1;
    if (!open) place.current = null;
    else if (index >= 0) place.current = { id: open, index };
  }, [open, items]);
  /** Where the keyboard went by one of these keys, and when. */
  const went = useRef({ id: '', at: 0 });
  const [hold] = useState(() => new KeyHold());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meant = e.repeat ? undefined : hold.press(e);
      if (meant) flushSync(meant);
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target) || inOverlay(target)) return;
      const { items, byId } = live.current;
      const { activeId, focusId, openDetail, setFocus } = useUi.getState();
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const arrow = key === 'ArrowDown' || key === 'ArrowUp';
      if (!arrow && !singleKeys) return;
      const moves = arrow || key === 'j' || key === 'k';
      // In a video the arrows are its volume.
      if (moves && (!items.length || (arrow && target?.closest?.('video')))) return;

      // A post that has focus comes before the one being read.
      const under = (items.length && target?.closest?.('main [data-id]')?.getAttribute('data-id')) || null;
      // What was held has just been done to that post, and the keyboard went on from it.
      const onPost = under && meant ? focusId : under;
      const currentId = onPost ?? activeId;
      const index = items.findIndex((b) => b.id === currentId);
      /** The open post is not on the page (it came from "Related"): the keys go on from where the reader was. */
      const gone = index < 0 && !!activeId && currentId === activeId;
      const gap = gapAt(items, place.current);
      const current = gone ? byId.get(activeId) : items[index];

      const move = (d: number) => {
        const seen = index < 0 && !gone ? firstOnScreen(items) : undefined;
        const next = gone ? items[d > 0 ? gap : gap - 1] : index < 0 ? (items.find((b) => b.id === seen) ?? items[0]) : items[Math.max(0, Math.min(items.length - 1, index + d))];
        if (!next) return;
        went.current = { id: next.id, at: Date.now() };
        if (activeId) openDetail(next.id);
        setFocus(next.id);
        reveal(next.id);
        if (!activeId || onPost) focusCard(next.id);
      };

      if (moves) {
        // The arrows go on scrolling the page and driving other controls, except on a post or beside an open one.
        if (arrow && (!onPost && (!activeId || isControlTarget(target)))) return;
        e.preventDefault();
        move(key === 'j' || key === 'ArrowDown' ? 1 : -1);
        return;
      }
      // Held down, a letter acts once: the next post has moved up.
      if (!current || e.repeat) return;
      const leave = () => {
        // Closed or changed while the key was held: the reader has gone on already.
        if (useUi.getState().activeId !== activeId) return;
        // Archiving a post that is not on the page takes nothing away: it stays open, as with the button.
        if (gone && key === 'e') return;
        if (activeId && (gone ? gap : index + 1) >= items.length) {
          went.current = { id: current.id, at: Date.now() };
          openDetail(null);
        } else move(1);
      };
      if (runPostKey(key, current, leave, hold)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [singleKeys]);

  // The post went from the page, or moved to another part of it, and the keyboard with it: put it back in the list.
  useEffect(() => {
    const { id, at } = went.current;
    if (Date.now() - at > 2000 || useUi.getState().activeId) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const to = items.find((b) => b.id === id) ?? items.at(-1);
    if (to) focusPost([to.id]);
  }, [items]);
}
