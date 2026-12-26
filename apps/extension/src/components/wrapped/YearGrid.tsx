import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { cn } from '@/components/ui/primitives';
import { fmtDate } from '@/lib/format';
import { civilFromDays, daysFromCivil, type WrappedStats } from '@/lib/wrapped';

const FITS = ['roomy', 'tight', 'off'] as const;

/**
 * How the cover carries the year grid: with its usual gaps, with tight ones, or not at all, whichever is the
 * first to fit the stage with nothing under the footer. Decided before paint and again when the stage changes size.
 */
export function useCoverFit(cover: RefObject<HTMLElement | null>, wanted: boolean): (typeof FITS)[number] {
  const [step, setStep] = useState(0);
  const [checked, recheck] = useState(0);
  const size = useRef('');
  const stage = () => cover.current?.closest<HTMLElement>('[data-stage-scroll]');

  useLayoutEffect(() => {
    const el = stage();
    if (wanted && el && el.scrollHeight > el.clientHeight) setStep((n) => Math.min(n + 1, FITS.length - 1));
  }, [wanted, step, checked]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = stage();
    if (!wanted || !el) return;
    let live = true;
    const ro = new ResizeObserver(() => {
      const now = `${el.clientWidth}x${el.clientHeight}`;
      if (now === size.current) return;
      const first = !size.current;
      size.current = now;
      if (!first) setStep(0);
      recheck((n) => n + 1);
    });
    ro.observe(el);
    // Words measured in a fallback font can be shorter than the real ones.
    void document.fonts?.ready.then(() => live && recheck((n) => n + 1));
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  return wanted ? FITS[step]! : 'off';
}

const MONTHS = Array.from({ length: 12 }, (_, m) => m + 1);
const shade = (saves: number) => (saves > 1 ? 'var(--accent)' : saves ? 'color-mix(in oklab, var(--accent) 62%, var(--tile))' : 'var(--active)');

/** The year, a row a month and a square a day. A picture only: the facts above it say the numbers. */
export function YearGrid({ s, className, style }: { s: WrappedStats; className?: string; style?: CSSProperties }) {
  const now = new Date(s.now);
  const today = daysFromCivil(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return (
    <div aria-hidden data-year-grid className={cn('grid w-full max-w-[640px] grid-cols-[34px_repeat(31,minmax(0,1fr))] items-center gap-[3px]', className)} style={style}>
      {MONTHS.map((m) => {
        const first = daysFromCivil(s.year, m, 1);
        return [
          <span key={`m${m}`} style={{ gridRow: m }} className="col-start-1 text-[11px] leading-none whitespace-nowrap text-muted">
            {fmtDate(new Date(s.year, m - 1, 1), { month: 'short' })}
          </span>,
          ...Array.from({ length: 31 }, (_, i) => {
            const day = first + i;
            // Days still to come, and the 31st of a short month, stay empty.
            const real = day <= today && civilFromDays(day).m === m;
            return <span key={day} data-day={real || undefined} className={cn('aspect-square rounded-[3px]', real && (s.byDay.get(day) ? 'forced-colors:bg-[CanvasText]!' : 'forced-colors:border forced-colors:border-[GrayText]'))} style={{ gridRow: m, gridColumn: i + 2, background: real ? shade(s.byDay.get(day) ?? 0) : undefined }} />;
          }),
        ];
      })}
    </div>
  );
}
