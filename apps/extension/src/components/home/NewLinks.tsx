import { useMemo } from 'react';
import { useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { kindLabel, useShelf } from '@/components/ShelfWidget';
import { cn } from '@/components/ui/primitives';
import { HEADING_LINK, ONE_LINE } from './styles';

/** The latest links to appear in saved posts, from the Shelf. No links, no section. */
export function NewLinks({ limit = 3 }: { limit?: number }) {
  const t = useT();
  const lib = useLibrary();
  const shelf = useShelf(lib.bookmarks, !lib.loading && !lib.partial);
  const latest = useMemo(() => (shelf ? [...shelf.resources].sort((a, b) => b.firstSavedAt - a.firstSavedAt).slice(0, limit) : []), [shelf, limit]);
  if (shelf && !shelf.total) return null;
  return (
    <section aria-labelledby="home-links" data-home-links className="fp-shelf min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-4">
        <h2 id="home-links" className="text-section">
          {t('shelf.widgetTitle')}
        </h2>
        <a href="#/shelf" className={HEADING_LINK}>
          {t('shelf.widgetOpen')}
        </a>
      </div>
      {shelf ? (
        <ul className="mt-1">
          {latest.map((r) => (
            <li key={r.key}>
              <a href={r.url} target="_blank" rel="noreferrer noopener" className="-mx-3 block rounded-xl px-3 py-2 transition-colors duration-150 ease-out hover:bg-tile">
                <span className="line-clamp-2 text-[13px] leading-5 font-medium break-words text-fg">{r.title}</span>
                <span className={cn(ONE_LINE, 'mt-0.5 block text-[12px] leading-4 text-muted')}>
                  {kindLabel(r)} · {r.domain}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-1" aria-busy="true" aria-label={t('shelf.loading')}>
          {Array.from({ length: limit }, (_, i) => (
            <div key={i} className="h-[54px] py-2">
              <div className="skeleton mt-1 h-3 w-3/4 rounded" />
              <div className="skeleton mt-3 h-2.5 w-1/3 rounded" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
