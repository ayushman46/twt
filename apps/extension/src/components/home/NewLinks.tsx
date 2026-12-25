import { useMemo } from 'react';
import { useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { kindLabel, useShelf } from '@/components/ShelfWidget';
import { cn } from '@/components/ui/primitives';
import { TEXT_LINK } from './styles';

/** The latest links to appear in saved posts, from the Shelf. No links, no section. */
export function NewLinks({ limit = 6, className }: { limit?: number; className?: string }) {
  const t = useT();
  const lib = useLibrary();
  const shelf = useShelf(lib.bookmarks, !lib.loading && !lib.partial);
  const latest = useMemo(() => (shelf ? [...shelf.resources].sort((a, b) => b.firstSavedAt - a.firstSavedAt).slice(0, limit) : []), [shelf, limit]);
  if (shelf && !shelf.total) return null;
  return (
    <section aria-labelledby="home-links" data-home-links className={cn('min-w-0', className)}>
      <h2 id="home-links" className="text-section">
        {t('shelf.widgetTitle')}
      </h2>
      {shelf ? (
        <>
          <ul className="-mx-3 mt-2">
            {latest.map((r) => (
              <li key={r.key}>
                <a href={r.url} target="_blank" rel="noreferrer noopener" className="block rounded-xl px-3 py-2.5 transition-colors duration-150 ease-out hover:bg-tile">
                  <span className="line-clamp-2 text-[13px] leading-5 font-medium break-words text-fg">{r.title}</span>
                  <span className="mt-0.5 block truncate text-[12px] leading-4 text-muted">
                    {kindLabel(r)} · {r.domain}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <a href="#/shelf" className={cn(TEXT_LINK, 'mt-3 inline-block text-[13px]')}>
            {t('shelf.widgetOpen')}
          </a>
        </>
      ) : (
        <div className="mt-4 space-y-5" aria-busy="true" aria-label={t('shelf.loading')}>
          {Array.from({ length: limit }, (_, i) => (
            <div key={i}>
              <div className="skeleton h-3 w-3/4 rounded" />
              <div className="skeleton mt-2 h-2.5 w-1/3 rounded" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
