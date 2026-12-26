import { useState, type ReactNode } from 'react';
import { t, useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { cn } from '@/components/ui/primitives';

export interface RankedRow {
  key: string;
  icon?: ReactNode;
  name: string;
  count: number;
  /** Where the row leads. Without it the row is only read. */
  href?: string;
  /** The row the headline is about. */
  lead?: boolean;
}

const SHOWN = 6;

/** Names, thin bars from one baseline, numbers. The bar carries the rank, the number the value. */
export function RankedList({ rows, max, total = rows.length }: { rows: RankedRow[]; max?: number; /** How many there are, when `rows` is only the top of them. */ total?: number }) {
  useT();
  const [all, setAll] = useState(false);
  const top = max ?? Math.max(1, ...rows.map((r) => r.count));
  return (
    <>
      <ol className="-mx-2">
        {(all ? rows : rows.slice(0, SHOWN)).map((r) => {
          const inner = (
            <>
              <span className="flex min-w-0 items-center gap-2 text-[13px] leading-5 text-fg-2 group-hover:text-fg">
                {r.icon}
                <span className="truncate" title={r.name}>
                  {r.name}
                </span>
              </span>
              <span aria-hidden className="h-1.5">
                <span
                  className={cn('block h-full rounded-r-[3px] transition-colors duration-150 forced-colors:bg-[CanvasText]', r.lead ? 'bg-accent' : 'bg-fg/25 group-hover:bg-fg/45')}
                  style={{ width: `max(2px, ${(r.count / top) * 100}%)` }}
                />
              </span>
              <span className="text-right text-[13px] text-fg tabular-nums">{fmtNumber(r.count)}</span>
            </>
          );
          const cls = 'group grid min-h-9 grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_2.75rem] items-center gap-3 rounded-lg px-2';
          return (
            <li key={r.key}>
              {r.href ? (
                <a href={r.href} className={cn(cls, 'transition-colors duration-150 hover:bg-tile')}>
                  {inner}
                </a>
              ) : (
                <div className={cls}>{inner}</div>
              )}
            </li>
          );
        })}
      </ol>
      {rows.length > SHOWN ? (
        <button type="button" aria-expanded={all} onClick={() => setAll((x) => !x)} className="mt-1 rounded text-[13px] font-medium text-muted hover:text-fg hover:underline max-sm:py-2">
          {all ? t('card.showLess') : total > rows.length ? t('insights.showTop', { count: rows.length, total }) : t('insights.showAll', { count: rows.length })}
        </button>
      ) : null}
    </>
  );
}
