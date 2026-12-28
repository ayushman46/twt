import {
  Archive,
  ArrowUpDown,
  Bookmark,
  Bot,
  CheckCheck,
  
  Ellipsis,
  ExternalLink,
  Images,
  LayoutGrid,
  List,
  ListChecks,
  Pencil,
  Search,
  SearchX,
  SlidersHorizontal,
  Star,
  Table2,
  Trash,
  X,
} from 'lucide-react';
import { Toolbar } from 'radix-ui';
import { Fragment, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { catDescription, catName, tMaybe, tOr, useLocale, useT, type MessageKey } from '@/i18n';
import { HAS_AI } from '@/lib/build';
import { DEMO_PREFIX } from '@/lib/demo';
import type { ExportContext } from '@/lib/export';
import { fmtNumber } from '@/lib/format';
import { ACTION_TOAST_MS, archivePosts, archiveSelected, deleteTagEverywhere, focusPost, readPosts, removePosts, removeSelected, starPosts } from '@/lib/library-ops';
import { applyOperators, asksForArchived, authorMatches, matchesScope, mayRelate, operatorCount, orderInUse, parseQuery, pickedOrder, queryFilters, queryWarnings, resolveByName, SORT_LABELS, SORT_MENU, sortBookmarks, withFilter, withoutUnfinished, type AuthorTerm, type ParsedQuery, type QueryWarning, type SortKey } from '@/lib/query';
import { usePaintMark } from '@/lib/perf';
import { listed, searchIndex, wordsUsed, type SearchHits } from '@/lib/scan-search';
import { selectingChanged, selectPopped } from '@/lib/select-history';
import { followSearch, restoreScroll, saveLibraryScroll, takePendingScroll, withLibraryAddress, writeLibraryAddress } from '@/lib/url-state';
import { DEFAULT_SETTINGS, updateSettings, type Settings, type ViewMode } from '@/lib/storage';
import type { Bookmark as Post } from '@/lib/types';
import { repeatChoice } from '@/lib/repeat-choice';
import { useLibrary } from '@/hooks/library';
import { KeyHold } from '@/hooks/key-hold';
import { gapAt, type Place } from '@/hooks/post-keys';
import { navigate, scopeHash, searchLibrary, type Route } from '@/hooks/route';
import { announce, inOverlay, isControlTarget, isTypingTarget, rangeIds, useUi } from '@/store/ui';
import { Avatar } from '@/components/Brand';
import { SavedSearchButton, SavedSearchGroup } from '@/components/SavedSearch';
import { useSavedSearches } from '@/hooks/saved-searches';
import { findSaved } from '@/lib/saved-searches';
import { closeNote } from '@/components/library/close-note';
import { BulkBar } from '@/components/BulkBar';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { CollectionGlyph } from '@/components/CollectionGlyph';
import { DetailPanel } from '@/components/DetailPanel';
import { ExportItems } from '@/components/ExportItems';
import { askToSort } from '@/lib/send-to-ai';
import { usePhone } from '@/hooks/media';
import { galleryColumns, GalleryLayout, ListLayout, MasonryGrid, TableLayout, type LayoutProps } from '@/components/Layouts';
import { EmptyPreview } from '@/components/EmptyPreview';
import { EmptyLibraryActions } from '@/components/shelf/EmptyLibraryActions';
import { joinAuthor, splitAuthor } from '@/components/library/author-filter';
import { FiltersPopover } from '@/components/library/FiltersPopover';
import { beginOperator, hasOperator, savedOperator, SAVED_OPTIONS, setOperator, toggleOperator, withoutCategories, withoutFilters, type SavedWithin } from '@/components/library/filter-text';
import { HeldPosts } from '@/components/library/held';
import { useSearchSuggestions } from '@/components/library/SearchSuggestions';
import { StaleHint } from '@/components/library/StaleHint';
import { dropStickyExtra, setStickyExtra } from '@/lib/scroll-room';
import { firstOnScreen, focusCard, isFarAway, useKeepPlace } from '@/components/library/use-place';
import { barsBottom, stickyBottom, virtualRegistry, type Direction } from '@/components/VirtualMasonry';
import { Menu, MenuCheckItem, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Popover, PopoverTrigger, Tip } from '@/components/ui/overlays';
import { Button, EmptyState, Input, Page, PageChromeContext, cn } from '@/components/ui/primitives';
import { useReadingPaneDocked } from '@/components/ui/reading-pane';
import { ScrollStrip } from '@/components/ui/scroll-strip';
import { Segmented } from '@/components/ui/segmented';
import { VoiceSearchButton } from '@/components/VoiceSearchButton';

const VIEW_OPTIONS: Array<{ id: ViewMode; label: MessageKey; icon: ReactNode }> = [
  { id: 'grid', label: 'view.grid', icon: <LayoutGrid /> },
  { id: 'list', label: 'view.list', icon: <List /> },
  { id: 'table', label: 'view.table', icon: <Table2 /> },
  { id: 'gallery', label: 'view.gallery', icon: <Images /> },
];

const QUICK_FILTERS: Array<{ op: string; label: MessageKey }> = [
  { op: 'has:image', label: 'facet.image' },
  { op: 'has:video', label: 'facet.video' },
  { op: 'has:link', label: 'facet.link' },
  { op: 'is:thread', label: 'facet.thread' },
  { op: 'is:long', label: 'facet.long' },
];

/** A quick filter under the page bar: only a word until it is pointed at or on. */
const pillCls = (on: boolean) =>
  cn(
    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] whitespace-nowrap transition-colors duration-150 focus-visible:-outline-offset-2 pointer-coarse:h-9 [&_svg]:size-3.5',
    on ? 'bg-accent-soft font-medium text-accent' : 'text-muted hover:bg-hover hover:text-fg active:bg-active',
  );

// Tested with the other rules for post dates.
export { withoutFilters } from '@/components/library/filter-text';

const focusTitle = () => document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });

/** The scope's plain name: the page title, the export file name and the browser tab title. */
export function scopeTitle(route: Route, lib: ReturnType<typeof useLibrary>, t: ReturnType<typeof useT>): string {
  const { scope } = route;
  switch (scope.kind) {
    case 'unread':
      return t('nav.unread');
    case 'starred':
      return t('nav.starred');
    case 'archived':
      return t('nav.archive');
    case 'likes':
      return t('nav.likes');
    case 'category': {
      const c = lib.categoryMap.get(scope.value ?? '');
      return c ? catName(c) : t('common.category');
    }
    case 'collection':
      return lib.collectionMap.get(scope.value ?? '')?.name ?? t('common.collection');
    case 'tag':
      return `#${scope.value ?? ''}`;
    case 'author': {
      const a = lib.authors.find((x) => x.handle.toLowerCase() === (scope.value ?? '').toLowerCase());
      return a?.name ?? `@${scope.value}`;
    }
    case 'facet':
      return tMaybe(`facet.${scope.value}`) ?? t('library.smartView');
    default:
      return t('nav.all');
  }
}

/** What is on screen: the scope's name, how many posts, and the one thing you can do to the scope itself. An explanation is the title's tooltip. */
function ScopeTitle({ route, count, of, fit, search }: { route: Route; count: number; of?: number; fit: BarFit; /** Beside the title while something is searched for. */ search?: ReactNode }) {
  const t = useT();
  const lib = useLibrary();
  const openCollectionDialog = useUi((s) => s.openCollectionDialog);
  const setRenameTag = useUi((s) => s.setRenameTag);
  const { scope } = route;
  let icon: ReactNode = null;
  const title = scopeTitle(route, lib, t);
  let description: string | null = null;
  let actions: ReactNode = null;

  switch (scope.kind) {
    case 'unread':
      description = t('library.unreadDesc');
      break;
    case 'starred':
      description = t('library.starredDesc');
      break;
    case 'archived':
      description = t('library.archiveDesc');
      break;
    case 'likes':
      description = t('library.likesDesc');
      break;
    case 'category': {
      const c = lib.categoryMap.get(scope.value ?? '');
      icon = c ? <CategoryGlyph category={c} /> : null;
      description = c ? catDescription(c) : null;
      break;
    }
    case 'collection': {
      const c = lib.collectionMap.get(scope.value ?? '');
      icon = c ? <CollectionGlyph collection={c} /> : null;
      description = c?.description || (c?.xFolderId ? t('library.xFolder') : null);
      actions = c ? (
        <Button size="xs" variant="ghost" onClick={() => openCollectionDialog({ editId: c.id })}>
          <Pencil /> {t('common.edit')}
        </Button>
      ) : null;
      break;
    }
    case 'tag': {
      const tag = scope.value ?? '';
      actions = (
        <Menu>
          <Tip label={t('library.tagActions')}>
            <MenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={t('library.tagActions')}>
                <Ellipsis />
              </Button>
            </MenuTrigger>
          </Tip>
          <MenuContent>
            <MenuItem onSelect={() => setRenameTag(tag)}>
              <Pencil /> {t('library.renameTag')}
            </MenuItem>
            <MenuItem
              danger
              onSelect={() => {
                void deleteTagEverywhere(tag);
              }}
            >
              <Trash /> {t('library.deleteTag')}
            </MenuItem>
          </MenuContent>
        </Menu>
      );
      break;
    }
    case 'author': {
      const a = lib.authors.find((x) => x.handle.toLowerCase() === (scope.value ?? '').toLowerCase());
      icon = <Avatar src={a?.avatar} name={a?.name ?? scope.value ?? ''} handle={scope.value ?? ''} size={20} />;
      description = `@${scope.value}`;
      const isDemo = lib.bookmarks.some((b) => b.author.handle === scope.value && b.id.startsWith(DEMO_PREFIX));
      actions = isDemo ? null : (
        <Button size="xs" variant="ghost" onClick={() => window.open(`https://x.com/${scope.value}`, '_blank', 'noopener')}>
          <ExternalLink /> {t('library.profile')}
        </Button>
      );
      break;
    }
  }

  return (
    <div className={cn('flex h-page-bar items-center gap-2', fit === 'wide' ? 'min-w-[120px] flex-[0.7] @min-[900px]:flex-[1.25]' : fit === 'tight' ? 'min-w-[120px] flex-[0_1_auto]' : 'min-w-0 flex-1')}>
      {icon ? <span className="grid size-5 shrink-0 place-items-center text-[16px] leading-none text-muted">{icon}</span> : null}
      <h1 tabIndex={-1} title={description || title} className="text-bar -my-1 min-w-0 shrink truncate py-1 text-fg outline-none">
        {title}
      </h1>
      <span data-count={lib.partial || lib.loading ? undefined : count} className="tabular shrink-0 text-[13px] whitespace-nowrap text-muted">
        {lib.partial || lib.loading ? '…' : of !== undefined && of !== count ? t('library.countOf', { count: fmtNumber(count), total: fmtNumber(of) }) : fmtNumber(count)}
      </span>
      {search ?? actions}
    </div>
  );
}

/**
 * How the library's bar is laid out. `wide` (680px and up) and `tight` (560px: beside an open post) are one
 * 52px row; `tight` has room for one layout button, which shows the current one and opens the rest. `stack` (a phone)
 * is two rows: the title with its actions, then the search across the full width.
 */
type BarFit = 'wide' | 'tight' | 'stack';
/** In two rows a tooltip of the first would lie over the buttons of the second and take their taps (focus returning from a menu opens it). */
const BarTip = ({ stack, children, ...tip }: ComponentProps<typeof Tip> & { stack: boolean }) => (stack ? children : <Tip {...tip}>{children}</Tip>);
const barFit = (width: number): BarFit => (width >= 680 ? 'wide' : width >= 560 ? 'tight' : 'stack');

/**
 * The page bar and the library's toolbar in one. The room it has decides its layout, not the window, and one
 * measurement decides everything that moves, so a control is never in two places or in none. What is seen first
 * is also first in the DOM: the search comes before the actions in a row, after them when it has its own.
 */
function LibraryBar({ children }: { children: (fit: BarFit) => { title: ReactNode; search?: ReactNode; actions?: ReactNode } }) {
  const chrome = useContext(PageChromeContext);
  const register = chrome?.register;
  useLayoutEffect(() => register?.(), [register]);
  const ref = useRef<HTMLElement>(null);
  const [fit, setFit] = useState<BarFit>('wide');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The content box, as a container query sees it.
    const style = getComputedStyle(el);
    setFit(barFit(el.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    const ro = new ResizeObserver(([entry]) => setFit(barFit(entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { title, search, actions } = children(fit);
  const parts = { title, search, actions };
  const order = fit === 'stack' ? (['title', 'actions', 'search'] as const) : (['title', 'search', 'actions'] as const);
  return (
    <>
      <header ref={ref} data-page-bar data-library-toolbar data-fit={fit} className="@container sticky top-page z-20 -mx-5 bg-bg px-5 sm:-mx-8 sm:px-8">
        <div className="flex flex-wrap items-center gap-x-1.5">
          {/* Keyed: a new width moves the parts, it never remounts the search someone is typing in. */}
          {order.map((part) => (parts[part] ? <Fragment key={part}>{parts[part]}</Fragment> : null))}
        </div>
      </header>
      {chrome?.below}
    </>
  );
}

const WARNING_TEXT: Record<QueryWarning['reason'], MessageKey> = {
  'unknown-operator': 'library.warn.unknownOperator',
  'missing-value': 'library.warn.missingValue',
  'unknown-value': 'library.warn.unknownValue',
  'bad-date': 'library.warn.badDate',
  'bad-number': 'library.warn.badNumber',
  'bad-lang': 'library.warn.badLang',
  'unknown-name': 'library.warn.unknownName',
};

const warningText = (t: ReturnType<typeof useT>, w: QueryWarning) => t(w.reason === 'unknown-operator' && w.token.startsWith('-') ? 'library.warn.unknownOperatorHidden' : WARNING_TEXT[w.reason], { token: w.token, key: w.key, value: w.value });

/** What to say when the search was not taken exactly as typed: a near spelling or related words were used, only some words matched, or a filter was not understood. */
function useSearchNotes(pq: ParsedQuery, hits: SearchHits | null, posts: Post[], offered: boolean) {
  const t = useT();
  const lib = useLibrary();
  // The word at the end may still be on its way ("has:vid"): nothing is said about it until typing pauses.
  const [settled, setSettled] = useState(pq.raw);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(pq.raw), 900);
    return () => clearTimeout(timer);
  }, [pq.raw]);
  const warnings = useMemo(() => queryWarnings(pq, { categories: lib.categories, collections: lib.collections, tags: lib.partial ? undefined : lib.allTags.map(([name]) => name) }), [pq, lib.categories, lib.collections, lib.partial, lib.allTags]);
  // While the field offers the values for it, a filter without one needs no line, which would push the posts down.
  const meant = warnings.filter((w) => !(w.atEnd && offered && w.reason === 'missing-value'));
  const shown = meant.filter((w) => !w.atEnd || settled === pq.raw).slice(0, 2);
  // Of the posts listed, not of all in the library: a filter may leave out those that had a related word.
  const close = useMemo(() => (hits && posts.length ? closeNote(t, { partial: hits.partial, ...wordsUsed(posts, hits) }) : ''), [t, hits, posts]);
  /** For the page's announcement, which waits until typing stops. */
  const said = [close, ...meant.slice(0, 2).map((w) => warningText(t, w))].filter(Boolean).join(' ');
  return { shown, close, said };
}

/** The same as one quiet line. The page announces it: a status region that comes with its text is often not read out. */
function SearchNotes({ pq, shown, close, setQuery }: { pq: ParsedQuery; shown: QueryWarning[]; close: string; setQuery: (q: string) => void }) {
  const t = useT();
  if (!shown.length && !close) return null;
  return (
    <div data-search-notes className="mt-2 space-y-1 text-[13px] leading-5 text-muted">
      {close ? <p>{close}</p> : null}
      {shown.map((w) => (
        <p key={w.index}>
          {warningText(t, w)}
          {w.suggestion ? (
            <>
              {' '}
              <button
                type="button"
                className="rounded font-medium text-fg-2 underline decoration-line-strong underline-offset-4 hover:text-fg hover:decoration-current"
                onClick={() => setQuery(`${pq.raw.slice(0, w.index)}${w.suggestion}${pq.raw.slice(w.index + w.token.length)}`)}
              >
                {t('library.warn.use', { suggestion: w.suggestion })}
              </button>
            </>
          ) : null}
        </p>
      ))}
    </div>
  );
}

const LAYOUT_KEY = 'twtdash:layout';
const lastLayout = (): ViewMode | undefined => {
  try {
    return VIEW_OPTIONS.find((v) => v.id === localStorage.getItem(LAYOUT_KEY))?.id;
  } catch {
    return undefined;
  }
};

export function LibraryView({ route, settings, aiAvailable, onAi }: { route: Route; settings: Settings; aiAvailable: boolean; /** `force`: also posts that are organized already (the default). */ onAi: (ids: string[], force?: boolean) => void }) {
  const t = useT();
  const locale = useLocale();
  const lib = useLibrary();
  const query = useUi((s) => s.query);
  const setQuery = useUi((s) => s.setQuery);
  const sort = useUi((s) => s.sort);
  const setSort = useUi((s) => s.setSort);
  const viewState = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const selection = useUi((s) => s.selection);
  const focusId = useUi((s) => s.focusId);
  const setFocus = useUi((s) => s.setFocus);
  const openDetail = useUi((s) => s.openDetail);
  const activeId = useUi((s) => s.activeId);
  const selectMode = useUi((s) => s.selectMode);
  const setSelectMode = useUi((s) => s.setSelectMode);
  const searchRef = useRef<HTMLInputElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  /** An operator of the help was chosen: once the filters are closed the field takes over, with the caret this far before its end. */
  const operatorBegun = useRef<number | null>(null);
  const phone = usePhone();
  // A phone has no room for columns: the table is the compact list there, and the table again on a wider window.
  // The first frames come before the settings: the layout of last time, so the wall does not begin with other columns.
  const known = settings !== DEFAULT_SETTINGS;
  const [last] = useState(lastLayout);
  const wanted = viewState ?? (known ? settings.defaultView : (last ?? settings.defaultView));
  useEffect(() => {
    if (!known) return;
    try {
      localStorage.setItem(LAYOUT_KEY, settings.defaultView);
    } catch {
      /* storage unavailable: the first frames show the grid */
    }
  }, [known, settings.defaultView]);
  const tableAsList = phone && wanted === 'table';
  /** "Show only what is selected": these posts are the list, in place of the search. One that is unselected stays until this ends. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  // The gallery leaves out posts without pictures, and here each of them counts.
  const view: ViewMode = tableAsList ? 'list' : picked && wanted === 'gallery' ? 'grid' : wanted;
  const density = tableAsList ? 'compact' : settings.density;
  const viewOptions = phone ? VIEW_OPTIONS.filter((v) => v.id !== 'table') : VIEW_OPTIONS;
  const singleKeys = settings.singleKeyShortcuts;
  const docked = useReadingPaneDocked();

  // Typing stays instant on big libraries: results follow the latest query at lower priority.
  const deferredQuery = useDeferredValue(query);
  // A filter that is still being typed ("from:") is no filter yet: the posts stay until it says something.
  const filterQuery = withoutUnfinished(deferredQuery);
  const pq = useMemo(() => parseQuery(filterQuery), [filterQuery]);
  const routeKey = `${route.scope.kind}:${route.scope.value ?? ''}`;
  // What you read in Unread stays listed until you go: see components/library/held.
  const [holder] = useState(() => new HeldPosts());
  const onlyUnread = route.scope.kind === 'unread' || pq.is.includes('unread');
  const held = holder.settle(lib.byId, onlyUnread ? `${routeKey}|${deferredQuery}` : null, activeId);
  const withArchived = asksForArchived(pq);
  const scoped = useMemo(
    () => lib.bookmarks.filter((b) => matchesScope(b, route.scope, withArchived) || (route.scope.kind === 'unread' && !b.archived && held.has(b.id))),
    [lib.bookmarks, route.scope, held, withArchived],
  );
  const ctx = useMemo(() => ({ categories: lib.categories, collections: lib.collections, matchText: (text: string) => searchIndex.search(text, { related: false }) }), [lib.categories, lib.collections]);
  /** The posts of this view that pass the filters of a search (its words are for the index). */
  const narrow = useCallback(
    (pq: ParsedQuery): Post[] => {
      if (!held.size || !pq.is.includes('unread')) return applyOperators(scoped, pq, ctx);
      // `is:unread` lists the held ones too: for the filter they are still what they were.
      const asOpened = scoped.map((b): Post => (held.has(b.id) ? { ...b, read: 0 } : b));
      return applyOperators(asOpened, pq, ctx).map((b) => (held.has(b.id) ? lib.byId.get(b.id)! : b));
    },
    [scoped, held, lib.byId, ctx],
  );
  const filtered = useMemo(() => narrow(pq), [narrow, pq]);
  // The "Saved" picker writes the typed saved: operator; its presets get a friendly name wherever they are shown.
  const savedRaw = savedOperator(query);
  const savedName = savedRaw ? (SAVED_OPTIONS.some((o) => o.value === savedRaw) ? t(`library.saved.${savedRaw as Exclude<SavedWithin, 'any'>}`) : t('library.saved.custom', { when: savedRaw })) : '';
  const related = mayRelate(pq);
  const scores = useMemo(() => (pq.text.trim() ? searchIndex.search(pq.text, { related }) : null), [pq.text, related, lib.bookmarks]); // eslint-disable-line react-hooks/exhaustive-deps
  const worded = !!scores;
  const effectiveSort = orderInUse(sort, worded);
  const pickSort = useCallback((s: SortKey) => setSort(pickedOrder(s, worded)), [setSort, worded]);
  const items = useMemo(() => {
    if (picked) return sortBookmarks(lib.bookmarks.filter((b) => picked.has(b.id)), effectiveSort === 'relevance' ? 'saved' : effectiveSort);
    if (!scores) return sortBookmarks(filtered, effectiveSort);
    const found = listed(filtered, scores);
    return sortBookmarks(found.posts, effectiveSort, found.scores);
  }, [filtered, scores, effectiveSort, picked, lib.bookmarks]);

  /** The categories the search is narrowed to, however they were written. */
  const chosenCategories = useMemo(() => {
    const ids = queryFilters(query).flatMap((f) => (f.key === 'cat' && !f.neg && !f.either ? [resolveByName(f.value, lib.categories)?.id] : []));
    return new Set(ids.filter((id): id is string => !!id));
  }, [query, lib.categories]);
  // Counted as if no category were chosen: choosing one changes no other pill's number or place, and a second one is a click away. A tie has a fixed order too.
  const categoryBreakdown = useMemo(() => {
    if (route.scope.kind === 'category') return [];
    const open = withoutCategories(filterQuery);
    let list = items;
    if (open !== filterQuery) {
      const all = narrow(parseQuery(open));
      list = scores ? listed(all, scores).posts : all;
    }
    // One that is chosen has its pill also with nothing in it: it is the way back.
    const counts = new Map<string, number>([...chosenCategories].map((id) => [id, 0]));
    for (const b of list) counts.set(b.category, (counts.get(b.category) ?? 0) + 1);
    // Posts too weak to stand beside the best of all are listed in a category that has no others: its pill counts what is there.
    if (list !== items) for (const id of chosenCategories) counts.set(id, items.reduce((n, b) => (b.category === id ? n + 1 : n), 0));
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  }, [items, narrow, scores, filterQuery, chosenCategories, route.scope.kind]);

  const showCategories = categoryBreakdown.length > 1 || chosenCategories.size > 0;
  /** The ten biggest, and any other that is chosen. */
  const pills = categoryBreakdown.filter(([id], i) => i < 10 || chosenCategories.has(id));
  const toggleCategory = (id: string) => setQuery(chosenCategories.has(id) ? withoutCategories(query, (value) => resolveByName(value, lib.categories)?.id === id) : withFilter(query, 'cat', id));

  // With a corrected spelling, what is marked in the posts is the word they really contain.
  const highlight = useMemo(() => (scores?.corrections.length || scores?.also.length || scores?.related.length ? [...pq.highlight, ...scores.corrections.flatMap((c) => c.used), ...scores.related.flatMap((c) => c.used), ...scores.also] : pq.highlight), [pq.highlight, scores]);
  const resetKey = `${routeKey}|${query}|${effectiveSort}|${view}|${picked ? 'picked' : ''}`;
  const filtering = !!query.trim();
  const savedList = useSavedSearches();
  const savedSearch = { now: { q: query, sort, scope: route.scope }, list: savedList, saved: findSaved(savedList, query, route.scope) };
  const activeFilters = operatorCount(pq);
  const title = scopeTitle(route, lib, t);
  const exportCtx: ExportContext = { name: route.scope.kind === 'all' && !filtering ? undefined : title, description: route.scope.kind === 'collection' ? lib.collectionMap.get(route.scope.value ?? '')?.description : undefined };

  // The gallery only shows posts with media, so the keyboard and the post panel walk just those.
  const shown = useMemo(() => (view === 'gallery' ? items.filter((b) => b.media.length) : items), [items, view]);

  // The counts in the title are of what is left to read, without what is listed only because it is held.
  const [count, total] = useMemo(() => {
    const own = (list: Post[]) => (held.size ? list.filter((b) => !b.read || !held.has(b.id)).length : list.length);
    return [own(shown), route.scope.kind === 'unread' ? own(scoped) : scoped.length];
  }, [shown, scoped, held, route.scope.kind]);

  useKeepPlace({ items, shown, listQuery: deferredQuery, sort, layout: `${view}|${density}`, routeKey });

  // Latest values for the stable callbacks and the key handler.
  const live = useRef({ items: shown, selection, activeId, focusId, query, selectMode, docked, lib });
  live.current = { items: shown, selection, activeId, focusId, query, selectMode, docked, lib };
  const address = useRef('');
  address.current = withLibraryAddress(scopeHash(route.scope), { q: query, sort });
  /** The selection as it was when the range anchor was set: Shift+click / Shift+J extend from it. */
  const rangeBase = useRef<Set<string>>(new Set());
  const lastIndex = useRef(0);
  const [hold] = useState(() => new KeyHold());
  const focusRoute = useRef(routeKey);

  // Reset focus when the view changes, or a link changes its search (typing does not make a new `route`). What is selected stays selected, in another place of the library as in another search: the bulk bar says how many are not shown. A new view starts at the top; coming Back to one returns to where it was.
  const selectedIn = useRef(routeKey);
  useEffect(() => {
    if (selectedIn.current !== routeKey && !useUi.getState().selection.size) setSelectMode(false);
    selectedIn.current = routeKey;
    setFocus(null);
    const y = takePendingScroll();
    window.scrollTo({ top: 0 });
    // A post the list still held from before (its pane opened or closed a moment ago) may not pull the page off its top.
    virtualRegistry.look?.();
    if (!y) return;
    // The position belongs to the list as it was: beside the open post, if there was one. Any earlier, and the list would move again as its columns make room.
    return restoreScroll(y, () => {
      const { activeId: open, docked, lib } = live.current;
      if (lib.loading) return false;
      const pane = docked && !!open && (lib.byId.has(open) || lib.partial);
      return pane === !!document.querySelector('[data-reading-pane]') && virtualRegistry.settle?.() !== false;
    });
  }, [route]); // eslint-disable-line react-hooks/exhaustive-deps

  // What a search hides stays selected, and the bulk bar says how many. Only posts that are gone from the library go.
  useEffect(() => {
    if (lib.loading || lib.partial) return;
    const ui = useUi.getState();
    const there = [...ui.selection].filter((id) => lib.byId.has(id));
    if (there.length < ui.selection.size) ui.setSelection(there);
  }, [lib.byId, lib.loading, lib.partial]);
  // What an action took off this list goes from the selection too: the next one must not hit it unseen.
  const before = useRef<{ list: string; ids: Set<string> }>({ list: '', ids: new Set() });
  /** The last list that had posts. */
  const filled = useRef<{ list: string; ids: string[] }>({ list: '', ids: [] });
  const listKey = `${routeKey}|${filterQuery}|${view === 'gallery'}|${!!picked}`;
  useEffect(() => {
    const was = before.current;
    const now = new Set(shown.map((b) => b.id));
    before.current = { list: listKey, ids: now };
    if (now.size) filled.current = { list: listKey, ids: [...now] };
    if (was.list !== listKey) return;
    const left = (id: string) => was.ids.has(id) && !now.has(id);
    const ui = useUi.getState();
    if (![...ui.selection].some(left)) return;
    ui.setSelection([...ui.selection].filter((id) => !left(id)));
    rangeBase.current = new Set([...rangeBase.current].filter((id) => !left(id)));
  }, [shown, listKey]);
  // The list of the selected posts is left by searching, by going elsewhere, and with the selection.
  useEffect(() => setPicked(null), [query, routeKey]);
  useEffect(() => {
    if (!selection.size) setPicked(null);
  }, [selection.size]);

  // The search and sort live in the address (#/library/all?q=…&sort=…), rewritten in place so typing adds no history.
  useEffect(() => {
    writeLibraryAddress({ q: query, sort });
  }, [query, sort, routeKey]);

  // The bar is taller than other pages' (two rows on a phone, and the table pins its header under it): what gets focus scrolls clear of all of it.
  useLayoutEffect(() => {
    const bar = document.querySelector<HTMLElement>('[data-library-toolbar]');
    const row = bar?.querySelector<HTMLElement>('.h-page-bar');
    if (!bar || !row) return;
    const measure = () => setStickyExtra(live, bar.offsetHeight - row.offsetHeight + Math.max(0, barsBottom() - stickyBottom()));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [view, !shown.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => dropStickyExtra(live), []);

  // … and each library entry remembers how far it was scrolled.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(saveLibraryScroll, 150);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Leaving the library ends select mode: elsewhere there is no bar to show what is selected. More than one post took some work to pick, so it says so, with the way back.
  useEffect(
    () => () => {
      const { selection, setSelection, setSelectMode } = useUi.getState();
      const back = address.current;
      setSelectMode(false);
      if (selection.size > 1) {
        toast(t('library.selectionLeft', { count: selection.size }), {
          duration: ACTION_TOAST_MS,
          action: {
            label: t('library.selectAgain'),
            onClick: () => {
              navigate(back);
              setSelection(selection);
            },
          },
        });
      }
      // What was said about these posts has been spoken: it does not stay behind on another screen.
      useUi.setState({ liveMessage: '' });
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // On a phone the bulk bar takes the tab bar's place: Back leaves the selection first, then the library (lib/select-history).
  const selecting = selectMode || selection.size > 0;
  // There, "posts by this person" is a chip under the search field, and the field holds only the words.
  const author = useMemo(() => (phone ? splitAuthor(query) : null), [phone, query]);
  const typed = author ? author.rest : query;
  const setTyped = (text: string) => setQuery(author ? joinAuthor(author.who, text) : text);
  const authorName = useMemo(() => {
    if (!author) return '';
    const who = author.who.toLowerCase();
    const known = lib.authors.find((a) => a.handle.toLowerCase() === who) ?? lib.bookmarks.find((b) => b.author.handle.toLowerCase() === who)?.author;
    return known?.name || (lib.authors.some((a) => a.name.toLowerCase() === who) ? author.who : `@${author.who}`);
  }, [author, lib.authors, lib.bookmarks]);
  const suggestions = useSearchSuggestions({ query, setQuery, enabled: !phone, found: shown.length, input: searchRef });
  // The whole text: a filter left without its value is said so too.
  const wholeQuery = useMemo(() => (filterQuery === deferredQuery ? pq : parseQuery(deferredQuery)), [pq, filterQuery, deferredQuery]);
  const notes = useSearchNotes(wholeQuery, scores, items, !!suggestions.panel);
  useEffect(() => selectingChanged(selecting, phone), [selecting, phone]);
  useEffect(() => {
    const onPop = () => {
      const { selection, selectMode } = live.current;
      if (selectPopped(selectMode || selection.size > 0, phone)) setSelectMode(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [phone, setSelectMode]);

  // The bulk bar comes up over the bottom of the page: the post that has the keyboard moves out from under it.
  // Not under a mouse or a finger: the next tick would land on another post.
  const byKey = useRef(false);
  const barUp = selection.size > 0;
  useEffect(() => {
    if (!barUp || !byKey.current) return;
    const raf = requestAnimationFrame(() => {
      const id = document.activeElement?.closest('main [data-id]')?.getAttribute('data-id');
      if (id) virtualRegistry.scrollToKey?.(id);
    });
    return () => cancelAnimationFrame(raf);
  }, [barUp]);

  // Tell screen-reader users what a search or filter did (not on first load: the count is in the heading).
  // One that was typed while the posts were still loading is told of once they are all here.
  const announcedFor = useRef<string | null>(null);
  useEffect(() => {
    const key = `${routeKey}|${deferredQuery}`;
    announcedFor.current ??= key;
    if (lib.loading || lib.partial || announcedFor.current === key) return;
    announcedFor.current = key;
    const listed = new Set(selection.size ? shown.map((b) => b.id) : []);
    const unseen = [...selection].filter((id) => !listed.has(id)).length;
    // What the bulk bar shows to the eye: posts are still selected that this list does not have.
    const found = [t('library.resultsAnnounce', { count: shown.length }), unseen && `${t('bulk.selected', { count: selection.size })}, ${t('bulk.unseen', { count: unseen })}`].filter(Boolean).join('. ');
    announce([authorName && `${t('library.postsBy', { name: authorName })}.`, !picked && notes.said, found].filter(Boolean).join(' '), 700);
  }, [shown.length, deferredQuery, routeKey, lib.loading, lib.partial]); // eslint-disable-line react-hooks/exhaustive-deps

  // … and how many posts are selected.
  const prevSelected = useRef(0);
  useEffect(() => {
    const n = selection.size;
    if (n !== prevSelected.current) announce(n ? t('bulk.selected', { count: n }) : t('library.selectionCleared'), 250);
    if (!n) rangeBase.current = new Set();
    // The bulk bar is gone: if it held focus, hand focus back to the current post.
    if (!n && prevSelected.current) {
      requestAnimationFrame(() => {
        const lost = !document.activeElement || document.activeElement === document.body;
        const { focusId, items, activeId } = live.current;
        const id = focusId && items.some((b) => b.id === focusId) ? focusId : items[0]?.id;
        if (lost && !activeId && id) focusPost([id]);
      });
    }
    prevSelected.current = n;
  }, [selection]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the focused post leaves the view (archived, removed, filtered out), focus moves to its neighbour.
  useEffect(() => {
    // Another view opened: its keyboard position starts fresh, not at the old post's place in the old list.
    if (focusRoute.current !== routeKey) {
      focusRoute.current = routeKey;
      lastIndex.current = 0;
      return;
    }
    // As it is now: new results may just have let go of the old list's post (useKeepPlace).
    const { focusId } = useUi.getState();
    if (!focusId) return;
    const i = shown.findIndex((b) => b.id === focusId);
    if (i >= 0) {
      lastIndex.current = i;
      return;
    }
    const next = shown[Math.min(lastIndex.current, shown.length - 1)];
    setFocus(next?.id ?? null);
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!lost || live.current.activeId) return;
    if (next) focusPost([next.id]);
    else document.querySelector<HTMLElement>('main h1')?.focus();
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Where the open post is in the list, or was: when it leaves, the post that moved up is there. */
  const openAt = useRef<Place & { list: string }>({ list: '', id: '', index: 0 });
  useEffect(() => {
    const i = activeId ? shown.findIndex((b) => b.id === activeId) : -1;
    const list = `${routeKey}|${deferredQuery}`;
    if (activeId && i >= 0) openAt.current = { list, id: activeId, index: i };
    else if (!activeId) openAt.current = { list, id: '', index: 0 };
    else if (openAt.current.list !== list) openAt.current = { list, id: openAt.current.id, index: 0 };
  }, [activeId, shown, routeKey, deferredQuery]);

  /** Posts archived or removed from the open post, which then moved on to the next one (`to`; null: it was the last, and closed). */
  const left = useRef<Array<{ id: string; to: string | null; archived: boolean; gone: boolean }>>([]);
  useEffect(() => void (left.current = []), [routeKey]);
  // Undone while the reader is still where it moved to: the post is in front of them again. Newest first, as Undo goes.
  useEffect(() => {
    for (let i = left.current.length - 1; i >= 0; i--) {
      const l = left.current[i]!;
      const now = lib.byId.get(l.id);
      const back = !!now && !!now.archived === l.archived;
      if (!back) l.gone = true;
      else if (l.gone) {
        left.current.splice(i, 1);
        if (live.current.activeId !== l.to || !live.current.items.some((b) => b.id === l.id)) continue;
        if (l.to) openDetail(l.id);
        goTo(l.id);
      }
    }
  }, [lib.byId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Move the keyboard to a post: make it the Tab stop, scroll it into view and focus it. */
  const goTo = useCallback(
    (id: string) => {
      setFocus(id);
      // Virtualized layouts may not have the item mounted yet.
      if (!virtualRegistry.scrollToKey?.(id)) requestAnimationFrame(() => document.querySelector(`main [data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
      if (!live.current.activeId) focusCard(id);
    },
    [setFocus],
  );

  const onToggleSelect = useCallback((id: string, range?: boolean) => {
    const ui = useUi.getState();
    if (range) {
      const anchor = ui.anchorId ?? ui.focusId ?? id;
      const ids = rangeIds(live.current.items.map((b) => b.id), anchor, id);
      if (!ui.anchorId) ui.setAnchor(anchor);
      ui.setSelection(new Set([...rangeBase.current, ...ids]));
    } else {
      ui.toggleSelect(id);
      rangeBase.current = new Set(useUi.getState().selection);
    }
  }, []);

  // Keyboard: j/k and arrows move real focus between posts; letters act on the focused post or the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meant = e.repeat ? undefined : hold.press(e);
      if (meant) flushSync(meant);
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target) || inOverlay(target)) return;
      const { items, query, lib } = live.current;
      const { selection, activeId, focusId, selectMode } = useUi.getState();
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const mod = e.metaKey || e.ctrlKey;
      const under = target?.closest?.('main [data-id]')?.getAttribute('data-id') ?? null;
      // What was held has just been done to that post, and the keyboard went on from it.
      const onPost = under && meant ? focusId : under;

      if (mod && !e.altKey && !e.shiftKey && key === 'a') {
        if ((activeId && !onPost) || !items.length) return;
        e.preventDefault();
        const listed = new Set(items.map((b) => b.id));
        rangeBase.current = new Set([...selection].filter((id) => !listed.has(id)));
        useUi.getState().setSelection([...rangeBase.current, ...listed]);
        return;
      }
      if (mod || e.altKey) return;
      // Enter and Space activate the focused button or link; they are not ours.
      const onControl = isControlTarget(target);
      if (onControl && (key === 'Enter' || key === ' ')) return;

      const nothingFocused = !target || target === document.body || target.tagName === 'MAIN' || target.tagName === 'H1';
      // Beside an open post the list stays live: a post that has focus comes before the one being read.
      const currentId = onPost ?? activeId ?? (nothingFocused || meant ? focusId : null);
      const idx = currentId ? items.findIndex((b) => b.id === currentId) : -1;
      /** The open post is not listed (archived or read by hand, in another tab, opened from "Related" …): the keys go on from where the reader was. */
      const gone = idx < 0 && !!activeId && currentId === activeId;
      const gap = gapAt(items, openAt.current);
      const current = idx >= 0 ? items[idx] : gone ? lib.byId.get(activeId) : undefined;
      const selected = (!activeId || onPost) && selection.size ? [...selection].map((id) => lib.byId.get(id)).filter((b): b is Post => !!b) : [];
      const acting = selected.length ? selected : current ? [current] : [];
      const listed = new Set(selected.length ? items.map((b) => b.id) : []);
      const unseen = selected.filter((b) => !listed.has(b.id)).length;

      /** By steps in the list's order (j / k), or to the post that lies that way on the wall (arrows). */
      const move = (d: number | Direction, extend = false) => {
        const beside = typeof d === 'string' && current ? virtualRegistry.neighbour?.(current.id, d)?.replace(/:0$/, '') : undefined;
        const step = typeof d === 'number' ? d : 0;
        // The reader has scrolled well away from the current post: the first key shows it again, the next one goes on from it.
        if (step && current && !activeId && !extend && isFarAway(current.id)) return goTo(current.id);
        // With no current post (after Back, a reload or a new view) the first key goes to the post under the reader's eyes.
        const start = idx < 0 && !gone ? firstOnScreen(items) : undefined;
        const next = gone ? items[step > 0 ? gap : gap - 1] : idx < 0 ? (items.find((b) => b.id === start) ?? items[0]) : typeof d === 'string' ? items.find((b) => b.id === beside) : items[Math.max(0, Math.min(items.length - 1, idx + step))];
        if (!next) return;
        if (activeId) {
          openDetail(next.id);
          setFocus(next.id);
          virtualRegistry.scrollToKey?.(next.id);
          if (onPost) focusCard(next.id);
          return;
        }
        if (extend && current) {
          const ui = useUi.getState();
          const anchor = ui.anchorId ?? current.id;
          if (!ui.anchorId) ui.setAnchor(anchor);
          ui.setSelection(new Set([...rangeBase.current, ...rangeIds(items.map((b) => b.id), anchor, next.id)]));
        }
        goTo(next.id);
      };
      /** On from a post that is about to go, and remember where to: Undo comes back here. */
      const leave = (post: Post) => {
        // Closed or changed while the key was held: the reader has gone on already.
        if (useUi.getState().activeId !== activeId) return;
        if (activeId) {
          const to = items[gone ? gap : idx + 1]?.id ?? null;
          left.current = [...left.current.filter((l) => l.id !== post.id), { id: post.id, to, archived: !!post.archived, gone: false }].slice(-30);
          if (!to) return openDetail(null);
        }
        move(1);
      };

      // Arrow keys move between posts only from a post (or inside the open post), so they keep scrolling and driving toolbars elsewhere.
      // On the wall and in the gallery they go where the eye does; in the rows of the list and the table, and inside the open post, up and down are k and j.
      const across = key === 'ArrowLeft' || key === 'ArrowRight';
      const wall = !!onPost && !!virtualRegistry.neighbour;
      // In a video they wind it and change its volume.
      if (key.startsWith('Arrow') && target?.closest?.('video')) return;
      if (across ? wall : key === 'ArrowDown' || key === 'ArrowUp') {
        const inWidget = !!target?.closest?.('[role="radiogroup"], [role="toolbar"], [role="tablist"], [role="combobox"], [role="group"]');
        if (inWidget || (!activeId && !onPost)) return;
        if (activeId && onControl && !onPost) return;
        e.preventDefault();
        move(wall ? (key.slice(5).toLowerCase() as Direction) : key === 'ArrowDown' ? 1 : -1, e.shiftKey && !activeId);
        return;
      }
      if (key === 'Enter') {
        if (current && (!activeId || onPost)) {
          e.preventDefault();
          openDetail(current.id);
        }
        return;
      }
      if (key === 'Escape') {
        if (activeId || e.repeat) return; // the panel closes itself; the key still held down from that must not also clear the search
        if (selection.size || selectMode) setSelectMode(false);
        else if (query) setQuery('');
        return;
      }
      if (!singleKeys) return;
      // Held down, a letter acts once: the next post has moved up, and D would remove that one too.
      if (e.repeat && key !== 'j' && key !== 'k') return;

      switch (key) {
        case 'j':
          e.preventDefault();
          move(1, e.shiftKey && !activeId);
          break;
        case 'k':
          e.preventDefault();
          move(-1, e.shiftKey && !activeId);
          break;
        case 'o':
          if (current) window.open(current.url, '_blank', 'noopener');
          break;
        case 's':
          void starPosts(acting);
          break;
        case 'r':
          holder.byHand(acting.map((b) => b.id));
          void readPosts(acting);
          break;
        case 'e':
          hold.hold(key, () => {
            if (selected.length) archiveSelected(selected, unseen);
            else if (current) {
              // Not in this list, it has nothing to leave: it stays open, as with the button.
              if (!gone) leave(current);
              void archivePosts([current], !current.archived);
            }
          });
          break;
        case 'd':
          hold.hold(key, () => {
            if (selected.length) removeSelected(selected.map((b) => b.id), unseen);
            else if (current) {
              leave(current);
              void removePosts([current.id]);
            }
          });
          break;
        case 'x':
          if (activeId && !onPost) break;
          if (current) onToggleSelect(current.id, e.shiftKey);
          else {
            setSelectMode(!selectMode);
            announce(t(selectMode ? 'library.selectOff' : 'library.selectOn'));
          }
          break;
        case 'c':
        case 't':
        case 'm':
        case 'n': {
          const intent = key === 'c' ? 'category' : key === 't' ? 'tag' : key === 'm' ? 'collection' : 'note';
          // With Shift: what was chosen last, again. The menu opens when there is nothing to repeat.
          const exists = (id: string) => (intent === 'category' ? !!lib.categoryMap.get(id)?.enabled : lib.collectionMap.has(id));
          if (e.shiftKey && intent !== 'note' && acting.length && repeatChoice(intent, acting, exists)) {
            e.preventDefault();
            break;
          }
          if (selected.length && intent !== 'note') {
            e.preventDefault();
            useUi.getState().requestEditor(intent, 'bulk');
          } else if (current) {
            e.preventDefault();
            if (activeId !== current.id) openDetail(current.id);
            useUi.getState().requestEditor(intent, 'detail');
          }
          break;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lib.byId, singleKeys, route.scope.kind, goTo, onToggleSelect]); // eslint-disable-line react-hooks/exhaustive-deps

  // "/" focuses search
  useEffect(() => {
    if (!singleKeys) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || inOverlay(e.target)) return;
      e.preventDefault();
      searchRef.current?.focus({ preventScroll: true });
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [singleKeys]);

  /*
   * The results are one Tab stop. Every card has buttons of its own, so Tab is steered:
   * coming in lands on the current post, Tab walks that post's own controls, and from its
   * last control (or Shift+Tab on the post itself) focus leaves the list instead of
   * crawling through every other card.
   */
  const beforeList = useRef<HTMLSpanElement>(null);
  const afterList = useRef<HTMLSpanElement>(null);
  const tabbing = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      tabbing.current = e.key === 'Tab';
      byKey.current = true;
    };
    const onPointer = () => {
      tabbing.current = byKey.current = false;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, []);
  const onListKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    const post = target.closest<HTMLElement>('[data-id]');
    if (!post) return;
    const stops = [post, ...post.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')].filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0);
    const i = stops.indexOf(target);
    // Focus a silent marker next to the list; the browser's own Tab then continues from there.
    if (!e.shiftKey && i === stops.length - 1) afterList.current?.focus({ preventScroll: true });
    else if (e.shiftKey && i <= 0) {
      // The table's header is one Tab stop above the rows (select all; the arrow keys reach the sorting columns from it).
      const header = e.currentTarget.querySelector<HTMLElement>('thead [role="checkbox"]');
      if (header) {
        e.preventDefault();
        header.focus();
      } else beforeList.current?.focus({ preventScroll: true });
    }
  };

  // Stable callbacks keep memoized cards from re-rendering on every state change.
  const onSearch = useCallback(
    (q: string) => {
      followSearch({ q, sort: useUi.getState().sort });
      openDetail(null);
      // After the panel has handed focus back, put it in the search box; on touch on the title, where no keyboard comes up over the posts.
      const touch = window.matchMedia('(pointer: coarse)').matches;
      setTimeout(() => (touch ? focusTitle() : searchRef.current?.focus({ preventScroll: true })), 0);
    },
    [openDetail],
  );
  const onOpen = useCallback(
    (id: string) => {
      setFocus(id);
      openDetail(id);
    },
    [setFocus, openDetail],
  );

  // Inside a collection its own name says nothing on a card; the others the post is in do.
  const here = route.scope.kind === 'collection' ? route.scope.value : undefined;
  const cardCollections = useMemo(() => (here && lib.collectionMap.has(here) ? new Map([...lib.collectionMap].filter(([id]) => id !== here)) : lib.collectionMap), [lib.collectionMap, here]);

  const layoutProps: LayoutProps = {
    resetKey,
    items,
    held,
    categoryMap: lib.categoryMap,
    collectionMap: cardCollections,
    highlight,
    selection,
    focusId: focusId ?? activeId,
    openId: docked ? activeId : null,
    selectMode: selecting,
    showSummary: settings.showSummaries,
    showMetrics: settings.showMetrics,
    density,
    sort: effectiveSort,
    onSort: pickSort,
    onOpen,
    onToggleSelect,
    onSearch,
  };

  usePaintMark('route:library:painted', !lib.loading, routeKey);
  usePaintMark('search:painted', !lib.loading && !!query, query);

  // What acts on the whole view acts on the posts it shows, once all of them are here.
  const cannotAct = lib.partial || !shown.length;
  const unread = shown.filter((b) => !b.read);
  const markAllRead = () => {
    holder.byHand(unread.map((b) => b.id));
    holder.clear();
    void readPosts(unread, true);
  };
  /** What "Organize N with AI" sends: these posts and no others. */
  const pendingAi = shown.filter((b) => !b.aiAt && !b.partial);
  const sortLabel = tOr(`sort.${effectiveSort}`, SORT_LABELS[effectiveSort]);
  // Why a search found nothing, in the user's terms: an operator is never quoted back as a word the posts "don't contain".
  const emptyReason = useMemo(() => {
    if (items.length || !filterQuery.trim()) return '';
    // A phrase keeps its quotes beside other words.
    const words = [pq.text, ...pq.phrases.map((p) => (pq.text || pq.phrases.length > 1 ? `"${p}"` : p))].join(' ').trim();
    // from: with nobody in the library to match (alone, or as every side of an OR) is the reason by itself.
    const nobody = (term: AuthorTerm) => !lib.bookmarks.some((b) => authorMatches(b.author, term));
    const unknown =
      pq.fromTerms.length && pq.fromTerms.every(nobody)
        ? pq.fromTerms[0]
        : pq.any.find((group) => group.every((alt) => alt.fromTerms.length === 1 && !alt.text && nobody(alt.fromTerms[0]!)))?.[0]?.fromTerms[0];
    if (unknown) return t('library.noAuthorMatch', { name: unknown.value });
    if (!activeFilters && pq.exclude.length) {
      if (!words) return t('library.noFilterMatch');
      // The posts have the word, and one with a minus hides them all.
      if (narrow({ ...pq, exclude: [], excludeExact: [] }).some((b) => !scores || scores.has(b.id))) return t('library.noMatchExcluded', { query: words, excluded: withoutFilters({ ...pq, text: '', phrases: [] }) });
    }
    if (!activeFilters) return t('library.noMatchFor', { query: words || filterQuery.trim() });
    return words ? t('library.noMatchWithFilters', { query: words }) : t('library.noFilterMatch');
  }, [items.length, filterQuery, pq, narrow, scores, lib.bookmarks, activeFilters, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const emptyLibrary = !lib.loading && !lib.partial && !lib.counts.total;
  const emptyView = !lib.loading && !lib.partial && !items.length;
  /** Posts that match a search which found nothing in this view: in the library, and in the Archive. */
  const elsewhere = useMemo(() => {
    if (!emptyView || !filterQuery.trim()) return { library: 0, archive: 0 };
    const hits = applyOperators(lib.bookmarks, pq, ctx).filter((b) => !scores || scores.has(b.id));
    const archive = hits.filter((b) => b.archived).length;
    return { library: hits.length - archive, archive };
  }, [emptyView, filterQuery, pq, ctx, scores, lib.bookmarks]);
  const inLibrary = elsewhere.library > 0 && route.scope.kind !== 'all';
  const inArchive = !inLibrary && elsewhere.archive > 0 && route.scope.kind !== 'archived';
  /** This view would have posts, were they not in the Archive. */
  const allArchived = emptyView && !filtering && route.scope.kind !== 'unread' && lib.bookmarks.some((b) => b.archived && matchesScope(b, route.scope, true));
  const onlySaved = !!savedName && query.trim() === `saved:${savedRaw}`;
  // Emptied while the reader was looking at it, by what they did to its posts: the search was right, and the words say where they went.
  const gone = emptyView && filled.current.list === listKey && (filtering || route.scope.kind !== 'unread') ? filled.current.ids.map((id) => lib.byId.get(id)) : null;
  const emptied = !gone ? '' : t(gone.every((b) => !b) ? 'library.emptiedRemoved' : gone.every((b) => b?.archived) && route.scope.kind !== 'archived' && !asksForArchived(pq) ? 'library.emptiedArchive' : 'library.emptiedMoved');
  const cleared = withoutFilters(pq);
  const canClearFilters = !!cleared && operatorCount(parseQuery(cleared)) < activeFilters;
  const searchAgain = (q: string) => {
    setQuery(q);
    searchRef.current?.focus({ preventScroll: true });
  };
  const emptyBody = (): string => {
    if (allArchived) return t('library.allArchived');
    switch (route.scope.kind) {
      case 'unread':
        return t('library.caughtUp');
      case 'archived':
        return t(singleKeys ? 'library.emptyArchiveKey' : 'library.emptyArchive');
      case 'starred':
        return t(singleKeys ? 'library.emptyStarredKey' : 'library.emptyStarred');
      case 'collection':
        return t('library.emptyCollection');
      case 'category':
        return t('library.emptyCategory');
      case 'tag':
        return t('library.emptyTag');
      case 'author':
        return t('library.emptyAuthor');
      default:
        return t('library.emptyKind');
    }
  };

  return (
    <Page width="full" className="relative pb-28">
      <LibraryBar>
        {(fit) => {
          const title = <ScopeTitle route={route} count={count} of={filtering || view === 'gallery' ? total : undefined} fit={fit} search={fit === 'wide' && filtering ? <SavedSearchButton {...savedSearch} /> : undefined} />;
          // A library with nothing in it has nothing to search, sort or filter: the page is its title and one way forward.
          if (emptyLibrary) return { title };
          const stack = fit === 'stack';
          const search = (
            <div role="search" className={cn('flex h-9 min-w-0 items-center gap-0.5', stack ? 'mb-2 basis-full' : fit === 'tight' ? 'ml-3 flex-1' : 'max-w-[460px] flex-[1.6]')}>
              <div className="relative min-w-0 grow">
                <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" />
                <Input
                  ref={searchRef}
                  type="search"
                  value={typed}
                  aria-label={t('library.searchLabel')}
                  aria-keyshortcuts={singleKeys ? '/' : undefined}
                  onChange={(e) => setTyped(e.target.value)}
                  {...suggestions.field}
                  {...suggestions.listeners}
                  onBlur={suggestions.leave}
                  onKeyDown={(e) => {
                    // Enter and the arrows belong to an input method while it is composing (Hindi, for one).
                    if (e.nativeEvent.isComposing) return;
                    if (suggestions.onKey(e)) return;
                    if (e.key === 'Escape') {
                      if (typed) setTyped('');
                      else (e.target as HTMLInputElement).blur();
                    }
                    if (e.key === 'Enter' || e.key === 'ArrowDown') {
                      const first = shown[0];
                      if (first) {
                        e.preventDefault();
                        goTo(first.id);
                      }
                    }
                  }}
                  placeholder={t(fit === 'wide' ? 'library.searchPlaceholder' : 'library.searchShort')}
                  className={cn('h-9 border-transparent text-ellipsis bg-tile pl-9 text-[13px] hover:bg-tile-hover focus:bg-panel max-sm:text-[16px] [&::-webkit-search-cancel-button]:hidden', speaking ? 'pr-26 @min-[560px]:pr-38 @min-[680px]:@max-[859px]:pr-26' : 'pr-18 @min-[560px]:pr-32 @min-[680px]:@max-[859px]:pr-18')}
                  spellCheck={false}
                  autoComplete="off"
                />
                {suggestions.panel}
                <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
                  {/* An empty field can be spoken into; one with words can be cleared. */}
                  <VoiceSearchButton className={typed && !speaking ? 'hidden' : undefined} purpose={t('library.voiceSearch')} onListeningChange={setSpeaking} onResult={(text) => text && setTyped(text)} />
                  {typed && !speaking ? (
                    <Tip label={t('library.clearSearch')} shortcut="Esc">
                      <button type="button" onClick={() => (setTyped(''), searchRef.current?.focus({ preventScroll: true }))} className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" aria-label={t('library.clearSearch')}>
                        <X className="size-3.5" />
                      </button>
                    </Tip>
                  ) : null}
                  <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        aria-label={activeFilters ? t('library.filtersOn', { count: activeFilters }) : t('library.filters')}
                        className={cn('inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1.5 text-[12px] font-medium hover:bg-hover hover:text-fg active:bg-active', activeFilters ? 'text-accent' : 'text-fg-2')}
                      >
                        <SlidersHorizontal aria-hidden className="size-4" />
                        <span className="@max-[559px]:hidden @min-[680px]:@max-[859px]:hidden">{t('library.filters')}</span>
                        {activeFilters ? <span className="tabular-nums">{activeFilters}</span> : null}
                      </button>
                    </PopoverTrigger>
                    <FiltersPopover
                      query={query}
                      pq={parseQuery(query)}
                      setQuery={setQuery}
                      onPickOperator={(op) => {
                        const next = beginOperator(query, op);
                        operatorBegun.current = next.back;
                        setQuery(next.query);
                        // On a phone they are a sheet, which keeps the focus for as long as it is open.
                        setFiltersOpen(false);
                      }}
                      onCloseAutoFocus={(e) => {
                        const back = operatorBegun.current;
                        const el = searchRef.current;
                        operatorBegun.current = null;
                        if (back === null || !el) return;
                        e.preventDefault();
                        el.focus({ preventScroll: true });
                        suggestions.offer();
                        el.setSelectionRange(el.value.length - back, el.value.length - back);
                      }}
                    />
                  </Popover>
                </div>
              </div>
            </div>
          );
          const icon = stack ? 'h-11 w-10 rounded-lg max-sm:h-11 max-sm:w-10 [&_svg]:size-[18px]' : '';
          const layouts = (
            <>
              <MenuLabel>{t('library.layout')}</MenuLabel>
              <MenuRadioGroup value={view} onValueChange={(v) => setView(v as ViewMode)}>
                {viewOptions.map((v) => (
                  <MenuRadioItem key={v.id} value={v.id}>
                    {v.icon} {t(v.label)}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </>
          );
          const actions = (
            <div className={cn('ml-auto flex shrink-0 items-center', stack ? '-mr-2.5' : 'gap-1')}>
              <Menu>
                <MenuTrigger asChild>
                  <Button size="sm" variant="ghost" className={cn('px-2', icon)} aria-label={`${t('library.sortBy')}: ${sortLabel}`}>
                    <ArrowUpDown />
                    {/* Every label is laid out in the same cell, so the control is as wide as the longest one and
                        the toolbar does not move when "Recently saved" becomes "Best match" mid-typing. */}
                    <span className="hidden text-left @min-[920px]:inline-grid">
                      {SORT_MENU.filter((k) => k !== effectiveSort).map((k) => (
                        <span key={k} aria-hidden className="invisible col-start-1 row-start-1 whitespace-nowrap">
                          {tOr(`sort.${k}`, SORT_LABELS[k])}
                        </span>
                      ))}
                      <span className="col-start-1 row-start-1 whitespace-nowrap">{sortLabel}</span>
                    </span>
                  </Button>
                </MenuTrigger>
                <MenuContent className="w-48">
                  <MenuLabel>{t('library.sortBy')}</MenuLabel>
                  <MenuRadioGroup value={effectiveSort} onValueChange={(v) => pickSort(v as SortKey)}>
                    {/* The table's column headers can pick a few more orders; one of those is listed while it is active. */}
                    {(SORT_MENU.includes(effectiveSort) ? SORT_MENU : [...SORT_MENU, effectiveSort])
                      .filter((k) => k !== 'relevance' || scores)
                      .map((k) => (
                        <MenuRadioItem key={k} value={k}>
                          {tOr(`sort.${k}`, SORT_LABELS[k])}
                        </MenuRadioItem>
                      ))}
                  </MenuRadioGroup>
                </MenuContent>
              </Menu>

              {/* Layouts: the one segmented control (arrow keys move and pick; 1–4 from anywhere). */}
              {fit === 'wide' ? (
                <Segmented<ViewMode> label={t('library.layout')} iconOnly value={view} onChange={setView} options={viewOptions.map((v) => ({ value: v.id, label: t(v.label), icon: v.icon }))} />
              ) : fit === 'tight' ? (
                <Menu>
                  <Tip label={`${t('library.layout')}: ${t(VIEW_OPTIONS.find((v) => v.id === view)!.label)}`}>
                    <MenuTrigger asChild>
                      <Button size="icon-sm" variant="ghost" data-layout-menu aria-label={`${t('library.layout')}: ${t(VIEW_OPTIONS.find((v) => v.id === view)!.label)}`}>
                        {VIEW_OPTIONS.find((v) => v.id === view)!.icon}
                      </Button>
                    </MenuTrigger>
                  </Tip>
                  <MenuContent className="w-48">{layouts}</MenuContent>
                </Menu>
              ) : null}

              {/* Select and more: one group of icon actions. */}
              <div className={cn('flex items-center', !stack && 'gap-0.5')}>
                <BarTip stack={stack} label={selecting ? t('library.doneSelecting') : t('library.selectPosts')} shortcut={singleKeys ? 'X' : undefined}>
                  <Button size="icon-sm" variant={selecting ? 'soft' : 'ghost'} aria-pressed={selecting} aria-keyshortcuts={singleKeys ? 'X' : undefined} onClick={() => setSelectMode(!selecting)} aria-label={t('library.selectMode')} className={icon}>
                    <ListChecks />
                  </Button>
                </BarTip>

                <Menu>
                  <BarTip stack={stack} label={t('common.more')}>
                    <MenuTrigger asChild>
                      <Button size="icon-sm" variant="ghost" aria-label={t('common.more')} className={icon}>
                        <Ellipsis />
                      </Button>
                    </MenuTrigger>
                  </BarTip>
                  <MenuContent className="w-60">
                    {fit !== 'wide' && filtering ? <SavedSearchGroup {...savedSearch} /> : null}
                    {/* A phone's bar has no room for the layouts: they are here instead. */}
                    {stack ? (
                      <>
                        {layouts}
                        <MenuSeparator />
                      </>
                    ) : null}
                    <MenuItem disabled={lib.partial || !unread.length} onSelect={markAllRead}>
                      <CheckCheck /> {t('library.markAllRead')}
                    </MenuItem>
                    {HAS_AI && aiAvailable ? (
                      <MenuItem disabled={cannotAct} onSelect={() => askToSort(shown)}>
                        <Bot /> {t('library.reorganizeAi')}
                      </MenuItem>
                    ) : null}
                    {view === 'list' || view === 'table' ? (
                      <MenuCheckItem
                        checked={density === 'compact'}
                        onCheckedChange={(on) => {
                          // On a phone the table is compact by itself: roomier rows are the list.
                          if (tableAsList) setView('list');
                          void updateSettings({ density: on ? 'compact' : 'comfortable' });
                        }}
                      >
                        {t('library.compact')}
                      </MenuCheckItem>
                    ) : null}
                    <MenuSeparator />
                    <MenuLabel>{t('library.exportView')}</MenuLabel>
                    <ExportItems posts={shown} context={exportCtx} disabled={cannotAct} />
                  </MenuContent>
                </Menu>
              </div>
            </div>
          );
          return { title, search, actions };
        }}
      </LibraryBar>

      {/* Nothing here to filter: an empty Archive is its title and how to use it. */}
      {emptyLibrary || (!lib.loading && !lib.partial && !scoped.length && !filtering) ? null : (
        <>
          <FilterRow label={t('library.quickFilters')} start={author?.who}>
            {author ? (
              // 32px to see, 44 to hit.
              <Toolbar.Button data-op="from" onClick={() => (setQuery(author.rest.trim()), focusTitle())} className="group/author inline-flex h-11 shrink-0 items-center rounded-full pr-1 focus-visible:outline-none" aria-label={t('library.removeFilter', { name: authorName })}>
                <span className="inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-full bg-accent-soft pr-2.5 pl-3 text-[13px] font-medium text-accent group-focus-visible/author:outline-2 group-focus-visible/author:-outline-offset-2 group-focus-visible/author:outline-ring group-focus-visible/author:outline-solid [&_svg]:size-3.5 [&_svg]:shrink-0">
                  <span className="truncate">{authorName}</span>
                  <X aria-hidden />
                </span>
              </Toolbar.Button>
            ) : null}
            {savedName ? (
              <Toolbar.Button data-op="saved" onClick={() => setQuery(setOperator(query, ['saved', 'saved_after'], null))} className={pillCls(true)} aria-label={t('library.removeFilter', { name: savedName })}>
                {savedName}
                <X aria-hidden />
              </Toolbar.Button>
            ) : null}
            {QUICK_FILTERS.map((f) => {
              const on = hasOperator(query, f.op);
              return (
                <Toolbar.Button key={f.op} aria-pressed={on} data-op={f.op} onClick={() => setQuery(toggleOperator(query, f.op))} className={pillCls(on)}>
                  {t(f.label)}
                </Toolbar.Button>
              );
            })}
            {showCategories ? <span aria-hidden className="mx-1.5 h-3.5 w-px shrink-0 bg-line-strong" /> : null}
            {showCategories
              ? pills.map(([id, n]) => {
                const c = lib.categoryMap.get(id);
                if (!c) return null;
                const on = chosenCategories.has(id);
                return (
                  <Toolbar.Button key={id} aria-pressed={on} data-op={`cat:${id}`} onClick={() => toggleCategory(id)} className={pillCls(on)}>
                    {catName(c)}
                    <span className="text-[12px] font-normal tabular-nums">{fmtNumber(n)}</span>
                  </Toolbar.Button>
                );
              })
              : null}
            {HAS_AI && aiAvailable && !lib.partial && pendingAi.length > 0 ? (
              <Toolbar.Button
                onClick={() => askToSort(pendingAi, false)}
                className={cn(pillCls(false), 'ml-auto font-medium text-fg-2')}
              >
                {t('library.organizeAi', { count: pendingAi.length })}
              </Toolbar.Button>
            ) : null}
          </FilterRow>
        </>
      )}

      {picked ? null : <SearchNotes pq={wholeQuery} shown={notes.shown} close={notes.close} setQuery={setQuery} />}
      {picked ? (
        <p data-only-selected role="status" className="mt-2 text-[13px] leading-5 text-muted">
          {t('bulk.onlySelected')}{' '}
          <button type="button" onClick={() => (setPicked(null), focusTitle())} className="rounded font-medium text-fg-2 underline decoration-line-strong underline-offset-4 hover:text-fg hover:decoration-current">
            {t('bulk.backToList')}
          </button>
        </p>
      ) : null}
      {view === 'gallery' && shown.length > 0 && shown.length < items.length ? (
        <p data-gallery-note className="mt-2 text-[13px] leading-5 text-muted">
          {t('library.galleryOnly')}{' '}
          <button type="button" onClick={() => setView('grid')} className="rounded font-medium text-fg-2 underline decoration-line-strong underline-offset-4 hover:text-fg hover:decoration-current">
            {t('ask.showAll', { count: fmtNumber(items.length) })}
          </button>
        </p>
      ) : null}

      {/* Before the results in the DOM, so the actions are one Shift+Tab from a selected post. */}
      <BulkBar items={shown} onShowSelected={() => (setPicked(new Set(useUi.getState().selection)), window.scrollTo({ top: 0 }))} aiAvailable={aiAvailable} onAi={onAi} exportContext={exportCtx} />

      <span ref={beforeList} tabIndex={-1} className="sr-only" />
      <div
        className="mt-4"
        onKeyDown={onListKeyDown}
        onFocusCapture={(e) => {
          const target = e.target as HTMLElement;
          const from = e.relatedTarget as Node | null;
          // Tab never lands inside some other post: it goes to the current one, wherever DOM order pointed.
          const post = target.closest?.('[data-id]');
          if (tabbing.current && post && post !== (from instanceof Element ? from.closest('[data-id]') : null)) {
            const stop = e.currentTarget.querySelector<HTMLElement>('[data-id][tabindex="0"]');
            if (stop && stop !== post) {
              stop.focus();
              return;
            }
          }
          const id = post?.getAttribute('data-id');
          if (id && id !== useUi.getState().focusId) setFocus(id);
        }}
      >
        {lib.loading || (lib.partial && !shown.length) ? (
          <LoadingPosts view={view} />
        ) : !lib.counts.total ? (
          <>
            <EmptyState title={t('library.emptyTitle')} action={<EmptyLibraryActions />}>
              {t('library.emptyBody')}
            </EmptyState>
            <EmptyPreview screen="library" />
          </>
        ) : !items.length ? (
          <EmptyState
            icon={filtering && !emptied ? <SearchX /> : route.scope.kind === 'archived' ? <Archive /> : route.scope.kind === 'starred' ? <Star /> : route.scope.kind === 'unread' ? <CheckCheck /> : <Bookmark />}
            title={t(emptied ? 'library.emptiedTitle' : filtering ? 'library.noMatches' : route.scope.kind === 'unread' ? 'library.noUnread' : 'library.nothingHere')}
            action={
              emptied ? (
                <>
                  {inArchive || allArchived ? (
                    <Button variant="secondary" onClick={() => navigate(withLibraryAddress('#/library/archived', { q: query, sort: 'saved' }))}>
                      {t(filtering ? 'library.searchArchive' : 'home.openArchive')}
                    </Button>
                  ) : null}
                  <Button variant={inArchive || allArchived ? 'ghost' : 'secondary'} onClick={() => searchLibrary('')}>
                    {t('library.viewAll')}
                  </Button>
                </>
              ) : filtering ? (
                // Two at most: where the search does find something, then the way back from it.
                <>
                  {inLibrary ? (
                    <Button variant="secondary" onClick={() => searchLibrary(query)}>
                      {t('library.searchAll')}
                    </Button>
                  ) : inArchive ? (
                    <Button variant="secondary" onClick={() => navigate(withLibraryAddress('#/library/archived', { q: query, sort: 'saved' }))}>
                      {t('library.searchArchive')}
                    </Button>
                  ) : null}
                  {canClearFilters ? (
                    <Button variant={inLibrary || inArchive ? 'ghost' : 'secondary'} onClick={() => searchAgain(cleared)}>
                      {t('library.clearFilters')}
                    </Button>
                  ) : null}
                  {canClearFilters && (inLibrary || inArchive) ? null : (
                    <Button variant={canClearFilters || inLibrary || inArchive ? 'ghost' : 'secondary'} onClick={() => searchAgain('')}>
                      {t(pq.text || pq.phrases.length ? 'library.clearSearch' : 'library.clearFilters')}
                    </Button>
                  )}
                </>
              ) : allArchived ? (
                <Button variant="secondary" onClick={() => navigate('#/library/archived')}>
                  {t('home.openArchive')}
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => navigate('#/library/all')}>
                  {t('library.viewAll')}
                </Button>
              )
            }
          >
            {emptied ? (
              emptied
            ) : filtering ? (
              <>
                {onlySaved ? t('library.noneSaved', { when: savedName }) : emptyReason}
                {inArchive ? <p>{t('library.archivedMatch', { count: elsewhere.archive })}</p> : null}
                {inLibrary || inArchive || onlySaved ? null : <StaleHint />}
              </>
            ) : (
              emptyBody()
            )}
          </EmptyState>
        ) : view === 'grid' ? (
          <MasonryGrid {...layoutProps} />
        ) : view === 'list' ? (
          <ListLayout {...layoutProps} />
        ) : view === 'table' ? (
          <TableLayout {...layoutProps} />
        ) : (
          <GalleryLayout {...layoutProps} />
        )}
      </div>

      <span ref={afterList} tabIndex={-1} className="sr-only" />

      <DetailPanel items={shown} highlight={highlight} onSearch={onSearch} />
    </Page>
  );
}

/** The quick filters: one Tab stop, ←/→ move between them. Their words line up with the title. */
function FilterRow({ label, start, children }: { label: string; start?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Something new stands first: the row shows its beginning.
  useLayoutEffect(() => void (start && ref.current?.scrollTo({ left: 0 })), [start]);
  return (
    <Toolbar.Root asChild>
      <ScrollStrip ref={ref} label={label} className="-mx-2.5 gap-0.5">
        {children}
      </ScrollStrip>
    </Toolbar.Root>
  );
}

const LOADING_TILES = [148, 312, 196, 124, 268, 172, 340, 136, 220, 296, 160, 244];

/** The shape of what is coming, in the tile tone: a wall for the grid and gallery, lines for the rest. */
function LoadingPosts({ view }: { view: ViewMode }) {
  const t = useT();
  const rows = view === 'list' || view === 'table';
  // The widths the posts will have (Layouts): with others the wall changes its columns under the eye.
  const { min, max, gap } = view === 'gallery' ? galleryColumns() : { min: 290, max: 5, gap: 12 };
  return (
    <div data-loading aria-busy="true">
      <span className="sr-only">{t('library.loading')}</span>
      {rows ? (
        <div aria-hidden className="space-y-2">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="skeleton h-14 rounded-xl" />
          ))}
        </div>
      ) : (
        <div aria-hidden style={{ columns: `${min}px ${max}`, columnGap: gap }}>
          {LOADING_TILES.map((height, i) => (
            <div key={i} className="skeleton break-inside-avoid rounded-xl" style={{ height, marginBottom: gap }} />
          ))}
        </div>
      )}
    </div>
  );
}
