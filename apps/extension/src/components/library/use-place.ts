/**
 * Where the page is scrolled to when the list changes under the reader.
 *
 * New results (a search, a filter, another order) start at the top; clearing the search goes back to the post you
 * were at. Another layout keeps the post you were looking at where it was on screen. The address decides for itself:
 * Back, Forward and links are placed by LibraryView with lib/url-state.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { SortKey } from '@/lib/query';
import type { Bookmark } from '@/lib/types';
import { addressChanging } from '@/lib/url-state';
import { useUi } from '@/store/ui';
import { barsBottom, bottomCovered, virtualRegistry } from '../VirtualMasonry';

const cardOf = (id: string) => document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`);

/** Of the posts drawn right now, the topmost one that starts below the sticky bars (else the one running under them). */
export function firstOnScreen(items: Bookmark[]): string | undefined {
  const ids = new Set(items.map((b) => b.id));
  const bar = barsBottom();
  let best: { id: string; top: number } | undefined;
  let cut: string | undefined;
  for (const el of document.querySelectorAll<HTMLElement>('main [data-id]')) {
    const id = el.dataset.id!;
    if (!ids.has(id)) continue;
    const { top, bottom } = el.getBoundingClientRect();
    if (bottom <= bar || top >= window.innerHeight) continue;
    if (top < bar - 1) cut ??= id;
    else if (!best || top < best.top - 1) best = { id, top };
  }
  return best?.id ?? cut;
}

/** Put the keyboard on a post without moving the page (it may still be mounting). */
export function focusCard(id: string, tries = 30) {
  const el = cardOf(id);
  if (el) {
    useUi.getState().setFocus(id);
    el.focus({ preventScroll: true });
  } else if (tries > 0) requestAnimationFrame(() => focusCard(id, tries - 1));
}

/** Is this post more than a window away from what is on screen (or not drawn at all)? */
export function isFarAway(id: string): boolean {
  const r = cardOf(id)?.getBoundingClientRect();
  return !r || r.bottom < -window.innerHeight || r.top > 2 * window.innerHeight;
}

/**
 * From the open post back to its place in the list. On screen it stays where it is; scrolled away meanwhile, it comes back a
 * third of the way down, with the posts before it in view. False: this list does not have it.
 */
export function backToCard(id: string): boolean {
  const r = cardOf(id)?.getBoundingClientRect();
  const seen = !!r && r.bottom > barsBottom() && r.top < window.innerHeight - bottomCovered();
  if (!seen && !virtualRegistry.placeAt?.(id, Math.round(window.innerHeight / 3))) return false;
  focusCard(id);
  return true;
}

/** Scroll from code, with the posts of the new place drawn in the same frame. */
function jump(top: number) {
  if (Math.abs(window.scrollY - top) > 1) window.scrollTo({ top, behavior: 'instant' });
  virtualRegistry.look?.();
}

interface Anchor {
  /** null: the page was at its top. */
  id: string | null;
  /** The post's distance from the top of the window. */
  y: number;
}

/** Before the first search: where to go back to when it is cleared. */
interface Before extends Anchor {
  scrollY: number;
  sort: SortKey;
  focusId: string | null;
}

/** The post a layout change is held to. Going on through the layouts keeps the first one, until the reader moves. */
interface Held extends Anchor {
  /** The keyboard was on a post, and stays on one. */
  keyboard: boolean;
  /** The current post when the first of these layouts was left, and as the last one left it. */
  wanted: string | null;
  focusId: string | null;
  scrollY: number;
}

/** Nobody has scrolled since: the page stands where the layout put it, or the layout moved it itself while its posts report their real heights. */
const unmoved = (a: Held) => !!virtualRegistry.holding?.() || Math.abs(window.scrollY - a.scrollY) <= 2;

interface Options {
  /** The whole list, and the part of it this layout shows. */
  items: Bookmark[];
  shown: Bookmark[];
  /** The search the list is for, one step behind the search field. */
  listQuery: string;
  sort: SortKey;
  /** Changes with the layout and the density. */
  layout: string;
  /** Changes with the view (Unread, a category …). */
  routeKey: string;
}

export function useKeepPlace({ items, shown, listQuery, sort, layout, routeKey }: Options) {
  const live = useRef({ items, shown });
  const before = useRef<Before | null>(null);
  /** What the next new list does. */
  const next = useRef<'top' | Before | null>(null);
  const held = useRef<Held | null>(null);
  const drawn = useRef(layout);

  const anchorAt = (): Anchor => {
    const id = window.scrollY > 4 ? firstOnScreen(live.current.shown) : undefined;
    return id ? { id, y: cardOf(id)!.getBoundingClientRect().top } : { id: null, y: 0 };
  };

  // Another layout is about to be drawn: this is the last moment the old one can be asked where things are.
  if (drawn.current !== layout) {
    const { focusId, activeId } = useUi.getState();
    const kept = held.current;
    // Asked here as well: the browser tells of a scroll only with the next frame, and the key for another layout may come first.
    if (!kept || kept.focusId !== focusId || !unmoved(kept)) {
      const seen = [focusId, activeId].find((id) => {
        const r = id ? cardOf(id)?.getBoundingClientRect() : undefined;
        return r && r.bottom > barsBottom() && r.top < window.innerHeight - bottomCovered();
      });
      held.current = {
        ...(seen ? { id: seen, y: cardOf(seen)!.getBoundingClientRect().top } : anchorAt()),
        keyboard: !!document.activeElement?.closest('main [data-id]'),
        wanted: focusId,
        focusId,
        scrollY: 0,
      };
    }
    const { id, y } = held.current!;
    virtualRegistry.landing = id ? { id, y } : undefined;
  }
  live.current = { items, shown };

  useLayoutEffect(() => {
    if (drawn.current === layout) return;
    drawn.current = layout;
    virtualRegistry.landing = undefined;
    const a = held.current;
    if (!a) return;
    const { items, shown } = live.current;
    if (a.id === null) jump(0);
    else {
      // The gallery has no place for a post without a picture: the next one that has one stands in for it.
      const inShown = new Set(shown.map((b) => b.id));
      const at = items.findIndex((b) => b.id === a.id);
      const to = (items.slice(Math.max(0, at)).find((b) => inShown.has(b.id)) ?? items.slice(0, Math.max(0, at)).findLast((b) => inShown.has(b.id)))?.id;
      if (to) {
        virtualRegistry.placeAt?.(to, a.y);
        if (a.wanted) {
          const current = inShown.has(a.wanted) ? a.wanted : to;
          useUi.getState().setFocus(current);
          if (a.keyboard) focusCard(current);
        }
      }
    }
    a.focusId = useUi.getState().focusId;
    a.scrollY = window.scrollY;
  }, [layout]);

  // The reader moved: the next layout change looks for a post of its own.
  useEffect(() => {
    const moved = () => (held.current = null);
    const onScroll = () => {
      const a = held.current;
      if (!a) return;
      if (unmoved(a)) a.scrollY = window.scrollY;
      else moved();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', moved, { passive: true });
    window.addEventListener('touchmove', moved, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', moved);
      window.removeEventListener('touchmove', moved);
    };
  }, []);

  // In the moment the search or the order changes, before anything is drawn for it.
  useLayoutEffect(
    () =>
      useUi.subscribe((s, was) => {
        const q = s.query.trim();
        const old = was.query.trim();
        if (q === old && s.sort === was.sort) return;
        held.current = null;
        if (addressChanging()) {
          before.current = next.current = null;
          return;
        }
        if (s.sort !== was.sort) {
          before.current = null;
          next.current = 'top';
          return;
        }
        if (!old) before.current ??= { ...anchorAt(), scrollY: window.scrollY, sort: s.sort, focusId: s.focusId };
        next.current = q ? 'top' : (before.current ?? 'top');
        if (!q) before.current = null;
      }),
    [],
  );

  // … and in the frame its results are drawn. A list that changes because of an edit has nothing waiting here.
  const listed = `${listQuery.trim()}|${sort}`;
  const first = useRef(listed);
  useLayoutEffect(() => {
    if (first.current === listed) return;
    first.current = listed;
    const to = next.current;
    if (!to) return;
    const ui = useUi.getState();
    const done = listQuery.trim() === ui.query.trim();
    if (to !== 'top' && !done) return;
    if (done) next.current = null;
    // The keyboard's place belongs to the old list, unless it is on a post right now or a post is open.
    const free = !ui.activeId && !document.activeElement?.closest('main [data-id]');
    if (to === 'top') {
      jump(0);
      if (free) ui.setFocus(null);
      return;
    }
    if (free) ui.setFocus(to.focusId && live.current.shown.some((b) => b.id === to.focusId) ? to.focusId : null);
    if (to.id === null) jump(0);
    else if (!virtualRegistry.placeAt?.(to.id, to.y)) jump(to.scrollY);
  }, [listed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another view: nothing to go back to.
  useLayoutEffect(() => {
    before.current = null;
    held.current = null;
  }, [routeKey]);
}
