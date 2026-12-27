import { format } from 'date-fns';
import { Ellipsis, Library, ListChecks, Quote, Search, SearchX, X } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { toast } from 'sonner';
import { download, writeClipboard } from '@/lib/export';
import { fmtNumber } from '@/lib/format';
import { usePaintMark } from '@/lib/perf';
import { filterResources, libraryQuery, RESOURCE_META, RESOURCE_TYPES, shelfToMarkdown, sortResources, typeFromSlug, type Resource, type ResourceType, type ShelfSort } from '@/lib/resources';
import { dropStickyExtra, setStickyExtra } from '@/lib/scroll-room';
import { CITE, paperOf, type CiteFormat, type Papers } from '@/lib/shelf-cite';
import { readLinks } from '@/lib/shelf-read';
import type { Bookmark } from '@/lib/types';
import { rich, t, useT } from '@/i18n';
import { useSettings } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { navigate, parseHash, searchLibrary, type Route } from '@/hooks/route';
import { announce, inOverlay, isTypingTarget, rangeIds, useUi } from '@/store/ui';
import { DetailPanel } from '@/components/DetailPanel';
import { typeLabel, useShelf } from '@/components/ShelfWidget';
import { CiteDialog } from '@/components/shelf/CiteDialog';
import { onCiteRequest } from '@/components/shelf/cite-request';
import { EmptyPreview } from '@/components/EmptyPreview';
import { EmptyLibraryActions } from '@/components/shelf/EmptyLibraryActions';
import { KindStrip } from '@/components/shelf/KindStrip';
import { LinkBar } from '@/components/shelf/LinkBar';
import type { ShelfActions } from '@/components/shelf/PostsButton';
import { OneOfEach, peekOf, shelfHref, ShelfSection, showFrom, type Picking, type ShowRead } from '@/components/shelf/ShelfSection';
import { useReadLinks } from '@/components/shelf/use-read';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Tip } from '@/components/ui/overlays';
import { Button, EmptyState, Input, Kbd, Page, PageHeader, cn } from '@/components/ui/primitives';
import { useReadingPaneDocked } from '@/components/ui/reading-pane';
import { Segmented } from '@/components/ui/segmented';

type Filter = ResourceType | 'all';
type ShelfLayout = 'grid' | 'list';

const SORTS: ShelfSort[] = ['people', 'recent', 'az'];
const SHOWN: ShowRead[] = ['all', 'unread', 'read'];
const NONE: ReadonlySet<string> = new Set();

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

/** What has the focus in a link's place on the page: its title, or its box while links are being picked. */
function focusLink(key: string) {
  const slot = document.querySelector(`main [data-link="${CSS.escape(key)}"]`);
  (slot?.querySelector<HTMLElement>(':scope > [role="checkbox"]') ?? slot?.querySelector<HTMLElement>('h3 a'))?.focus();
}

/** The first link that is wholly below the bars. */
function firstLinkInView(order: readonly string[]): string | undefined {
  const top = document.querySelector('main .top-under-bar.sticky')?.getBoundingClientRect().bottom ?? 0;
  const seen = [...document.querySelectorAll<HTMLElement>('main [data-link]')].find((el) => el.getBoundingClientRect().top >= top);
  return seen?.dataset.link ?? order[0];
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
  const links = useShelf(lib.bookmarks, ready);
  const marks = useReadLinks();
  const read = marks ?? NONE;
  const shelf = marks && links;

  const filter = filterOf(route.section);
  const [search, setSearch] = useState(route.q ?? '');
  const [show, setShow] = useState<ShowRead>(() => showFrom(location.hash));
  const [sort, setSortState] = useState<ShelfSort>(() => readPref('twtdash.shelf.sort', SORTS, 'people'));
  const [layout, setLayoutState] = useState<ShelfLayout>(() => readPref('twtdash.shelf.layout', ['grid', 'list'] as const, 'grid'));
  const [detailIds, setDetailIds] = useState<string[]>([]);
  const [citeFormat, setCiteFormat] = useState<CiteFormat>(() => readPref('twtdash.shelf.cite', ['bibtex', 'ris'] as const, 'bibtex'));
  /** The links the citation window is about; null while it is closed. */
  const [citing, setCiting] = useState<readonly Resource[] | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // The search lives in the address, as the library's does: a link, Back or a reload sets it, and typing rewrites the entry in place.
  const [opened, setOpened] = useState(route);
  if (opened !== route) {
    setOpened(route);
    setSearch(route.q ?? '');
    setShow(showFrom(location.hash));
  }
  const typed = search.trim();
  useEffect(() => {
    // Another page, or another kind, is on its way.
    const at = parseHash(location.hash);
    if (at.page !== 'shelf' || filterOf(at.section) !== filter) return;
    const hash = shelfHref(filter, typed, show);
    if (hash === location.hash) return;
    try {
      history.replaceState(history.state, '', hash);
    } catch {
      /* some browsers limit how often the address may change; the next write catches up */
    }
  }, [typed, filter, show]);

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
  const listed = useMemo(() => (show === 'all' ? sorted : sorted.filter((r) => read.has(r.key) === (show === 'read'))), [sorted, show, read]);
  const matches = useMemo(() => (query ? filterResources(listed, query) : listed), [listed, query]);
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

  /** The links on the page, in reading order. */
  const order = useMemo(() => {
    const list = filter !== 'all' ? items : [...sections.flatMap((k) => groups.get(k)!.slice(0, peekOf(k, layout === 'list'))), ...lone];
    return list.map((r) => r.key);
  }, [groups, filter, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(NONE);
  /** Where a range starts, and what was picked before it. */
  const range = useRef<{ from: string | null; base: ReadonlySet<string> }>({ from: null, base: NONE });
  const inView = useMemo(() => new Set(items.map((r) => r.key)), [items]);
  // What is not listed any more is not picked either: the bar acts on links with a visible tick only.
  if ([...picked].some((k) => !inView.has(k))) setPicked(new Set([...picked].filter((k) => inView.has(k))));
  const chosen = useMemo(() => items.filter((r) => picked.has(r.key)), [items, picked]);

  const live = useRef({ order, items, picked, chosen, selecting, read, show, byKey: shelf?.byKey });
  live.current = { order, items, picked, chosen, selecting, read, show, byKey: shelf?.byKey };

  const pick = useCallback((next: ReadonlySet<string>) => {
    if (next.size !== live.current.picked.size) announce(t('shelf.selected', { count: next.size }), 250);
    setPicked(next);
  }, []);
  const toggle = useCallback(
    (key: string, extend: boolean) => {
      const { picked, order } = live.current;
      if (extend) {
        range.current.from ??= key;
        return pick(new Set([...range.current.base, ...rangeIds(order, range.current.from, key)]));
      }
      const next = new Set(picked);
      if (!next.delete(key)) next.add(key);
      range.current = { from: key, base: next };
      pick(next);
    },
    [pick],
  );
  const setPicking = useCallback((on: boolean) => {
    setSelecting(on);
    setPicked(NONE);
    range.current = { from: null, base: NONE };
    announce(t(on ? 'shelf.selectOn' : 'library.selectOff'));
  }, []);
  const picking = useMemo<Picking>(() => ({ on: selecting, keys: picked, toggle }), [selecting, picked, toggle]);

  // "Cite" in the command palette: the links that are picked, or else picking them.
  const loaded = !!shelf;
  useEffect(() => {
    if (!loaded) return;
    return onCiteRequest(() => {
      const { chosen, selecting, items } = live.current;
      if (chosen.length) return setCiting(chosen);
      if (!items.length) navigate(shelfHref('all'));
      if (!selecting) setPicking(true);
    });
  }, [loaded, setPicking]);

  /** Where the keyboard goes on, should the link it was on leave the page or change into a box. */
  const next = useRef<{ key: string; at: number; /** From wherever it is in the list, too. */ back?: boolean } | null>(null);
  const goOn = useCallback((keys: readonly string[]) => {
    const { order } = live.current;
    const on = document.activeElement?.closest<HTMLElement>('main [data-link]')?.dataset.link;
    if (!on) return;
    const at = order.indexOf(on);
    const gone = new Set(keys);
    const to = gone.has(on) ? (order.slice(at + 1).find((k) => !gone.has(k)) ?? order.slice(0, at).reverse().find((k) => !gone.has(k))) : on;
    if (to) next.current = { key: to, at: Date.now() };
  }, []);
  useEffect(() => {
    const to = next.current;
    if (!to || Date.now() - to.at > 2000) return;
    const a = document.activeElement;
    if (a && a !== document.body && !a.closest(to.back ? 'main [data-link], [data-sonner-toast]' : '[inert]')) return;
    next.current = null;
    focusLink(to.key);
  }, [order, selecting]);

  /** Marks links by hand. All read already: takes the marks off. */
  const markRead = useCallback(
    (keys: readonly string[]) => {
      const { read, show } = live.current;
      const value = !keys.every((k) => read.has(k));
      // In a list of read or unread links they are about to leave.
      const gone = show !== 'all';
      if (gone) goOn(keys);
      void readLinks(keys, value, {
        gone,
        onUndone: (back) => {
          if (back[0]) next.current = { key: back[0], at: Date.now(), back: true };
        },
      });
    },
    [goOn],
  );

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
      read,
      onRead: (r) => markRead([r.key]),
    }),
    [openDetail, read, markRead],
  );

  // Keyboard, as for posts: J and K go from link to link, R marks read, X selects, Ctrl+A selects all, Esc ends that.
  // With a post open and no link in focus, J and K step through the posts that share the link; Esc closes the post.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey) return;
      const ui = useUi.getState();
      if (ui.paletteOpen || ui.shortcutsOpen || isTypingTarget(e.target) || inOverlay(e.target)) return;
      const { order, items, picked, selecting } = live.current;
      const on = (e.target instanceof Element && e.target.closest<HTMLElement>('main [data-link]')?.dataset.link) || null;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (e.metaKey || e.ctrlKey) {
        if (key !== 'a' || e.shiftKey || !items.length || (ui.activeId && !on)) return;
        e.preventDefault();
        goOn([]);
        setSelecting(true);
        range.current = { from: null, base: NONE };
        pick(new Set(items.map((r) => r.key)));
        return;
      }
      if (key === 'Escape') {
        if (ui.activeId) ui.openDetail(null);
        else if (selecting && !e.repeat) {
          goOn([]);
          setPicking(false);
        }
        return;
      }
      if (!keys) return;
      if ((key === 'j' || key === 'k') && (on || !ui.activeId)) {
        const at = on ? order.indexOf(on) : -1;
        const to = at < 0 ? firstLinkInView(order) : order[at + (key === 'j' ? 1 : -1)];
        if (!to) return;
        e.preventDefault();
        if (e.shiftKey && on) {
          if (!selecting) setPicking(true);
          range.current.from ??= on;
          pick(new Set([...range.current.base, ...rangeIds(order, range.current.from, to)]));
          next.current = { key: to, at: Date.now() };
        }
        focusLink(to);
      } else if (key === 'r' && (on || (picked.size && !ui.activeId))) {
        e.preventDefault();
        if (!e.repeat) markRead(picked.size ? [...picked] : [on!]);
      } else if (key === 'x' && (on || !ui.activeId)) {
        e.preventDefault();
        if (e.repeat) return;
        goOn([]);
        if (!on) setPicking(!selecting);
        else {
          if (!selecting) setPicking(true);
          toggle(on, e.shiftKey);
        }
      } else if (key === 'o' && on) {
        const url = live.current.byKey?.get(on)?.url;
        e.preventDefault();
        if (url && !e.repeat) window.open(url, '_blank', 'noopener');
      }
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
    // On the document: after the app's own keys (G then R is a place to go), before those of an open post.
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [detailItems, keys, goOn, markRead, pick, setPicking, toggle]);

  const selectFilter = useCallback(
    (f: Filter) => {
      navigate(shelfHref(f, typed, show));
      window.scrollTo({ top: 0 });
    },
    [typed, show],
  );
  const clear = () => {
    setSearch('');
    setShow('all');
    if (filter !== 'all') navigate(shelfHref('all'));
    window.scrollTo({ top: 0 });
  };

  const exportList = (list: readonly Resource[], scope?: string, slug?: string) => {
    if (!list.length) return;
    download(`twtdash-shelf${slug ? '-' + slug : ''}-${format(Date.now(), 'yyyy-MM-dd')}.md`, shelfToMarkdown(list, { scope }), 'text/markdown;charset=utf-8');
    toast.success(t('shelf.exported', { count: list.length }), { description: t('shelf.exportedDesc') });
  };

  const cite = async (list: readonly Resource[], papers: Papers, how: 'copy' | 'save') => {
    const { name, ext, mime, build } = CITE[citeFormat];
    const said = { count: list.length, format: name };
    const yes = list.filter((r) => paperOf(r, papers)).length;
    const description = !yes ? t('shelf.citeCheck') : yes === list.length ? t('shelf.citeCheckAll') : t('shelf.citeCheckSome', { yes, no: list.length - yes });
    const text = build(list, papers);
    if (how === 'save') {
      download(`twtdash-citations-${format(Date.now(), 'yyyy-MM-dd')}.${ext}`, text, mime);
      toast.success(t('shelf.citeSaved', said), { description });
    } else if (await writeClipboard(text)) toast.success(t('shelf.citeCopied', said), { description });
    else return void toast.error(t('export.copyFailed'), { description: t('shelf.citeCopyFailed') });
    setCiting(null);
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
          icon={none ? <Library /> : undefined}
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
        {none ? null : <EmptyPreview screen="shelf" />}
      </Page>
    );
  }

  const filtering = !!query || filter !== 'all' || show !== 'all';
  /** Nothing of this kind matches the search, but this many other links do. */
  const elsewhere = query && !items.length ? matches.length : 0;
  /** What the exported file is limited to, for its first line. */
  const scopeText = [filter !== 'all' ? typeLabel(filter) : '', show !== 'all' ? t(`shelf.show.${show}`) : '', query ? `“${query}”` : ''].filter(Boolean).join(' · ');
  /** No room for the search field in the bar: it gets a row of its own under it. */
  const stacked = narrow || (docked && paneOpen);

  /** The marks alone leave nothing to list. */
  const byMarks = show !== 'all' && !query && !items.length;

  const readFilter = <Segmented<ShowRead> size={stacked ? 'md' : 'sm'} label={t('shelf.show.label')} value={show} onChange={setShow} options={SHOWN.map((v) => ({ value: v, label: t(`shelf.show.${v}`) }))} />;

  const field = (
    <div className={cn('relative', stacked ? 'min-w-0 flex-1' : 'w-[260px]', stacked && search && 'max-[479px]:basis-full')}>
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
        className="h-9 border-transparent bg-tile pr-9 pl-8 text-ellipsis max-sm:placeholder-shown:pr-1 hover:bg-tile-hover focus:bg-panel [&::-webkit-search-cancel-button]:hidden"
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
              <Tip label={selecting ? t('library.doneSelecting') : t('shelf.selectWhy')} shortcut={keys ? 'X' : undefined} side="bottom">
                <Button size="sm" variant={selecting ? 'soft' : 'ghost'} className={cn('px-2.5', !selecting && 'text-muted')} aria-pressed={selecting} aria-keyshortcuts={keys ? 'X' : undefined} aria-label={t('shelf.selectLinks')} onClick={() => setPicking(!selecting)}>
                  <ListChecks /> {t('shelf.select')}
                </Button>
              </Tip>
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
                  <MenuItem disabled={!items.length} onSelect={() => setCiting(items)}>
                    <Quote /> {t('shelf.citeShown')} <span className="ml-auto pl-4 text-[12px] text-muted tabular-nums">{fmtNumber(items.length)}</span>
                  </MenuItem>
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
          {stacked ? (
            <div className="flex flex-wrap items-center gap-2 pb-1.5">
              {/* On a phone, what is typed needs the whole row: the filter then goes under it. */}
              {field}
              {readFilter}
            </div>
          ) : null}
          <div className="flex items-center gap-4">
            <KindStrip wide={stacked} active={filter} onPick={() => window.scrollTo({ top: 0 })} kinds={(['all', ...kinds] as Filter[]).map((f) => ({ id: f, label: f === 'all' ? t('shelf.all') : typeLabel(f), count: f === 'all' ? matches.length : (groups.get(f)?.length ?? 0), href: shelfHref(f, typed, show) }))} />
            {stacked ? null : <div className="-mt-1 flex">{readFilter}</div>}
          </div>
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

        {/* Before the links in the DOM: a few Tabs away, not hundreds. */}
        {selecting ? (
          <LinkBar
            count={chosen.length}
            total={items.length}
            allRead={chosen.length > 0 && chosen.every((r) => read.has(r.key))}
            onAll={() => {
              range.current = { from: null, base: NONE };
              pick(inView);
            }}
            onRead={() => markRead(chosen.map((r) => r.key))}
            onCite={() => setCiting(chosen)}
            onMarkdown={() => exportList(chosen)}
            onClose={() => setPicking(false)}
          />
        ) : null}

        {!items.length ? (
          <EmptyState
            icon={<SearchX />}
            title={t(!byMarks ? 'shelf.nothingTitle' : show === 'read' ? 'shelf.noneReadTitle' : 'shelf.allReadTitle')}
            action={
              <>
                {byMarks ? (
                  <Button variant="secondary" onClick={() => setShow('all')}>
                    {t('shelf.showAllLinks')}
                  </Button>
                ) : elsewhere ? (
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
            {byMarks ? t(show === 'read' ? 'shelf.noneReadBody' : 'shelf.allReadBody') : elsewhere ? t('shelf.nothingQuery') : query ? t('shelf.nothingWords') : t('shelf.nothingKind')}
          </EmptyState>
        ) : (
          <div className="@container pt-4" style={{ '--shelf-top': `calc(var(--spacing-under-bar) + ${stacked ? 90 : 48}px)` } as CSSProperties}>
            <div className="space-y-14">
              {sections.map((k) => (
                <ShelfSection key={k} type={k} items={groups.get(k)!} compact={layout === 'list'} whole={filter !== 'all'} onAll={() => selectFilter(k)} actions={actions} picking={picking} />
              ))}
              {lone.length ? <OneOfEach items={lone} hrefOf={(type) => shelfHref(type, typed, show)} actions={actions} picking={picking} /> : null}
            </div>
          </div>
        )}
      </Page>

      <CiteDialog
        links={citing}
        format={citeFormat}
        onFormat={(f) => {
          setCiteFormat(f);
          writePref('twtdash.shelf.cite', f);
        }}
        onCite={(list, papers, how) => void cite(list, papers, how)}
        onClose={() => setCiting(null)}
      />
      <DetailPanel items={detailItems} onSearch={searchLibrary} />
    </>
  );
}
