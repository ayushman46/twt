import {
  ArrowUpDown,
  Bookmark,
  CheckCheck,
  ChevronRight,
  ClipboardCopy,
  Ellipsis,
  ExternalLink,
  FileText,
  Film,
  Images,
  LayoutGrid,
  Link2,
  List,
  ListChecks,
  ListTree,
  Pencil,
  Search,
  SearchX,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Table2,
  Trash,
  X,
} from 'lucide-react';
import { Toolbar } from 'radix-ui';
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { catDescription, catName, tMaybe, tOr, useT, type ExtraKey, type MessageKey } from '@/i18n';
import { DEMO_PREFIX } from '@/lib/demo';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian, type ExportContext } from '@/lib/export';
import { fmtNumber } from '@/lib/format';
import { archivePosts, deleteTagEverywhere, focusPost, readPosts, removePosts, starPosts } from '@/lib/library-ops';
import { applyOperators, authorMatches, foldText, matchesScope, OPERATOR_HELP, parseQuery, SORT_LABELS, SORT_MENU, sortBookmarks, type AuthorTerm, type ParsedQuery, type SortKey } from '@/lib/query';
import { usePaintMark } from '@/lib/perf';
import { searchIndex } from '@/lib/scan-search';
import { restoreScroll, saveLibraryScroll, takePendingScroll, writeLibraryAddress } from '@/lib/url-state';
import { updateSettings, type Settings, type ViewMode } from '@/lib/storage';
import type { Bookmark as Post } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { navigate, type Route } from '@/hooks/route';
import { announce, inOverlay, isControlTarget, isTypingTarget, rangeIds, useUi } from '@/store/ui';
import { Avatar } from '@/components/Brand';
import { BulkBar } from '@/components/BulkBar';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { CollectionGlyph } from '@/components/CollectionGlyph';
import { DetailPanel } from '@/components/DetailPanel';
import { GalleryLayout, ListLayout, MasonryGrid, TableLayout, type LayoutProps } from '@/components/Layouts';
import { SyncButton } from '@/components/SyncControl';
import { virtualRegistry } from '@/components/VirtualMasonry';
import { Menu, MenuCheckItem, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Popover, PopoverContent, PopoverTrigger, Tip } from '@/components/ui/overlays';
import { Button, EmptyState, Input, Kbd, Page, PageHeader, Select, cn } from '@/components/ui/primitives';
import { Segmented } from '@/components/ui/segmented';
import { VoiceSearchButton } from '@/components/VoiceSearchButton';

const VIEW_OPTIONS: Array<{ id: ViewMode; label: MessageKey; icon: ReactNode }> = [
  { id: 'grid', label: 'view.grid', icon: <LayoutGrid /> },
  { id: 'list', label: 'view.list', icon: <List /> },
  { id: 'table', label: 'view.table', icon: <Table2 /> },
  { id: 'gallery', label: 'view.gallery', icon: <Images /> },
];

const QUICK_FILTERS: Array<{ op: string; label: MessageKey; icon: ReactNode }> = [
  { op: 'has:image', label: 'facet.image', icon: <Images /> },
  { op: 'has:video', label: 'facet.video', icon: <Film /> },
  { op: 'has:link', label: 'facet.link', icon: <Link2 /> },
  { op: 'is:thread', label: 'facet.thread', icon: <ListTree /> },
  { op: 'is:long', label: 'facet.long', icon: <FileText /> },
];

/** "Contains" toggles in the Filters popover. */
const HAS_FILTERS: Array<{ op: string; label: MessageKey; icon: ReactNode }> = [
  { op: 'has:image', label: 'facet.image', icon: <Images /> },
  { op: 'has:video', label: 'facet.video', icon: <Film /> },
  { op: 'has:link', label: 'facet.link', icon: <Link2 /> },
  { op: 'has:note', label: 'facet.note', icon: <StickyNote /> },
];

/** Presets of the Filters popover's "Saved" picker. Each one is the typed `saved:<value>` operator. */
type SavedWithin = 'any' | '7d' | '30d' | '90d' | '1y';
const SAVED_OPTIONS: Array<{ value: SavedWithin; label: MessageKey }> = [
  { value: 'any', label: 'library.saved.any' },
  { value: '7d', label: 'library.saved.7d' },
  { value: '30d', label: 'library.saved.30d' },
  { value: '90d', label: 'library.saved.90d' },
  { value: '1y', label: 'library.saved.1y' },
];

/** Neutral filter chip. The selected one takes the accent, nothing else is coloured. */
const chipCls = (on: boolean) =>
  cn(
    'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors [&_svg]:size-3.5',
    on ? 'border-transparent bg-accent-soft text-accent forced-colors:border-[Highlight]' : 'border-line bg-panel-2 text-fg-2 hover:bg-panel-3 hover:text-fg',
  );

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasOperator = (query: string, op: string) => new RegExp(`(^|\\s)${escapeRe(op)}(?=\\s|$)`, 'i').test(query);

function toggleOperator(query: string, op: string): string {
  const re = new RegExp(`(^|\\s)${escapeRe(op)}(?=\\s|$)`, 'i');
  if (re.test(query)) return query.replace(re, ' ').replace(/\s+/g, ' ').trim();
  return `${query.trim()} ${op}`.trim();
}

/** Replace every `key:value` for these keys with one new value (or none). Values with spaces are quoted. */
export function setOperator(query: string, keys: string[], value: string | null): string {
  const re = new RegExp(`(^|\\s)(?:${keys.map(escapeRe).join('|')}):(?:"[^"]*"|\\S+)`, 'gi');
  const rest = query.replace(re, ' ').replace(/\s+/g, ' ').trim();
  if (!value) return rest;
  return `${rest} ${keys[0]}:${/\s/.test(value) ? `"${value}"` : value}`.trim();
}

/** The raw value of the query's `saved:` operator ("7d", "2026-01-01"), or '' when there is none. */
export function savedOperator(query: string): string {
  const m = /(?:^|\s)saved(?:_after)?:(?:"([^"]*)"|(\S+))/i.exec(query);
  return (m?.[1] ?? m?.[2] ?? '').toLowerCase();
}

/** How many filters the query carries (for the Filters button). */
function operatorCount(q: ParsedQuery): number {
  return (
    q.any.length + q.from.length + q.notFrom.length + q.cats.length + q.notCats.length + q.tags.length + q.notTags.length + q.collections.length + q.has.length + q.notHas.length + q.is.length + q.notIs.length + q.lang.length + q.domains.length +
    (q.after !== undefined ? 1 : 0) + (q.before !== undefined ? 1 : 0) + (q.saved !== undefined ? 1 : 0) + (q.minLikes !== undefined ? 1 : 0) + (q.minViews !== undefined ? 1 : 0)
  );
}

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

function ScopeHeader({ route, count, of }: { route: Route; count: number; of?: number }) {
  const t = useT();
  const lib = useLibrary();
  const openCollectionDialog = useUi((s) => s.openCollectionDialog);
  const setRenameTag = useUi((s) => s.setRenameTag);
  const { scope } = route;
  let icon: ReactNode = null;
  const title = scopeTitle(route, lib, t);
  let description: ReactNode = null;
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
      icon = c ? (
        <>
          <CategoryGlyph category={c} />
        </>
      ) : null;
      description = c ? catDescription(c) : null;
      break;
    }
    case 'collection': {
      const c = lib.collectionMap.get(scope.value ?? '');
      icon = c ? (
        <>
          <CollectionGlyph collection={c} />
        </>
      ) : null;
      description = c?.description || (c?.xFolderId ? t('library.xFolder') : null);
      actions = c ? (
        <Button size="sm" variant="ghost" className="-mr-3" onClick={() => openCollectionDialog({ editId: c.id })}>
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
                void deleteTagEverywhere(lib.bookmarks, tag).then(() => navigate('#/library/all'));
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
      icon = <Avatar src={a?.avatar} name={a?.name ?? scope.value ?? ''} handle={scope.value ?? ''} size={40} />;
      description = `@${scope.value}`;
      const isDemo = lib.bookmarks.some((b) => b.author.handle === scope.value && b.id.startsWith(DEMO_PREFIX));
      actions = isDemo ? null : (
        <Button size="sm" variant="ghost" className="-mr-3" onClick={() => window.open(`https://x.com/${scope.value}`, '_blank', 'noopener')}>
          <ExternalLink /> {t('library.profile')}
        </Button>
      );
      break;
    }
  }

  return (
    <PageHeader
      icon={icon}
      title={title}
      badge={
        <span data-count={lib.partial ? undefined : count} className="tabular shrink-0 rounded-full bg-panel-2 px-2 py-0.5 text-[12px] font-medium text-muted">
          {lib.partial ? '…' : of !== undefined && of !== count ? t('library.countOf', { count: fmtNumber(count), total: fmtNumber(of) }) : fmtNumber(count)}
        </span>
      }
      subtitle={description ? <span className="line-clamp-1">{description}</span> : undefined}
      actions={actions ?? undefined}
    />
  );
}

/** One labelled native picker in the Filters popover (keyboard, screen reader and zoom friendly as is). */
function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(84px,0.4fr)_1fr] items-center gap-3">
      <label htmlFor={id} className="truncate text-[13px] text-fg-2">
        {label}
      </label>
      {/* A picker that is filtering takes the accent edge, like an active chip. */}
      <Select id={id} size="sm" value={value} onChange={(e) => onChange(e.target.value)} wrapperClassName="w-full" className={value ? 'border-accent text-fg' : 'text-fg-2'}>
        {children}
      </Select>
    </div>
  );
}

/** Point-and-click filters; the typed operators live under "Advanced search". */
function FiltersPopover({ query, pq, setQuery, onPickOperator }: { query: string; pq: ParsedQuery; setQuery: (q: string) => void; onPickOperator: (example: string) => void }) {
  const t = useT();
  const lib = useLibrary();
  const saved = savedOperator(query);
  const [advanced, setAdvanced] = useState(false);
  const advancedId = useId();
  const hasLabelId = useId();
  const active = operatorCount(pq);

  const categories = lib.categories.filter((c) => c.enabled);
  const byName = <T extends { id: string; name: string }>(v: string | undefined, list: T[]) => (v ? list.find((c) => c.id === v || foldText(c.name).startsWith(foldText(v))) : undefined);
  const category = byName(pq.cats[0], lib.categories)?.id ?? '';
  const collection = byName(pq.collections[0], lib.collections)?.id ?? '';
  const tag = pq.tags[0] ?? '';
  const author = pq.from[0] ?? '';
  const tags = useMemo(() => {
    const top = lib.tags.slice(0, 60).map(([name]) => name);
    return tag && !top.includes(tag) ? [tag, ...top] : top;
  }, [lib.tags, tag]);
  const authors = useMemo(() => {
    const top = [...lib.authors].sort((a, b) => b.count - a.count).slice(0, 60);
    return author && !top.some((a) => a.handle.toLowerCase() === author) ? [{ handle: author, name: '', avatar: '', verified: false, count: 0 }, ...top] : top;
  }, [lib.authors, author]);

  return (
    <PopoverContent align="end" aria-label={t('library.filters')} className="max-h-[min(80vh,var(--radix-popover-content-available-height))] w-[min(420px,calc(100vw-24px))] overflow-y-auto p-4">
      <div className="space-y-2.5">
        <FilterSelect label={t('common.category')} value={category} onChange={(v) => setQuery(setOperator(query, ['cat', 'category'], v || null))}>
          <option value="">{t('library.any')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {catName(c)}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label={t('common.tag')} value={tag} onChange={(v) => setQuery(setOperator(query, ['tag'], v || null))}>
          <option value="">{t('library.any')}</option>
          {tags.map((name) => (
            <option key={name} value={name}>
              #{name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          label={t('common.collection')}
          value={collection}
          onChange={(v) => setQuery(setOperator(query, ['in', 'collection'], v ? (lib.collectionMap.get(v)?.name ?? v).toLowerCase() : null))}
        >
          <option value="">{t('library.any')}</option>
          {lib.collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </FilterSelect>
        {/* Picking one author means that account only: the quoted form is the exact match. */}
        <FilterSelect label={t('library.filterAuthor')} value={author} onChange={(v) => setQuery(setOperator(query, ['from', 'by', 'author'], v ? `"${v}"` : null))}>
          <option value="">{t('library.any')}</option>
          {authors.map((a) => (
            <option key={a.handle} value={a.handle.toLowerCase()}>
              {a.name ? `${a.name} (@${a.handle})` : `@${a.handle}`}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label={t('library.filterSaved')} value={saved} onChange={(v) => setQuery(setOperator(query, ['saved', 'saved_after'], v || null))}>
          {SAVED_OPTIONS.map((o) => (
            <option key={o.value} value={o.value === 'any' ? '' : o.value}>
              {t(o.label)}
            </option>
          ))}
          {/* A date or period typed by hand (saved:2026-01-01, saved:2w) stays selectable. */}
          {saved && !SAVED_OPTIONS.some((o) => o.value === saved) ? <option value={saved}>{t('library.saved.custom', { when: saved })}</option> : null}
        </FilterSelect>
        <div className="grid grid-cols-[minmax(84px,0.4fr)_1fr] items-start gap-3 pt-0.5">
          <span id={hasLabelId} className="pt-1 text-[13px] text-fg-2">
            {t('library.filterHas')}
          </span>
          <div role="group" aria-labelledby={hasLabelId} className="flex flex-wrap gap-1.5">
            {HAS_FILTERS.map((f) => {
              const on = hasOperator(query, f.op);
              return (
                <button key={f.op} type="button" aria-pressed={on} onClick={() => setQuery(toggleOperator(query, f.op))} className={chipCls(on)}>
                  {f.icon}
                  {t(f.label)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
        <button
          type="button"
          aria-expanded={advanced}
          aria-controls={advancedId}
          onClick={() => setAdvanced((v) => !v)}
          className="-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-fg-2 hover:bg-hover hover:text-fg"
        >
          <ChevronRight aria-hidden className={cn('size-3.5 transition-transform motion-reduce:transition-none', advanced && 'rotate-90')} />
          {t('library.advanced')}
        </button>
        {active ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setQuery([pq.text, ...pq.phrases.map((p) => `"${p}"`)].join(' ').trim());
            }}
          >
            {t('library.clearFilters')}
          </Button>
        ) : null}
      </div>
      <div id={advancedId} hidden={!advanced} className="mt-2">
        <p className="px-1.5 pb-1.5 text-[12px] text-muted">{t('library.operatorsHint')}</p>
        {OPERATOR_HELP.map((o) => (
          <button key={o.op} type="button" onClick={() => onPickOperator(o.example)} className="flex w-full items-center gap-3 rounded-lg px-1.5 py-1.5 text-left hover:bg-hover">
            <code className="w-36 shrink-0 truncate font-mono text-[12px] text-fg">{o.example}</code>
            <span className="min-w-0 text-[12px] text-muted">{tOr(`op.${o.op}` as ExtraKey, o.description)}</span>
          </button>
        ))}
      </div>
    </PopoverContent>
  );
}

export function LibraryView({ route, settings, aiAvailable, onAi }: { route: Route; settings: Settings; aiAvailable: boolean; onAi: (ids?: string[]) => void }) {
  const t = useT();
  const lib = useLibrary();
  const query = useUi((s) => s.query);
  const setQuery = useUi((s) => s.setQuery);
  const sort = useUi((s) => s.sort);
  const setSort = useUi((s) => s.setSort);
  const viewState = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const selection = useUi((s) => s.selection);
  const clearSelection = useUi((s) => s.clearSelection);
  const focusId = useUi((s) => s.focusId);
  const setFocus = useUi((s) => s.setFocus);
  const openDetail = useUi((s) => s.openDetail);
  const activeId = useUi((s) => s.activeId);
  const selectMode = useUi((s) => s.selectMode);
  const setSelectMode = useUi((s) => s.setSelectMode);
  const searchRef = useRef<HTMLInputElement>(null);
  const view = viewState ?? settings.defaultView;
  const density = settings.density;
  const singleKeys = settings.singleKeyShortcuts;

  // Typing stays instant on big libraries: results follow the latest query at lower priority.
  const deferredQuery = useDeferredValue(query);
  const pq = useMemo(() => parseQuery(deferredQuery), [deferredQuery]);
  const scoped = useMemo(() => lib.bookmarks.filter((b) => matchesScope(b, route.scope)), [lib.bookmarks, route.scope]);
  const filtered = useMemo(
    () => applyOperators(scoped, pq, { categories: lib.categories, collections: lib.collections, matchText: (text) => searchIndex.search(text) }),
    [scoped, pq, lib.categories, lib.collections],
  );
  // The "Saved" picker writes the typed saved: operator; its presets get a friendly name wherever they are shown.
  const savedRaw = savedOperator(query);
  const savedName = savedRaw ? (SAVED_OPTIONS.some((o) => o.value === savedRaw) ? t(`library.saved.${savedRaw as Exclude<SavedWithin, 'any'>}`) : t('library.saved.custom', { when: savedRaw })) : '';
  const scores = useMemo(() => (pq.text.trim() ? searchIndex.search(pq.text) : null), [pq.text, lib.bookmarks]); // eslint-disable-line react-hooks/exhaustive-deps
  const effectiveSort: SortKey = scores && sort === 'saved' ? 'relevance' : !scores && sort === 'relevance' ? 'saved' : sort;
  const items = useMemo(() => {
    const matched = scores ? filtered.filter((b) => scores.has(b.id)) : filtered;
    return sortBookmarks(matched, effectiveSort, scores ?? undefined);
  }, [filtered, scores, effectiveSort]);

  const categoryBreakdown = useMemo(() => {
    if (route.scope.kind === 'category') return [];
    const counts = new Map<string, number>();
    for (const b of items) counts.set(b.category, (counts.get(b.category) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [items, route.scope.kind]);

  const highlight = pq.highlight;
  const routeKey = `${route.scope.kind}:${route.scope.value ?? ''}`;
  const resetKey = `${routeKey}|${query}|${effectiveSort}|${view}`;
  const filtering = !!query.trim();
  const activeFilters = operatorCount(pq);
  const title = scopeTitle(route, lib, t);
  const exportCtx: ExportContext = { name: route.scope.kind === 'all' && !filtering ? undefined : title, description: route.scope.kind === 'collection' ? lib.collectionMap.get(route.scope.value ?? '')?.description : undefined };

  // The gallery only shows posts with media, so the keyboard and the post panel walk just those.
  const shown = useMemo(() => (view === 'gallery' ? items.filter((b) => b.media.length) : items), [items, view]);

  // Latest values for the stable callbacks and the key handler.
  const live = useRef({ items: shown, selection, activeId, focusId, query, selectMode });
  live.current = { items: shown, selection, activeId, focusId, query, selectMode };
  /** The selection as it was when the range anchor was set: Shift+click / Shift+J extend from it. */
  const rangeBase = useRef<Set<string>>(new Set());
  const lastIndex = useRef(0);

  // Reset selection & focus when the view changes. A new view starts at the top; coming Back to one returns to where it was.
  useEffect(() => {
    setSelectMode(false);
    setFocus(null);
    const y = takePendingScroll();
    window.scrollTo({ top: 0 });
    if (y) return restoreScroll(y);
  }, [routeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The search and sort live in the address (#/library/all?q=…&sort=…), rewritten in place so typing adds no history.
  useEffect(() => {
    writeLibraryAddress({ q: query, sort });
  }, [query, sort, routeKey]);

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

  // Leaving the library ends select mode.
  useEffect(() => () => useUi.getState().setSelectMode(false), []);

  // Card entrance animation plays on the first paint only, never again on filter or sort changes.
  const [intro, setIntro] = useState(true);
  useEffect(() => {
    if (lib.loading) return;
    const timer = setTimeout(() => setIntro(false), 600);
    return () => clearTimeout(timer);
  }, [lib.loading]);

  // Tell screen-reader users what a search or filter did (not on first load: the count is in the heading).
  const announcedFor = useRef<string | null>(null);
  useEffect(() => {
    if (lib.loading || lib.partial) return;
    const key = `${routeKey}|${deferredQuery}`;
    if (announcedFor.current === null) {
      announcedFor.current = key;
      return;
    }
    if (announcedFor.current === key) return;
    announcedFor.current = key;
    announce(t('library.resultsAnnounce', { count: items.length }), 700);
  }, [items.length, deferredQuery, routeKey, lib.loading, lib.partial]); // eslint-disable-line react-hooks/exhaustive-deps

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

  /** Move the keyboard to a post: make it the Tab stop, scroll it into view and focus it. */
  const goTo = useCallback(
    (id: string) => {
      setFocus(id);
      // Virtualized layouts may not have the item mounted yet.
      if (!virtualRegistry.scrollToKey?.(id)) requestAnimationFrame(() => document.querySelector(`main [data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
      if (!live.current.activeId) focusPost([id], 30);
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
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target) || inOverlay(target)) return;
      const { items, selection, activeId, focusId, query, selectMode } = live.current;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const mod = e.metaKey || e.ctrlKey;

      if (mod && !e.altKey && !e.shiftKey && key === 'a') {
        if (activeId || !items.length) return;
        e.preventDefault();
        useUi.getState().setSelection(items.map((b) => b.id));
        rangeBase.current = new Set();
        return;
      }
      if (mod || e.altKey) return;
      // Enter and Space activate the focused button or link; they are not ours.
      const onControl = isControlTarget(target);
      if (onControl && (key === 'Enter' || key === ' ')) return;

      const onPost = target?.closest?.('[data-id]')?.getAttribute('data-id') ?? null;
      const nothingFocused = !target || target === document.body || target.tagName === 'MAIN' || target.tagName === 'H1';
      const currentId = activeId ?? onPost ?? (nothingFocused ? focusId : null);
      const idx = currentId ? items.findIndex((b) => b.id === currentId) : -1;
      const current = idx >= 0 ? items[idx] : undefined;
      const selected = !activeId && selection.size ? [...selection].map((id) => lib.byId.get(id)).filter((b): b is Post => !!b) : [];
      const acting = selected.length ? selected : current ? [current] : [];

      const move = (d: number, extend = false) => {
        const from = idx < 0 ? (d > 0 ? -1 : 1) : idx;
        const next = items[Math.max(0, Math.min(items.length - 1, from + d))];
        if (!next) return;
        if (activeId) {
          openDetail(next.id);
          setFocus(next.id);
          virtualRegistry.scrollToKey?.(next.id);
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

      // Arrow keys move between posts only from a post (or inside the open post), so they keep scrolling and driving toolbars elsewhere.
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        const inWidget = !!target?.closest?.('[role="radiogroup"], [role="toolbar"], [role="tablist"], [role="combobox"], [role="group"]');
        if (inWidget || (!activeId && !onPost)) return;
        if (activeId && onControl) return;
        e.preventDefault();
        move(key === 'ArrowDown' ? 1 : -1, e.shiftKey && !activeId);
        return;
      }
      if (key === 'Enter') {
        if (current && !activeId) {
          e.preventDefault();
          openDetail(current.id);
        }
        return;
      }
      if (key === 'Escape') {
        if (activeId) return; // the panel closes itself
        if (selection.size || selectMode) setSelectMode(false);
        else if (query) setQuery('');
        return;
      }
      if (!singleKeys) return;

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
          void readPosts(acting);
          break;
        case 'e':
          if (selected.length) {
            void archivePosts(selected, route.scope.kind !== 'archived');
            clearSelection();
          } else if (current) {
            if (activeId && idx >= items.length - 1) openDetail(null);
            else move(1);
            void archivePosts([current], !current.archived);
          }
          break;
        case 'd':
          if (selected.length) {
            void removePosts(selected.map((b) => b.id));
            clearSelection();
          } else if (current) {
            if (activeId && idx >= items.length - 1) openDetail(null);
            else move(1);
            void removePosts([current.id]);
          }
          break;
        case 'x':
          if (activeId) break;
          if (current) onToggleSelect(current.id, e.shiftKey);
          else {
            setSelectMode(!selectMode);
            announce(t(selectMode ? 'library.selectOff' : 'library.selectOn'));
          }
          break;
        case 't':
        case 'm':
        case 'n': {
          const intent = key === 't' ? 'tag' : key === 'm' ? 'collection' : 'note';
          if (selected.length && intent !== 'note') {
            e.preventDefault();
            useUi.getState().requestEditor(intent, 'bulk');
          } else if (current) {
            e.preventDefault();
            if (!activeId) openDetail(current.id);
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
      searchRef.current?.focus();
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
    };
    const onPointer = () => {
      tabbing.current = false;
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
      setQuery(q);
      openDetail(null);
      // After the panel has handed focus back, put it in the search box.
      setTimeout(() => searchRef.current?.focus(), 0);
    },
    [setQuery, openDetail],
  );
  const onOpen = useCallback(
    (id: string) => {
      setFocus(id);
      openDetail(id);
    },
    [setFocus, openDetail],
  );

  const layoutProps: LayoutProps = {
    resetKey,
    items,
    categoryMap: lib.categoryMap,
    collectionMap: lib.collectionMap,
    highlight,
    selection,
    focusId: focusId ?? activeId,
    selectMode: selectMode || selection.size > 0,
    showSummary: settings.showSummaries,
    showMetrics: settings.showMetrics,
    density,
    intro,
    sort: effectiveSort,
    onSort: setSort,
    onOpen,
    onToggleSelect,
    onSearch,
  };

  usePaintMark('route:library:painted', !lib.loading, routeKey);
  usePaintMark('search:painted', !lib.loading && !!query, query);

  const unread = items.filter((b) => !b.read);
  const pendingAi = items.filter((b) => !b.aiAt && !b.partial).length;
  const sortLabel = tOr(`sort.${effectiveSort}`, SORT_LABELS[effectiveSort]);
  const selecting = selectMode || selection.size > 0;
  // Why a search found nothing, in the user's terms: an operator is never quoted back as a word the posts "don't contain".
  const emptyReason = useMemo(() => {
    if (items.length || !deferredQuery.trim()) return '';
    const words = [pq.text, ...pq.phrases].join(' ').trim();
    // from: with nobody in the library to match (alone, or as every side of an OR) is the reason by itself.
    const nobody = (term: AuthorTerm) => !lib.bookmarks.some((b) => authorMatches(b.author, term));
    const unknown =
      pq.fromTerms.length && pq.fromTerms.every(nobody)
        ? pq.fromTerms[0]
        : pq.any.find((group) => group.every((alt) => alt.fromTerms.length === 1 && !alt.text && nobody(alt.fromTerms[0]!)))?.[0]?.fromTerms[0];
    if (unknown) return t('library.noAuthorMatch', { name: unknown.value });
    if (!activeFilters) return t('library.noMatchFor', { query: words || deferredQuery.trim() });
    return words ? t('library.noMatchWithFilters', { query: words }) : t('library.noFilterMatch');
  }, [items.length, deferredQuery, pq, lib.bookmarks, activeFilters, t]);
  const emptyLibrary = !lib.loading && !lib.partial && !lib.counts.total;

  return (
    <Page className="relative pb-28">
      <ScopeHeader route={route} count={items.length} of={filtering ? scoped.length : undefined} />

      {/* A library with nothing in it has nothing to search, sort or filter: the page is its title and one way forward. */}
      {emptyLibrary ? null : (
        <>
          {/* Sits below the app's own mobile top bar (h-12, hidden from lg up). */}
          <div data-library-toolbar className="sticky top-12 z-20 -mx-5 mt-3 bg-bg px-5 py-3 sm:-mx-8 sm:px-8 lg:top-0">
            {/* Wide screens: one row. Phones: search and voice on the first row, sort and view controls beneath. */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Search and voice input: a full row on phones, the leading control on wider screens. */}
              <div role="search" className="flex min-w-0 grow basis-full items-center gap-2 sm:min-w-[220px] sm:basis-0">
                <div className="relative min-w-0 grow">
                  <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                  <Input
                    ref={searchRef}
                    type="search"
                    value={query}
                    aria-label={t('library.searchLabel')}
                    aria-keyshortcuts={singleKeys ? '/' : undefined}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        if (query) setQuery('');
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
                    placeholder={t('library.searchPlaceholder')}
                    className="h-9 rounded-lg border-line bg-panel pr-28 pl-9 text-[14px] shadow-none [&::-webkit-search-cancel-button]:hidden"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
                    {query ? (
                      <Tip label={t('library.clearSearch')} shortcut="Esc">
                        <button type="button" onClick={() => (setQuery(''), searchRef.current?.focus())} className="grid size-6 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" aria-label={t('library.clearSearch')}>
                          <X className="size-3.5" />
                        </button>
                      </Tip>
                    ) : singleKeys ? (
                      <span aria-hidden className="flex">
                        <Kbd>/</Kbd>
                      </span>
                    ) : null}
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          aria-label={activeFilters ? t('library.filtersOn', { count: activeFilters }) : undefined}
                          className={cn('inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium hover:bg-hover hover:text-fg', activeFilters ? 'text-accent' : 'text-fg-2')}
                        >
                          <SlidersHorizontal aria-hidden className="size-3.5" />
                          {t('library.filters')}
                          {activeFilters ? <span className="tabular-nums">{activeFilters}</span> : null}
                        </button>
                      </PopoverTrigger>
                      <FiltersPopover
                        query={query}
                        pq={parseQuery(query)}
                        setQuery={setQuery}
                        onPickOperator={(example) => {
                          setQuery(`${query.trim()} ${example}`.trim());
                          searchRef.current?.focus();
                        }}
                      />
                    </Popover>
                  </div>
                </div>
                <VoiceSearchButton className="shrink-0" purpose={t('library.voiceSearch')} onResult={(text) => text && setQuery(text)} />
              </div>

              <Menu>
                <MenuTrigger asChild>
                  <Button size="md" variant="ghost" className="text-fg-2 hover:text-fg" aria-label={`${t('library.sortBy')}: ${sortLabel}`}>
                    <ArrowUpDown />
                    {/* Every label is laid out in the same cell, so the control is as wide as the longest one and
                        the toolbar does not move when "Recently saved" becomes "Best match" mid-typing. */}
                    <span className="hidden text-left sm:inline-grid">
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
                  <MenuRadioGroup value={effectiveSort} onValueChange={(v) => setSort(v as SortKey)}>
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
              <Segmented<ViewMode>
                label={t('library.layout')}
                className="ml-auto"
                size="md"
                iconOnly
                value={view}
                onChange={setView}
                options={VIEW_OPTIONS.map((v) => ({ value: v.id, label: t(v.label), icon: v.icon }))}
              />

              {/* Select and more: one group of icon actions. */}
              <div className="flex h-9 items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5">
                <Tip label={selecting ? t('library.doneSelecting') : t('library.selectPosts')} shortcut={singleKeys ? 'X' : undefined}>
                  <Button size="icon-sm" variant={selecting ? 'soft' : 'ghost'} aria-pressed={selecting} aria-keyshortcuts={singleKeys ? 'X' : undefined} onClick={() => setSelectMode(!selecting)} aria-label={t('library.selectMode')}>
                    <ListChecks />
                  </Button>
                </Tip>

                <Menu>
                  <Tip label={t('common.more')}>
                    <MenuTrigger asChild>
                      <Button size="icon-sm" variant="ghost" aria-label={t('common.more')}>
                        <Ellipsis />
                      </Button>
                    </MenuTrigger>
                  </Tip>
                  <MenuContent className="w-60">
                    <MenuItem disabled={!unread.length} onSelect={() => void readPosts(unread, true)}>
                      <CheckCheck /> {t('library.markAllRead')}
                    </MenuItem>
                    {aiAvailable ? (
                      <MenuItem disabled={!items.length} onSelect={() => onAi(items.map((b) => b.id))}>
                        <Sparkles /> {t('library.reorganizeAi')}
                      </MenuItem>
                    ) : null}
                    <MenuCheckItem checked={density === 'compact'} onCheckedChange={(on) => void updateSettings({ density: on ? 'compact' : 'comfortable' })}>
                      {t('library.compact')}
                    </MenuCheckItem>
                    <MenuSeparator />
                    <MenuLabel>{t('library.exportView')}</MenuLabel>
                    <MenuItem disabled={!items.length} onSelect={() => void copyMarkdown(items, exportCtx)}>
                      <ClipboardCopy /> {t('export.copyNotion')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void exportMarkdown(items, exportCtx)}>
                      {t('common.exportMd')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void exportCsv(items, exportCtx)}>
                      {t('common.exportCsv')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void exportObsidian(items, exportCtx)}>
                      {t('export.obsidian')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void exportJson(items, exportCtx)}>
                      {t('common.exportJson')}
                    </MenuItem>
                  </MenuContent>
                </Menu>
              </div>
            </div>
          </div>

          {/* One Tab stop; ←/→ move between the chips. */}
          <Toolbar.Root aria-label={t('library.quickFilters')} className="-mx-1 mt-3 flex items-center gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
            {savedName ? (
              <Toolbar.Button data-op="saved" onClick={() => setQuery(setOperator(query, ['saved', 'saved_after'], null))} className={chipCls(true)} aria-label={t('library.removeFilter', { name: savedName })}>
                {savedName}
                <X aria-hidden />
              </Toolbar.Button>
            ) : null}
            {QUICK_FILTERS.map((f) => {
              const on = hasOperator(query, f.op);
              return (
                <Toolbar.Button key={f.op} aria-pressed={on} data-op={f.op} onClick={() => setQuery(toggleOperator(query, f.op))} className={chipCls(on)}>
                  {f.icon}
                  {t(f.label)}
                </Toolbar.Button>
              );
            })}
            {categoryBreakdown.length > 1 ? <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-line-strong" /> : null}
            {categoryBreakdown.length > 1
              ? categoryBreakdown.slice(0, 10).map(([id, n]) => {
                  const c = lib.categoryMap.get(id);
                  if (!c) return null;
                  const op = `cat:${id}`;
                  const on = hasOperator(query, op);
                  return (
                    <Toolbar.Button key={id} aria-pressed={on} data-op={op} onClick={() => setQuery(toggleOperator(query, op))} className={chipCls(on)}>
                      <CategoryGlyph category={c} />
                      {catName(c)}
                      <span className={cn('tabular-nums', on ? 'text-accent' : 'text-muted')}>{n}</span>
                    </Toolbar.Button>
                  );
                })
              : null}
            {aiAvailable && pendingAi > 0 ? (
              <Toolbar.Button
                onClick={() => onAi()}
                className="ml-auto inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-accent-soft px-2.5 text-[12px] font-medium text-accent transition-colors hover:bg-accent/20 [&_svg]:size-3.5"
              >
                <Sparkles /> {t('library.organizeAi', { count: fmtNumber(pendingAi) })}
              </Toolbar.Button>
            ) : null}
          </Toolbar.Root>
        </>
      )}

      {scores?.partial && items.length ? (
        <p className="mt-3 text-[13px] text-muted" role="status">
          {t('library.partialMatch')}
        </p>
      ) : null}

      {/* Before the results in the DOM, so the actions are one Shift+Tab from a selected post. */}
      <BulkBar items={shown} aiAvailable={aiAvailable} onAi={(ids) => onAi(ids)} exportContext={exportCtx} />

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
        {lib.loading ? (
          <LoadingGrid />
        ) : !lib.counts.total ? (
          <EmptyState icon={<Bookmark />} title={t('library.emptyTitle')} action={<SyncButton hasData={false} size="lg" />}>
            {t('library.emptyBody')}
          </EmptyState>
        ) : !items.length ? (
          <EmptyState
            icon={<SearchX />}
            title={filtering ? t('library.noMatches') : t('library.nothingHere')}
            action={
              filtering ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                >
                  {pq.text || pq.phrases.length ? t('library.clearSearch') : t('library.clearFilters')}
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => navigate('#/library/all')}>
                  {t('library.viewAll')}
                </Button>
              )
            }
          >
            {savedName && query.trim() === `saved:${savedRaw}` ? t('library.noneSaved', { when: savedName }) : query ? emptyReason : route.scope.kind === 'unread' ? t('library.caughtUp') : t('library.addHere')}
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

function LoadingGrid() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4">
      {Array.from({ length: 9 }, (_, i) => (
        <div key={i} className="rounded-xl border border-line bg-panel p-4">
          <div className="flex gap-3">
            <div className="skeleton size-9 rounded-full" />
            <div className="flex-1 space-y-2 pt-1">
              <div className="skeleton h-3 w-1/2 rounded" />
              <div className="skeleton h-3 w-1/3 rounded" />
            </div>
          </div>
          <div className="mt-4 space-y-2">
            <div className="skeleton h-3 rounded" />
            <div className="skeleton h-3 w-5/6 rounded" />
            <div className="skeleton h-3 w-2/3 rounded" />
          </div>
          {i % 3 === 0 ? <div className="skeleton mt-4 h-40 rounded-lg" /> : null}
        </div>
      ))}
    </div>
  );
}
