/** The four library layouts, all virtualized (only on-screen items are mounted). */
import { ArrowDown, ArrowUp, ChevronsUpDown, Heart, ImageOff, Play, Star } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { SortKey } from '@/lib/query';
import { useT } from '@/i18n';
import { fmtCompact, fmtShortDate, mediaUrl } from '@/lib/format';
import type { Bookmark, Category, Collection, Media } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { AvatarSelect, CARD_LINES, CategoryChip, CollectionChip, RemovedFromXChip, SelectBox, TweetCard, cardClick, postHeading } from './TweetCard';
import { Highlight, highlightRegex, postLang } from './TweetText';
import { VirtualMasonry, virtualRegistry } from './VirtualMasonry';
import { EmptyState, cn } from './ui/primitives';

export type Density = 'comfortable' | 'compact';

export interface LayoutProps {
  resetKey: string;
  items: Bookmark[];
  categoryMap: Map<string, Category>;
  collectionMap: Map<string, Collection>;
  highlight?: string[];
  selection: Set<string>;
  /** The keyboard's current post (roving Tab stop). Falls back to the first post. */
  focusId: string | null;
  selectMode: boolean;
  showSummary: boolean;
  showMetrics: boolean;
  density: Density;
  /** Play the card entrance animation (first paint only, not on every filter change). */
  intro: boolean;
  /** The order in effect, and how the table's column headers change it. */
  sort: SortKey;
  onSort: (sort: SortKey) => void;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string, range?: boolean) => void;
  onSearch: (q: string) => void;
}

const getId = (b: Bookmark) => b.id;

/** Which post holds the list's single Tab stop. */
function useTabStop(items: Bookmark[], focusId: string | null): string | undefined {
  return focusId && items.some((b) => b.id === focusId) ? focusId : items[0]?.id;
}

/** Card height estimate; refined by measurement once rendered. */
function estimateCard(b: Bookmark, colWidth: number): number {
  const textW = colWidth - 32;
  const charsPerLine = Math.max(24, textW / 7.1);
  // Padding, header, footer. Body: 14px at line-height 1.55, clamped to CARD_LINES.
  let h = 116;
  if (b.text) {
    const lines = Math.min(CARD_LINES, Math.ceil(b.text.length / charsPerLine) + (b.text.match(/\n/g)?.length ?? 0) * 0.6);
    h += 10 + Math.max(1, lines) * 21.7;
    if (b.text.length > 360) h += 21; // "Show more"
  }
  if (b.summary) h += 60;
  const mediaW = textW;
  if (b.media.length) h += b.media.length === 1 ? Math.min(440, mediaW / Math.max(0.75, Math.min((b.media[0]!.width ?? 16) / (b.media[0]!.height ?? 9), 2))) + 12 : mediaW * (b.media.length === 2 ? 9 / 16 : 3 / 4) + 12;
  else if (b.card) h += b.card.image ? mediaW / 1.91 + 76 : 76;
  if (b.quoted) h += 86 + Math.min(5, Math.ceil(b.quoted.text.length / charsPerLine)) * 21 + (b.quoted.media.length ? 170 : 0);
  if (b.article) h += 160;
  if (b.poll) h += 40 * b.poll.options.length + 24;
  if (b.note) h += 58;
  return h;
}

export function MasonryGrid(p: LayoutProps) {
  const t = useT();
  const tabStop = useTabStop(p.items, p.focusId);
  const render = useCallback(
    (b: Bookmark, i: number) => (
      <TweetCard
        b={b}
        animate={p.intro && i < 9}
        category={p.categoryMap.get(b.category)}
        collections={p.collectionMap}
        highlight={p.highlight}
        selected={p.selection.has(b.id)}
        focused={p.focusId === b.id}
        tabStop={tabStop === b.id}
        selectMode={p.selectMode}
        showSummary={p.showSummary}
        showMetrics={p.showMetrics}
        onOpen={p.onOpen}
        onToggleSelect={p.onToggleSelect}
        onSearch={p.onSearch}
      />
    ),
    [p.intro, p.categoryMap, p.collectionMap, p.highlight, p.selection, p.focusId, tabStop, p.selectMode, p.showSummary, p.showMetrics, p.onOpen, p.onToggleSelect, p.onSearch],
  );
  return <VirtualMasonry items={p.items} getKey={getId} estimate={estimateCard} render={render} minColWidth={330} maxCols={5} gap={16} keepKey={p.focusId} label={t('layout.posts')} />;
}

interface RowProps {
  b: Bookmark;
  selected: boolean;
  focused: boolean;
  tabStop: boolean;
  selectMode: boolean;
  showMetrics: boolean;
  category?: Category;
  collections: Map<string, Collection>;
  re: RegExp | null;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string, range?: boolean) => void;
}

const rowCls = (selected: boolean, focused: boolean) =>
  cn(
    'group relative flex cursor-pointer rounded-xl border transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent',
    selected ? 'border-accent bg-accent-soft forced-colors:outline-2 forced-colors:outline-solid forced-colors:outline-[Highlight]' : focused ? 'border-accent/60 bg-panel-2' : 'border-transparent hover:bg-hover',
  );

const rowText = (b: Bookmark, t: ReturnType<typeof useT>) => b.text || b.summary || b.card?.title || b.article?.title || (b.media.length ? t('common.mediaPost') : '');

const ListRow = memo(function ListRow({ b, selected, focused, tabStop, selectMode, showMetrics, category, collections, re, onOpen, onToggleSelect }: RowProps) {
  const t = useT();
  const thumb = b.media[0]?.url ?? b.card?.image ?? b.quoted?.media[0]?.url;
  const headingId = `post-h-${b.id}`;
  return (
    <div
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      role="article"
      aria-labelledby={headingId}
      onClick={(e) => cardClick(e, b.id, selectMode, onOpen, onToggleSelect)}
      className={cn(rowCls(selected, focused), 'items-start gap-3 px-3 py-3')}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t)}
      </h2>
      {!b.read ? <span aria-hidden title={t('card.unread')} className="absolute top-[22px] left-[3px] size-1.5 rounded-full bg-accent forced-colors:bg-[CanvasText]" /> : null}
      <AvatarSelect b={b} selected={selected} selectMode={selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[14px] font-semibold text-fg">{b.author.name}</span>
          {b.author.verified ? <Verified className="size-3.5" /> : null}
          <span className="truncate text-[12px] text-muted">
            @{b.author.handle} · <time dateTime={new Date(b.createdAt).toISOString()}>{fmtShortDate(b.createdAt)}</time>
          </span>
          {b.starred ? (
            <span className="ml-auto inline-flex shrink-0">
              <Star aria-hidden className="size-3.5 fill-amber-400 text-amber-400" />
              <span className="sr-only">{t('nav.starred')}</span>
            </span>
          ) : null}
        </div>
        <p lang={b.text ? postLang(b.lang) : undefined} dir="auto" className="mt-0.5 line-clamp-2 max-w-[820px] text-[14px] leading-[1.55] text-fg-2">
          <Highlight text={rowText(b, t)} re={re} />
        </p>
        <div className="mt-1 flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1">
          <CategoryChip category={category} className="h-5" />
          <CollectionChip ids={b.collections} collections={collections} className="h-5" />
          <RemovedFromXChip b={b} />
          {b.tags.slice(0, 2).map((tag) => (
            <span key={tag} className="max-w-[140px] truncate text-[12px] text-muted">
              #{tag}
            </span>
          ))}
          {showMetrics && b.metrics.likes ? (
            <span className="ml-auto inline-flex items-center gap-1 text-[12px] text-muted tabular-nums" title={t('metric.likes', { count: b.metrics.likes })}>
              <Heart aria-hidden className="size-3.5" />
              <span aria-hidden>{fmtCompact(b.metrics.likes)}</span>
              <span className="sr-only">{t('metric.likes', { count: b.metrics.likes })}</span>
            </span>
          ) : null}
        </div>
      </div>
      {thumb ? (
        <div className="relative size-16 shrink-0 overflow-hidden rounded-lg border border-line bg-panel-2">
          <img src={mediaUrl(thumb, 'small')} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
          {b.media[0] && b.media[0].type !== 'photo' ? (
            <span className="absolute inset-0 grid place-items-center bg-black/20">
              <Play aria-hidden className="size-4 fill-white text-white" />
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

/** Compact density: one 36px line per post (checkbox or avatar, author, text, category, date). */
const CompactRow = memo(function CompactRow({ b, selected, focused, tabStop, selectMode, category, re, onOpen, onToggleSelect }: RowProps) {
  const t = useT();
  const headingId = `post-h-${b.id}`;
  return (
    <div
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      role="article"
      aria-labelledby={headingId}
      onClick={(e) => cardClick(e, b.id, selectMode, onOpen, onToggleSelect)}
      className={cn(rowCls(selected, focused), 'h-9 items-center gap-2.5 rounded-lg px-2')}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t)}
      </h2>
      <span aria-hidden className="grid w-1.5 shrink-0 place-items-center">
        {!b.read ? <span title={t('card.unread')} className="size-1.5 rounded-full bg-accent forced-colors:bg-[CanvasText]" /> : null}
      </span>
      <AvatarSelect b={b} selected={selected} selectMode={selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} size={24} />
      <span className="w-36 shrink-0 truncate text-[13px] font-medium text-fg">{b.author.name || `@${b.author.handle}`}</span>
      <span lang={b.text ? postLang(b.lang) : undefined} dir="auto" className="min-w-0 flex-1 truncate text-[13px] text-fg-2">
        <Highlight text={rowText(b, t).replace(/\s+/g, ' ')} re={re} />
      </span>
      {/* Fixed slot, so the category column lines up whether or not a post is starred. */}
      <span className="grid w-4 shrink-0 place-items-center">
        {b.starred ? (
          <>
            <Star aria-hidden className="size-3.5 fill-amber-400 text-amber-400" />
            <span className="sr-only">{t('nav.starred')}</span>
          </>
        ) : null}
      </span>
      <CategoryChip category={category} className="hidden h-5 w-36 md:inline-flex" />
      <time dateTime={new Date(b.createdAt).toISOString()} className="w-16 shrink-0 text-right text-[12px] text-muted tabular-nums">
        {fmtShortDate(b.createdAt)}
      </time>
    </div>
  );
});

const estimateRow = (b: Bookmark) => (b.media.length || b.card?.image ? 98 : 92);
const estimateCompact = () => 36;

export function ListLayout(p: LayoutProps) {
  const t = useT();
  const re = useMemo(() => highlightRegex(p.highlight), [p.highlight]);
  const tabStop = useTabStop(p.items, p.focusId);
  const compact = p.density === 'compact';
  const Row = compact ? CompactRow : ListRow;
  const render = useCallback(
    (b: Bookmark) => (
      <Row
        b={b}
        selected={p.selection.has(b.id)}
        focused={(p.focusId ?? '') === b.id}
        tabStop={tabStop === b.id}
        selectMode={p.selectMode}
        showMetrics={p.showMetrics}
        category={p.categoryMap.get(b.category)}
        collections={p.collectionMap}
        re={re}
        onOpen={p.onOpen}
        onToggleSelect={p.onToggleSelect}
      />
    ),
    [Row, p.selection, p.focusId, tabStop, p.selectMode, p.showMetrics, p.categoryMap, p.collectionMap, re, p.onOpen, p.onToggleSelect],
  );
  // Rows span the toolbar's width: avatars start on its left edge and thumbnails, likes and dates end on its right edge
  // (the hover fill bleeds into the gutter). The text itself stops at a comfortable reading width.
  return (
    <div className={compact ? '-mx-2' : '-mx-3'}>
      <VirtualMasonry
        key={p.density}
        items={p.items}
        getKey={getId}
        estimate={compact ? estimateCompact : estimateRow}
        render={render}
        minColWidth={1}
        maxCols={1}
        gap={compact ? 0 : 2}
        overscan={1200}
        keepKey={p.focusId}
        label={t('layout.posts')}
      />
    </div>
  );
}

/** The table needs this much room; in anything narrower it scrolls sideways inside its box. */
const TABLE_MIN_WIDTH = 860;

/** Columns that sort: the order a first click picks, and the one a second click flips to. */
const SORT_COLUMNS = {
  author: ['author', 'author-desc'],
  likes: ['likes', 'likes-asc'],
  views: ['views', 'views-asc'],
  saved: ['saved', 'saved-asc'],
} as const satisfies Record<string, readonly [SortKey, SortKey]>;

const ASCENDING: ReadonlySet<SortKey> = new Set(['author', 'likes-asc', 'views-asc', 'saved-asc']);

const TH = 'z-10 bg-panel-2 shadow-[inset_0_-1px_0_var(--line)]';

/** A column header that sorts on click. `aria-sort` says which column orders the rows, and which way. */
function SortHeader({
  column,
  label,
  sort,
  onSort,
  align = 'left',
  className,
  style,
}: {
  column: keyof typeof SORT_COLUMNS;
  label: string;
  sort: SortKey;
  onSort: (s: SortKey) => void;
  align?: 'left' | 'right';
  className?: string;
  style?: CSSProperties;
}) {
  const [first, second] = SORT_COLUMNS[column];
  const active = sort === first || sort === second;
  const Icon = !active ? ChevronsUpDown : ASCENDING.has(sort) ? ArrowUp : ArrowDown;
  return (
    <th scope="col" data-sort={column} aria-sort={active ? (ASCENDING.has(sort) ? 'ascending' : 'descending') : 'none'} style={style} className={cn(align === 'right' && 'text-right', className)}>
      <button
        type="button"
        tabIndex={-1}
        onClick={() => onSort(sort === first ? second : first)}
        className={cn('group/sort -mx-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 font-medium hover:bg-hover hover:text-fg', align === 'right' && 'flex-row-reverse', active && 'text-fg')}
      >
        {label}
        <Icon aria-hidden className={cn('size-3.5 shrink-0', active ? 'text-accent' : 'opacity-0 group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100')} />
      </button>
    </th>
  );
}

/** Windowed table: fixed-height rows between two spacer rows, under a header that stays in view. */
export function TableLayout(p: LayoutProps) {
  const t = useT();
  const ROW = p.density === 'compact' ? 36 : 40;
  const re = useMemo(() => highlightRegex(p.highlight), [p.highlight]);
  const boxRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLTableSectionElement>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [range, setRange] = useState({ start: 0, end: 40 });
  const allSelected = p.items.length > 0 && p.items.every((b) => p.selection.has(b.id));
  const tabStop = useTabStop(p.items, p.focusId);
  /**
   * The header stays under the library toolbar while the rows scroll. Wide enough for the table,
   * it is plain `position: sticky`. Narrower, the table scrolls sideways in its own box, which
   * sticky cannot see out of, so the header cells are moved to the same place on scroll instead.
   */
  const [fits, setFits] = useState(true);
  const [stickyTop, setStickyTop] = useState(0);
  const pinned = useRef({ fits, stickyTop, ROW });
  pinned.current = { fits, stickyTop, ROW };

  const pinHeader = useCallback(() => {
    const cells = headRef.current?.rows[0]?.cells;
    const box = boxRef.current;
    if (!cells || !box) return;
    const { fits, stickyTop, ROW } = pinned.current;
    let shift = 0;
    if (!fits) {
      const r = box.getBoundingClientRect();
      shift = Math.round(Math.max(0, Math.min(stickyTop - r.top, r.height - (headRef.current?.offsetHeight ?? 0) - ROW)));
    }
    const value = shift ? `translateY(${shift}px)` : '';
    for (const th of cells) if (th.style.transform !== value) th.style.transform = value;
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const toolbar = document.querySelector<HTMLElement>('[data-library-toolbar]');
    const measure = () => {
      setFits(box.clientWidth >= TABLE_MIN_WIDTH);
      // Rounded down: a sub-pixel under the toolbar is hidden by it, a sub-pixel gap would let rows show through.
      setStickyTop(toolbar ? Math.floor(toolbar.getBoundingClientRect().height + (parseFloat(getComputedStyle(toolbar).top) || 0)) : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    if (toolbar) ro.observe(toolbar);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(() => pinHeader(), [fits, stickyTop, ROW, p.items.length, pinHeader]);

  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      const el = bodyRef.current;
      if (!el) return;
      const top = -el.getBoundingClientRect().top;
      const start = Math.max(0, Math.floor(top / ROW) - 15);
      const end = Math.min(p.items.length, Math.ceil((top + window.innerHeight) / ROW) + 15);
      setRange((r) => (r.start === start && r.end === end ? r : { start, end }));
    };
    const onScroll = () => {
      pinHeader();
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [p.items.length, ROW, pinHeader]);

  useEffect(() => {
    virtualRegistry.scrollToKey = (key) => {
      const i = p.items.findIndex((b) => b.id === key);
      const el = bodyRef.current;
      if (i < 0 || !el) return false;
      const abs = el.getBoundingClientRect().top + window.scrollY + i * ROW;
      // Clear of the toolbar and the pinned header above, and of the bulk bar below.
      if (abs < window.scrollY + pinned.current.stickyTop + 48 || abs + ROW > window.scrollY + window.innerHeight - 40) window.scrollTo({ top: abs - window.innerHeight / 2 });
      // Mount the row now so keyboard focus can land on it.
      const start = Math.max(0, i - 20);
      setRange((r) => (i >= r.start && i < r.end ? r : { start, end: Math.min(p.items.length, start + 60) }));
      return true;
    };
    return () => {
      virtualRegistry.scrollToKey = undefined;
    };
  }, [p.items, ROW]);

  const rows = p.items.slice(range.start, range.end);
  // Sticky cells stick to the page only when no ancestor scrolls: `clip` keeps the rounded corners without making one.
  const th = fits ? cn(TH, 'sticky') : cn(TH, 'relative');
  const thStyle = fits ? { top: stickyTop } : undefined;
  return (
    <div ref={boxRef} data-table-box className={cn('rounded-xl border border-line bg-panel', fits ? 'overflow-clip' : 'overflow-hidden')}>
      <div className={fits ? undefined : 'overflow-x-auto'}>
        <table className="w-full table-fixed text-left text-[13px]" style={{ minWidth: TABLE_MIN_WIDTH }}>
          <caption className="sr-only">{t('layout.posts')}</caption>
          <colgroup>
            <col className="w-11" />
            <col />
            <col className="w-36 xl:w-44" />
            <col className="w-40 xl:w-44" />
            <col className="w-[72px] xl:w-20" />
            <col className="w-[72px] xl:w-20" />
            <col className="w-24 xl:w-28" />
          </colgroup>
          <thead ref={headRef} className="text-[12px] font-medium text-muted">
            {/* One Tab stop (select all); Left / Right / Home / End move along the header's controls, like a toolbar. */}
            <tr
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' || e.key === 'End' ? 0 : null;
                if (step === null || e.altKey || e.ctrlKey || e.metaKey) return;
                const controls = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
                const i = controls.indexOf(e.target as HTMLElement);
                if (i < 0) return;
                e.preventDefault();
                e.stopPropagation();
                controls[e.key === 'Home' ? 0 : e.key === 'End' ? controls.length - 1 : Math.max(0, Math.min(controls.length - 1, i + step))]?.focus();
              }}
            >
              <th style={thStyle} className={cn(th, 'px-2 py-1.5')}>
                <SelectBox
                  checked={allSelected}
                  label={t('layout.selectAll')}
                  className="size-7"
                  onToggle={() => {
                    if (allSelected) for (const b of p.items) p.onToggleSelect(b.id);
                    else for (const b of p.items) if (!p.selection.has(b.id)) p.onToggleSelect(b.id);
                  }}
                />
              </th>
              <th scope="col" style={thStyle} className={cn(th, 'px-2 py-2.5')}>
                {t('layout.post')}
              </th>
              <SortHeader column="author" label={t('layout.author')} sort={p.sort} onSort={p.onSort} style={thStyle} className={cn(th, 'px-2 py-1')} />
              <th scope="col" style={thStyle} className={cn(th, 'px-2 py-2.5')}>
                {t('common.category')}
              </th>
              <SortHeader column="likes" label={t('layout.likes')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-2 py-1')} />
              <SortHeader column="views" label={t('layout.views')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-2 py-1')} />
              <SortHeader column="saved" label={t('layout.saved')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-3 py-1')} />
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {range.start > 0 ? <tr style={{ height: range.start * ROW }} aria-hidden /> : null}
            {rows.map((b) => {
              const selected = p.selection.has(b.id);
              const category = p.categoryMap.get(b.category);
              return (
                <tr
                  key={b.id}
                  data-id={b.id}
                  tabIndex={tabStop === b.id ? 0 : -1}
                  style={{ height: ROW }}
                  onClick={(e) => cardClick(e, b.id, p.selectMode, p.onOpen, p.onToggleSelect)}
                  className={cn(
                    'cursor-pointer border-t border-line transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
                    selected ? 'bg-accent-soft forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid' : p.focusId === b.id ? 'bg-panel-2' : 'hover:bg-hover',
                  )}
                >
                  <td className="px-2">
                    <SelectBox checked={selected} label={t('card.selectPost', { name: b.author.name || b.author.handle })} className="size-7" onToggle={(e) => p.onToggleSelect(b.id, e.shiftKey)} />
                  </td>
                  <td className="max-w-0 px-2">
                    <div className="flex items-center gap-1.5">
                      {/* Fixed 20px leading slot: star, else the unread dot. */}
                      <span className="grid w-5 shrink-0 place-items-center">
                        {b.starred ? <Star aria-hidden className="size-3.5 fill-amber-400 text-amber-400" /> : !b.read ? <span aria-hidden className="size-1.5 rounded-full bg-accent forced-colors:bg-[CanvasText]" /> : null}
                      </span>
                      <span className="sr-only">{[b.starred ? t('nav.starred') : '', !b.read ? t('card.unread') : ''].filter(Boolean).join(', ')}</span>
                      <span lang={b.text ? postLang(b.lang) : undefined} dir="auto" className={cn('truncate', b.read ? 'text-fg-2' : 'font-medium text-fg')}>
                        <Highlight text={(b.text || b.card?.title || b.article?.title || t('common.mediaPost')).replace(/\s+/g, ' ')} re={re} />
                      </span>
                    </div>
                  </td>
                  <td className="px-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />
                      <span className="truncate text-fg-2">@{b.author.handle}</span>
                    </div>
                  </td>
                  <td className="px-2">
                    <CategoryChip category={category} className="h-5 text-[13px] text-fg-2" />
                  </td>
                  <td className="tabular px-2 text-right text-muted">{fmtCompact(b.metrics.likes)}</td>
                  <td className="tabular px-2 text-right text-muted">{b.metrics.views ? fmtCompact(b.metrics.views) : '—'}</td>
                  <td className="px-3 text-right whitespace-nowrap text-muted">{fmtShortDate(b.savedAt)}</td>
                </tr>
              );
            })}
            {range.end < p.items.length ? <tr style={{ height: (p.items.length - range.end) * ROW }} aria-hidden /> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface Tile {
  b: Bookmark;
  m: Media;
  key: string;
  /** The post's first tile: the one keyboard focus lands on. */
  first: boolean;
}

const tileKey = (t: Tile) => t.key;
const tileEstimate = () => 200;

export function GalleryLayout(p: LayoutProps) {
  const t = useT();
  const tiles = useMemo(() => p.items.flatMap((b) => b.media.map((m, i): Tile => ({ b, m, key: `${b.id}:${i}`, first: i === 0 }))), [p.items]);
  const withMedia = useMemo(() => p.items.filter((b) => b.media.length), [p.items]);
  const tabStop = useTabStop(withMedia, p.focusId);
  const render = useCallback(
    ({ b, m, first }: Tile) => (
      <button
        type="button"
        // One Tab stop for the whole gallery; j / k move between posts (a post's first tile takes focus).
        data-id={first ? b.id : undefined}
        tabIndex={first && tabStop === b.id ? 0 : -1}
        aria-pressed={p.selectMode ? p.selection.has(b.id) : undefined}
        onClick={(e) => cardClick(e, b.id, p.selectMode, p.onOpen, p.onToggleSelect)}
        aria-label={t('layout.galleryTile', { name: b.author.name || `@${b.author.handle}` })}
        className={cn(
          'group relative block aspect-square w-full overflow-hidden rounded-xl border bg-panel-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
          p.selection.has(b.id) ? 'border-accent outline-2 -outline-offset-2 outline-accent outline-solid forced-colors:outline-[Highlight]' : 'border-line',
        )}
      >
        <img src={mediaUrl(m.url, 'small')} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none" />
        {m.type !== 'photo' ? (
          <span className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-black/55 text-white">
            <Play aria-hidden className="size-3.5 fill-white" />
          </span>
        ) : null}
        <span aria-hidden className="absolute inset-x-0 bottom-0 translate-y-2 bg-black/65 p-2.5 text-left opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-white">
            <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={18} />
            <span className="truncate">@{b.author.handle}</span>
          </span>
          {b.text ? <span className="mt-1 line-clamp-2 block text-[12px] leading-snug text-white/85">{b.text}</span> : null}
        </span>
      </button>
    ),
    [p.onOpen, p.onToggleSelect, p.selection, p.selectMode, tabStop, t],
  );
  if (!tiles.length)
    return (
      <EmptyState icon={<ImageOff />} title={t('layout.noMediaTitle')}>
        {t('layout.noMediaBody')}
      </EmptyState>
    );
  return <VirtualMasonry items={tiles} getKey={tileKey} estimate={tileEstimate} render={render} minColWidth={190} maxCols={12} gap={10} squareRatio={1} keepKey={p.focusId ? `${p.focusId}:0` : null} label={t('layout.gallery')} />;
}
