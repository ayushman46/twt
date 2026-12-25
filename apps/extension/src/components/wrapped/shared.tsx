import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { t, type MessageKey } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import type { WrappedBucket, WrappedPeriod, WrappedStats } from '@/lib/wrapped';
import { dayDate } from '@/lib/wrapped-text';

/** Story motion: a calm rise and bars that grow. No blur, no bounce, nothing infinite. */
export const KEYFRAMES = `
@keyframes wr-progress { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes wr-in { from { opacity: 0; transform: translateY(8px) } to { opacity: 1; transform: none } }
@keyframes wr-grow-x { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes wr-dot { from { opacity: 0; transform: scale(.6) } to { opacity: 1; transform: none } }
.wr-in { animation: wr-in .36s cubic-bezier(.16, 1, .3, 1) both }
`;

/** "12 months", "30 days", "All time" (short forms for phones: "12M"…). The year names itself. */
export const periodLabel = (p: Exclude<WrappedPeriod, 'year'>, short = false) => t(`wrapped.period.${p}${short ? 'Short' : ''}` as MessageKey);

/** "in 2026", "in the last 30 days", "since you started". */
export const periodPhrase = (s: WrappedStats) => t(`wrapped.phrase.${s.period}`, { year: s.label });

/** Chart labels in the UI language: "Mar 4" for days, "Mar" for months, the year itself. */
export function bucketLabel(b: WrappedBucket, unit: WrappedStats['timeline']['unit']): string {
  if (unit === 'day') return dayDate(b.day);
  return unit === 'month' ? dayDate(b.day, { month: 'short' }) : b.label;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** Phone-width window: short labels in the period switch. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(max-width: 639px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** The larger gaps of a slide: 32px on a usual window, down to 12px on a short laptop or a zoomed page (cqh: the stage's height). */
export const GAP = 'clamp(12px, calc(14cqh - 66px), 32px)';

/** Below this there is no room for a slide between the two bars: the page scrolls instead. */
const STAGE_MIN = 200;

/** Height that fills the viewport below the element's top edge. */
export function useFillHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [h, setH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const tabs = document.querySelector<HTMLElement>('[data-tab-bar]')?.offsetHeight ?? 0;
      // 8px of ground shows under the sheet from md up; on a phone the tab bar takes the bottom.
      // A short window (or a zoomed one) gets a short stage: its slides scroll, its buttons stay above the bar.
      setH(Math.max(STAGE_MIN, Math.round(window.innerHeight - top - tabs - (window.innerWidth >= 768 ? 8 : 0))));
    };
    update();
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    if (ref.current?.parentElement?.parentElement) ro?.observe(ref.current.parentElement.parentElement);
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, []);
  return [ref, h] as const;
}

export function delay(ms: number, reduced: boolean): CSSProperties {
  return { animationDelay: reduced ? '0ms' : `${Math.round(ms * 0.6)}ms` };
}

/** Number that counts up when it appears (static with reduced motion). */
export function CountUp({ value, reduced, duration = 900, format = fmtNumber }: { value: number; reduced: boolean; duration?: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
      setShown(Math.round(value * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced, duration]);
  return (
    <>
      <span aria-hidden className="tabular-nums">
        {format(shown)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}
