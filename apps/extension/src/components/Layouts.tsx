/** The four library layouts, all virtualized (only on-screen items are mounted). */
import { ArrowDown, ArrowUp, ChevronsUpDown, ImageOff, Play, Star } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { SortKey } from '@/lib/query';
import { useLocale, useT, type MessageKey } from '@/i18n';
import { fmtCompact, fmtMonthHeading, mediaUrl } from '@/lib/format';
import { dateBasis, dateGroups, postDate, sortMetric, type DateBasis, type DateGroup, type SortMetric } from '@/lib/post-date';
import { dayKey, useClock } from '@/lib/recall';
import type { Bookmark, Category, Collection, Media } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { savedTimeKnown } from './home/saved-time';
import { Dot, PostDate, SortedCount, postDateTitle } from './PostDate';
import { useUi } from '@/store/ui';
import { AvatarSelect, CARD_LINES, CategoryChip, CheckMark, CollectionChip, PostActions, RemovedFromXChip, SelectBox, TweetCard, UnreadDot, PostNumbers, cardClick, isIndic, isLeadPost, isLongPost, postHeading } from './TweetCard';
import { authorName, isLinkOnly } from '@/lib/from-file';
import { REASON_LABEL, matchReason, rowText, tileText, type MatchReason } from '@/lib/match-reason';
import { MatchLine } from './library/MatchLine';
import { Highlight, excerpt, highlightRegex, postDir, postLang, postSummary } from './TweetText';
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
 * line by line (padding 16/12, text at 15/23 or 18/26 for a headline, 12px between blocks, a 28px footer): when they are
 * right, nothing moves while you scroll. Change one, change the other.
 */
/** The words of a tile: average width of a character, height of a Latin line and of an Indic one. */
const [CHAR, LATIN, INDIC] = [7.6, 23, 25] as const;
const LEAD_CHAR = 9.3;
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

function estimateCard(b: Bookmark, colWidth: number, showSummary: boolean, collections: ReadonlyMap<string, Collection>, terms?: string[]): number {
  const textW = colWidth - 32;
  const blocks: number[] = [];
  const linkImage = !b.media.length && !!b.card?.image;
  if (b.text) {
    // What a folded post shows starts shortly before the match (TweetCard).
    const words = terms?.length && isLongPost(b) ? tileText(b.text, terms) : b.text;
    const lead = isLeadPost(b);
    blocks.push(countLines(words, textW / (lead ? LEAD_CHAR : CHAR), CARD_LINES) * (lead ? 26 : isIndic(b) ? INDIC : LATIN) + (isLongPost(b) ? 24 : 0));
  } else if (isLinkOnly(b)) blocks.push(20);
  const small = textW / 6.6;
  // A band under its hairline; the first of a tile has none.
  const band = () => (blocks.length ? 13 : 0);
  if (b.article) blocks.push(band() + (b.article.cover ? textW / 2.4 + 10 : 0) + 20 + 20 * countLines(b.article.title, textW / 7.6, 2) + (b.article.preview ? 40 : 0));
  if (b.poll) blocks.push(b.poll.options.length * 37.5 + (b.poll.options.some((o) => o.votes) ? 18 : -6));
  if (!b.media.length && b.card) blocks.push(band() + 16 + (b.card.title ? 2 + 18 * countLines(b.card.title, textW / 6.8, 2) : 0) + (b.card.description && !b.card.image ? 20 : 0));
  if (b.quoted) blocks.push(20 + (b.quoted.text ? 4 + 20 * countLines(b.quoted.text, (textW - 14) / 6.7, 5) : 0) + (b.quoted.media.length ? Math.min(260, (textW - 14) * 0.6) + 8 : 0));
  // It starts with "AI summary:".
  if (showSummary && b.summary) blocks.push(20 * countLines(`AI summary: ${b.summary}`, small, 12));
  if (b.note.trim()) blocks.push(20 * countLines(b.note, (textW - 22) / 6.6, 3));
  if (b.removedFromX || b.collections.some((id) => collections.has(id))) blocks.push(24);
  // The line that says where the match is, the last block before the footer.
  if (terms?.length && matchReason(b, terms, 'tile', showSummary)) blocks.push(20);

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

/** Posts whose estimate looks for the reason they matched: those near the top. Further down a post measures itself as it comes near. */
const REASONED = 300;
const NO_IDS: ReadonlySet<string> = new Set();
const useFirst = (items: Bookmark[], terms: string[] | undefined) => useMemo(() => (terms?.length ? new Set(items.slice(0, REASONED).map(getId)) : NO_IDS), [items, terms]);

export function MasonryGrid(p: LayoutProps) {
  const t = useT();
  const tabStop = useTabStop(p.items, p.focusId);
  const dateBy = dateBasis(p.sort);
  const metric = sortMetric(p.sort);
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
        metric={metric}
        onOpen={p.onOpen}
        onToggleSelect={p.onToggleSelect}
        onSearch={p.onSearch}
      />
    ),
    [p.categoryMap, p.collectionMap, p.highlight, p.selection, p.focusId, tabStop, p.openId, p.selectMode, p.showSummary, dateBy, metric, p.onOpen, p.onToggleSelect, p.onSearch],
  );
  const terms = p.highlight;
  const first = useFirst(p.items, terms);
  const estimate = useCallback((b: Bookmark, width: number) => estimateCard(b, width, p.showSummary, p.collectionMap, first.has(b.id) ? terms : undefined), [p.showSummary, p.collectionMap, terms, first]);
  // 290: three columns in the sheet at 1440, two beside the docked reading pane.
  return <VirtualMasonry items={p.items} getKey={getId} estimate={estimate} render={render} minColWidth={290} maxCols={5} gap={12} keepKey={p.focusId} resetKey={p.resetKey} itemClass={useHeldClass(p.held)} label={t('layout.posts')} />;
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
  /** The words looked for, to say where they are when the text does not show them. */
  terms?: string[];
  dateBy: DateBasis;
  /** The number the list is in order of, drawn instead of the date. */
  metric?: SortMetric;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string, range?: boolean) => void;
}

const rowCls = (selected: boolean, focused: boolean, current: boolean) =>
  cn(
    'group relative flex cursor-pointer rounded-xl border transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent focus-visible:border-transparent',
    selected ? 'border-accent bg-accent-soft forced-colors:outline-2 forced-colors:outline-solid forced-colors:outline-[Highlight]' : current ? 'border-line-strong bg-tile forced-colors:[forced-color-adjust:auto]! forced-colors:bg-[Canvas]! forced-colors:text-[CanvasText]!' : focused ? 'border-accent/60' : 'border-transparent hover:bg-tile',
  );

/** The text of a row. A post of nothing but media is called that; one with nothing left (its quoted post is gone) shows its address. */
const rowLabel = (b: Bookmark, t: ReturnType<typeof useT>) => rowText(b) || (b.media.length ? t('common.mediaPost') : b.url.replace(/^https?:\/\//, ''));
/** The post's language, where the row shows the post's own words. */
const rowLang = (b: Bookmark) => (b.text && rowText(b) === b.text ? postLang(b.lang) : undefined);

/** The most of a post a row of one line holds; the rest could not be seen, but it would be read out and laid out. */
const ONE_LINE = 300;

/** The words of a two-line row. If what was searched for lies further in, they start shortly before it; else they are the text as it is, which the height estimates count on. */
const rowWords = (text: string, re: RegExp | null) => (re && text.search(re) > 60 ? excerpt(text, re, ONE_LINE) : text);

/** The same on one line, where less fits before the match: `lead` characters of it. */
const lineWords = (text: string, re: RegExp | null, lead: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return re && line.search(re) > lead ? excerpt(line, re, ONE_LINE, lead) : line.slice(0, ONE_LINE);
};
/** On a phone a row shows about twenty letters of the post. */
const LEAD = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches ? 10 : 40;

/** What a row says when the keyboard reaches it: where the match is if the words do not show it, then the words from their beginning, wherever the ones on screen start. */
function RowSummary({ b, id, why }: { b: Bookmark; id: string; why: MatchReason | null }) {
  const t = useT();
  return (
    <span id={id} hidden>
      {why ? `${t(REASON_LABEL[why.field])}: ${why.text}. ` : null}
      <span lang={rowLang(b)}>{postSummary({ ...b, text: rowLabel(b, t) }, 240)}</span>
    </span>
  );
}

/**
 * A row of one line: where the match is when the words do not show it, then the words. The words keep at least 40% of the room.
 * `labelClass` hides the label of the reason where it would leave no room for the match itself; `reasonClass` is for the whole reason.
 */
function LineWords({ b, why, re, lead, className, labelClass, reasonClass }: { b: Bookmark; why: MatchReason | null; re: RegExp | null; lead: number; className: string; labelClass?: string; reasonClass?: string }) {
  const t = useT();
  return (
    <span className="flex min-w-0 flex-1">
      {why ? (
        <span data-match={why.field} className={cn('flex max-w-[60%] shrink-0 text-muted', reasonClass)}>
          <span className={cn('mr-1.5 shrink-0', labelClass)}>{t(REASON_LABEL[why.field])}</span>
          <span dir="auto" className="min-w-0 truncate text-fg-2">
            <Highlight text={excerpt(why.text, re, ONE_LINE, 10)} re={re} />
          </span>
          <Dot />
        </span>
      ) : null}
      <span lang={rowLang(b)} dir={postDir(rowLang(b))} className={cn('min-w-0 flex-1 truncate', className)}>
        <Highlight text={lineWords(rowLabel(b, t), re, lead)} re={re} />
      </span>
    </span>
  );
}

/** A list row reads like a tile laid flat: the words, then who and where; a thumbnail on the right. */
const ListRow = memo(function ListRow({ b, selected, focused, tabStop, current, selectMode, category, collections, re, terms, dateBy, metric, onOpen, onToggleSelect }: RowProps) {
  const t = useT();
  // Beside a picture on a phone "Posted Dec 18" is long: then the author keeps 40px and the date is what is cut.
  const wordy = !metric && postDate(b, dateBy).basis !== dateBy;
  const why = useMemo(() => matchReason(b, terms, 'row'), [b, terms]);
  const thumb = b.media[0]?.url ?? b.card?.image ?? b.quoted?.media[0]?.url;
  const headingId = `post-h-${b.id}`;
  return (
    <div
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      role="article"
      aria-labelledby={headingId}
      aria-describedby={`post-w-${b.id} post-n-${b.id}`}
      aria-current={current || undefined}
      onClick={(e) => cardClick(e, b.id, selectMode, onOpen, onToggleSelect)}
      className={cn(rowCls(selected, focused, current), 'items-start gap-3 px-3 py-2.5')}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t, dateBy)}
      </h2>
      <RowSummary b={b} id={`post-w-${b.id}`} why={why} />
      <PostNumbers b={b} />
      <div className="pt-0.5">
        <AvatarSelect b={b} selected={selected} selectMode={selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
      </div>
      <div className="min-w-0 flex-1">
        <p lang={rowLang(b)} dir={postDir(rowLang(b))} className={cn('text-body line-clamp-2 max-w-[880px] text-pretty text-fg', isIndic(b) && 'leading-[25px]')}>
          <Highlight text={rowWords(rowLabel(b, t), re)} re={re} />
        </p>
        {/* One 20px line, counted in the estimate. */}
        {why ? <MatchLine reason={why} re={re} /> : null}
        <div className="mt-0.5 flex h-6 min-w-0 items-center gap-x-3 text-[12px] text-muted pointer-coarse:h-9">
          <span className="flex min-w-0 items-center gap-1.5">
            {b.read ? null : <UnreadDot />}
            <span className={cn('truncate font-medium text-fg-2', wordy && 'min-w-10 shrink-[1000]')}>{authorName(b.author)}</span>
            {b.author.verified ? <Verified className="size-3.5" /> : null}
            {metric ? <SortedCount b={b} metric={metric} className="ml-0.5 shrink-0 whitespace-nowrap" /> : <PostDate b={b} by={dateBy} className={cn('ml-0.5', wordy ? 'min-w-0 truncate' : 'shrink-0 whitespace-nowrap')} />}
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
        <div className="relative size-16 shrink-0 overflow-hidden rounded-lg bg-panel-2 sm:ml-3 sm:h-[60px] sm:w-[88px]">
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
const CompactRow = memo(function CompactRow({ b, selected, focused, tabStop, current, selectMode, category, re, terms, dateBy, metric, onOpen, onToggleSelect }: RowProps) {
  const t = useT();
  const why = useMemo(() => matchReason(b, terms, 'row'), [b, terms]);
  // On a phone the name is not drawn, so a match in it is a reason there.
  const who = useMemo(() => (why ? null : matchReason(b, terms, 'words')), [b, terms, why]);
  const words = useLocale() !== 'en';
  const slot = cn('shrink-0 text-right text-[12px] whitespace-nowrap text-muted tabular-nums', words ? 'w-24' : 'w-[76px]');
  const headingId = `post-h-${b.id}`;
  return (
    <div
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      role="article"
      aria-labelledby={headingId}
      aria-describedby={`post-w-${b.id} post-n-${b.id}`}
      aria-current={current || undefined}
      onClick={(e) => cardClick(e, b.id, selectMode, onOpen, onToggleSelect)}
      className={cn(rowCls(selected, focused, current), 'h-9 items-center gap-2.5 rounded-lg px-2')}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t, dateBy)}
      </h2>
      <RowSummary b={b} id={`post-w-${b.id}`} why={why} />
      <PostNumbers b={b} />
      <span aria-hidden className="grid w-1.5 shrink-0 place-items-center">
        {b.read ? null : <UnreadDot />}
      </span>
      <AvatarSelect b={b} selected={selected} selectMode={selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
      {/* On a phone the picture says who; the name would leave the words 80px. */}
      <span className="w-36 shrink-0 truncate text-[13px] font-medium text-fg @max-[560px]:w-24 @max-[440px]:hidden">{authorName(b.author)}</span>
      <span className="flex min-w-0 flex-1 text-[13px]">
        <LineWords b={b} why={why ?? who} re={re} lead={LEAD} className="text-fg-2" labelClass="@max-[560px]:sr-only" reasonClass={who ? '@min-[440px]:hidden' : undefined} />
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
      {/* Wide enough for a date with its year, but not for "Posted" before it. */}
      {metric ? (
        <SortedCount b={b} metric={metric} bare className={slot} />
      ) : postDate(b, dateBy).basis === dateBy ? (
        <PostDate b={b} by={dateBy} className={slot} />
      ) : (
        <span title={postDateTitle(b, t)} className={slot}>
          —
        </span>
      )}
    </div>
  );
});

/** Follows ListRow: text up to 880px, a 24px meta line (36 on touch), 88x60 thumbnail and the 24px before it. */
const estimateRow = (b: Bookmark, width: number) => {
  const thumb = !!(b.media.length || b.card?.image || b.quoted?.media.length);
  const text = rowText(b) || ' ';
  const phone = typeof window !== 'undefined' && window.innerWidth < 640;
  const words = Math.min(880, width - 58 - (thumb ? (phone ? 76 : 112) : 0)) / 7.6;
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
  const metric = sortMetric(p.sort);
  const day = dayKey(useClock());
  // Again when the day changes ("Today" must not stay over yesterday's posts), but not on every tick of the clock: it ticks on each focus.
  const groups = useMemo(() => (compact ? NO_GROUPS : dateGroups(p.items, p.sort)), [compact, p.items, p.sort, day]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstId = p.items[0]?.id;
  const terms = p.highlight;
  const first = useFirst(p.items, terms);
  const estimate = useCallback((b: Bookmark, width: number) => estimateRow(b, width) + (terms && first.has(b.id) && matchReason(b, terms, 'row') ? 20 : 0) + (groups.has(b.id) ? (b.id === firstId ? 20 : 38) : 0), [groups, firstId, terms, first]);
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
          terms={terms}
          dateBy={dateBy}
          metric={metric}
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
    [groups, Row, p.selection, p.focusId, tabStop, p.openId, p.selectMode, p.categoryMap, p.collectionMap, re, terms, dateBy, metric, p.onOpen, p.onToggleSelect],
  );
  // Avatars start on the toolbar's left edge (the hover fill bleeds into the gutter). Compact rows end on its right edge;
  // the roomier ones stop at 1040px, so that a picture stays beside the words it belongs to on a wide screen.
  return (
    <div className={cn('@container', compact ? '-mx-2' : '-mx-3 max-w-[1064px]')}>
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

/** Columns fold away as the table narrows, instead of squeezing the posts or scrolling sideways: first the collections, the tags, the numbers and the category, then the author's handle. */
type TableFit = 'widest' | 'wide' | 'full' | 'middle' | 'slim';
const tableFit = (width: number): TableFit => (width >= 1420 ? 'widest' : width >= 1240 ? 'wide' : width >= 840 ? 'full' : width >= 540 ? 'middle' : 'slim');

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
  // The list may have just got shorter than where the page still stands: its last page of rows, then.
  const first = Math.min(Math.floor(top / ROW), count - Math.ceil(window.innerHeight / ROW));
  return { start: Math.max(0, first - 15), end: Math.min(count, Math.ceil((top + window.innerHeight) / ROW) + 15) };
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

  // Many posts left at once (a bulk archive) and the range is from before: as many rows from the new end, so the page is never empty.
  const start = Math.min(range.start, Math.max(0, p.items.length - (range.end - range.start)));
  const rows = p.items.slice(start, range.end);
  // Not in a very low window (a phone on its side, 400% zoom): there it would take a quarter of what is left for posts.
  const th = cn(TH, 'sticky [@media(max-height:420px)]:static');
  const thStyle = { top: stickyTop };
  const withCollections = fit === 'widest';
  const withTags = withCollections || fit === 'wide';
  const full = withTags || fit === 'full';
  const slim = fit === 'slim';
  // The number the rows are in order of stays as long as there is room for one.
  const metric = sortMetric(p.sort);
  const withLikes = full || (fit === 'middle' && metric === 'likes');
  const withViews = full || (fit === 'middle' && metric === 'views');
  // Indian languages write "11.5 हज़ार" and "18 दिसंबर" where English has "11.5K" and "Dec 18".
  const words = useLocale() !== 'en';
  // The date column is the date the rows are ordered by, like the dates on tiles and in the list.
  const dateBy = dateBasis(p.sort);
  // `clip`, not `hidden`: a scroll container here would stop the header from sticking to the page.
  return (
    <div ref={boxRef} data-table-box className="overflow-clip">
      {/* Only the rows near the window are mounted: how many there are, and which these are, has to be said. */}
      <table aria-rowcount={p.items.length + 1} className="w-full table-fixed text-left text-[13px]">
        <caption className="sr-only">{t('layout.posts')}</caption>
        <colgroup>
          <col className="w-9" />
          <col />
          <col className={slim ? 'w-14' : 'w-40'} />
          {full ? <col className="w-[168px]" /> : null}
          {withTags ? <col className="w-[180px]" /> : null}
          {withCollections ? <col className="w-[140px]" /> : null}
          {withLikes ? <col className={words ? 'w-[88px]' : 'w-16'} /> : null}
          {withViews ? <col className={words ? 'w-[88px]' : 'w-[68px]'} /> : null}
          {/* "Mar 4, 2023" and "18 दिसंबर 2023" fit. */}
          <col className={words ? 'w-32' : 'w-[104px]'} />
        </colgroup>
        <thead className="text-[12px] font-medium text-muted">
          {/* One Tab stop (select all); Left / Right / Home / End move along the header's controls, like a toolbar. */}
          <tr
            aria-rowindex={1}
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
                {withTags ? (
                  <th scope="col" style={thStyle} className={cn(th, 'px-2 py-2.5')}>
                    {t('common.tags')}
                  </th>
                ) : null}
                {withCollections ? (
                  <th scope="col" style={thStyle} className={cn(th, 'px-2 py-2.5')}>
                    {t('common.collections')}
                  </th>
                ) : null}
              </>
            ) : null}
            {withLikes ? <SortHeader column="likes" label={t('layout.likes')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-2 py-1')} /> : null}
            {withViews ? <SortHeader column="views" label={t('layout.views')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-2 py-1')} /> : null}
            <SortHeader column={dateBy} label={t(dateBy === 'saved' ? 'layout.saved' : 'layout.posted')} sort={p.sort} onSort={p.onSort} align="right" style={thStyle} className={cn(th, 'px-3 py-1')} />
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          {start > 0 ? <tr style={{ height: start * ROW }} aria-hidden /> : null}
          {rows.map((b, i) => {
            const selected = p.selection.has(b.id);
            const category = p.categoryMap.get(b.category);
            const showBox = selected || p.selectMode;
            const star = b.starred ? <Star aria-hidden className="size-3.5 fill-star text-star" /> : null;
            return (
              <tr
                key={b.id}
                data-id={b.id}
                aria-rowindex={start + i + 2}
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
                      label={t('card.selectPost', { name: authorName(b.author) })}
                      describedBy={`post-w-${b.id}`}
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
                    <RowSummary b={b} id={`post-w-${b.id}`} why={null} />
                    <LineWords b={b} why={matchReason(b, p.highlight, slim ? 'words' : 'table')} re={re} lead={slim ? 10 : LEAD} labelClass={slim ? 'sr-only' : undefined} className={b.read ? 'text-fg-2' : 'font-medium text-fg'} />
                  </div>
                </td>
                <td className="px-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />
                    <span className={slim ? 'sr-only' : 'truncate text-fg-2'}>{b.author.handle ? `@${b.author.handle}` : authorName(b.author)}</span>
                  </div>
                </td>
                {full ? (
                  <>
                    <td className="px-2">
                      <CategoryChip category={category} className="flex h-5 text-[13px] text-fg-2" />
                    </td>
                    {withTags ? (
                      <td className="truncate px-2 text-muted" title={b.tags.map((tag) => `#${tag}`).join(' ') || undefined}>
                        {b.tags.slice(0, 3).map((tag) => `#${tag}`).join(' ')}
                      </td>
                    ) : null}
                    {withCollections ? (
                      <td className="px-2">
                        <CollectionChip ids={b.collections} collections={p.collectionMap} className="flex h-5 max-w-full text-[13px]" />
                      </td>
                    ) : null}
                  </>
                ) : null}
                {withLikes ? <td className="tabular px-2 text-right whitespace-nowrap text-muted">{fmtCompact(b.metrics.likes)}</td> : null}
                {withViews ? <td className="tabular px-2 text-right whitespace-nowrap text-muted">{b.metrics.views ? fmtCompact(b.metrics.views) : '—'}</td> : null}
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
        'group relative block w-full overflow-hidden rounded-xl bg-tile max-md:rounded-lg after:pointer-events-none after:absolute after:inset-0 after:rounded-xl max-md:after:rounded-lg after:border after:border-transparent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent focus-visible:after:border-transparent',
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
      <span className="sr-only">{t('layout.galleryTile', { name: authorName(b.author) })}</span>
      <span className="absolute inset-x-0 bottom-0 bg-black/70 p-2.5 text-left opacity-0 transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-visible:opacity-100">
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-white">
          <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={18} />
          <span className="truncate">{b.author.handle ? `@${b.author.handle}` : authorName(b.author)}</span>
        </span>
        {b.text ? <span className="mt-1 line-clamp-2 text-[12px] leading-snug text-white/85">{b.text}</span> : null}
      </span>
    </button>
  );
});

/** Two pictures beside each other on every phone, also the narrowest, and wide ones on a desk. */
export function galleryColumns() {
  const width = window.innerWidth;
  return width < 480 ? { min: 130, max: 2, gap: 8 } : width < 768 ? { min: 200, max: 12, gap: 8 } : width < 1024 ? { min: 200, max: 12, gap: 12 } : { min: 240, max: 12, gap: 12 };
}

export function GalleryLayout(p: LayoutProps) {
  const t = useT();
  const [columns, setColumns] = useState(galleryColumns);
  useEffect(() => {
    const read = () => {
      const next = galleryColumns();
      setColumns((c) => (next.min === c.min && next.gap === c.gap ? c : next));
    };
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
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
  return <VirtualMasonry items={tiles} getKey={tileKey} estimate={tileEstimate} render={render} minColWidth={columns.min} maxCols={columns.max} gap={columns.gap} keepKey={p.focusId ? `${p.focusId}:0` : null} resetKey={p.resetKey} isStop={tileStop} label={t('layout.gallery')} />;
}
