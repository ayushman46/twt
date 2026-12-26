import { format } from 'date-fns';
import { Ellipsis, Library, Search, SearchX, X } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { toast } from 'sonner';
import { fmtNumber } from '@/lib/format';
import { usePaintMark } from '@/lib/perf';
import { filterResources, libraryQuery, RESOURCE_META, RESOURCE_TYPES, shelfToMarkdown, sortResources, typeFromSlug, type Resource, type ResourceType, type ShelfSort } from '@/lib/resources';
import { dropStickyExtra, setStickyExtra } from '@/lib/scroll-room';
import type { Bookmark } from '@/lib/types';
import { withLibraryAddress } from '@/lib/url-state';
import { rich, t, useT } from '@/i18n';
import { useSettings } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { navigate, parseHash, searchLibrary, type Route } from '@/hooks/route';
import { inOverlay, isTypingTarget, useUi } from '@/store/ui';
import { DetailPanel } from '@/components/DetailPanel';
import { typeLabel, useShelf } from '@/components/ShelfWidget';
import { EmptyLibraryActions } from '@/components/shelf/EmptyLibraryActions';
import { KindStrip } from '@/components/shelf/KindStrip';
import type { ShelfActions } from '@/components/shelf/PostsButton';
import { OneOfEach, shelfHref, ShelfSection } from '@/components/shelf/ShelfSection';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Tip } from '@/components/ui/overlays';
import { Button, EmptyState, Input, Kbd, Page, PageHeader, cn } from '@/components/ui/primitives';
import { useReadingPaneDocked } from '@/components/ui/reading-pane';

type Filter = ResourceType | 'all';
type ShelfLayout = 'grid' | 'list';

const SORTS: ShelfSort[] = ['shared', 'recent', 'az'];

/* Small per-viewer conveniences */

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

function downloadText(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const NARROW = '(max-width: 899px)';
const subscribeNarrow = (cb: () => void) => {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches);

/** What gets the focus scrolls clear of the page's own sticky block too (html's scroll padding adds `--sticky-extra`). */
function tellSticky(el: HTMLElement | null) {
  if (!el) return;
  const size = new ResizeObserver(() => setStickyExtra(el, el.offsetHeight));
  size.observe(el);
  return () => {
    size.disconnect();
    dropStickyExtra(el);
  };
}

const filterOf = (section: string | undefined): Filter => typeFromSlug(section) ?? 'all';
const sortLabel = (sort: ShelfSort) => t(`shelf.sort.${sort}`);
const strong = (s: string) => <span className="font-medium text-fg tabular-nums">{s}</span>;

function ShelfSkeleton() {
  const t = useT();
  return (
    <Page>
      <PageHeader title={t('nav.shelf')} />
      <div className="space-y-14 pt-6" aria-busy="true">
        <span role="status" className="sr-only">
          {t('shelf.loading')}
        </span>
        {[0, 1].map((s) => (
          <div key={s} className="grid gap-x-8 gap-y-4 lg:grid-cols-[152px_minmax(0,1fr)]">
            <div className="skeleton h-5 w-24 self-start rounded" />
            <div className="grid gap-x-10 gap-y-7 sm:grid-cols-2">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-[112px]">
                  <div className="skeleton h-4 w-11/12 rounded" />
                  <div className="skeleton mt-2.5 h-4 w-2/3 rounded" />
                  <div className="skeleton mt-4 h-3 w-40 rounded" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Page>
  );
}

export function ShelfView({ route }: { route: Route }) {
  const t = useT();
  const lib = useLibrary();
  const openDetail = useUi((s) => s.openDetail);
  const paneOpen = useUi((s) => !!s.activeId);
  const [{ singleKeyShortcuts: keys }] = useSettings();
  const docked = useReadingPaneDocked();
  const narrow = useNarrow();
  const ready = !lib.loading && !lib.partial;
  const shelf = useShelf(lib.bookmarks, ready);

  const filter = filterOf(route.section);
  const [search, setSearch] = useState(route.q ?? '');
  const [sort, setSortState] = useState<ShelfSort>(() => readPref('twtdash.shelf.sort', SORTS, 'shared'));
  const [layout, setLayoutState] = useState<ShelfLayout>(() => readPref('twtdash.shelf.layout', ['grid', 'list'] as const, 'grid'));
  const [detailIds, setDetailIds] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  // The search lives in the address, as the library's does: a link, Back or a reload sets it, and typing rewrites the entry in place.
  const [opened, setOpened] = useState(route);
  if (opened !== route) {
    setOpened(route);
    setSearch(route.q ?? '');
  }
  const typed = search.trim();
  useEffect(() => {
    // Another page, or another kind, is on its way.
    const at = parseHash(location.hash);
    if (at.page !== 'shelf' || filterOf(at.section) !== filter) return;
    const hash = withLibraryAddress(location.hash, { q: typed, sort: 'saved' });
    if (hash === location.hash) return;
    try {
      history.replaceState(history.state, '', hash);
    } catch {
      /* some browsers limit how often the address may change; the next write catches up */
    }
  }, [typed, filter]);

  const setSort = (s: ShelfSort) => {
    setSortState(s);
    writePref('twtdash.shelf.sort', s);
  };
  const setLayout = (l: ShelfLayout) => {
    setLayoutState(l);
    writePref('twtdash.shelf.layout', l);
  };

  const query = useDeferredValue(typed);
  const sorted = useMemo(() => (shelf ? sortResources(shelf.resources, sort) : []), [shelf, sort]);
  const matches = useMemo(() => (query ? filterResources(sorted, query) : sorted), [sorted, query]);
  const groups = useMemo(() => {
    const m = new Map<ResourceType, Resource[]>();
    for (const r of matches) {
      const g = m.get(r.type);
      if (g) g.push(r);
      else m.set(r.type, [r]);
    }
    return m;
  }, [matches]);

  /** Kinds on this shelf, biggest first ("Other links" last). The order holds still while you search. */
  const kinds = useMemo<ResourceType[]>(() => {
    if (!shelf) return [];
    const weight = (k: ResourceType) => (k === 'other' ? -1 : shelf.counts[k]);
    return RESOURCE_TYPES.filter((k) => shelf.counts[k] > 0 || k === filter).sort((a, b) => weight(b) - weight(a) || RESOURCE_TYPES.indexOf(a) - RESOURCE_TYPES.indexOf(b));
  }, [shelf, filter]);

  const items = filter === 'all' ? matches : (groups.get(filter) ?? []);
  const present = filter === 'all' ? kinds.filter((k) => groups.has(k)) : items.length ? [filter] : [];
  /** Two or more kinds with a single link each: a section apiece would be mostly headings, so they share the last one. */
  const singles = filter === 'all' ? present.filter((k) => groups.get(k)!.length === 1) : [];
  const lone = singles.length > 1 ? singles.map((k) => groups.get(k)![0]!) : [];
  const sections = lone.length ? present.filter((k) => !singles.includes(k)) : present;

  const detailItems = useMemo(() => detailIds.map((id) => lib.byId.get(id)).filter((b): b is Bookmark => !!b), [detailIds, lib.byId]);

  const actions = useMemo<ShelfActions>(
    () => ({
      onOpenPost: (r, id) => {
        setDetailIds(r.postIds);
        openDetail(id ?? r.postIds[0] ?? null);
      },
      onFind: (r) => searchLibrary(libraryQuery(r)),
      onSite: (domain) => {
        setSearch(`site:${domain}`);
        window.scrollTo({ top: 0 });
      },
    }),
    [openDetail],
  );

  // Keyboard: "/" focuses search; Esc closes the post; J/K step through the posts that share the link.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const ui = useUi.getState();
      if (ui.paletteOpen || ui.shortcutsOpen || isTypingTarget(e.target) || inOverlay(e.target)) return;
      if (e.key === 'Escape' && ui.activeId) ui.openDetail(null);
      else if (!keys) return;
      else if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (ui.activeId && (e.key === 'j' || e.key === 'k')) {
        const i = detailItems.findIndex((b) => b.id === ui.activeId);
        const next = detailItems[i + (e.key === 'j' ? 1 : -1)];
        if (next) {
          e.preventDefault();
          ui.openDetail(next.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailItems, keys]);

  const selectFilter = useCallback(
    (f: Filter) => {
      navigate(shelfHref(f, typed));
      window.scrollTo({ top: 0 });
    },
    [typed],
  );
  const clear = () => {
    setSearch('');
    if (filter !== 'all') navigate(shelfHref('all'));
    window.scrollTo({ top: 0 });
  };

  const exportList = (list: readonly Resource[], scope?: string, slug?: string) => {
    if (!list.length) return;
    downloadText(`twtdash-shelf${slug ? '-' + slug : ''}-${format(Date.now(), 'yyyy-MM-dd')}.md`, shelfToMarkdown(list, { scope }));
    toast.success(t('shelf.exported', { count: list.length }), { description: t('shelf.exportedDesc') });
  };

  usePaintMark('route:shelf:painted', !!shelf);

  if (!ready || (!shelf && lib.counts.total > 0)) return <ShelfSkeleton />;

  if (!shelf?.total) {
    // An empty library asks for a sync; a library whose posts link nowhere says so.
    const none = !!lib.counts.total;
    return (
      <Page>
        <PageHeader title={t('nav.shelf')} />
        <EmptyState
          icon={<Library />}
          title={none ? t('shelf.noneTitle') : t('shelf.emptyTitle')}
          action={
            none ? (
              <Button variant="secondary" onClick={() => navigate('#/library/all')}>
                {t('shelf.browse')}
              </Button>
            ) : (
              <EmptyLibraryActions />
            )
          }
        >
          {none ? t('shelf.noneBody') : t('shelf.emptyBody')}
        </EmptyState>
      </Page>
    );
  }

  const filtering = !!query || filter !== 'all';
  /** Nothing of this kind matches the search, but this many other links do. */
  const elsewhere = query && !items.length ? matches.length : 0;
  /** What the exported file is limited to, for its first line. */
  const scopeText = [filter !== 'all' ? typeLabel(filter) : '', query ? `“${query}”` : ''].filter(Boolean).join(' · ');
  /** No room for the search field in the bar: it gets a row of its own under it. */
  const stacked = narrow || (docked && paneOpen);

  const field = (
    <div className={cn('relative', stacked ? 'w-full' : 'w-[260px]')}>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" />
      <Input
        ref={searchRef}
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          if (search) setSearch('');
          else e.currentTarget.blur();
        }}
        placeholder={t('shelf.searchShort')}
        aria-label={t('shelf.searchLabel')}
        aria-keyshortcuts={keys ? '/' : undefined}
        title={t('shelf.searchPlaceholder')}
        spellCheck={false}
        className="h-9 border-transparent bg-tile pr-9 pl-8 hover:bg-tile-hover focus:bg-panel [&::-webkit-search-cancel-button]:hidden"
      />
      <div className="absolute top-1/2 right-1.5 -translate-y-1/2">
        {search ? (
          <button type="button" onClick={() => (setSearch(''), searchRef.current?.focus())} className="grid size-6 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-fg" aria-label={t('library.clearSearch')}>
            <X className="size-3.5" />
          </button>
        ) : keys ? (
          <Kbd>/</Kbd>
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <Page>
        <PageHeader
          title={t('nav.shelf')}
          badge={<span data-count={items.length}>{fmtNumber(items.length)}</span>}
          actions={
            <>
              {stacked ? null : field}
              <Menu>
                <Tip label={t('shelf.view')} side="bottom">
                  <MenuTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-8 text-muted" aria-label={t('shelf.view')}>
                      <Ellipsis />
                    </Button>
                  </MenuTrigger>
                </Tip>
                <MenuContent className="w-60">
                  <MenuLabel>{t('library.sortBy')}</MenuLabel>
                  <MenuRadioGroup value={sort} onValueChange={(v) => setSort(v as ShelfSort)}>
                    {SORTS.map((k) => (
                      <MenuRadioItem key={k} value={k}>
                        {sortLabel(k)}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                  <MenuSeparator />
                  <MenuLabel>{t('shelf.layout')}</MenuLabel>
                  <MenuRadioGroup value={layout} onValueChange={(v) => setLayout(v as ShelfLayout)}>
                    <MenuRadioItem value="grid">{t('shelf.layoutCards')}</MenuRadioItem>
                    <MenuRadioItem value="list">{t('shelf.layoutList')}</MenuRadioItem>
                  </MenuRadioGroup>
                  <MenuSeparator />
                  <MenuLabel>{t('shelf.export')}</MenuLabel>
                  {filtering ? (
                    <MenuItem disabled={!items.length} onSelect={() => exportList(items, scopeText, filter !== 'all' ? RESOURCE_META[filter].slug : undefined)}>
                      {t('shelf.exportView')} <span className="ml-auto pl-4 text-[12px] text-muted tabular-nums">{fmtNumber(items.length)}</span>
                    </MenuItem>
                  ) : null}
                  <MenuItem onSelect={() => exportList(sorted)}>
                    {t('shelf.exportAll')} <span className="ml-auto pl-4 text-[12px] text-muted tabular-nums">{fmtNumber(shelf.total)}</span>
                  </MenuItem>
                  <p className="px-2.5 pt-1 pb-1.5 text-[12px] leading-[18px] text-muted">{t('shelf.exportNote')}</p>
                </MenuContent>
              </Menu>
            </>
          }
        />

        {/* One block that stays put: the search field when the bar has no room for it, then the kinds. */}
        <div ref={tellSticky} className="sticky top-under-bar z-10 bg-bg">
          {stacked ? <div className="pb-1.5">{field}</div> : null}
          <KindStrip active={filter} onPick={() => window.scrollTo({ top: 0 })} kinds={(['all', ...kinds] as Filter[]).map((f) => ({ id: f, label: f === 'all' ? t('shelf.all') : typeLabel(f), count: f === 'all' ? matches.length : (groups.get(f)?.length ?? 0), href: shelfHref(f, typed) }))} />
        </div>

        <div aria-live="polite">
          {query && items.length ? (
            <div className="flex min-h-9 items-center justify-between gap-3 text-[13px] text-muted">
              <span className="min-w-0 truncate">{rich(filter !== 'all' ? t('shelf.matchesIn', { count: items.length, query, type: typeLabel(filter) }) : t('shelf.matches', { count: items.length, query }), { b: strong })}</span>
              <Button size="xs" variant="ghost" className="-mr-2.5" onClick={clear}>
                {t('shelf.clearFilters')}
              </Button>
            </div>
          ) : query ? (
            <span className="sr-only">{t('shelf.nothingTitle')}</span>
          ) : null}
        </div>

        {!items.length ? (
          <EmptyState
            icon={<SearchX />}
            title={t('shelf.nothingTitle')}
            action={
              <>
                {elsewhere ? (
                  <Button variant="secondary" onClick={() => selectFilter('all')}>
                    {t('shelf.showMatches', { count: elsewhere })}
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={clear}>
                    {t('shelf.clearFilters')}
                  </Button>
                )}
                {query ? (
                  <Button variant="ghost" className="max-w-full" onClick={() => searchLibrary(query)}>
                    <Search /> <span className="min-w-0 truncate">{t('shelf.searchLibrary', { query })}</span>
                  </Button>
                ) : null}
              </>
            }
          >
            {elsewhere ? t('shelf.nothingQuery') : query ? t('shelf.nothingWords') : t('shelf.nothingKind')}
          </EmptyState>
        ) : (
          <div className="@container pt-4" style={{ '--shelf-top': `calc(var(--spacing-under-bar) + ${stacked ? 90 : 48}px)` } as CSSProperties}>
            <div className="space-y-14">
              {sections.map((k) => (
                <ShelfSection key={k} type={k} items={groups.get(k)!} compact={layout === 'list'} whole={filter !== 'all'} onAll={() => selectFilter(k)} actions={actions} />
              ))}
              {lone.length ? <OneOfEach items={lone} query={typed} actions={actions} /> : null}
            </div>
          </div>
        )}
      </Page>

      <DetailPanel items={detailItems} onSearch={searchLibrary} />
    </>
  );
}
