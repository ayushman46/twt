import { ChartColumn, Table2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { t, useT } from '@/i18n';
import { Segmented } from '@/components/ui/segmented';
import { cn } from '@/components/ui/primitives';

/**
 * One question answered: the answer as the heading, the evidence under it. With `table`, a switch shows
 * the same numbers as a table.
 */
export function Section({ id, title, note, table, children, className }: { id: string; title: ReactNode; note?: ReactNode; table?: ReactNode; children?: ReactNode; className?: string }) {
  useT();
  const heading = useId();
  const [asTable, setAsTable] = useState(false);
  return (
    <section data-insight={id} aria-labelledby={heading} className={cn('min-w-0', className)}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 max-w-[640px]">
          <h2 id={heading} className="text-title text-balance text-fg">
            {title}
          </h2>
          {note ? <p className="mt-1 text-[13px] leading-5 text-muted">{note}</p> : null}
        </div>
        {table ? (
          <Segmented
            iconOnly
            label={t('insights.showAs')}
            value={asTable ? 'table' : 'chart'}
            onChange={(v) => setAsTable(v === 'table')}
            options={[
              { value: 'chart', label: t('insights.chart'), icon: <ChartColumn /> },
              { value: 'table', label: t('insights.table'), icon: <Table2 /> },
            ]}
          />
        ) : null}
      </div>
      {asTable && table ? <div className="mt-5">{table}</div> : children ? <div className="mt-5">{children}</div> : null}
    </section>
  );
}

const CELL = 'py-2 pr-4 last:pr-0';

/** A plain table: first column names, the rest numbers. */
export function DataTable({ head, rows, caption }: { head: string[]; rows: Array<{ key: string; cells: ReactNode[] }>; caption: string }) {
  return (
    // Scrolls inside itself when long or narrow, so it has to be reachable by keyboard.
    <div tabIndex={0} role="region" aria-label={caption} className="max-h-[320px] max-w-[640px] overflow-auto">
      <table className="w-full text-[13px]">
        <thead className="sticky top-0 bg-bg text-left text-[12px] text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={cn(CELL, 'border-b border-line font-medium', i > 0 && 'text-right')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.key}>
              {r.cells.map((c, i) =>
                i ? (
                  <td key={i} className={cn(CELL, 'text-right text-fg tabular-nums')}>
                    {c}
                  </td>
                ) : (
                  <th key={i} scope="row" className={cn(CELL, 'text-left font-normal text-fg-2')}>
                    {c}
                  </th>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
