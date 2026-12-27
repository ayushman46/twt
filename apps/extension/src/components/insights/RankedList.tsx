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

/** Names on their bars, and numbers. The bar is the row itself, so the eye reads names and lengths in one go. */
export function RankedList({ rows, max, total = rows.length }: { rows: RankedRow[]; max?: number; /** How many there are, when `rows` is only the top of them. */ total?: number }) {
  useT();
  const [all, setAll] = useState(false);
  const top = max ?? Math.max(1, ...rows.map((r) => r.count));
  /** The numbers have a column of their own, past the end of the longest bar. */
  const digits = Math.max(1, ...rows.map((r) => fmtNumber(r.count).length));
  return (
    <>
      <ol>
        {(all ? rows : rows.slice(0, SHOWN)).map((r) => {
          const inner = (
            <>
              <span
                aria-hidden
                className={cn('absolute inset-y-0.5 left-0 rounded-md text-[13px] transition-colors duration-150 forced-colors:border forced-colors:border-[CanvasText]', r.lead ? 'bg-accent/20' : 'bg-fg/[0.07] group-hover:bg-fg/[0.11]')}
                style={{ width: `max(4px, calc((100% - ${digits}ch - 20px) * ${r.count / top}))` }}
              />
              <span className={cn('relative flex min-w-0 flex-1 items-center gap-2.5 text-[14px] leading-5', r.lead ? 'font-medium text-fg' : 'text-fg-2 group-hover:text-fg')}>
                {r.icon}
                <span className="truncate" title={r.name}>
                  {r.name}
                </span>
              </span>
              <span className={cn('relative text-[13px] tabular-nums', r.lead ? 'font-medium text-fg' : 'text-fg-2')}>{fmtNumber(r.count)}</span>
            </>
          );
          const cls = 'group relative flex min-h-10 items-center gap-4 rounded-md px-2.5';
          return (
            <li key={r.key}>
              {r.href ? (
                <a href={r.href} className={cn(cls, 'pointer-coarse:min-h-11')}>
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
        <button type="button" aria-expanded={all} onClick={() => setAll((x) => !x)} className="mt-2 rounded text-[13px] font-medium text-muted hover:text-fg hover:underline max-sm:py-2">
          {all ? t('card.showLess') : total > rows.length ? t('insights.showTop', { count: rows.length, total }) : t('insights.showAll', { count: rows.length })}
        </button>
      ) : null}
    </>
  );
}
