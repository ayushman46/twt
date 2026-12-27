import { Check, ExternalLink, Eye, Heart, MessageCircle, Ellipsis, Repeat2, Star, StickyNote } from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from 'react';
import { catName, useT, type MessageKey } from '@/i18n';
import { parseHash } from '@/hooks/route';
import { starPosts } from '@/lib/library-ops';
import { fmtCompact, fmtRelative, mediaUrl } from '@/lib/format';
import { postDate, type DateBasis, type SortMetric } from '@/lib/post-date';
import { REASON_LABEL, matchReason, tileText } from '@/lib/match-reason';
import { fromAuthor } from '@/lib/query';
import type { Bookmark, Category, Collection } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { BookmarkMenu } from './BookmarkMenu';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { MediaGrid } from './Media';
import { PostDate, SortedCount } from './PostDate';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from './TweetParts';
import { Highlight, highlightRegex, postLang, postSummary, TweetText } from './TweetText';
import { LazyTip } from './ui/overlays';
import { cn } from './ui/primitives';

/** Body text is clamped to this many lines on tiles (keep in sync with `line-clamp-[8]` below). */
export const CARD_LINES = 8;
const CLAMP_AT = 360;
const DISPLAY_MAX = 100;
const LEAD_MAX = 150;

const newlines = (s: string) => s.match(/\n/g)?.length ?? 0;

/** A post written in an Indian script, by X's language tag or, when X did not know, by its letters. */
export function isIndic(b: Pick<Bookmark, 'text' | 'lang'>): boolean {
  return /^(hi|mr|bn|pa|gu|ta|te|kn|ml)\b/.test(b.lang ?? '') || /[\u0900-\u0D7F]{3}/.test(b.text);
}

export type PostScale = 'display' | 'lead' | 'body';

/**
 * How large a post's words are set: the shorter it is, the larger, which gives the wall its rhythm. Only for
 * posts that stand on their words alone; with a picture, a quote, a poll or a link card they are `body`.
 * Tiles, the reading pane and the height estimates (Layouts.tsx) all ask this one function.
 */
export function postScale(b: Bookmark): PostScale {
  if (!b.text || b.text.length > LEAD_MAX + 60 || b.media.length || b.card || b.article || b.poll || b.quoted) return 'body';
  // An address says nothing about how long the thought is.
  const words = b.text.replace(/https?:\/\/\S+/g, '').trim();
  const breaks = newlines(words);
  if (!words) return 'body';
  return words.length <= DISPLAY_MAX && breaks <= 1 ? 'display' : words.length <= LEAD_MAX && breaks <= 2 ? 'lead' : 'body';
}

/** A short post, set larger than body text. */
export const isLeadPost = (b: Bookmark) => postScale(b) !== 'body';

/**
 * The tile's type for each scale: 22/29 (20/27 where the words have less than 240px), 18/26, 15/23. Indian scripts take
 * more line height, no tracking, and no medium: their fonts jump to bold.
 */
const TILE_TEXT: Record<PostScale, [latin: string, indic: string]> = {
  display: ['text-pretty text-[22px] leading-[29px] font-medium tracking-[-0.018em] @max-[240px]:text-[20px] @max-[240px]:leading-[27px]', 'text-pretty text-[21px] leading-[34px] @max-[240px]:text-[19px] @max-[240px]:leading-[31px]'],
  lead: ['text-pretty text-[18px] leading-[26px] font-medium tracking-[-0.011em]', 'text-pretty text-[18px] leading-[30px]'],
  body: ['text-pretty text-body', 'text-pretty text-body leading-[25px]'],
};

/** Whether a tile folds the text behind "Show more". */
export function isLongPost(b: Bookmark): boolean {
  return b.text.length > CLAMP_AT || newlines(b.text) > 7;
}

export interface CardProps {
  b: Bookmark;
  category?: Category;
  collections?: Map<string, Collection>;
  highlight?: string[];
  selected?: boolean;
  /** The keyboard's current post: it holds the list's one Tab stop. */
  focused?: boolean;
  tabStop?: boolean;
  /** This post is open in the reading pane beside the list. */
  current?: boolean;
  selectMode?: boolean;
  showSummary?: boolean;
  /** Which date the tile shows: `dateBasis` of the list's order. */
  dateBy?: DateBasis;
  /** The number the list is in order of, drawn instead of the date. */
  metric?: SortMetric;
  onOpen: (id: string) => void;
  /** `range`: Shift+click, select everything from the last clicked post to this one. */
  onToggleSelect: (id: string, range?: boolean) => void;
  onSearch?: (q: string) => void;
}

/** Words in here were just selected, to copy them: the click that ends the drag is not a click on the post. */
export function hasSelectionIn(el: Node): boolean {
  const s = window.getSelection();
  return !!s && !s.isCollapsed && s.containsNode(el, true);
}

/** Click on a post: open it, or with select mode / Ctrl / ⌘ / Shift, change the selection. */
export function cardClick(e: MouseEvent, id: string, selectMode: boolean, onOpen: (id: string) => void, onToggleSelect: (id: string, range?: boolean) => void) {
  if (e.shiftKey) {
    e.preventDefault();
    onToggleSelect(id, true);
  } else if (selectMode || e.metaKey || e.ctrlKey) onToggleSelect(id);
  else if (!hasSelectionIn(e.currentTarget)) onOpen(id);
}

/** Quiet category label: glyph and muted name, no background. */
export function CategoryChip({ category, className }: { category?: Category; className?: string }) {
  useT();
  if (!category) return null;
  return (
    <span className={cn('inline-flex h-6 max-w-[160px] shrink-0 items-center gap-1.5 text-[12px] text-muted', className)}>
      <CategoryGlyph category={category} className="text-[13px] text-muted" />
      <span className="truncate">{catName(category)}</span>
    </span>
  );
}

/** The post's first collection (and how many more), so "where did I put this?" is answered on the card. */
export function CollectionChip({ ids, collections, className }: { ids: string[]; collections?: Map<string, Collection>; className?: string }) {
  const t = useT();
  const list = ids.map((id) => collections?.get(id)).filter((c): c is Collection => !!c);
  if (!list.length) return null;
  const first = list[0]!;
  return (
    <span className={cn('inline-flex h-6 max-w-[180px] shrink-0 items-center gap-1.5 text-[12px] text-muted', className)} title={list.map((c) => c.name).join(', ')}>
      <CollectionGlyph collection={first} className="text-[13px]" />
      <span className="sr-only">{t('card.inCollection')}</span>
      <span className="truncate">{first.name}</span>
      {list.length > 1 ? <span className="tabular-nums">+{list.length - 1}</span> : null}
    </span>
  );
}

/** The open post: the shorter, the larger, with or without a picture. Addresses do not count. */
export function readScale(b: Pick<Bookmark, 'text'>): 'short' | 'medium' | 'long' {
  const words = b.text.replace(/https?:\/\/\S+/g, '').trim();
  const breaks = newlines(words);
  return words && words.length <= 90 && breaks <= 2 ? 'short' : words && words.length <= 280 && breaks <= 6 ? 'medium' : 'long';
}
/** No medium weight for Indian scripts, as on tiles: their fonts jump to bold. */
export const READ_TEXT: Record<ReturnType<typeof readScale>, [latin: string, indic: string]> = {
  short: ['text-[26px] leading-[34px] font-medium tracking-[-0.02em]', 'text-[24px] leading-[38px]'],
  medium: ['text-[21px] leading-[31px] tracking-[-0.012em]', 'text-[20px] leading-[33px]'],
  long: ['text-read leading-[29px]', 'text-read leading-[31px]'],
};

/** "4 replies, 14 reposts, 119 likes, 8.2K views": engagement in words. Empty when X gave no numbers. */
export function metricsText(b: Bookmark, t: ReturnType<typeof useT>): string {
  const { replies, retweets, likes, views } = b.metrics;
  return [replies && t('metric.replies', { count: replies }), retweets && t('metric.reposts', { count: retweets }), likes && t('metric.likes', { count: likes }), views && t('metric.views', { count: views })].filter(Boolean).join(', ');
}

export function Metrics({ b, className }: { b: Bookmark; className?: string }) {
  const t = useT();
  const items: Array<{ icon: typeof Heart; v: number; label: MessageKey }> = [
    { icon: MessageCircle, v: b.metrics.replies, label: 'metric.replies' },
    { icon: Repeat2, v: b.metrics.retweets, label: 'metric.reposts' },
    { icon: Heart, v: b.metrics.likes, label: 'metric.likes' },
    { icon: Eye, v: b.metrics.views, label: 'metric.views' },
  ].filter((x) => x.v) as Array<{ icon: typeof Heart; v: number; label: MessageKey }>;
  return (
    <div className={cn('flex shrink-0 items-center gap-3 text-[12px] text-muted tabular-nums', className)}>
      {/* Screen readers get the full sentence ("4 replies, 14 reposts, 119 likes"), not icons and "8.2K". */}
      {items.length ? <span className="sr-only">{metricsText(b, t)}</span> : null}
      {items.map(({ icon: Icon, v, label }) => (
        <span key={label} aria-hidden className="inline-flex items-center gap-1" title={t(label, { count: v })}>
          <Icon className="size-3.5" />
          {fmtCompact(v)}
        </span>
      ))}
    </div>
  );
}

/** The drawn box of a selection checkbox (its empty edge is at least 3:1, light and dark), also for a control that is itself what gets picked (a gallery tile). */
export function CheckMark({ checked, className }: { checked: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-5 place-items-center rounded-md border transition-colors',
        checked
          ? 'border-accent bg-accent text-accent-fg forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none'
          : 'border-muted/80 bg-panel group-hover/sel:border-accent forced-colors:border-[CanvasText]',
        className,
      )}
    >
      {checked ? <Check className="size-3.5" strokeWidth={3} /> : null}
    </span>
  );
}

/**
 * Selection checkbox. The tick is drawn only when checked (in high-contrast mode an
 * invisible tick would show on every card). The hit area is the whole button, not just the box.
 */
export function SelectBox({ checked, onToggle, label, describedBy, className }: { checked: boolean; onToggle: (e: MouseEvent) => void; label: string; /** Id of the post's words: posts by one person have the same label. */ describedBy?: string; className?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(e);
      }}
      className={cn('group/sel grid size-9 shrink-0 place-items-center rounded-md', className)}
    >
      <CheckMark checked={checked} />
    </button>
  );
}

/** The avatar slot: swapped for the checkbox (120ms crossfade) on hover, focus and in select mode. */
export function AvatarSelect({ b, selected, selectMode, onToggle, size = 20 }: { b: Bookmark; selected: boolean; selectMode: boolean; onToggle: (e: MouseEvent) => void; size?: number }) {
  const t = useT();
  const showBox = selected || selectMode;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <SelectBox
        checked={selected}
        onToggle={onToggle}
        label={t('card.selectPost', { name: b.author.name || b.author.handle })}
        describedBy={`post-w-${b.id}`}
        className={cn(
          'peer absolute -inset-2 z-10 size-auto transition-opacity duration-[120ms] focus-visible:opacity-100 motion-reduce:transition-none',
          showBox ? 'opacity-100' : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100',
        )}
      />
      <Avatar
        src={b.author.avatar}
        name={b.author.name}
        handle={b.author.handle}
        size={size}
        className={cn('transition-opacity duration-[120ms] peer-focus-visible:opacity-0 motion-reduce:transition-none', showBox ? 'opacity-0' : 'group-hover:opacity-0')}
      />
    </div>
  );
}

/** Shown on posts kept after they were un-bookmarked on X (they have a note, tags, a star or a collection). */
export function RemovedFromXChip({ b, className }: { b: Bookmark; className?: string }) {
  const t = useT();
  if (!b.removedFromX) return null;
  return (
    <span title={t('card.removedFromXHint')} className={cn('inline-flex h-5 shrink-0 items-center rounded-full border border-line px-2 text-[12px] text-muted', className)}>
      {t('card.removedFromX')}
    </span>
  );
}

/**
 * A star toggle's icon. It pops (1 → 1.15 → 1) in the frame it fills, whether by click, S or the bulk bar; not when
 * another post takes the button's place, and not with reduced motion.
 */
export function StarIcon({ b, className }: { b: Pick<Bookmark, 'id' | 'starred'>; className?: string }) {
  const icon = useRef<SVGSVGElement>(null);
  const was = useRef(b);
  useLayoutEffect(() => {
    const filled = !!b.starred && !was.current.starred && was.current.id === b.id;
    was.current = { id: b.id, starred: b.starred };
    if (filled && !matchMedia('(prefers-reduced-motion: reduce)').matches) icon.current?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }, { transform: 'scale(1)' }], { duration: 180, easing: 'ease-out' });
  }, [b.id, b.starred]);
  return <Star ref={icon} className={cn(className, b.starred && 'fill-star text-star')} />;
}

/**
 * Accessible name of a post: "Maya Chen, saved 2 days ago, unread, starred". What it says is its description, and
 * the engagement numbers come after that (PostNumbers).
 */
export function postHeading(b: Bookmark, t: ReturnType<typeof useT>, by?: DateBasis): string {
  const { at, basis } = postDate(b, by);
  const base = t(basis === 'saved' ? 'card.headingSaved' : 'card.heading', { name: b.author.name || `@${b.author.handle}`, when: fmtRelative(at) });
  return [base, !b.read && t('card.unread').toLowerCase(), b.starred && t('card.starred').toLowerCase()].filter(Boolean).join(', ');
}

/** The engagement numbers are not drawn on tiles and rows (but for the one they are in order of): this is where a screen reader hears them, after the words. */
export function PostNumbers({ b }: { b: Bookmark }) {
  const t = useT();
  const numbers = metricsText(b, t);
  return numbers ? (
    <span id={`post-n-${b.id}`} className="sr-only">
      {numbers}
    </span>
  ) : null;
}

/** The 6px accent dot before the author of a post you have not read. */
export function UnreadDot({ className }: { className?: string }) {
  const t = useT();
  return <span aria-hidden title={t('card.unread')} className={cn('size-1.5 shrink-0 rounded-full bg-accent forced-colors:bg-[CanvasText]', className)} />;
}

/** The star toggle, 28px (36 on touch, where 44px answer). Shared by tiles and rows. */
export function StarButton({ b, className }: { b: Bookmark; className?: string }) {
  const t = useT();
  return (
    <LazyTip label={b.starred ? t('common.unstar') : t('common.star')} shortcut="S">
      <button
        type="button"
        aria-pressed={!!b.starred}
        aria-keyshortcuts="S"
        aria-label={t('common.star')}
        onClick={(e) => {
          e.stopPropagation();
          void starPosts([b], !b.starred);
        }}
        className={cn(ACTION, 'forced-colors:aria-pressed:outline-1 forced-colors:aria-pressed:outline-solid', b.starred && 'text-star', className)}
      >
        <StarIcon b={b} className={cn('size-4', b.starred && 'forced-colors:fill-[CanvasText]')} />
      </button>
    </LazyTip>
  );
}

const ACTION = 'grid size-7 shrink-0 place-items-center rounded-lg text-muted transition-[color,background-color,opacity] duration-150 ease-out hover:bg-hover hover:text-fg pointer-coarse:size-9 touch-44';

/** A finger, not a mouse. */
const COARSE = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

const onHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
/** On a category's own page every post is in it: no need to say so on each tile. */
function useOnCategoryPage(id: string): boolean {
  return useSyncExternalStore(onHash, () => {
    if (!location.hash.startsWith('#/library/category/')) return false;
    return parseHash(location.hash).scope.value === id;
  });
}

/** Shown while the post is hovered or has focus, while its menu is open, and always on touch. The post's element needs the `group` class. */
export const REVEAL = 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100';

/**
 * The right end of a post's footer: its category at rest; Open on X, More and Star while it is hovered,
 * focused or on touch. Both sit in one grid cell, so nothing moves. A starred post keeps its star.
 * `categoryOnTouch`: where the category is already named beside the author, only touch draws its glyph here.
 * When the footer is short of room the category gives way first, down to about a third of it; then the author's name.
 */
export function PostActions({ b, category, categoryOnTouch, className }: { b: Bookmark; category?: Category; categoryOnTouch?: boolean; className?: string }) {
  const t = useT();
  const named = !useOnCategoryPage(b.category) && !!category;
  // CSS cannot say "35% of the row, or all of its words if that is less", so the words are measured by their number.
  const least = named && !categoryOnTouch ? { '--least': `max(84px, min(35cqw, ${(b.starred ? 50 : 26) + catName(category).length * 7}px))` } : { '--least': '84px' };
  return (
    <div
      style={least as CSSProperties}
      className={cn(
        // The icons reach past the edge by their own padding, so the last one is drawn on it.
        'grid min-w-(--least) shrink-[1000] grid-cols-[minmax(0,1fr)] items-center justify-items-end -mr-1.5 [&>*]:[grid-area:1/1] pointer-coarse:-mr-2.5 pointer-coarse:flex pointer-coarse:min-w-0 pointer-coarse:shrink-0 @max-[228px]:min-w-14',
        className,
      )}
    >
      <div className={cn('peer flex items-center transition-opacity duration-150 pointer-coarse:gap-2', !b.starred && REVEAL)}>
        {/* In a narrow tile this place is the author's: Open on X is in the menu too. */}
        <LazyTip label={t('common.openOnX')} shortcut="O">
          <a href={b.url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className={cn(ACTION, 'pointer-coarse:hidden @max-[228px]:hidden', b.starred && REVEAL)} aria-label={t('common.openOnX')}>
            <ExternalLink className="size-4" />
          </a>
        </LazyTip>
        <BookmarkMenu b={b} tip={t('card.moreActions')}>
          <button type="button" onClick={(e) => e.stopPropagation()} className={cn(ACTION, b.starred && REVEAL, 'data-[state=open]:bg-active data-[state=open]:text-fg data-[state=open]:opacity-100')} aria-label={t('card.moreActions')}>
            <Ellipsis className="size-4" />
          </button>
        </BookmarkMenu>
        <StarButton b={b} />
      </div>
      <CategoryChip
        category={named ? category : undefined}
        className={cn(
          // In a narrow tile the name matters more than its glyph, and in one under 260px (228 inside) the author more than both; on touch the glyph is all there is.
          'pointer-events-none max-w-full min-w-0 shrink transition-opacity @max-[228px]:hidden pointer-fine:@max-[300px]:[&>svg]:hidden duration-150 group-focus-within:opacity-0 group-hover:opacity-0 peer-has-[[data-state=open]]:opacity-0 pointer-coarse:order-first pointer-coarse:opacity-100 pointer-coarse:[&>span]:sr-only',
          // Padding, not margin: the chip is as wide as its place at most, and this is part of it.
          b.starred ? 'pr-8 pointer-coarse:pr-3' : 'pr-1.5 pointer-coarse:pr-3',
          categoryOnTouch && 'hidden pointer-coarse:inline-flex',
        )}
      />
    </div>
  );
}

/** Media flush with the tile's top and side edges. */
const TILE_MEDIA = 'rounded-none rounded-t-xl border-0 [&_button:focus-visible]:-outline-offset-3';

/**
 * A saved post as a tile: media, then the words, then one quiet line about them. No border: the edge is
 * an overlay (`after:`) drawn only for the current or selected post, so media can run to the tile's rim.
 */
export const TweetCard = memo(function TweetCard({ b, category, collections, highlight, selected, focused, tabStop, current, selectMode, showSummary = true, dateBy, metric, onOpen, onToggleSelect, onSearch }: CardProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const type = TILE_TEXT[postScale(b)][isIndic(b) ? 1 : 0];
  const long = isLongPost(b);
  const summary = showSummary ? b.summary : undefined;
  const reason = useMemo(() => matchReason(b, highlight, 'tile', showSummary), [b, highlight, showSummary]);
  const re = useMemo(() => (reason || summary ? highlightRegex(highlight) : null), [reason, summary, highlight]);
  // "Posted Dec 18, 2023" is long for a narrow tile: then the author keeps 40px and the date is what is cut.
  const wordy = !metric && postDate(b, dateBy).basis !== (dateBy ?? 'saved');
  // Folded, the words start shortly before a match that would be past the fold. Layouts measures the same text.
  const words = useMemo(() => (long && !expanded ? tileText(b.text, highlight) : b.text), [long, expanded, b.text, highlight]);
  const linkImage = b.media.length ? undefined : b.card?.image;
  const headingId = `post-h-${b.id}`;
  const wordsId = `post-w-${b.id}`;
  const filed = b.removedFromX || b.collections.some((id) => collections?.has(id));

  return (
    <article
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      aria-labelledby={headingId}
      aria-describedby={`${wordsId} post-n-${b.id}`}
      aria-current={current || undefined}
      onClick={(e) => cardClick(e, b.id, !!selectMode, onOpen, onToggleSelect)}
      className={cn(
        'group relative cursor-pointer rounded-xl pointer-coarse:select-none [-webkit-touch-callout:none] transition-colors duration-150 ease-out after:pointer-events-none after:absolute after:inset-0 after:rounded-xl after:border after:border-transparent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent focus-visible:after:border-transparent',
        selected ? 'bg-accent-soft after:border-accent forced-colors:outline-2 forced-colors:outline-solid forced-colors:outline-[Highlight]' : 'bg-tile hover:bg-tile-hover [&:active:not(:has(:is(a,button):active))]:bg-tile-active',
        // Open beside the wall: a neutral edge, so the reader can find their place again.
        current &&
          !selected &&
          'bg-tile-hover before:pointer-events-none before:absolute before:inset-y-3 before:left-0 before:z-10 before:w-0.5 before:rounded-full before:bg-ink after:border-line-strong forced-colors:before:hidden forced-colors:[forced-color-adjust:auto]! forced-colors:bg-[Canvas]! forced-colors:text-[CanvasText]! forced-colors:outline-2 forced-colors:outline-solid',
        focused && !current && !selected && 'after:border-accent/60',
      )}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t, dateBy)}
      </h2>
      {/* What the post says, read after its name when it takes focus. Hidden, not "sr-only": the words themselves follow below. */}
      <span id={wordsId} hidden>
        {reason ? `${t(REASON_LABEL[reason.field])}: ${reason.text}. ` : null}
        <span lang={b.text ? postLang(b.lang) : undefined}>{postSummary(b, 240)}</span>
      </span>
      <PostNumbers b={b} />
      {b.media.length ? (
        <MediaGrid media={b.media} post={b} className={TILE_MEDIA} />
      ) : linkImage ? (
        // The picture of the link below it: the link itself is the block with its title, so this one is for the mouse only.
        <a href={b.card!.url} target="_blank" rel="noreferrer noopener" tabIndex={-1} aria-hidden onClick={(e) => e.stopPropagation()} className="block aspect-[1.91/1] overflow-hidden rounded-t-xl bg-hover">
          <img src={mediaUrl(linkImage, 'medium')} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        </a>
      ) : null}

      <div className={cn('@container px-4 pb-3', b.media.length || linkImage ? 'pt-3' : 'pt-4')}>
        <div className="space-y-3">
          {b.text ? (
            <div>
              <TweetText
                text={words}
                lang={b.lang}
                highlight={highlight}
                onHashtag={(tag) => onSearch?.(tag)}
                onMention={(h) => onSearch?.(fromAuthor(h))}
                className={cn('text-fg', type, long && !expanded && 'line-clamp-[8]')}
              />
              {long ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded((x) => !x);
                  }}
                  className="mt-1 rounded text-[13px] font-medium text-muted hover:text-fg hover:underline"
                >
                  {expanded ? t('card.showLess') : t('card.showMore')}
                </button>
              ) : null}
            </div>
          ) : null}
          {b.article ? <ArticleCard article={b.article} url={b.url} /> : null}
          {b.poll ? <PollView poll={b.poll} /> : null}
          {!b.media.length && b.card ? <LinkPreview card={b.card} noImage /> : null}
          {b.quoted ? <QuotedPost q={b.quoted} highlight={highlight} onHashtag={onSearch} onMention={onSearch && ((h) => onSearch(fromAuthor(h)))} /> : null}
          {/* What was added here rather than on X: the AI summary, your note, where you filed it. */}
          {summary ? (
            <p className="text-[13px] leading-5 text-muted">
              <span className="font-medium">{t('card.aiSummary')}:</span> <Highlight text={summary} re={re} />
            </p>
          ) : null}
          {b.note.trim() ? (
            <div className="flex gap-2 text-[13px] leading-5 text-fg-2">
              <StickyNote aria-hidden className="mt-[3px] size-3.5 shrink-0 text-muted" />
              <span className="sr-only">{t('common.note')}:</span>
              <span className="line-clamp-3 whitespace-pre-wrap">{b.note}</span>
            </div>
          ) : null}
          {filed ? (
            <div className="flex flex-wrap items-center gap-x-3">
              <CollectionChip ids={b.collections} collections={collections} />
              <RemovedFromXChip b={b} />
            </div>
          ) : null}
          {/* One 20px line, counted in the estimate. */}
          {reason ? (
            <p data-match={reason.field} className="flex min-w-0 gap-1.5 text-[12px] leading-5 text-muted">
              <span className="shrink-0">{t(REASON_LABEL[reason.field])}</span>
              <span dir="auto" className="min-w-0 truncate text-fg-2">
                <Highlight text={reason.text} re={re} />
              </span>
            </p>
          ) : null}
        </div>

        <footer className={cn('flex h-7 items-center gap-2 text-[12px] text-muted pointer-coarse:h-9', b.text || !b.media.length ? 'mt-3' : '')}>
          <AvatarSelect b={b} selected={!!selected} selectMode={!!selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
          <div className="flex min-w-0 grow items-center gap-1.5">
            {b.read ? null : <UnreadDot />}
            {COARSE ? (
              // A finger on the name means the post; more from its author is in the menu.
              <span data-author={b.author.handle} className={cn('truncate font-medium text-fg-2', wordy ? 'min-w-10 shrink-[1000]' : 'min-w-0')}>
                {b.author.name || `@${b.author.handle}`}
              </span>
            ) : (
              <button
                type="button"
                data-author={b.author.handle}
                title={`@${b.author.handle}`}
                className={cn('truncate rounded font-medium text-fg-2 hover:text-fg hover:underline', wordy ? 'min-w-10 shrink-[1000]' : 'min-w-0')}
                onClick={(e) => {
                  e.stopPropagation();
                  onSearch?.(fromAuthor(b.author.handle));
                }}
              >
                {b.author.name || `@${b.author.handle}`}
              </button>
            )}
            {b.author.verified ? <Verified className="size-3.5 @max-[228px]:hidden" /> : null}
            {metric ? <SortedCount b={b} metric={metric} className="shrink-0 whitespace-nowrap" /> : <PostDate b={b} by={dateBy} className={wordy ? 'min-w-0 truncate' : 'shrink-0 whitespace-nowrap'} />}
          </div>
          <PostActions b={b} category={category} />
        </footer>
      </div>
    </article>
  );
});
