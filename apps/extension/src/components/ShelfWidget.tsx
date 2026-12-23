/**
 * Shelf building blocks shared by the Shelf screen and the Home widget:
 * type glyphs, the non-blocking `useShelf` hook and "New on your shelf".
 */
import { ArrowRight, BookOpen, Briefcase, Database, FileText, FolderGit2, GraduationCap, Link2, MonitorPlay, Newspaper, Podcast, ScrollText, Wrench, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fmtNumber, fmtShortDate } from '@/lib/format';
import { perfStat } from '@/lib/perf';
import { peekShelf, prepareShelf, RESOURCE_META, RESOURCE_TYPES, type Resource, type ResourceType, type Shelf } from '@/lib/resources';
import type { Bookmark } from '@/lib/types';
import { t, tMaybe, useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { navigate } from '@/hooks/route';
import { Button } from './ui/primitives';

export const TYPE_ICON: Record<ResourceType, LucideIcon> = {
  repo: FolderGit2,
  paper: ScrollText,
  video: MonitorPlay,
  article: Newspaper,
  tool: Wrench,
  book: BookOpen,
  course: GraduationCap,
  podcast: Podcast,
  docs: FileText,
  dataset: Database,
  job: Briefcase,
  other: Link2,
};

/* Labels in the UI language (English lives in lib/resources too, for search and export). */

/** "Videos" */
export const typeLabel = (type: ResourceType) => t(`shelf.type.${type}`);
/** "Video" */
export const typeOne = (type: ResourceType) => t(`shelf.one.${type}`);
/** The card's kind ("Code", "Model", "Playlist"…): its subtype's own label, else the type's. */
export function kindLabel(r: Pick<Resource, 'type' | 'subtype' | 'kind'>): string {
  return tMaybe(`shelf.kind.${r.subtype}`) ?? (r.kind === RESOURCE_META[r.type].one ? typeOne(r.type) : r.kind);
}

/**
 * The shelf for the current library. Built off the critical path in small
 * slices; while a rebuild is in flight the previous shelf stays on screen.
 * Returns null until the first build finishes (or while `ready` is false).
 */
export function useShelf(bookmarks: readonly Bookmark[], ready: boolean): Shelf | null {
  const [shelf, setShelf] = useState<Shelf | null>(() => (ready ? peekShelf(bookmarks) : null));
  useEffect(() => {
    if (!ready) return;
    const cached = peekShelf(bookmarks);
    if (cached) {
      setShelf(cached);
      return;
    }
    const ctrl = new AbortController();
    prepareShelf(bookmarks, { signal: ctrl.signal })
      .then((s) => {
        if (ctrl.signal.aborted) return;
        perfStat('shelf:extract', s.ms);
        setShelf(s);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [bookmarks, ready]);
  return ready ? shelf : null;
}

/** "New on your shelf": the latest resources to appear in saved posts (Home). */
export function ShelfWidget({ limit = 5, className }: { limit?: number; className?: string }) {
  useT();
  const lib = useLibrary();
  const shelf = useShelf(lib.bookmarks, !lib.loading && !lib.partial);

  const latest = useMemo(() => (shelf ? [...shelf.resources].sort((a, b) => b.firstSavedAt - a.firstSavedAt).slice(0, limit) : []), [shelf, limit]);
  const topTypes = useMemo(
    () =>
      shelf
        ? RESOURCE_TYPES.filter((t) => t !== 'other' && shelf.counts[t] > 0)
            .sort((a, b) => shelf.counts[b] - shelf.counts[a] || RESOURCE_TYPES.indexOf(a) - RESOURCE_TYPES.indexOf(b))
            .slice(0, 4)
        : [],
    [shelf],
  );

  if (shelf && !shelf.total) return null;

  return (
    <section className={className} aria-labelledby="shelf-widget-title">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="shelf-widget-title" className="text-section">
            {t('shelf.widgetTitle')}
          </h2>
          <p className="mt-0.5 text-[13px] text-muted">{t('shelf.widgetSub')}</p>
        </div>
        <Button size="sm" variant="ghost" className="-mr-3" onClick={() => navigate('#/shelf')}>
          {t('shelf.widgetOpen')} <ArrowRight />
        </Button>
      </div>
      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        {!shelf ? (
          <div className="divide-y divide-line" aria-busy="true" aria-label={t('shelf.loading')}>
            {Array.from({ length: limit }, (_, i) => (
              <div key={i} className="px-4 py-3">
                <div className="skeleton h-3 w-3/4 rounded" />
                <div className="skeleton mt-2 h-2.5 w-1/3 rounded" />
              </div>
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {latest.map((r) => (
              <li key={r.key}>
                <a
                  href={r.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-hover focus-visible:-outline-offset-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium text-fg">{r.title}</div>
                    <div className="mt-0.5 truncate text-[12px] text-muted">
                      {kindLabel(r)} · {r.domain}
                    </div>
                  </div>
                  <span className="shrink-0 text-[12px] text-muted tabular-nums">{fmtShortDate(r.firstSavedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        {shelf && topTypes.length ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-3 py-2.5">
            {topTypes.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => navigate(`#/shelf/${RESOURCE_META[type].slug}`)}
                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-panel-2 px-2.5 text-[12px] text-fg-2 transition-colors hover:bg-panel-3 hover:text-fg"
              >
                {typeLabel(type)}
                <span className="text-muted tabular-nums">{fmtNumber(shelf.counts[type])}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
