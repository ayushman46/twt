import {
  Archive,
  ArrowUpDown,
  Bookmark,
  Bot,
  CheckCheck,
  ChevronRight,
  ClipboardCopy,
  Ellipsis,
  ExternalLink,
  Film,
  Images,
  LayoutGrid,
  Link2,
  List,
  ListChecks,
  Pencil,
  Search,
  SearchX,
  SlidersHorizontal,
  Star,
  StickyNote,
  Table2,
  Trash,
  X,
} from 'lucide-react';
import { Toolbar } from 'radix-ui';
import { Fragment, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { catDescription, catName, tMaybe, tOr, useLocale, useT, type ExtraKey, type MessageKey } from '@/i18n';
import { DEMO_PREFIX } from '@/lib/demo';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian, type ExportContext } from '@/lib/export';
import { fmtNumber } from '@/lib/format';
import { archivePosts, deleteTagEverywhere, focusPost, readPosts, removePosts, removeSelected, starPosts } from '@/lib/library-ops';
import { applyOperators, authorMatches, foldText, matchesScope, OPERATOR_HELP, operatorCount, parseQuery, queryWarnings, SORT_LABELS, SORT_MENU, sortBookmarks, type AuthorTerm, type ParsedQuery, type QueryWarning, type SortKey } from '@/lib/query';
import { usePaintMark } from '@/lib/perf';
import { searchIndex, type SearchHits } from '@/lib/scan-search';
import { selectingChanged, selectPopped } from '@/lib/select-history';
import { followSearch, restoreScroll, saveLibraryScroll, takePendingScroll, writeLibraryAddress } from '@/lib/url-state';
import { updateSettings, type Settings, type ViewMode } from '@/lib/storage';
import type { Bookmark as Post } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { gapAt, type Place } from '@/hooks/post-keys';
import { navigate, type Route } from '@/hooks/route';
import { announce, inOverlay, isControlTarget, isTypingTarget, rangeIds, useUi } from '@/store/ui';
import { Avatar } from '@/components/Brand';
import { BulkBar } from '@/components/BulkBar';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { CollectionGlyph } from '@/components/CollectionGlyph';
import { DetailPanel } from '@/components/DetailPanel';
import { runExport } from '@/components/run-export';
import { usePhone } from '@/components/TabBar';
import { GalleryLayout, ListLayout, MasonryGrid, TableLayout, type LayoutProps } from '@/components/Layouts';
import { EmptyLibraryActions } from '@/components/shelf/EmptyLibraryActions';
import { joinAuthor, splitAuthor } from '@/components/library/author-filter';
import { HeldPosts } from '@/components/library/held';
import { dropStickyExtra, setStickyExtra } from '@/lib/scroll-room';
import { firstOnScreen, focusCard, useKeepPlace } from '@/components/library/use-place';
import { barsBottom, stickyBottom, virtualRegistry, type Direction } from '@/components/VirtualMasonry';
import { Menu, MenuCheckItem, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Popover, PopoverContent, PopoverTrigger, Tip } from '@/components/ui/overlays';
import { Button, EmptyState, Input, Kbd, Page, PageChromeContext, Select, cn } from '@/components/ui/primitives';
import { useReadingPaneDocked } from '@/components/ui/reading-pane';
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

/** A toggle in the Filters popover: a hairline pill that takes the accent tint while it is on. */
const chipCls = (on: boolean) =>
  cn(
    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors duration-150 [&_svg]:size-3.5',
    on ? 'border-transparent bg-accent-soft text-accent forced-colors:border-[Highlight]' : 'border-line-strong text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
  );

/** A quick filter under the page bar: only a word until it is pointed at or on. */
const pillCls = (on: boolean) =>
  cn(
    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] whitespace-nowrap transition-colors duration-150 focus-visible:-outline-offset-2 pointer-coarse:h-9 [&_svg]:size-3.5',
    on ? 'bg-accent-soft font-medium text-accent' : 'text-muted hover:bg-hover hover:text-fg active:bg-active',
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

/** The query without its filters: every word and phrase stays, the hidden ones (-word, -"two words") too. */
export function withoutFilters(pq: ParsedQuery): string {
  const exclude = pq.exclude.map((w) => (pq.excludeExact.includes(w) ? `-"${w}"` : `-${w}`));
  // `"web apps" OR rust` is parsed apart from the plain words, but it is words all the same.
  const groups = pq.any.filter((group) => group.every((alt) => !operatorCount(alt))).map((group) => group.map((alt) => alt.raw).join(' OR '));
  return [pq.text, ...pq.phrases.map((p) => `"${p}"`), ...groups, ...exclude].join(' ').trim();
}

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
function ScopeTitle({ route, count, of, fit }: { route: Route; count: number; of?: number; fit: BarFit }) {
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
                void deleteTagEverywhere(tag).then(() => navigate('#/library/all'));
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

  const chrome = useContext(PageChromeContext);
  return (
    <div className={cn('flex h-page-bar items-center gap-2', fit === 'wide' ? 'min-w-[120px] flex-[0.7] @min-[900px]:flex-1' : fit === 'tight' ? 'min-w-[120px] flex-[0_1_auto]' : 'min-w-0 flex-1', chrome?.menu && 'md:max-lg:pl-9')}>
      {icon ? <span className="grid size-5 shrink-0 place-items-center text-[16px] leading-none text-muted">{icon}</span> : null}
      <h1 tabIndex={-1} title={description || title} className="text-bar -my-1 min-w-0 truncate py-1 text-fg outline-none">
        {title}
      </h1>
      <span data-count={lib.partial || lib.loading ? undefined : count} className="tabular shrink-0 text-[13px] whitespace-nowrap text-muted">
        {lib.partial || lib.loading ? '…' : of !== undefined && of !== count ? t('library.countOf', { count: fmtNumber(count), total: fmtNumber(of) }) : fmtNumber(count)}
      </span>
      {actions}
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
  'unknown-name': 'library.warn.unknownName',
};

/** One quiet line when the search was not taken exactly as typed: a near spelling was used, only some words matched, or a filter was not understood. */
function SearchNotes({ pq, hits, found, setQuery }: { pq: ParsedQuery; hits: SearchHits | null; found: number; setQuery: (q: string) => void }) {
  const t = useT();
  const lib = useLibrary();
  // The word at the end may still be on its way ("has:vid"): nothing is said about it until typing pauses.
  const [settled, setSettled] = useState(pq.raw);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(pq.raw), 900);
    return () => clearTimeout(timer);
  }, [pq.raw]);
  const warnings = useMemo(() => queryWarnings(pq, { categories: lib.categories, collections: lib.collections }), [pq, lib.categories, lib.collections]);
  const shown = warnings.filter((w) => !w.atEnd || settled === pq.raw).slice(0, 2);
  const corrected = found ? (hits?.corrections ?? []) : [];
  const partial = !!found && !!hits?.partial;
  if (!shown.length && !corrected.length && !partial) return null;
  return (
    <div role="status" data-search-notes className="mt-2 space-y-1 text-[13px] leading-5 text-muted">
      {corrected.length ? (
        <p>{t('library.corrected', { typed: corrected.map((c) => c.typed).join(', '), used: corrected.flatMap((c) => c.used.slice(0, 2)).join(', ') })}</p>
      ) : partial ? (
        <p>{t('library.partialMatch')}</p>
      ) : null}
      {shown.map((w) => (
        <p key={w.index}>
          {t(WARNING_TEXT[w.reason], { token: w.token, key: w.key, value: w.value })}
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
  const cleared = withoutFilters(pq);
  const active = operatorCount(pq) > 0 && cleared !== query.trim();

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
            onClick={() => setQuery(cleared)}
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
  const locale = useLocale();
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
  const docked = useReadingPaneDocked();

  // Typing stays instant on big libraries: results follow the latest query at lower priority.
  const deferredQuery = useDeferredValue(query);
  const pq = useMemo(() => parseQuery(deferredQuery), [deferredQuery]);
  const routeKey = `${route.scope.kind}:${route.scope.value ?? ''}`;
  // What you read in Unread stays listed until you go: see components/library/held.
  const [holder] = useState(() => new HeldPosts());
  const onlyUnread = route.scope.kind === 'unread' || pq.is.includes('unread');
  const held = holder.settle(lib.byId, onlyUnread ? `${routeKey}|${deferredQuery}` : null, activeId);
  const scoped = useMemo(
    () => lib.bookmarks.filter((b) => matchesScope(b, route.scope) || (route.scope.kind === 'unread' && !b.archived && held.has(b.id))),
    [lib.bookmarks, route.scope, held],
  );
  const filtered = useMemo(() => {
    const ctx = { categories: lib.categories, collections: lib.collections, matchText: (text: string) => searchIndex.search(text) };
    if (!held.size || !pq.is.includes('unread')) return applyOperators(scoped, pq, ctx);
    // `is:unread` lists the held ones too: for the filter they are still what they were.
    const asOpened = scoped.map((b): Post => (held.has(b.id) ? { ...b, read: 0 } : b));
    return applyOperators(asOpened, pq, ctx).map((b) => (held.has(b.id) ? lib.byId.get(b.id)! : b));
  }, [scoped, pq, held, lib.byId, lib.categories, lib.collections]);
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

  // Picking one leaves a single category: its pill stays, as the way back.
  const showCategories = categoryBreakdown.length > 1 || categoryBreakdown.some(([id]) => hasOperator(query, `cat:${id}`));

  // With a corrected spelling, what is marked in the posts is the word they really contain.
  const highlight = useMemo(() => (scores?.corrections.length ? [...pq.highlight, ...scores.corrections.flatMap((c) => c.used)] : pq.highlight), [pq.highlight, scores]);
  const resetKey = `${routeKey}|${query}|${effectiveSort}|${view}`;
  const filtering = !!query.trim();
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
  /** The selection as it was when the range anchor was set: Shift+click / Shift+J extend from it. */
  const rangeBase = useRef<Set<string>>(new Set());
  const lastIndex = useRef(0);
  const focusRoute = useRef(routeKey);

  // Reset selection & focus when the view changes, or a link changes its search (typing does not make a new `route`). A new view starts at the top; coming Back to one returns to where it was.
  useEffect(() => {
    setSelectMode(false);
    setFocus(null);
    const y = takePendingScroll();
    window.scrollTo({ top: 0 });
    if (!y) return;
    // The position belongs to the list as it was: beside the open post, if there was one. Any earlier, and the list would move again as its columns make room.
    return restoreScroll(y, () => {
      const { activeId: open, docked, lib } = live.current;
      if (lib.loading) return false;
      const pane = docked && !!open && (lib.byId.has(open) || lib.partial);
      return pane === !!document.querySelector('[data-reading-pane]') && virtualRegistry.settle?.() !== false;
    });
  }, [route]); // eslint-disable-line react-hooks/exhaustive-deps

  // What a search or the gallery hides is no longer selected: a key or the bulk bar only ever acts on posts with a visible tick.
  // Not on every change of the list: starring or reading a post inside Unread or Starred must not shrink a selection in use.
  const dropHidden = useCallback(() => {
    const ui = useUi.getState();
    if (!ui.selection.size) return;
    const listed = new Set(live.current.items.map((b) => b.id));
    rangeBase.current = new Set([...rangeBase.current].filter((id) => listed.has(id)));
    if (ui.anchorId && !listed.has(ui.anchorId)) ui.setAnchor(null);
    const kept = [...ui.selection].filter((id) => listed.has(id));
    if (kept.length < ui.selection.size) ui.setSelection(kept);
  }, []);
  useEffect(() => {
    if (lib.loading) return;
    if (document.activeElement !== searchRef.current) return dropHidden();
    // Half a word ("design fr" on the way to "design from:…") hides posts for a moment: wait for a pause, or for focus to leave the box.
    const timer = setTimeout(dropHidden, 500);
    return () => clearTimeout(timer);
  }, [deferredQuery, view, lib.loading, dropHidden]);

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

  // Leaving the library ends select mode.
  useEffect(
    () => () => {
      useUi.getState().setSelectMode(false);
      // What was said about these posts has been spoken: it does not stay behind on another screen.
      useUi.setState({ liveMessage: '' });
    },
    [],
  );

  // On a phone the bulk bar takes the tab bar's place: Back leaves the selection first, then the library (lib/select-history).
  const phone = usePhone();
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
    const found = t('library.resultsAnnounce', { count: shown.length });
    announce(authorName ? `${t('library.postsBy', { name: authorName })}. ${found}` : found, 700);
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
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (isTypingTarget(target) || inOverlay(target)) return;
      const { items, selection, activeId, focusId, query, selectMode } = live.current;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const mod = e.metaKey || e.ctrlKey;
      const onPost = target?.closest?.('main [data-id]')?.getAttribute('data-id') ?? null;

      if (mod && !e.altKey && !e.shiftKey && key === 'a') {
        if ((activeId && !onPost) || !items.length) return;
        e.preventDefault();
        useUi.getState().setSelection(items.map((b) => b.id));
        rangeBase.current = new Set();
        return;
      }
      if (mod || e.altKey) return;
      // Enter and Space activate the focused button or link; they are not ours.
      const onControl = isControlTarget(target);
      if (onControl && (key === 'Enter' || key === ' ')) return;

      const nothingFocused = !target || target === document.body || target.tagName === 'MAIN' || target.tagName === 'H1';
      // Beside an open post the list stays live: a post that has focus comes before the one being read.
      const currentId = onPost ?? activeId ?? (nothingFocused ? focusId : null);
      const idx = currentId ? items.findIndex((b) => b.id === currentId) : -1;
      /** The open post is not listed (archived or read by hand, in another tab, opened from "Related" …): the keys go on from where the reader was. */
      const gone = idx < 0 && !!activeId && currentId === activeId;
      const gap = gapAt(items, openAt.current);
      const current = idx >= 0 ? items[idx] : gone ? lib.byId.get(activeId) : undefined;
      const selected = (!activeId || onPost) && selection.size ? [...selection].map((id) => lib.byId.get(id)).filter((b): b is Post => !!b) : [];
      const acting = selected.length ? selected : current ? [current] : [];

      /** By steps in the list's order (j / k), or to the post that lies that way on the wall (arrows). */
      const move = (d: number | Direction, extend = false) => {
        const beside = typeof d === 'string' && current ? virtualRegistry.neighbour?.(current.id, d)?.replace(/:0$/, '') : undefined;
        const step = typeof d === 'number' ? d : 0;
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
          holder.byHand(acting.map((b) => b.id));
          void readPosts(acting);
          break;
        case 'e':
          if (selected.length) {
            void archivePosts(selected);
            clearSelection();
          } else if (current) {
            // Not in this list, it has nothing to leave: it stays open, as with the button.
            if (!gone) leave(current);
            void archivePosts([current], !current.archived);
          }
          break;
        case 'd':
          if (selected.length) {
            removeSelected(selected.map((b) => b.id));
          } else if (current) {
            leave(current);
            void removePosts([current.id]);
          }
          break;
        case 'x':
          if (activeId && !onPost) break;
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

  const layoutProps: LayoutProps = {
    resetKey,
    items,
    held,
    categoryMap: lib.categoryMap,
    collectionMap: lib.collectionMap,
    highlight,
    selection,
    focusId: focusId ?? activeId,
    openId: docked ? activeId : null,
    selectMode: selecting,
    showSummary: settings.showSummaries,
    showMetrics: settings.showMetrics,
    density,
    sort: effectiveSort,
    onSort: setSort,
    onOpen,
    onToggleSelect,
    onSearch,
  };

  usePaintMark('route:library:painted', !lib.loading, routeKey);
  usePaintMark('search:painted', !lib.loading && !!query, query);

  const unread = items.filter((b) => !b.read);
  const markAllRead = () => {
    holder.byHand(unread.map((b) => b.id));
    holder.clear();
    void readPosts(unread, true);
  };
  const pendingAi = items.filter((b) => !b.aiAt && !b.partial).length;
  const sortLabel = tOr(`sort.${effectiveSort}`, SORT_LABELS[effectiveSort]);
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
  }, [items.length, deferredQuery, pq, lib.bookmarks, activeFilters, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const emptyLibrary = !lib.loading && !lib.partial && !lib.counts.total;

  return (
    <Page width="full" className="relative pb-28">
      <LibraryBar>
        {(fit) => {
          const title = <ScopeTitle route={route} count={count} of={filtering || view === 'gallery' ? total : undefined} fit={fit} />;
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
                  onBlur={dropHidden}
                  onKeyDown={(e) => {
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
                  className={cn('h-9 border-transparent text-ellipsis bg-tile pl-9 text-[13px] hover:bg-tile-hover focus:bg-panel max-sm:text-[16px] [&::-webkit-search-cancel-button]:hidden', typed ? 'pr-16 @min-[560px]:pr-32 @min-[680px]:@max-[859px]:pr-16' : 'pr-9 @min-[560px]:pr-28 @min-[680px]:@max-[859px]:pr-9')}
                  spellCheck={false}
                  autoComplete="off"
                />
                <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
                  {typed ? (
                    <Tip label={t('library.clearSearch')} shortcut="Esc">
                      <button type="button" onClick={() => (setTyped(''), searchRef.current?.focus({ preventScroll: true }))} className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" aria-label={t('library.clearSearch')}>
                        <X className="size-3.5" />
                      </button>
                    </Tip>
                  ) : singleKeys ? (
                    <span aria-hidden className="flex @max-[559px]:hidden @min-[680px]:@max-[859px]:hidden">
                      <Kbd>/</Kbd>
                    </span>
                  ) : null}
                  <Popover>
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
                      onPickOperator={(example) => {
                        setQuery(`${query.trim()} ${example}`.trim());
                        searchRef.current?.focus({ preventScroll: true });
                      }}
                    />
                  </Popover>
                </div>
              </div>
              <VoiceSearchButton className={cn('shrink-0', stack ? '-mr-1.5 [&>button]:size-9' : fit === 'tight' && 'gap-0')} purpose={t('library.voiceSearch')} onResult={(text) => text && setTyped(text)} />
            </div>
          );
          const icon = stack ? 'h-11 w-10 rounded-lg max-sm:h-11 max-sm:w-10 [&_svg]:size-[18px]' : '';
          const layouts = (
            <>
              <MenuLabel>{t('library.layout')}</MenuLabel>
              <MenuRadioGroup value={view} onValueChange={(v) => setView(v as ViewMode)}>
                {VIEW_OPTIONS.map((v) => (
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
              {fit === 'wide' ? (
                <Segmented<ViewMode> label={t('library.layout')} iconOnly value={view} onChange={setView} options={VIEW_OPTIONS.map((v) => ({ value: v.id, label: t(v.label), icon: v.icon }))} />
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
                    {/* A phone's bar has no room for the layouts: they are here instead. */}
                    {stack ? (
                      <>
                        {layouts}
                        <MenuSeparator />
                      </>
                    ) : null}
                    <MenuItem disabled={!unread.length} onSelect={markAllRead}>
                      <CheckCheck /> {t('library.markAllRead')}
                    </MenuItem>
                    {aiAvailable ? (
                      <MenuItem disabled={!items.length} onSelect={() => onAi(items.map((b) => b.id))}>
                        <Bot /> {t('library.reorganizeAi')}
                      </MenuItem>
                    ) : null}
                    <MenuCheckItem checked={density === 'compact'} onCheckedChange={(on) => void updateSettings({ density: on ? 'compact' : 'comfortable' })}>
                      {t('library.compact')}
                    </MenuCheckItem>
                    <MenuSeparator />
                    <MenuLabel>{t('library.exportView')}</MenuLabel>
                    <MenuItem disabled={!items.length} onSelect={() => void runExport(() => copyMarkdown(items, exportCtx))}>
                      <ClipboardCopy /> {t('export.copyNotion')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void runExport(() => exportMarkdown(items, exportCtx))}>
                      {t('common.exportMd')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void runExport(() => exportCsv(items, exportCtx))}>
                      {t('common.exportCsv')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void runExport(() => exportObsidian(items, exportCtx))}>
                      {t('export.obsidian')}
                    </MenuItem>
                    <MenuItem disabled={!items.length} onSelect={() => void runExport(() => exportJson(items, exportCtx))}>
                      {t('common.exportJson')}
                    </MenuItem>
                  </MenuContent>
                </Menu>
              </div>
            </div>
          );
          return { title, search, actions };
        }}
      </LibraryBar>

      {/* Nothing here to filter: an empty Archive is its title and how to use it. */}
      {emptyLibrary || (!lib.loading && !scoped.length && !filtering) ? null : (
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
              ? categoryBreakdown.slice(0, 10).map(([id, n]) => {
                const c = lib.categoryMap.get(id);
                if (!c) return null;
                const op = `cat:${id}`;
                const on = hasOperator(query, op);
                return (
                  <Toolbar.Button key={id} aria-pressed={on} data-op={op} onClick={() => setQuery(toggleOperator(query, op))} className={pillCls(on)}>
                    {catName(c)}
                    <span className="text-[12px] font-normal tabular-nums">{n}</span>
                  </Toolbar.Button>
                );
              })
              : null}
            {aiAvailable && pendingAi > 0 ? (
              <Toolbar.Button
                onClick={() => onAi()}
                className={cn(pillCls(false), 'ml-auto font-medium text-fg-2')}
              >
                {t('library.organizeAi', { count: pendingAi })}
              </Toolbar.Button>
            ) : null}
          </FilterRow>
        </>
      )}

      <SearchNotes pq={pq} hits={scores} found={items.length} setQuery={setQuery} />
      {view === 'gallery' && shown.length > 0 && shown.length < items.length ? (
        <p data-gallery-note className="mt-2 text-[13px] leading-5 text-muted">
          {t('library.galleryOnly')}{' '}
          <button type="button" onClick={() => setView('grid')} className="rounded font-medium text-fg-2 underline decoration-line-strong underline-offset-4 hover:text-fg hover:decoration-current">
            {t('ask.showAll', { count: fmtNumber(items.length) })}
          </button>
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
          <LoadingPosts rows={view === 'list' || view === 'table'} />
        ) : !lib.counts.total ? (
          <EmptyState icon={<Bookmark />} title={t('library.emptyTitle')} action={<EmptyLibraryActions />}>
            {t('library.emptyBody')}
          </EmptyState>
        ) : !items.length ? (
          <EmptyState
            icon={filtering ? <SearchX /> : route.scope.kind === 'archived' ? <Archive /> : route.scope.kind === 'starred' ? <Star /> : route.scope.kind === 'unread' ? <CheckCheck /> : <Bookmark />}
            title={filtering ? t('library.noMatches') : t('library.nothingHere')}
            action={
              filtering ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus({ preventScroll: true });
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
            {savedName && query.trim() === `saved:${savedRaw}`
              ? t('library.noneSaved', { when: savedName })
              : query
                ? emptyReason
                : route.scope.kind === 'unread'
                  ? t('library.caughtUp')
                  : route.scope.kind === 'archived'
                    ? t(singleKeys ? 'library.emptyArchiveKey' : 'library.emptyArchive')
                    : route.scope.kind === 'starred'
                      ? t(singleKeys ? 'library.emptyStarredKey' : 'library.emptyStarred')
                      : route.scope.kind === 'collection'
                        ? t('library.emptyCollection')
                        : t('library.addHere')}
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

/** How wide a filter fades out where the row goes on. */
const FADE = 32;

/**
 * The quick filters: one Tab stop, ←/→ move between them. Their words line up with the title. The row
 * scrolls sideways, also with a plain mouse wheel, and fades at an edge that hides more, never cutting a word.
 */
function FilterRow({ label, start, children }: { label: string; start?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Something new stands first: the row shows its beginning.
  useLayoutEffect(() => void (start && ref.current?.scrollTo({ left: 0 })), [start]);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const before = el.scrollLeft;
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // At its end the row lets the page scroll on.
      if (el.scrollLeft !== before) e.preventDefault();
    };
    const size = new ResizeObserver(read);
    const observe = () => {
      size.disconnect();
      size.observe(el);
      for (const child of el.children) size.observe(child);
    };
    // A pill came, went or changed its count: the row's own box does not change, its content does.
    const content = new MutationObserver(observe);
    observe();
    content.observe(el, { childList: true });
    el.addEventListener('scroll', read, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      size.disconnect();
      content.disconnect();
      el.removeEventListener('scroll', read);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);
  const mask = more.left || more.right ? `linear-gradient(to right, ${more.left ? `transparent, #000 ${FADE}px` : '#000'}, ${more.right ? `#000 calc(100% - ${FADE}px), transparent` : '#000'})` : undefined;
  return (
    <Toolbar.Root
      ref={ref}
      aria-label={label}
      data-more={[more.left && 'left', more.right && 'right'].filter(Boolean).join(' ') || undefined}
      style={{ maskImage: mask, scrollPaddingInline: FADE }}
      className="-mx-2.5 flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
    >
      {children}
    </Toolbar.Root>
  );
}

const LOADING_TILES = [148, 312, 196, 124, 268, 172, 340, 136, 220, 296, 160, 244];

/** The shape of what is coming, in the tile tone: a wall for the grid and gallery, lines for the rest. */
function LoadingPosts({ rows }: { rows: boolean }) {
  const t = useT();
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
        <div aria-hidden className="gap-3 [columns:290px_5]">
          {LOADING_TILES.map((height, i) => (
            <div key={i} className="skeleton mb-3 break-inside-avoid rounded-xl" style={{ height }} />
          ))}
        </div>
      )}
    </div>
  );
}
