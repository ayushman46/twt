/**
 * Windowed masonry. Only items near the viewport are mounted; heights are
 * estimated up front, measured once rendered, and the container always has
 * the full height so the scrollbar reflects the whole library (jumping to the
 * oldest post is instant instead of loading batch after batch).
 */
import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

export interface VirtualMasonryProps<T> {
  items: T[];
  getKey: (item: T) => string;
  /** Estimated height in px for an item at a given column width. */
  estimate: (item: T, colWidth: number) => number;
  render: (item: T, index: number) => ReactNode;
  minColWidth: number;
  maxCols: number;
  gap: number;
  /** Extra px rendered above/below the viewport. */
  overscan?: number;
  /** Always keep this item mounted (the keyboard-focused post), even when scrolled far away. */
  keepKey?: string | null;
  /** Accessible name of the list ("Posts"). Items are list items with their position in the whole list. */
  label?: string;
  /** Which list this is (scope, search, order). While it stays the same, posts keep their columns and slide when one leaves or returns. */
  resetKey?: string;
  /** Items the arrow keys can land on. All of them, unless one post fills several (the gallery's pictures). */
  isStop?: (item: T) => boolean;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Observes its own size for the lifetime of the mount (not on every render). */
function VItem({ vkey, observer, style, children, pos, size }: { vkey: string; observer: ResizeObserver | null; style: CSSProperties; children: ReactNode; pos: number; size: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !observer) return;
    observer.observe(el);
    return () => observer.unobserve(el);
  }, [observer]);
  return (
    <div ref={ref} role="listitem" aria-posinset={pos} aria-setsize={size} data-vkey={vkey} style={{ ...style, contain: 'layout style' }}>
      {children}
    </div>
  );
}

/** How long a column takes to close up after a post leaves it, or make room for one. */
const SLIDE_MS = 160;
/** How long a post is held in its place after a new width, while newly mounted ones report their heights. */
const HOLD_MS = 400;

/** The list as it was last put on screen. */
interface Placed<T> {
  /** The list's `resetKey` when its items last changed: the search text changes one commit before its results do. */
  resetKey: string | undefined;
  items: T[];
  cols: number;
  colWidth: number;
  layout: { tops: Float64Array; hs: Float64Array };
  colOf: Int32Array;
  keyIndex: Map<string, number>;
  /** Column by key, for every post this list has shown: Undo puts one back where it was. */
  columns: Map<string, number>;
}

/** Lets keyboard navigation scroll to items that aren't mounted yet. */
export const virtualRegistry: {
  scrollToKey?: (key: string) => boolean;
  /** The item beside this one on screen. null: nothing on that side. Not set by layouts that are one column by nature. */
  neighbour?: (key: string, dir: Direction) => string | null;
  /** Before putting the page at a saved position: false while the columns still have to follow a new width. Once true, no post is being held in place any more. */
  settle?: () => boolean;
} = {};

/** Where the page's sticky bars end, measured from the top of the window: a post above this line is hidden under them. */
export function stickyBottom(): number {
  const bar = document.querySelector<HTMLElement>('[data-library-toolbar]') ?? document.querySelector<HTMLElement>('[data-page-bar]');
  return bar ? bar.offsetHeight + (parseFloat(getComputedStyle(bar).top) || 0) : 0;
}

export function VirtualMasonry<T>({ items, getKey, estimate, render, minColWidth, maxCols, gap, overscan = 900, keepKey, label, resetKey, isStop }: VirtualMasonryProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [version, setVersion] = useState(0);
  const [range, setRange] = useState({ top: 0, bottom: typeof window !== 'undefined' ? window.innerHeight : 1000 });
  const measured = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    let known = el.clientWidth;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // In the same frame as whatever took or gave the room (the reading pane): no paint with a hole in it, or with two texts on top of each other.
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== known) {
        known = el.clientWidth;
        // The hold below keeps the post in its place. The browser's own scroll anchoring would correct the same move a second time.
        el.style.overflowAnchor = 'none';
        clearTimeout(timer);
        timer = setTimeout(() => (el.style.overflowAnchor = ''), HOLD_MS);
      }
      flushSync(update);
    });
    ro.observe(el);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, []);

  const cols = width ? Math.max(1, Math.min(maxCols, Math.floor((width + gap) / (minColWidth + gap)))) : 1;
  const colWidth = width ? (width - gap * (cols - 1)) / cols : minColWidth;

  // Heights measured at another column width say nothing about this one: back to estimates until remeasured.
  const measuredAt = useRef(colWidth);
  if (Math.abs(measuredAt.current - colWidth) > 0.5) {
    measuredAt.current = colWidth;
    measured.current.clear();
  }

  const placed = useRef<Placed<T> | null>(null);

  // Column assignment uses estimates only, so items never jump columns as they get measured.
  const assignment = useMemo(() => {
    const assign = (columnOf?: (key: string) => number | undefined) => {
      const colItems: number[][] = Array.from({ length: cols }, () => []);
      const heights = new Array<number>(cols).fill(0);
      const colOf = new Int32Array(items.length);
      for (let i = 0; i < items.length; i++) {
        let c = columnOf?.(getKey(items[i]!)) ?? -1;
        if (c < 0) {
          c = 0;
          for (let k = 1; k < cols; k++) if (heights[k]! < heights[c]!) c = k;
        }
        colItems[c]!.push(i);
        colOf[i] = c;
        heights[c]! += estimate(items[i]!, colWidth) + gap;
      }
      return { colItems, colOf, uneven: Math.max(...heights) - Math.min(...heights) };
    };
    // The same list with a post more or less: posts stay in their columns, so one column moves and not the wall.
    // Those more than two screens further down are dealt out again, unseen, which keeps the columns level.
    const p = placed.current;
    if (p && cols > 1 && p.resetKey === resetKey && p.cols === cols && Math.abs(p.colWidth - colWidth) <= 0.5) {
      const near = range.bottom + 2 * window.innerHeight;
      const kept = assign((key) => {
        const i = p.keyIndex.get(key);
        return i !== undefined && p.layout.tops[i]! > near ? undefined : p.columns.get(key);
      });
      if (kept.uneven <= window.innerHeight) return kept;
    }
    return assign();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, cols, colWidth, estimate, gap]);

  // Positions use measured heights where known.
  const layout = useMemo(() => {
    const tops = new Float64Array(items.length);
    const hs = new Float64Array(items.length);
    let total = 0;
    for (const list of assignment.colItems) {
      let y = 0;
      for (const i of list) {
        const h = measured.current.get(getKey(items[i]!)) ?? estimate(items[i]!, colWidth);
        tops[i] = y;
        hs[i] = h;
        y += h + gap;
      }
      total = Math.max(total, y - gap);
    }
    return { tops, hs, total: Math.max(0, total) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignment, version, colWidth]);

  const keyIndex = useMemo(() => {
    const m = new Map<string, number>();
    items.forEach((it, i) => m.set(getKey(it), i));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  /*
   * The list got wider or narrower (the reading pane opened or closed, the sidebar folded, the window was
   * resized): columns reflow, so hold one post where it was on screen: the current one if it is in view,
   * else the first visible. It is held for a moment, while newly mounted posts report their real heights.
   */
  const shown = useRef({ layout, colWidth, items, page: typeof window !== 'undefined' ? window.innerWidth : 0 });
  const hold = useRef<{ key: string; y: number; until: number } | null>(null);
  useLayoutEffect(() => {
    const prev = shown.current;
    shown.current = { layout, colWidth, items, page: window.innerWidth };
    const el = ref.current;
    if (!el) return;
    const scrolled = -el.getBoundingClientRect().top;
    if (prev.items === items && Math.abs(prev.colWidth - colWidth) > 0.5) {
      const { tops, hs } = prev.layout;
      const from = scrolled + stickyBottom();
      const inView = (i: number) => tops[i]! + hs[i]! > from && tops[i]! < scrolled + window.innerHeight;
      let i = keepKey ? (keyIndex.get(keepKey) ?? -1) : -1;
      // At its top nothing has scrolled away: the list stays there, except for the post just opened or closed beside it.
      const atTop = scrolled <= 0;
      if (i < 0 || !inView(i) || (atTop && prev.page !== window.innerWidth)) {
        i = -1;
        if (!atTop) for (let k = 0; k < items.length; k++) if (inView(k) && (i < 0 || tops[k]! < tops[i]!)) i = k;
      }
      if (i >= 0) hold.current = { key: getKey(items[i]!), y: tops[i]! - scrolled, until: performance.now() + HOLD_MS };
      // Posts whose height happens not to change never reach the ResizeObserver: read what is mounted now.
      for (const child of el.children) {
        const key = (child as HTMLElement).dataset.vkey;
        if (key) measured.current.set(key, (child as HTMLElement).offsetHeight);
      }
      setVersion((v) => v + 1);
      return;
    }
    const h = hold.current;
    if (!h) return;
    const i = keyIndex.get(h.key);
    if (i === undefined || performance.now() > h.until) {
      hold.current = null;
      return;
    }
    const delta = layout.tops[i]! - scrolled - h.y;
    if (Math.abs(delta) < 1) return;
    window.scrollBy({ top: delta, behavior: 'instant' });
    // Move the mounted window along in the same frame, so there is no blank paint.
    const top = -el.getBoundingClientRect().top;
    setRange({ top, bottom: top + window.innerHeight });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, colWidth, items]);

  /*
   * A post left the list or came back (archive, undo, "read" inside Unread): its column closes up, or makes
   * room, with a short slide. Another list, order or width is instant. `translate` adds to the inline transform.
   */
  const slidAt = useRef(0);
  useLayoutEffect(() => {
    const prev = placed.current;
    const { colOf } = assignment;
    const changed = prev?.items !== items;
    const same = !!prev && prev.cols === cols && Math.abs(prev.colWidth - colWidth) <= 0.5 && (!changed || prev.resetKey === resetKey);
    const columns = same ? prev.columns : new Map<string, number>();
    if (cols > 1 && (changed || !same)) for (const [key, i] of keyIndex) columns.set(key, colOf[i]!);
    placed.current = { resetKey: changed ? resetKey : prev?.resetKey, items, cols, colWidth, layout, colOf, keyIndex, columns };

    const el = ref.current;
    if (!el || !same || !changed || !prev.items.length || performance.now() - slidAt.current < SLIDE_MS || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    slidAt.current = performance.now();
    const scrolled = -el.getBoundingClientRect().top;
    const page = window.innerHeight;
    const onScreen = (l: Placed<T>['layout'], i: number) => l.tops[i]! < scrolled + page && l.tops[i]! + l.hs[i]! > scrolled;
    for (const child of el.children) {
      const key = (child as HTMLElement).dataset.vkey;
      const i = key === undefined ? undefined : keyIndex.get(key);
      if (key === undefined || i === undefined) continue;
      const was = prev.keyIndex.get(key);
      if (was === undefined) {
        if (onScreen(layout, i)) child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
        continue;
      }
      const dy = prev.layout.tops[was]! - layout.tops[i]!;
      if (prev.colOf[was] !== colOf[i] || Math.abs(dy) < 1 || Math.abs(dy) > page || !(onScreen(layout, i) || onScreen(prev.layout, was))) continue;
      child.animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], { duration: SLIDE_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, colWidth, items]);

  useEffect(() => {
    virtualRegistry.settle = () => {
      if (ref.current?.clientWidth !== width) return false;
      hold.current = null;
      return true;
    };
    return () => {
      virtualRegistry.settle = undefined;
    };
  }, [width]);

  // Latest layout/range for the ResizeObserver callback.
  const live = useRef({ layout, range, keyIndex });
  live.current = { layout, range, keyIndex };

  // Track the visible window (re-render only after moving a meaningful distance).
  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const top = -rect.top;
      const bottom = top + window.innerHeight;
      // Low priority: mounting new items must never block a scroll frame.
      startTransition(() => setRange((r) => (Math.abs(r.top - top) < overscan / 3 && Math.abs(r.bottom - bottom) < overscan / 3 ? r : { top, bottom })));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [overscan, layout.total]);

  // Measure rendered items; apply before paint so nothing overlaps.
  const observer = useMemo(() => {
    if (typeof ResizeObserver === 'undefined') return null;
    return new ResizeObserver((entries) => {
      let changed = false;
      let onScreen = false;
      const { layout: l, range: r, keyIndex: ki } = live.current;
      for (const e of entries) {
        const key = (e.target as HTMLElement).dataset.vkey;
        if (!key) continue;
        const h = e.borderBoxSize?.[0]?.blockSize ?? (e.target as HTMLElement).offsetHeight;
        const prev = measured.current.get(key);
        const i = ki.get(key);
        // As tall as it was laid out: nothing moves, so nothing is laid out again. Always so in the gallery, where every new tile would
        // otherwise cost a pass over the whole library and a second render while scrolling.
        if (prev === undefined && i !== undefined && Math.abs(l.hs[i]! - h) <= 0.5) {
          measured.current.set(key, l.hs[i]!);
          continue;
        }
        if (prev === undefined || Math.abs(prev - h) > 0.5) {
          measured.current.set(key, h);
          changed = true;
          if (i !== undefined && l.tops[i]! < r.bottom && l.tops[i]! + h > r.top) onScreen = true;
        }
      }
      if (!changed) return;
      // Only force a synchronous re-layout when a visible item moved; items in the
      // overscan zone are corrected before they scroll into view.
      if (onScreen) flushSync(() => setVersion((v) => v + 1));
      else setVersion((v) => v + 1);
    });
  }, []);
  useEffect(() => () => observer?.disconnect(), [observer]);

  useEffect(() => {
    virtualRegistry.scrollToKey = (key) => {
      // A gallery post is its pictures: the first one stands for it.
      const i = keyIndex.get(key) ?? keyIndex.get(`${key}:0`);
      const el = ref.current;
      if (i === undefined || !el) return false;
      const absTop = el.getBoundingClientRect().top + window.scrollY + layout.tops[i]!;
      const clear = stickyBottom() + 12;
      const viewTop = window.scrollY + clear;
      const viewBottom = window.scrollY + window.innerHeight - 40;
      if (absTop < viewTop) window.scrollTo({ top: absTop - clear });
      else if (absTop + layout.hs[i]! > viewBottom) window.scrollTo({ top: absTop + layout.hs[i]! - window.innerHeight + 40 });
      return true;
    };
    if (maxCols > 1)
      virtualRegistry.neighbour = (key, dir) => {
        const from = keyIndex.get(key) ?? keyIndex.get(`${key}:0`);
        const el = ref.current;
        if (from === undefined || !el) return null;
        const { colItems, colOf } = assignment;
        const { tops, hs } = layout;
        const col = colOf[from]!;
        const stop = (i: number) => !isStop || isStop(items[i]!);
        if (dir === 'up' || dir === 'down') {
          const list = colItems[col]!;
          const step = dir === 'down' ? 1 : -1;
          for (let k = list.indexOf(from) + step; k >= 0 && k < list.length; k += step) if (stop(list[k]!)) return getKey(items[list[k]!]!);
          return null;
        }
        // Level with the middle of what is seen of this one: a tall post runs past the screen.
        const seen = -el.getBoundingClientRect().top;
        const top = Math.max(tops[from]!, Math.min(seen + stickyBottom(), tops[from]! + hs[from]!));
        const bottom = Math.min(tops[from]! + hs[from]!, Math.max(seen + window.innerHeight, tops[from]!));
        const y = (top + bottom) / 2;
        const step = dir === 'right' ? 1 : -1;
        for (let c = col + step; c >= 0 && c < colItems.length; c += step) {
          let best = -1;
          let gapTo = Infinity;
          for (const i of colItems[c]!) {
            const d = Math.max(tops[i]! - y, y - tops[i]! - hs[i]!, 0);
            if (d < gapTo && stop(i)) {
              best = i;
              gapTo = d;
            }
          }
          // A gallery column without a first picture nearby is passed over.
          if (best >= 0 && gapTo < window.innerHeight) return getKey(items[best]!);
        }
        return null;
      };
    return () => {
      virtualRegistry.scrollToKey = undefined;
      virtualRegistry.neighbour = undefined;
    };
  }, [layout, keyIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const top = range.top - overscan;
  const bottom = range.bottom + overscan;
  const visible: number[] = [];
  for (const list of assignment.colItems) {
    // Binary search the first item in this column that ends below `top`.
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const i = list[mid]!;
      if (layout.tops[i]! + layout.hs[i]! < top) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < list.length; k++) {
      const i = list[k]!;
      if (layout.tops[i]! > bottom) break;
      visible.push(i);
    }
  }
  // Keep the focused item mounted so keyboard focus is never dropped to <body> by windowing.
  const kept = keepKey ? keyIndex.get(keepKey) : undefined;
  if (kept !== undefined && !visible.includes(kept)) visible.push(kept);
  visible.sort((a, b) => a - b);

  return (
    <div ref={ref} role="list" aria-label={label} style={{ position: 'relative', height: layout.total }}>
      {width
        ? visible.map((i) => {
            const item = items[i]!;
            const key = getKey(item);
            const c = assignment.colOf[i]!;
            return (
              <VItem key={key} vkey={key} pos={i + 1} size={items.length} observer={observer} style={{ position: 'absolute', top: 0, left: 0, width: colWidth, transform: `translate3d(${c * (colWidth + gap)}px, ${layout.tops[i]}px, 0)` }}>
                {render(item, i)}
              </VItem>
            );
          })
        : null}
    </div>
  );
}
