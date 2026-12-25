import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type SyntheticEvent } from 'react';
import { getLocale, useLocale, useT } from '@/i18n';
import { cn } from '@/components/ui/primitives';
import { fmtDate, fmtHour, fmtNumber } from '@/lib/format';
import { BLOCK, PARTS, weekBlocks, type When } from './analyze';

/** Monday-first weekday names in the active language (2024-01-01 was a Monday). */
export const weekdays = (weekday: 'short' | 'long') => Array.from({ length: 7 }, (_, i) => fmtDate(new Date(2024, 0, 1 + i), { weekday }));

/** Five steps, as the share of the ink or the accent in the tile's tone. */
const GREY = [14, 24, 34, 42, 54];
const INDIGO = [22, 42, 62, 81, 100];
const step = (v: number, max: number) => Math.min(4, Math.ceil((v / max) * 5) - 1);
/** Which steps a grid with this maximum can show: with at most 2 in a cell there are two shades, not five. */
const used = (max: number) => (max >= 5 ? [0, 1, 2, 3, 4] : Array.from({ length: max }, (_, i) => step(i + 1, max)));
/** Grey, and indigo only for what the headline names (`on`). Zero is the sheet's own tile tone, not the first step. */
const tone = (s: number, on: boolean) => `color-mix(in oklab, var(${on ? '--accent' : '--fg'}) ${(on ? INDIGO : GREY)[s]}%, var(--tile))`;

/** A number on its shade: 4.5:1 or better at every step of both ramps, in both themes. */
const onShade = (s: number, on: boolean) => (s === 4 ? 'text-white dark:text-ink-fg' : on && s === 3 ? 'text-fg dark:text-ink-fg' : 'text-fg');

/** Hours whose words are wider than two columns of a phone ("വൈകുന്നേരം 6" is 107px): they ran past the page's edge. The clock says it in 30px. */
const CLOCK_TICKS = new Set(['ml', 'te', 'kn']);

/** "12am", "6pm", "18:00": four fit over a phone's columns in every language. The cells and the tooltip say the hour in words. */
function tick(h: number): string {
  if (CLOCK_TICKS.has(getLocale())) return `${h}:00`;
  return getLocale() === 'en' ? `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}` : fmtHour(h);
}

/**
 * Saves by weekday and hour, or by 3-hour block with the counts written in when they are few (weekBlocks).
 * One Tab stop; the arrow keys walk the cells and each shows its count.
 */
export function WeekGrid({ when }: { when: When }) {
  const t = useT();
  const locale = useLocale();
  const short = useMemo(() => weekdays('short'), [locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const long = useMemo(() => weekdays('long'), [locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const { finding } = when;
  const blocks = useMemo(() => weekBlocks(when), [when]);
  const cells = blocks ?? when.hours;
  const span = blocks ? BLOCK : 1;
  const cols = 24 / span;
  const max = Math.max(1, ...cells.flat());

  const table = useRef<HTMLTableElement>(null);
  /** The day names' column is as wide as the longest of them in this language ("বৃহস্পতি"), and never touches the first cell. */
  const [names, setNames] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setNames(Math.ceil(Math.max(0, ...[...(table.current?.querySelectorAll('[data-day]') ?? [])].map((d) => d.getBoundingClientRect().width))));
    measure();
    let alive = true;
    void document.fonts?.ready.then(() => alive && measure());
    return () => {
      alive = false;
    };
  }, [locale, finding]);
  const tip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ d: number; h: number; x: number; y: number } | null>(null);
  const [stop, setStop] = useState({ d: 0, h: Math.floor(9 / span) });
  const stopAt = Math.min(stop.h, cols - 1);
  const [box, setBox] = useState({ w: 0, tip: 0 });
  useLayoutEffect(() => {
    if (at && tip.current && table.current) setBox({ w: table.current.offsetWidth, tip: tip.current.offsetWidth });
  }, [at]);

  const show = (e: SyntheticEvent<HTMLElement>, d: number, h: number) => {
    const c = e.currentTarget;
    setAt({ d, h, x: c.offsetLeft + c.offsetWidth / 2, y: c.offsetTop });
  };
  const onKeyDown = (e: KeyboardEvent, d: number, h: number) => {
    if (e.key === 'Escape') return setAt(null);
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const to = { ArrowLeft: [d, h - 1], ArrowRight: [d, h + 1], ArrowUp: [d - 1, h], ArrowDown: [d + 1, h], Home: [d, 0], End: [d, cols - 1] }[e.key];
    if (!to) return;
    e.preventDefault();
    const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
    table.current?.querySelector<HTMLElement>(`[data-cell="${clamp(to[0]!, 6)}-${clamp(to[1]!, cols - 1)}"]`)?.focus();
  };
  const range = (h: number) => `${fmtHour(h * span)}–${fmtHour(((h + 1) * span) % 24)}`;

  /** The cells the headline talks about are indigo, with a quiet mark on their day or hours. */
  const dayOn = (d: number) => (finding.kind === 'cell' || finding.kind === 'day') && finding.day === d;
  const hourOn = (h: number) => (finding.kind === 'cell' || finding.kind === 'part') && PARTS[finding.part].includes(h);
  const named = (d: number, h: number) => (finding.kind === 'cell' ? dayOn(d) && hourOn(h) : dayOn(d) || hourOn(h));

  return (
    <div className="relative">
      <table ref={table} role="grid" aria-label={t('insights.heatmapAria')} className={cn('table-fixed border-separate', blocks ? '-mx-[3px] w-[calc(100%+6px)] border-spacing-[3px]' : 'w-full border-spacing-[2px]')}>
        <colgroup>
          <col className="w-[max(36px,var(--names,0px))] lg:w-[max(44px,var(--names,0px))]" style={{ '--names': `${names + 6}px` } as CSSProperties} />
        </colgroup>
        <thead>
          <tr>
            <td />
            {Array.from({ length: cols }, (_, h) => (
              <th key={h} scope="col" className="h-5 overflow-visible p-0 text-left align-top text-[11px] font-normal whitespace-nowrap text-muted">
                {blocks || h % 6 === 0 ? <span className={cn('inline-block w-0', blocks && h % 2 && locale !== 'en' && 'max-sm:sr-only')}>{tick(h * span)}</span> : <span className="sr-only">{fmtHour(h)}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cells.map((row, d) => (
            <tr key={d}>
              <th scope="row" className={`p-0 text-left text-[11px] whitespace-nowrap ${dayOn(d) ? 'font-medium text-fg' : 'font-normal text-muted'}`}>
                <span data-day className="inline-block">
                  {short[d]}
                </span>
              </th>
              {row.map((v, h) => (
                <td
                  key={h}
                  data-cell={`${d}-${h}`}
                  tabIndex={stop.d === d && stopAt === h ? 0 : -1}
                  aria-label={`${long[d]} ${range(h)}: ${t('chart.saved', { count: fmtNumber(v) })}`}
                  onPointerEnter={(e) => show(e, d, h)}
                  onPointerLeave={() => setAt(null)}
                  onFocus={(e) => {
                    show(e, d, h);
                    setStop({ d, h });
                  }}
                  onBlur={() => setAt(null)}
                  onKeyDown={(e) => onKeyDown(e, d, h)}
                  className={cn(
                    'p-0 forced-colors:border forced-colors:border-[CanvasText]',
                    blocks ? 'h-7 rounded-[4px] text-center text-[12px] tabular-nums' : 'h-5 rounded-[3px] lg:h-6 forced-colors:forced-color-adjust-none',
                    blocks && v > 0 && onShade(step(v, max), named(d, h)),
                    at?.d === d && at.h === h && 'outline-2 outline-fg outline-solid',
                  )}
                  style={{ background: v ? tone(step(v, max), named(d, h)) : 'var(--tile)' }}
                >
                  {blocks && v ? fmtNumber(v) : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {finding.kind === 'cell' || finding.kind === 'part' ? (
          <tfoot aria-hidden>
            <tr>
              <td className="p-0" />
              {Array.from({ length: 24 }, (_, h) => (
                <td key={h} className="p-0">
                  <span className={`block h-0.5 rounded-full ${hourOn(h) ? 'bg-fg/50' : ''}`} />
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
      {/* The blocks say their numbers; shades alone need a key. */}
      {blocks ? null : (
        <div className="mt-2 flex items-center justify-end gap-1 text-[12px] text-muted tabular-nums" aria-hidden>
          <span className="mr-1">0</span>
          {[-1, ...used(max)].map((s) => (
            <span key={s} className="h-3 w-4 rounded-[3px] forced-colors:forced-color-adjust-none" style={{ background: s < 0 ? 'var(--tile)' : tone(s, false) }} />
          ))}
          <span className="ml-1">{t('insights.perHourMax', { count: fmtNumber(max) })}</span>
        </div>
      )}
      {at ? (
        <div
          ref={tip}
          className="pointer-events-none absolute z-10 rounded-lg border border-line bg-panel px-3 py-2 whitespace-nowrap shadow-pop"
          style={{ left: Math.max(0, Math.min(at.x - box.tip / 2, box.w - box.tip)), top: at.y - 6, transform: 'translateY(-100%)' }}
        >
          <div className="text-[13px] font-semibold text-fg tabular-nums">{t('chart.saved', { count: fmtNumber(cells[at.d]?.[at.h] ?? 0) })}</div>
          <div className="text-[12px] text-muted">
            {long[at.d]}, {range(at.h)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
