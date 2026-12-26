/** The four library layouts, all virtualized (only on-screen items are mounted). */
import { ArrowDown, ArrowUp, ChevronsUpDown, ImageOff, Play, Star } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { SortKey } from '@/lib/query';
import { useLocale, useT, type MessageKey } from '@/i18n';
import { fmtCompact, fmtMonthHeading, mediaUrl } from '@/lib/format';
import { dateBasis, dateGroups, type DateBasis, type DateGroup } from '@/lib/post-date';
import type { Bookmark, Category, Collection, Media } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { savedTimeKnown } from './home/saved-time';
import { PostDate } from './PostDate';
import { useUi } from '@/store/ui';
import { AvatarSelect, CARD_LINES, CategoryChip, CheckMark, CollectionChip, PostActions, RemovedFromXChip, SelectBox, TweetCard, UnreadDot, cardClick, isIndic, isLongPost, postHeading, postScale } from './TweetCard';
import { Highlight, highlightRegex, postLang } from './TweetText';
import { VirtualMasonry, barsBottom, bottomCovered, heldAt, scrollToSee, virtualRegistry } from './VirtualMasonry';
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
  /** The post open in the docked reading pane, if any. */
  openId?: string | null;
  /** Read since you opened Unread, and still listed: set a tone quieter than what is left to read. */
  held?: ReadonlySet<string>;
  selectMode: boolean;
  showSummary: boolean;
  showMetrics: boolean;
  density: Density;
  /** The order in effect, and how the table's column headers change it. */
  sort: SortKey;
  onSort: (sort: SortKey) => void;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string, range?: boolean) => void;
  onSearch: (q: string) => void;
}

const getId = (b: Bookmark) => b.id;

/** For what is listed in Unread though you have just read it: the words step back, like a read row of the table. */
const useHeldClass = (held: LayoutProps['held']) => useCallback((b: Bookmark) => (held?.has(b.id) && b.read ? '[&_.text-fg]:text-fg-2' : undefined), [held]);

/** Which post holds the list's single Tab stop. */
function useTabStop(items: Bookmark[], focusId: string | null): string | undefined {
  return focusId && items.some((b) => b.id === focusId) ? focusId : items[0]?.id;
}

/*
 * Tile height estimates, refined by measurement once a tile is mounted. They follow TweetCard's geometry
 * line by line (padding 16/12, text at its postScale, 12px between blocks, a 28px footer): when they are
 * right, nothing moves while you scroll. Change one, change the other.
 */
/** Average character width and line height per scale: [px a character, Latin line, Indic line]. */
const TYPE = { display: [11.1, 29, 34], narrow: [10.1, 27, 31], lead: [9.05, 26, 30], body: [7.6, 23, 25] } as const;
const COARSE = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
const FOOTER = COARSE ? 36 : 28;

/** Lines `text` takes at `perLine` characters a line. Whole words wrap, so each line loses a little. */
function countLines(text: string, perLine: number, max: number): number {
  let n = 0;
  for (const para of text.split('\n')) {
    n += Math.max(1, Math.ceil(para.length / perLine));
    if (n >= max) return max;
  }
  return n;
}

function estimateCard(b: Bookmark, colWidth: number): number {
  const textW = colWidth - 32;
  const blocks: number[] = [];
  const linkImage = !b.media.length && !!b.card?.image;
  if (b.text) {
    const scale = postScale(b);
    const [char, latin, indic] = TYPE[scale === 'display' && textW <= 240 ? 'narrow' : scale];
    blocks.push(countLines(b.text, textW / char, CARD_LINES) * (isIndic(b) ? indic : latin) + (isLongPost(b) ? 24 : 0));
  }
  const small = textW / 6.6;
  if (b.article) blocks.push((b.article.cover ? textW / 2.4 : 0) + 38 + 20 * countLines(b.article.title, small * 0.87, 2) + (b.article.preview ? 40 : 0));
  if (b.poll) blocks.push(b.poll.options.length * 37.5 + 18);
  if (!b.media.length && b.card) blocks.push(36 + (b.card.title ? 2 + 18 * countLines(b.card.title, (textW - 24) / 6.8, 2) : 0) + (b.card.description && !b.card.image ? 20 : 0));
  if (b.quoted) blocks.push(44 + (b.quoted.text ? 6 + 20 * countLines(b.quoted.text, (textW - 24) / 6.7, 5) : 0) + (b.quoted.media.length ? Math.min(260, (textW - 24) * 0.6) + 8 : 0));
  // It starts with "AI summary:".
  if (b.summary) blocks.push(20 * countLines(`AI summary: ${b.summary}`, small, 12));
  if (b.note.trim()) blocks.push(20 * countLines(b.note, (textW - 22) / 6.6, 3));
  if (b.collections.length || b.removedFromX) blocks.push(24);

  let h = 12 + FOOTER + (b.text || !b.media.length ? 12 : 0) + (b.media.length || linkImage ? 12 : 16);
  for (const x of blocks) h += x;
  if (blocks.length > 1) h += 12 * (blocks.length - 1);
  if (linkImage) h += colWidth / 1.91;
  if (b.media.length === 1) {
    const { width, height } = b.media[0]!;
    h += Math.min(440, colWidth / Math.max(0.75, Math.min(width && height ? width / height : 16 / 9, 2)));
  } else if (b.media.length) h += colWidth * (b.media.length === 2 ? 9 / 16 : 3 / 4);
  return h;
}

export function MasonryGrid(p: LayoutProps) {
  const t = useT();
  const tabStop = useTabStop(p.items, p.focusId);
  const dateBy = dateBasis(p.sort);
  const render = useCallback(
    (b: Bookmark) => (
      <TweetCard
        b={b}
        category={p.categoryMap.get(b.category)}
        collections={p.collectionMap}
        highlight={p.highlight}
        selected={p.selection.has(b.id)}
        focused={p.focusId === b.id}
        tabStop={tabStop === b.id}
        current={p.openId === b.id}
        selectMode={p.selectMode}
        showSummary={p.showSummary}
        dateBy={dateBy}
        onOpen={p.onOpen}
        onToggleSelect={p.onToggleSelect}
        onSearch={p.onSearch}
      />
    ),
    [p.categoryMap, p.collectionMap, p.highlight, p.selection, p.focusId, tabStop, p.openId, p.selectMode, p.showSummary, dateBy, p.onOpen, p.onToggleSelect, p.onSearch],
  );
  // 290: three columns in the sheet at 1440, two beside the docked reading pane.
  return <VirtualMasonry items={p.items} getKey={getId} estimate={estimateCard} render={render} minColWidth={290} maxCols={5} gap={12} keepKey={p.focusId} resetKey={p.resetKey} itemClass={useHeldClass(p.held)} label={t('layout.posts')} />;
}

interface RowProps {
  b: Bookmark;
  selected: boolean;
  focused: boolean;
  tabStop: boolean;
  /** Open in the docked reading pane. */
  current: boolean;
  selectMode: boolean;
  category?: Category;
  collections: Map<string, Collection>;
  re: RegExp | null;
  dateBy: DateBasis;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string, range?: boolean) => void;
}

const rowCls = (selected: boolean, focused: boolean, current: boolean) =>
  cn(
    'group relative flex cursor-pointer rounded-xl border transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent focus-visible:border-transparent',
    selected ? 'border-accent bg-accent-soft forced-colors:outline-2 forced-colors:outline-solid forced-colors:outline-[Highlight]' : current ? 'border-line-strong bg-tile forced-colors:[forced-color-adjust:auto]! forced-colors:bg-[Canvas]! forced-colors:text-[CanvasText]!' : focused ? 'border-accent/60' : 'border-transparent hover:bg-tile',
  );

const rowText = (b: Bookmark, t: ReturnType<typeof useT>) => b.text || b.summary || b.card?.title || b.article?.title || (b.media.length ? t('common.mediaPost') : '');

/** A list row reads like a tile laid flat: the words, then who and where; a thumbnail on the right. */
const ListRow = memo(function ListRow({ b, selected, focused, tabStop, current, selectMode, category, collections, re, dateBy, onOpen, onToggleSelect }: RowProps) {
  const t = useT();
  const thumb = b.media[0]?.url ?? b.card?.image ?? b.quoted?.media[0]?.url;
  const headingId = `post-h-${b.id}`;
  return (
    <div
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      role="article"
      aria-labelledby={headingId}
      aria-current={current || undefined}
      onClick={(e) => cardClick(e, b.id, selectMode, onOpen, onToggleSelect)}
      className={cn(rowCls(selected, focused, current), 'items-start gap-3 px-3 py-2.5')}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t, dateBy)}
      </h2>
      <div className="pt-0.5">
        <AvatarSelect b={b} selected={selected} selectMode={selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
      </div>
      <div className="min-w-0 flex-1">
        <p lang={b.text ? postLang(b.lang) : undefined} dir="auto" className={cn('text-body line-clamp-2 max-w-[880px] text-pretty text-fg', isIndic(b) && 'leading-[25px]')}>
          <Highlight text={rowText(b, t)} re={re} />
        </p>
        <div className="mt-0.5 flex h-6 min-w-0 items-center gap-x-3 text-[12px] text-muted pointer-coarse:h-9">
          <span className="flex min-w-0 items-center gap-1.5">
            {b.read ? null : <UnreadDot />}
            <span className="truncate font-medium text-fg-2">{b.author.name || `@${b.author.handle}`}</span>
            {b.author.verified ? <Verified className="size-3.5" /> : null}
            <PostDate b={b} by={dateBy} className="ml-0.5 shrink-0 whitespace-nowrap" />
          </span>
          <CategoryChip category={category} className="h-5 pointer-coarse:hidden" />
          <CollectionChip ids={b.collections} collections={collections} className="h-5 @max-[620px]:hidden" />
          <RemovedFromXChip b={b} className="@max-[620px]:hidden" />
          {b.tags.slice(0, 2).map((tag) => (
            <span key={tag} className="max-w-[140px] shrink-0 truncate @max-[720px]:hidden">
              #{tag}
            </span>
          ))}
          <PostActions b={b} category={category} categoryOnTouch className="ml-auto" />
        </div>
      </div>
      {thumb ? (
        <div className="relative size-16 shrink-0 overflow-hidden rounded-lg bg-panel-2 sm:h-[60px] sm:w-[88px]">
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
const CompactRow = memo(function CompactRow({ b, selected, focused, tabStop, current, selectMode, category, re, dateBy, onOpen, onToggleSelect }: RowProps) {
  const t = useT();
  const headingId = `post-h-${b.id}`;
  return (
    <div
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      role="article"
      aria-labelledby={headingId}
      aria-current={current || undefined}
      onClick={(e) => cardClick(e, b.id, selectMode, onOpen, onToggleSelect)}
      className={cn(rowCls(selected, focused, current), 'h-9 items-center gap-2.5 rounded-lg px-2')}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t, dateBy)}
      </h2>
      <span aria-hidden className="grid w-1.5 shrink-0 place-items-center">
        {b.read ? null : <UnreadDot />}
      </span>
      <AvatarSelect b={b} selected={selected} selectMode={selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
      <span className="w-36 shrink-0 truncate text-[13px] font-medium text-fg @max-[560px]:w-24">{b.author.name || `@${b.author.handle}`}</span>
      <span lang={b.text ? postLang(b.lang) : undefined} dir="auto" className="min-w-0 flex-1 truncate text-[13px] text-fg-2">
        <Highlight text={rowText(b, t).replace(/\s+/g, ' ')} re={re} />
      </span>
      {/* Fixed slot, so the category column lines up whether or not a post is starred. */}
      <span className="grid w-4 shrink-0 place-items-center">
        {b.starred ? (
          <>
            <Star aria-hidden className="size-3.5 fill-star text-star" />
            <span className="sr-only">{t('nav.starred')}</span>
          </>
        ) : null}
      </span>
      <CategoryChip category={category} className="hidden h-5 w-36 @min-[700px]:inline-flex" />
      <PostDate b={b} by={dateBy} className="w-16 shrink-0 text-right text-[12px] text-muted tabular-nums" />
    </div>
  );
});

/** Follows ListRow: text up to 880px, a 24px meta line (36 on touch), 88x60 thumbnail and its gap. */
const estimateRow = (b: Bookmark, width: number) => {
  const thumb = !!(b.media.length || b.card?.image || b.quoted?.media.length);
  const text = b.text || b.summary || b.card?.title || b.article?.title || ' ';
  const phone = window.innerWidth < 640;
  const words = Math.min(880, width - 58 - (thumb ? (phone ? 76 : 100) : 0)) / 7.6;
  const h = countLines(text, words, 2) * (isIndic(b) ? 25 : 23) + 2 + (COARSE ? 36 : 24);
  return 22 + (thumb ? Math.max(phone ? 64 : 60, h) : h);
};
const estimateCompact = () => 36;

const GROUP_LABEL: Record<Exclude<DateGroup['kind'], 'month'>, MessageKey> = {
  today: 'library.group.today',
  yesterday: 'library.group.yesterday',
  week: 'library.group.week',
  unknown: 'library.group.unknown',
};
const NO_GROUPS: ReadonlyMap<string, DateGroup> = new Map();

/** "Yesterday" over the first post of a run: 38px, 20 at the very top. Every row says its own date, so this is for the eye only. */
function GroupHeading({ group, first }: { group: DateGroup; first: boolean }) {
  const t = useT();
  return (
    <div aria-hidden data-date-group={group.kind} className={cn('px-3 pb-1 text-[12px] leading-4 font-medium text-muted', !first && 'pt-[18px]')}>
      {group.kind === 'month' ? fmtMonthHeading(group.at) : t(GROUP_LABEL[group.kind])}
    </div>
  );
}

export function ListLayout(p: LayoutProps) {
  const t = useT();
  const re = useMemo(() => highlightRegex(p.highlight), [p.highlight]);
  const tabStop = useTabStop(p.items, p.focusId);
  const itemClass = useHeldClass(p.held);
  const compact = p.density === 'compact';
  const Row = compact ? CompactRow : ListRow;
  const dateBy = dateBasis(p.sort);
  const groups = useMemo(() => (compact ? NO_GROUPS : dateGroups(p.items, p.sort)), [compact, p.items, p.sort]);
  const firstId = p.items[0]?.id;
  const estimate = useCallback((b: Bookmark, width: number) => estimateRow(b, width) + (groups.has(b.id) ? (b.id === firstId ? 20 : 38) : 0), [groups, firstId]);
  const render = useCallback(
    (b: Bookmark, i: number) => {
      const group = groups.get(b.id);
      const row = (
        <Row
          key="row"
          b={b}
          selected={p.selection.has(b.id)}
          focused={(p.focusId ?? '') === b.id}
          tabStop={tabStop === b.id}
          current={p.openId === b.id}
          selectMode={p.selectMode}
          category={p.categoryMap.get(b.category)}
          collections={p.collectionMap}
          re={re}
          dateBy={dateBy}
          onOpen={p.onOpen}
          onToggleSelect={p.onToggleSelect}
        />
      );
      // Always the same two places, so a row that gains or loses its heading keeps its element, and the keyboard its focus.
      return (
        <>
          {group ? <GroupHeading key="date" group={group} first={i === 0} /> : null}
          {row}
        </>
      );
    },
    [groups, Row, p.selection, p.focusId, tabStop, p.openId, p.selectMode, p.categoryMap, p.collectionMap, re, dateBy, p.onOpen, p.onToggleSelect],
  );
  // Rows span the toolbar's width: avatars start on its left edge and thumbnails, likes and dates end on its right edge
  // (the hover fill bleeds into the gutter). The text itself stops at a comfortable reading width.
  return (
    <div className={cn('@container', compact ? '-mx-2' : '-mx-3')}>
      <VirtualMasonry
        key={p.density}
        items={p.items}
        getKey={getId}
        estimate={compact ? estimateCompact : estimate}
        render={render}
        minColWidth={1}
        maxCols={1}
        gap={compact ? 0 : 2}
        overscan={1200}
        keepKey={p.focusId}
        resetKey={p.resetKey}
        itemClass={itemClass}
        label={t('layout.posts')}
      />
    </div>
  );
}

/** Columns fold away as the table narrows, instead of squeezing the posts or scrolling sideways: first the numbers and the category, then the author's handle. */
type TableFit = 'full' | 'middle' | 'slim';
const tableFit = (width: number): TableFit => (width >= 840 ? 'full' : width >= 540 ? 'middle' : 'slim');

/** Columns that sort: the order a first click picks, and the one a second click flips to. */
const SORT_COLUMNS = {
  author: ['author', 'author-desc'],
  likes: ['likes', 'likes-asc'],
  views: ['views', 'views-asc'],
  saved: ['saved', 'saved-asc'],
  posted: ['newest', 'oldest'],
} as const satisfies Record<string, readonly [SortKey, SortKey]>;

const ASCENDING: ReadonlySet<SortKey> = new Set(['author', 'likes-asc', 'views-asc', 'saved-asc', 'oldest']);

/** The rows to draw when the table's body starts `top` pixels above the window: a page of them, and some to either side. */
function rowsAt(top: number, count: number, ROW: number) {
  return { start: Math.max(0, Math.floor(top / ROW) - 15), end: Math.min(count, Math.ceil((top + window.innerHeight) / ROW) + 15) };
}

const FADE = 'transition-opacity duration-[120ms] motion-reduce:transition-none';

/** One weight for every heading: a browser sets a plain `th` in bold. */
const TH = 'z-10 bg-bg font-medium shadow-[inset_0_-1px_0_var(--line-strong)]';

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
        className={cn('group/sort -mx-1.5 inline-flex h-7 items-center whitespace-nowrap gap-1 rounded-md px-1.5 font-medium hover:bg-hover hover:text-fg', align === 'right' && 'flex-row-reverse', active && 'text-fg')}
      >
        {label}
        <Icon aria-hidden className={cn('size-3.5 shrink-0', active ? 'text-fg' : 'opacity-0 group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100')} />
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
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [range, setRange] = useState(() => {
    // Coming from another layout: the rows around the post that keeps its place, not the first ones for a frame nobody sees.
    const to = virtualRegistry.landing;
    const i = to ? p.items.findIndex((b) => b.id === to.id) : -1;
    return to && i >= 0 ? rowsAt(i * ROW - to.y, p.items.length, ROW) : { start: 0, end: 40 };
  });
  const allSelected = useMemo(() => p.selection.size >= p.items.length && p.items.length > 0 && p.items.every((b) => p.selection.has(b.id)), [p.items, p.selection]);
  /** One update for the whole list; the last post goes through onToggleSelect so Shift+click still extends from it. */
  const toggleAll = () => {
    const last = p.items.at(-1);
    if (!last) return;
    const next = new Set(p.selection);
    for (const b of p.items) allSelected ? next.delete(b.id) : next.add(b.id);
    allSelected ? next.add(last.id) : next.delete(last.id);
    useUi.getState().setSelection(next);
    p.onToggleSelect(last.id);
  };
  const tabStop = useTabStop(p.items, p.focusId);
  /** The header sticks right under the library's toolbar while the rows scroll. */
  const [fit, setFit] = useState<TableFit>('full');
  const [stickyTop, setStickyTop] = useState(0);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const toolbar = document.querySelector<HTMLElement>('[data-library-toolbar]');
    const measure = () => {
      setFit(tableFit(box.clientWidth));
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

  const live = useRef({ items: p.items, ROW });
  live.current = { items: p.items, ROW };
  /** Draw the rows that are in the window now. */
  const look = useCallback(() => {
    const el = bodyRef.current;
    if (!el) return;
    const { items, ROW } = live.current;
    const to = rowsAt(-el.getBoundingClientRect().top, items.length, ROW);
    setRange((r) => (r.start === to.start && r.end === to.end ? r : to));
  }, []);

  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      look();
    };
    const onScroll = () => {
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
  }, [p.items.length, ROW, look]);

  // Before the first paint, like the other layouts (see virtualRegistry). Rows have one height, so the place is exact at once.
  useLayoutEffect(() => {
    virtualRegistry.look = look;
    virtualRegistry.placeAt = (key, y) => {
      const { items, ROW } = live.current;
      const i = items.findIndex((b) => b.id === key);
      const el = bodyRef.current;
      if (i < 0 || !el) return false;
      window.scrollBy({ top: el.getBoundingClientRect().top + i * ROW - heldAt(y, ROW, barsBottom()), behavior: 'instant' });
      look();
      return true;
    };
    return () => {
      virtualRegistry.look = virtualRegistry.placeAt = undefined;
    };
  }, [look]);

  useEffect(() => {
    virtualRegistry.scrollToKey = (key) => {
      const i = p.items.findIndex((b) => b.id === key);
      const el = bodyRef.current;
      if (i < 0 || !el) return false;
      const top = el.getBoundingClientRect().top + i * ROW;
      // Out of sight: to the middle of the room between the bars, so the rows around it are seen too.
      const bar = barsBottom();
      if (scrollToSee(top, top + ROW, bar)) window.scrollBy({ top: top - (bar + window.innerHeight - bottomCovered() - ROW) / 2, behavior: 'instant' });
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
  // Not in a very low window (a phone on its side, 400% zoom): there it would take a quarter of what is left for posts.
  const th = cn(TH, 'sticky [@media(max-height:400px)]:static');
  const thStyle = { top: stickyTop };
  const full = fit === 'full';
  const slim = fit === 'slim';
  // Indian languages write "11.5 हज़ार" and "18 दिसंबर" where English has "11.5K" and "Dec 18".
  const words = useLocale() !== 'en';
  // The date column is the date the rows are ordered by, like the dates on tiles and in the list.
  const dateBy = dateBasis(p.sort);
  // `clip`, not `hidden`: a scroll container here would stop the header from sticking to the page.
  return (
    <div ref={boxRef} data-table-box className="overflow-clip">
      <table className="w-full table-fixed text-left text-[13px]">
        <caption className="sr-only">{t('layout.posts')}</caption>
        <colgroup>
          <col className="w-9" />
          <col />
          <col className={slim ? 'w-14' : 'w-40'} />
          {full ? <col className="w-[168px]" /> : null}
          {full ? <col className={words ? 'w-[88px]' : 'w-16'} /> : null}
          {full ? <col className={words ? 'w-[88px]' : 'w-[68px]'} /> : null}
          <col className={words ? 'w-28' : 'w-[84px]'} />
        </colgroup>
        <thead className="text-[12px] font-medium text-muted">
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
            <th style={thStyle} className={cn(th, 'px-1 py-1.5')}>
              <SelectBox
                checked={allSelected}
                label={t('layout.selectAll')}
                className="size-7"
                onToggle={toggleAll}
              />
            </th>
            {/* 20px: over the words, past the column of unread dots. */}
            <th scope="col" style={thStyle} className={cn(th, 'py-2.5 pr-2 pl-5')}>
              {t('layout.post')}
            </th>
            {slim ? (
              <th scope="col" style={thStyle} className={cn(th, 'px-2 py-2.5')}>
                <span className="sr-only">{t('layout.author')}</span>
              </th>
            ) : (
              <SortHeader column="author" label={t('layout.author')} sort={p.sort} onSort={p.onSort} style={thStyle} className={cn(th, 'px-2 py-1')} />
            )}
            {full ? (
              <>
                <th scope="col" style={thStyle} className={cn(th, 'px-2 py-2.5')}>
                  {t('common.category')}
                </th>
                <SortHeader column="likes" label={t('layout.likes')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-2 py-1')} />
                <SortHeader column="views" label={t('layout.views')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-2 py-1')} />
              </>
            ) : null}
            <SortHeader column={dateBy} label={t(dateBy === 'saved' ? 'layout.saved' : 'layout.posted')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-3 py-1')} />
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          {range.start > 0 ? <tr style={{ height: range.start * ROW }} aria-hidden /> : null}
          {rows.map((b) => {
            const selected = p.selection.has(b.id);
            const category = p.categoryMap.get(b.category);
            const showBox = selected || p.selectMode;
            const star = b.starred ? <Star aria-hidden className="size-3.5 fill-star text-star" /> : null;
            return (
              <tr
                key={b.id}
                data-id={b.id}
                tabIndex={tabStop === b.id ? 0 : -1}
                aria-current={p.openId === b.id || undefined}
                style={{ height: ROW }}
                onClick={(e) => cardClick(e, b.id, p.selectMode, p.onOpen, p.onToggleSelect)}
                className={cn(
                  'group cursor-pointer border-t border-line transition-colors duration-150 ease-out first:border-t-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
                  selected ? 'bg-accent-soft forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid' : p.openId === b.id ? 'bg-tile-hover forced-colors:[forced-color-adjust:auto]! forced-colors:bg-[Canvas]! forced-colors:text-[CanvasText]!' : p.focusId === b.id ? 'bg-tile-hover' : 'hover:bg-tile',
                )}
              >
                {/* One 36px cell for the star and, over it, the checkbox: hover, focus, select mode and touch swap them. */}
                <td className="px-1">
                  <div className="relative size-7">
                    {star ? <span className={cn('absolute inset-0 grid place-items-center pointer-coarse:hidden', FADE, showBox ? 'opacity-0' : 'group-hover:opacity-0 group-focus-visible:opacity-0 group-has-[[role=checkbox]:focus-visible]:opacity-0')}>{star}</span> : null}
                    <SelectBox
                      checked={selected}
                      label={t('card.selectPost', { name: b.author.name || b.author.handle })}
                      className={cn('relative size-7', FADE, showBox ? '' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100')}
                      onToggle={(e) => p.onToggleSelect(b.id, e.shiftKey)}
                    />
                  </div>
                </td>
                <td className="max-w-0 px-2">
                  <div className="flex items-center gap-1.5">
                    {/* Always there, so the dots make a column of their own and the words start on one line. */}
                    <span aria-hidden className="grid w-1.5 shrink-0 place-items-center">
                      {b.read ? null : <UnreadDot />}
                    </span>
                    {/* On touch the checkbox never leaves its cell, so the star stands before the words. */}
                    {star ? <span className="hidden shrink-0 pointer-coarse:block">{star}</span> : null}
                    <span className="sr-only">{[b.starred ? t('nav.starred') : '', !b.read ? t('card.unread') : ''].filter(Boolean).join(', ')}</span>
                    <span lang={b.text ? postLang(b.lang) : undefined} dir="auto" className={cn('truncate', b.read ? 'text-fg-2' : 'font-medium text-fg')}>
                      <Highlight text={(b.text || b.card?.title || b.article?.title || t('common.mediaPost')).replace(/\s+/g, ' ')} re={re} />
                    </span>
                  </div>
                </td>
                <td className="px-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />
                    <span className={slim ? 'sr-only' : 'truncate text-fg-2'}>@{b.author.handle}</span>
                  </div>
                </td>
                {full ? (
                  <>
                    <td className="px-2">
                      <CategoryChip category={category} className="flex h-5 text-[13px] text-fg-2" />
                    </td>
                    <td className="tabular px-2 text-right whitespace-nowrap text-muted">{fmtCompact(b.metrics.likes)}</td>
                    <td className="tabular px-2 text-right whitespace-nowrap text-muted">{b.metrics.views ? fmtCompact(b.metrics.views) : '—'}</td>
                  </>
                ) : null}
                <td className="px-3 text-right whitespace-nowrap text-muted">
                  {/* X did not say when this one was saved: under "Saved", a made-up time would be worse than none. */}
                  {dateBy === 'saved' && !savedTimeKnown(b) ? '—' : <PostDate b={b} by={dateBy} />}
                </td>
              </tr>
            );
          })}
          {range.end < p.items.length ? <tr style={{ height: (p.items.length - range.end) * ROW }} aria-hidden /> : null}
        </tbody>
      </table>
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
const tileStop = (t: Tile) => t.first;
/** A picture's own shape, within reason: a panorama or a tall screenshot is cropped rather than let run. */
const tileRatio = ({ m }: Tile) => (m.width && m.height ? Math.max(0.7, Math.min(m.width / m.height, 2)) : 1);
const tileEstimate = (t: Tile, width: number) => width / tileRatio(t);

/** Memoized like the other layouts' posts: scrolling only renders the tiles that come into view. */
const GalleryTile = memo(function GalleryTile({ tile, selected, current, selectMode, tabStop, onOpen, onToggleSelect }: { tile: Tile; selected: boolean; current: boolean; selectMode: boolean; tabStop: boolean } & Pick<LayoutProps, 'onOpen' | 'onToggleSelect'>) {
  const t = useT();
  const { b, m, first } = tile;
  return (
    <button
      type="button"
      // One Tab stop for the whole gallery; j / k move between posts (a post's first tile takes focus).
      data-id={first ? b.id : undefined}
      tabIndex={tabStop ? 0 : -1}
      aria-pressed={selectMode ? selected : undefined}
      aria-current={current || undefined}
      onClick={(e) => cardClick(e, b.id, selectMode, onOpen, onToggleSelect)}
      style={{ aspectRatio: tileRatio(tile) }}
      className={cn(
        'group relative block w-full overflow-hidden rounded-xl bg-tile after:pointer-events-none after:absolute after:inset-0 after:rounded-xl after:border after:border-transparent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent focus-visible:after:border-transparent',
        // Open beside the wall: every picture of the post, outlined clear of the pictures themselves. Focus keeps its own accent ring.
        current && 'outline-2 outline-offset-2 outline-fg outline-solid focus-visible:outline-offset-2 forced-colors:outline-[CanvasText]',
        selected && 'after:border-accent after:bg-accent/15 forced-colors:outline-2 forced-colors:outline-solid forced-colors:outline-[Highlight]',
      )}
    >
      <img src={mediaUrl(m.url, 'small')} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
      {selectMode ? <CheckMark checked={selected} className="absolute top-2 left-2 z-10" /> : null}
      {m.type !== 'photo' ? (
        <span className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-black/55 text-white">
          <Play aria-hidden className="size-3.5 fill-white" />
        </span>
      ) : null}
      {/* The name is these words, so what is read on the tile can also be said to it. */}
      <span className="sr-only">{t('layout.galleryTile', { name: b.author.name || `@${b.author.handle}` })}</span>
      <span className="absolute inset-x-0 bottom-0 bg-black/70 p-2.5 text-left opacity-0 transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-visible:opacity-100">
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-white">
          <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={18} />
          <span className="truncate">@{b.author.handle}</span>
        </span>
        {b.text ? <span className="mt-1 line-clamp-2 text-[12px] leading-snug text-white/85">{b.text}</span> : null}
      </span>
    </button>
  );
});

export function GalleryLayout(p: LayoutProps) {
  const t = useT();
  const tiles = useMemo(() => p.items.flatMap((b) => b.media.map((m, i): Tile => ({ b, m, key: `${b.id}:${i}`, first: i === 0 }))), [p.items]);
  const withMedia = useMemo(() => p.items.filter((b) => b.media.length), [p.items]);
  const tabStop = useTabStop(withMedia, p.focusId);
  const render = useCallback(
    (tile: Tile) => (
      <GalleryTile
        tile={tile}
        selected={p.selection.has(tile.b.id)}
        current={p.openId === tile.b.id}
        selectMode={p.selectMode}
        tabStop={tile.first && tabStop === tile.b.id}
        onOpen={p.onOpen}
        onToggleSelect={p.onToggleSelect}
      />
    ),
    [p.onOpen, p.onToggleSelect, p.selection, p.openId, p.selectMode, tabStop],
  );
  if (!tiles.length)
    return (
      <EmptyState icon={<ImageOff />} title={t('layout.noMediaTitle')}>
        {t('layout.noMediaBody')}
      </EmptyState>
    );
  return <VirtualMasonry items={tiles} getKey={tileKey} estimate={tileEstimate} render={render} minColWidth={240} maxCols={12} gap={12} keepKey={p.focusId ? `${p.focusId}:0` : null} resetKey={p.resetKey} isStop={tileStop} label={t('layout.gallery')} />;
}
