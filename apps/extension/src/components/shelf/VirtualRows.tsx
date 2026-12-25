import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A long run of equal-height cells, only the ones near the window in the DOM (the window scrolls).
 * `height` may depend on the column's width (a 16:9 picture).
 */
export function VirtualRows<T>({
  items,
  getKey,
  render,
  minColWidth,
  height,
  gapX,
  gapY,
  label,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  render: (item: T) => ReactNode;
  minColWidth: number;
  height: (colWidth: number) => number;
  gapX: number;
  gapY: number;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState({ top: 0, bottom: typeof window !== 'undefined' ? window.innerHeight : 900 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cols = width ? Math.max(1, Math.floor((width + gapX) / (minColWidth + gapX))) : 1;
  const rowHeight = Math.round(height((width - gapX * (cols - 1)) / cols));
  const rows = Math.ceil(items.length / cols);
  const stride = rowHeight + gapY;
  const total = rows ? rows * stride - gapY : 0;

  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const top = -el.getBoundingClientRect().top;
      const bottom = top + window.innerHeight;
      setView((v) => (Math.abs(v.top - top) < stride / 2 && Math.abs(v.bottom - bottom) < stride / 2 ? v : { top, bottom }));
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
  }, [stride, total]);

  const overscan = Math.max(600, stride * 3);
  const first = Math.max(0, Math.floor((view.top - overscan) / stride));
  const last = Math.min(rows - 1, Math.floor((view.bottom + overscan) / stride));
  const cells: ReactNode[] = [];
  if (width) {
    for (let i = first * cols; i < Math.min(items.length, (last + 1) * cols); i++) {
      const item = items[i]!;
      const col = i % cols;
      cells.push(
        <div
          key={getKey(item)}
          role="listitem"
          aria-setsize={items.length}
          aria-posinset={i + 1}
          className="absolute min-w-0"
          style={{ top: Math.floor(i / cols) * stride, height: rowHeight, left: `calc(${(100 * col) / cols}% + ${(gapX * col) / cols}px)`, width: `calc(${100 / cols}% - ${(gapX * (cols - 1)) / cols}px)` }}
        >
          {render(item)}
        </div>,
      );
    }
  }
  return (
    <div ref={ref} role="list" aria-label={label} className="relative" style={{ height: total }}>
      {cells}
    </div>
  );
}
