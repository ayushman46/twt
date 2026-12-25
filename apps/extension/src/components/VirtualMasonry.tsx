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
  /** Fixed aspect: when set, every item is exactly colWidth * ratio tall (no measuring). */
  squareRatio?: number;
  /** Always keep this item mounted (the keyboard-focused post), even when scrolled far away. */
  keepKey?: string | null;
  /** Accessible name of the list ("Posts"). Items are list items with their position in the whole list. */
  label?: string;
}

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

/** Lets keyboard navigation scroll to items that aren't mounted yet. */
export const virtualRegistry: {
  scrollToKey?: (key: string) => boolean;
  /** Before putting the page at a saved position: false while the columns still have to follow a new width. Once true, no post is being held in place any more. */
  settle?: () => boolean;
} = {};

/** Where the page's sticky bars end, measured from the top of the window: a post above this line is hidden under them. */
export function stickyBottom(): number {
  const bar = document.querySelector<HTMLElement>('[data-library-toolbar]') ?? document.querySelector<HTMLElement>('[data-page-bar]');
  return bar ? bar.offsetHeight + (parseFloat(getComputedStyle(bar).top) || 0) : 0;
}

export function VirtualMasonry<T>({ items, getKey, estimate, render, minColWidth, maxCols, gap, overscan = 900, squareRatio, keepKey, label }: VirtualMasonryProps<T>) {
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
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cols = width ? Math.max(1, Math.min(maxCols, Math.floor((width + gap) / (minColWidth + gap)))) : 1;
  const colWidth = width ? (width - gap * (cols - 1)) / cols : minColWidth;

  // Heights measured at another column width say nothing about this one: back to estimates until remeasured.
  const measuredAt = useRef(colWidth);
  if (Math.abs(measuredAt.current - colWidth) > 0.5) {
    measuredAt.current = colWidth;
    measured.current.clear();
  }

  // Column assignment uses estimates only, so items never jump columns as they get measured.
  const assignment = useMemo(() => {
    const colItems: number[][] = Array.from({ length: cols }, () => []);
    const heights = new Array<number>(cols).fill(0);
    const colOf = new Int32Array(items.length);
    for (let i = 0; i < items.length; i++) {
      let c = 0;
      for (let k = 1; k < cols; k++) if (heights[k]! < heights[c]!) c = k;
      colItems[c]!.push(i);
      colOf[i] = c;
      heights[c]! += (squareRatio ? colWidth * squareRatio : estimate(items[i]!, colWidth)) + gap;
    }
    return { colItems, colOf };
  }, [items, cols, colWidth, estimate, gap, squareRatio]);

  // Positions use measured heights where known.
  const layout = useMemo(() => {
    const tops = new Float64Array(items.length);
    const hs = new Float64Array(items.length);
    let total = 0;
    for (const list of assignment.colItems) {
      let y = 0;
      for (const i of list) {
        const h = squareRatio ? colWidth * squareRatio : (measured.current.get(getKey(items[i]!)) ?? estimate(items[i]!, colWidth));
        tops[i] = y;
        hs[i] = h;
        y += h + gap;
      }
      total = Math.max(total, y - gap);
    }
    return { tops, hs, total: Math.max(0, total) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignment, version, colWidth, squareRatio]);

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
      if (i >= 0) hold.current = { key: getKey(items[i]!), y: tops[i]! - scrolled, until: performance.now() + 400 };
      // Posts whose height happens not to change never reach the ResizeObserver: read what is mounted now.
      if (!squareRatio) {
        for (const child of el.children) {
          const key = (child as HTMLElement).dataset.vkey;
          if (key) measured.current.set(key, (child as HTMLElement).offsetHeight);
        }
        setVersion((v) => v + 1);
        return;
      }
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
    if (squareRatio || typeof ResizeObserver === 'undefined') return null;
    return new ResizeObserver((entries) => {
      let changed = false;
      let onScreen = false;
      const { layout: l, range: r, keyIndex: ki } = live.current;
      for (const e of entries) {
        const key = (e.target as HTMLElement).dataset.vkey;
        if (!key) continue;
        const h = e.borderBoxSize?.[0]?.blockSize ?? (e.target as HTMLElement).offsetHeight;
        const prev = measured.current.get(key);
        if (prev === undefined || Math.abs(prev - h) > 0.5) {
          measured.current.set(key, h);
          changed = true;
          const i = ki.get(key);
          if (i !== undefined && l.tops[i]! < r.bottom && l.tops[i]! + h > r.top) onScreen = true;
        }
      }
      if (!changed) return;
      // Only force a synchronous re-layout when a visible item moved; items in the
      // overscan zone are corrected before they scroll into view.
      if (onScreen) flushSync(() => setVersion((v) => v + 1));
      else setVersion((v) => v + 1);
    });
  }, [squareRatio]);
  useEffect(() => () => observer?.disconnect(), [observer]);

  useEffect(() => {
    virtualRegistry.scrollToKey = (key) => {
      const i = keyIndex.get(key);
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
    return () => {
      virtualRegistry.scrollToKey = undefined;
    };
  }, [layout, keyIndex]);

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
