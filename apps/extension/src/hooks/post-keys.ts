/**
 * The one-key shortcuts for a post. `runPostKey` is what each letter does to one post, through the undoable
 * operations of lib/library-ops; `usePostKeys` adds J / K and the arrows for a page that lists posts as plain
 * buttons with `data-id` (Home).
 */
import { useEffect, useRef } from 'react';
import { archivePosts, focusPost, readPosts, removePosts, starPosts } from '@/lib/library-ops';
import type { Bookmark } from '@/lib/types';
import { inOverlay, isControlTarget, isTypingTarget, useUi } from '@/store/ui';

/** Runs a letter on `post`; false when the letter means nothing for a post. `leave`: go on to the next one, as this one is about to go. */
export function runPostKey(key: string, post: Bookmark, leave: () => void): boolean {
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
      leave();
      void archivePosts([post], !post.archived);
      return true;
    case 'd':
      leave();
      void removePosts([post.id]);
      return true;
    case 't':
    case 'm':
    case 'n': {
      const ui = useUi.getState();
      if (ui.activeId !== post.id) ui.openDetail(post.id);
      ui.requestEditor(key === 't' ? 'tag' : key === 'm' ? 'collection' : 'note', 'detail');
      return true;
    }
  }
  return false;
}

const cardOf = (id: string) => document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`);
const barBottom = () => document.querySelector('[data-page-bar]')?.getBoundingClientRect().bottom ?? 0;

/** The topmost post that starts below the page bar. */
function firstOnScreen(items: Bookmark[]): Bookmark | undefined {
  const bar = barBottom();
  let best: { b: Bookmark; top: number } | undefined;
  for (const b of items) {
    const top = cardOf(b.id)?.getBoundingClientRect().top;
    if (top !== undefined && top >= bar && top < window.innerHeight && (!best || top < best.top - 1)) best = { b, top };
  }
  return best?.b;
}

/** Scroll no further than it takes to see the whole post. */
function reveal(id: string) {
  const r = cardOf(id)?.getBoundingClientRect();
  if (!r) return;
  const top = barBottom() + 12;
  const bottom = window.innerHeight - 40;
  if (r.top < top) window.scrollBy({ top: r.top - top, behavior: 'instant' });
  else if (r.bottom > bottom) window.scrollBy({ top: Math.min(r.bottom - bottom, r.top - top), behavior: 'instant' });
}

/** Shortcuts for the open post, or for the one that has focus. `items`: the posts of the page in reading order. */
export function usePostKeys(items: Bookmark[], singleKeys: boolean) {
  const live = useRef(items);
  live.current = items;
  /** Where the keyboard went by one of these keys, and when. */
  const went = useRef({ id: '', at: 0 });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target) || inOverlay(target)) return;
      const items = live.current;
      const { activeId, openDetail, setFocus } = useUi.getState();
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const arrow = key === 'ArrowDown' || key === 'ArrowUp';
      if (!arrow && !singleKeys) return;

      // A post that has focus comes before the one being read.
      const onPost = target?.closest?.('main [data-id]')?.getAttribute('data-id') ?? null;
      const index = items.findIndex((b) => b.id === (onPost ?? activeId));
      const current = items[index];

      const move = (d: number) => {
        const next = index < 0 ? (firstOnScreen(items) ?? items[0]) : items[Math.max(0, Math.min(items.length - 1, index + d))];
        if (!next) return;
        went.current = { id: next.id, at: Date.now() };
        if (activeId) openDetail(next.id);
        setFocus(next.id);
        reveal(next.id);
        if (!activeId || onPost) focusPost([next.id]);
      };

      if (arrow || key === 'j' || key === 'k') {
        // The arrows go on scrolling the page and driving other controls, except on a post or beside an open one.
        if (arrow && (!onPost && (!activeId || isControlTarget(target)))) return;
        e.preventDefault();
        move(key === 'j' || key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (!current) return;
      const leave = () => {
        if (activeId && index >= items.length - 1) {
          went.current = { id: current.id, at: Date.now() };
          openDetail(null);
        } else move(1);
      };
      if (runPostKey(key, current, leave)) e.preventDefault();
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
