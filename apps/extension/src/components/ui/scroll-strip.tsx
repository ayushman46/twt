import { useEffect, useImperativeHandle, useRef, useState, type ComponentPropsWithRef } from 'react';
import { cn } from './primitives';

const FADE = 32;
const ON = '[aria-current]:not([aria-current="false"]), [aria-pressed="true"], [aria-selected="true"], [aria-checked="true"]';

/** Sideways only, and only as far as needed: scrollIntoView would move the page as well. */
function show(strip: HTMLElement, item: Element | null) {
  if (!item) return;
  const box = strip.getBoundingClientRect();
  const at = item.getBoundingClientRect();
  // Clear of the fade, so that a piece of the next one shows too.
  const before = at.left - box.left - FADE;
  const after = at.right - box.right + FADE;
  if (before < 0) strip.scrollLeft += before;
  else if (after > 0) strip.scrollLeft += Math.min(after, before);
}

/**
 * A row of choices that may be wider than its place: tabs, filters, kinds. It scrolls sideways, also with a plain
 * mouse wheel, and fades over 32px at an edge that hides more, never cutting a word. The chosen item (current,
 * pressed, selected or checked) is brought into view at first and whenever another one is chosen.
 *
 * It says nothing about the keyboard: links and buttons in it are ordinary Tab stops. For one stop and arrow keys,
 * wrap it: <Toolbar.Root asChild><ScrollStrip label="…">…</ScrollStrip></Toolbar.Root>.
 */
export function ScrollStrip({ label, className, style, ref: outer, ...props }: ComponentPropsWithRef<'div'> & { label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useImperativeHandle(outer, () => ref.current!, []);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      // Right to left the browser counts from 0 downwards.
      const x = Math.abs(el.scrollLeft);
      const start = x > 1;
      const end = x + el.clientWidth < el.scrollWidth - 1;
      const [left, right] = getComputedStyle(el).direction === 'rtl' ? [end, start] : [start, end];
      setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const before = el.scrollLeft;
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // At its end the row lets the page scroll on.
      if (el.scrollLeft !== before) e.preventDefault();
    };
    const size = new ResizeObserver(read);
    const observe = () => {
      size.disconnect();
      size.observe(el);
      for (const child of el.children) size.observe(child);
    };
    // An item came, went or changed its words: the row's own box does not change, its content does.
    const content = new MutationObserver((changes) => {
      const chosen = changes.find((c) => c.type === 'attributes' && (c.target as Element).matches(ON));
      if (chosen) show(el, chosen.target as Element);
      if (changes.some((c) => c.type === 'childList')) observe();
    });
    observe();
    show(el, el.querySelector(ON));
    content.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-pressed', 'aria-selected', 'aria-checked'] });
    el.addEventListener('scroll', read, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      size.disconnect();
      content.disconnect();
      el.removeEventListener('scroll', read);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);
  const mask = more.left || more.right ? `linear-gradient(to right, ${more.left ? `transparent, #000 ${FADE}px` : '#000'}, ${more.right ? `#000 calc(100% - ${FADE}px), transparent` : '#000'})` : undefined;
  return (
    <div
      ref={ref}
      aria-label={label}
      role={label ? 'group' : undefined}
      data-more={[more.left && 'left', more.right && 'right'].filter(Boolean).join(' ') || undefined}
      style={{ maskImage: mask, scrollPaddingInline: FADE, ...style }}
      className={cn('flex items-center gap-1 overflow-x-auto [scrollbar-width:none]', className)}
      {...props}
    />
  );
}
