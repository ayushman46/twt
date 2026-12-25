import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { getLocale, useLocale, useT } from '@/i18n';
import { fmtDate, fmtHour, fmtNumber } from '@/lib/format';
import { PARTS, type When } from './analyze';

/** Monday-first weekday names in the active language (2024-01-01 was a Monday). */
export const weekdays = (weekday: 'short' | 'long') => Array.from({ length: 7 }, (_, i) => fmtDate(new Date(2024, 0, 1 + i), { weekday }));

const STEPS = [22, 42, 62, 81, 100];
/** Which steps a grid with this maximum can show: with at most 2 in a cell there are two shades, not five. */
const used = (max: number) => (max >= 5 ? STEPS : Array.from({ length: max }, (_, i) => step(i + 1, max)));
const step = (v: number, max: number) => STEPS[Math.min(4, Math.ceil((v / max) * 5) - 1)]!;
/** One hue, light to dark. Zero is the sheet's own tile tone, not the first step. */
const shade = (v: number, max: number) => (v ? `color-mix(in oklab, var(--accent) ${step(v, max)}%, var(--tile))` : 'var(--tile)');

/** "12am", "6pm": four fit over a phone's 24 columns in every language. */
function tick(h: number): string {
  return getLocale() === 'en' ? `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}` : fmtHour(h);
}

/** Saves by weekday and hour. One Tab stop; the arrow keys walk the cells and each shows its count. */
export function WeekGrid({ when }: { when: When }) {
  const t = useT();
  const locale = useLocale();
  const short = useMemo(() => weekdays('short'), [locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const long = useMemo(() => weekdays('long'), [locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const { hours, finding } = when;
  const max = Math.max(1, ...hours.flat());

  const table = useRef<HTMLTableElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ d: number; h: number; x: number; y: number } | null>(null);
  const [stop, setStop] = useState({ d: 0, h: 9 });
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
    const to = { ArrowLeft: [d, h - 1], ArrowRight: [d, h + 1], ArrowUp: [d - 1, h], ArrowDown: [d + 1, h], Home: [d, 0], End: [d, 23] }[e.key];
    if (!to) return;
    e.preventDefault();
    const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
    table.current?.querySelector<HTMLElement>(`[data-cell="${clamp(to[0]!, 6)}-${clamp(to[1]!, 23)}"]`)?.focus();
  };
  const range = (h: number) => `${fmtHour(h)}–${fmtHour((h + 1) % 24)}`;

  /** The cells the headline talks about get a quiet mark on their day or hours. */
  const dayOn = (d: number) => (finding.kind === 'cell' || finding.kind === 'day') && finding.day === d;
  const hourOn = (h: number) => (finding.kind === 'cell' || finding.kind === 'part') && PARTS[finding.part].includes(h);

  return (
    <div className="relative">
      <table ref={table} role="grid" aria-label={t('insights.heatmapAria')} className="w-full table-fixed border-separate border-spacing-[2px]">
        <colgroup>
          <col className="w-9 lg:w-11" />
        </colgroup>
        <thead>
          <tr>
            <td />
            {Array.from({ length: 24 }, (_, h) => (
              <th key={h} scope="col" className="h-5 overflow-visible p-0 text-left align-top text-[11px] font-normal whitespace-nowrap text-muted">
                {h % 6 === 0 ? <span className="inline-block w-0">{tick(h)}</span> : <span className="sr-only">{fmtHour(h)}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hours.map((row, d) => (
            <tr key={d}>
              <th scope="row" className={`p-0 text-left text-[11px] whitespace-nowrap ${dayOn(d) ? 'font-medium text-fg' : 'font-normal text-muted'}`}>
                {short[d]}
              </th>
              {row.map((v, h) => (
                <td
                  key={h}
                  data-cell={`${d}-${h}`}
                  tabIndex={stop.d === d && stop.h === h ? 0 : -1}
                  aria-label={`${long[d]} ${range(h)}: ${t('chart.saved', { count: fmtNumber(v) })}`}
                  onPointerEnter={(e) => show(e, d, h)}
                  onPointerLeave={() => setAt(null)}
                  onFocus={(e) => {
                    show(e, d, h);
                    setStop({ d, h });
                  }}
                  onBlur={() => setAt(null)}
                  onKeyDown={(e) => onKeyDown(e, d, h)}
                  className={`h-5 rounded-[3px] p-0 lg:h-6 forced-colors:border forced-colors:border-[CanvasText] forced-colors:forced-color-adjust-none ${at?.d === d && at.h === h ? 'outline-2 outline-fg outline-solid' : ''}`}
                  style={{ background: shade(v, max) }}
                />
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
      <div className="mt-2 flex items-center justify-end gap-1 text-[12px] text-muted tabular-nums" aria-hidden>
        <span className="mr-1">0</span>
        {[0, ...used(max)].map((s) => (
          <span key={s} className="h-3 w-4 rounded-[3px] forced-colors:forced-color-adjust-none" style={{ background: s ? `color-mix(in oklab, var(--accent) ${s}%, var(--tile))` : 'var(--tile)' }} />
        ))}
        <span className="ml-1">{t('insights.perHourMax', { count: fmtNumber(max) })}</span>
      </div>
      {at ? (
        <div
          ref={tip}
          className="pointer-events-none absolute z-10 rounded-lg border border-line bg-panel px-3 py-2 whitespace-nowrap shadow-pop"
          style={{ left: Math.max(0, Math.min(at.x - box.tip / 2, box.w - box.tip)), top: at.y - 6, transform: 'translateY(-100%)' }}
        >
          <div className="text-[13px] font-semibold text-fg tabular-nums">{t('chart.saved', { count: fmtNumber(hours[at.d]![at.h]!) })}</div>
          <div className="text-[12px] text-muted">
            {long[at.d]}, {range(at.h)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
