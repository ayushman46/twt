import { Check, ExternalLink, Eye, Heart, MessageCircle, Ellipsis, Repeat2, Star, StickyNote } from 'lucide-react';
import { memo, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { catName, useT, type MessageKey } from '@/i18n';
import { starPosts } from '@/lib/library-ops';
import { fmtCompact, fmtRelative, mediaUrl } from '@/lib/format';
import { postDate, type DateBasis } from '@/lib/post-date';
import { fromAuthor } from '@/lib/query';
import type { Bookmark, Category, Collection } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { BookmarkMenu } from './BookmarkMenu';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { MediaGrid } from './Media';
import { PostDate } from './PostDate';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from './TweetParts';
import { TweetText } from './TweetText';
import { LazyTip } from './ui/overlays';
import { cn } from './ui/primitives';

/** Body text is clamped to this many lines on tiles (keep in sync with `line-clamp-[8]` below). */
export const CARD_LINES = 8;
const CLAMP_AT = 360;
const DISPLAY_MAX = 60;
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

/** The tile's type for each scale: 22/29, 18/26, 15/23. Indian scripts take more line height, no tracking, and no medium: their fonts jump to bold. */
const TILE_TEXT: Record<PostScale, [latin: string, indic: string]> = {
  display: ['text-pretty text-[22px] leading-[29px] font-medium tracking-[-0.018em]', 'text-pretty text-[21px] leading-[34px]'],
  lead: ['text-pretty text-[18px] leading-[26px] tracking-[-0.011em]', 'text-pretty text-[18px] leading-[30px]'],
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
  onOpen: (id: string) => void;
  /** `range`: Shift+click, select everything from the last clicked post to this one. */
  onToggleSelect: (id: string, range?: boolean) => void;
  onSearch?: (q: string) => void;
}

/** Click on a post: open it, or with select mode / Ctrl / ⌘ / Shift, change the selection. */
export function cardClick(e: MouseEvent, id: string, selectMode: boolean, onOpen: (id: string) => void, onToggleSelect: (id: string, range?: boolean) => void) {
  if (e.shiftKey) {
    e.preventDefault();
    onToggleSelect(id, true);
  } else if (selectMode || e.metaKey || e.ctrlKey) onToggleSelect(id);
  else onOpen(id);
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
export function SelectBox({ checked, onToggle, label, className }: { checked: boolean; onToggle: (e: MouseEvent) => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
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
  return <Star ref={icon} className={cn(className, b.starred && 'fill-amber-400 text-amber-400')} />;
}

/**
 * Accessible name of a post: "Maya Chen, saved 2 days ago, unread. 4 replies, 119 likes". The engagement
 * numbers are not drawn on tiles and rows, so this is where a screen reader hears them.
 */
export function postHeading(b: Bookmark, t: ReturnType<typeof useT>, by?: DateBasis): string {
  const { at, basis } = postDate(b, by);
  const base = t(basis === 'saved' ? 'card.headingSaved' : 'card.heading', { name: b.author.name || `@${b.author.handle}`, when: fmtRelative(at) });
  const name = b.read ? base : `${base}, ${t('card.unread').toLowerCase()}`;
  const numbers = metricsText(b, t);
  return numbers ? `${name}. ${numbers}` : name;
}

/** The 6px accent dot before the author of a post you have not read. */
export function UnreadDot({ className }: { className?: string }) {
  const t = useT();
  return <span aria-hidden title={t('card.unread')} className={cn('size-1.5 shrink-0 rounded-full bg-accent forced-colors:bg-[CanvasText]', className)} />;
}

/** The star toggle, 28px (36 on touch). Shared by tiles and rows. */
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
        className={cn(ACTION, 'forced-colors:aria-pressed:outline-1 forced-colors:aria-pressed:outline-solid', b.starred && 'text-amber-500', className)}
      >
        <StarIcon b={b} className={cn('size-4', b.starred && 'forced-colors:fill-[CanvasText]')} />
      </button>
    </LazyTip>
  );
}

const ACTION = 'grid size-7 shrink-0 place-items-center rounded-lg text-muted transition-[color,background-color,opacity] duration-150 ease-out hover:bg-hover hover:text-fg pointer-coarse:size-9';
/** Shown while the post is hovered or has focus, while its menu is open, and always on touch. The post's element needs the `group` class. */
export const REVEAL = 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100';

/**
 * The right end of a post's footer: its category at rest; Open on X, More and Star while it is hovered,
 * focused or on touch. Both sit in one grid cell, so nothing moves. A starred post keeps its star.
 * `categoryOnTouch`: where the category is already named beside the author, only touch draws its glyph here.
 */
export function PostActions({ b, category, categoryOnTouch, className }: { b: Bookmark; category?: Category; categoryOnTouch?: boolean; className?: string }) {
  const t = useT();
  return (
    <div className={cn('grid min-w-[84px] shrink-0 items-center justify-items-end -mr-1.5 [&>*]:[grid-area:1/1] pointer-coarse:flex pointer-coarse:min-w-0', className)}>
      <div className={cn('peer flex items-center transition-opacity duration-150', !b.starred && REVEAL)}>
        <LazyTip label={t('common.openOnX')} shortcut="O">
          <a href={b.url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className={cn(ACTION, 'pointer-coarse:hidden', b.starred && REVEAL)} aria-label={t('common.openOnX')}>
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
        category={category}
        className={cn(
          // In a narrow tile the name matters more than its glyph; on touch the glyph is all there is, so it stays.
          'pointer-events-none max-w-[160px] transition-opacity @max-[300px]:max-w-[122px] pointer-fine:@max-[300px]:[&>svg]:hidden duration-150 group-focus-within:opacity-0 group-hover:opacity-0 peer-has-[[data-state=open]]:opacity-0 pointer-coarse:order-first pointer-coarse:opacity-100 pointer-coarse:[&>span]:sr-only',
          b.starred ? 'mr-8 pointer-coarse:mr-1' : 'mr-1.5 pointer-coarse:mr-1',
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
export const TweetCard = memo(function TweetCard({ b, category, collections, highlight, selected, focused, tabStop, current, selectMode, showSummary = true, dateBy, onOpen, onToggleSelect, onSearch }: CardProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const type = TILE_TEXT[postScale(b)][isIndic(b) ? 1 : 0];
  const long = isLongPost(b);
  const linkImage = b.media.length ? undefined : b.card?.image;
  const headingId = `post-h-${b.id}`;
  const filed = b.removedFromX || b.collections.some((id) => collections?.has(id));

  return (
    <article
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      aria-labelledby={headingId}
      aria-current={current || undefined}
      onClick={(e) => cardClick(e, b.id, !!selectMode, onOpen, onToggleSelect)}
      className={cn(
        'group relative cursor-pointer rounded-xl transition-colors duration-150 ease-out after:pointer-events-none after:absolute after:inset-0 after:rounded-xl after:border after:border-transparent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent focus-visible:after:border-transparent',
        selected ? 'bg-accent-soft after:border-accent forced-colors:outline-2 forced-colors:outline-solid forced-colors:outline-[Highlight]' : 'bg-tile hover:bg-tile-hover',
        // Open beside the wall: a neutral edge, so the reader can find their place again.
        current && !selected && 'bg-tile-hover after:border-line-strong forced-colors:[forced-color-adjust:auto]! forced-colors:bg-[Canvas]! forced-colors:text-[CanvasText]! forced-colors:outline-2 forced-colors:outline-solid',
        focused && !current && !selected && 'after:border-accent/60',
      )}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t, dateBy)}
      </h2>
      {b.media.length ? (
        <MediaGrid media={b.media} className={TILE_MEDIA} />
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
                text={b.text}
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
          {b.quoted ? <QuotedPost q={b.quoted} highlight={highlight} /> : null}
          {/* What was added here rather than on X: the AI summary, your note, where you filed it. */}
          {showSummary && b.summary ? <p className="text-[13px] leading-5 text-muted">{b.summary}</p> : null}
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
        </div>

        <footer className={cn('flex h-7 items-center gap-2 text-[12px] text-muted pointer-coarse:h-9', b.text || !b.media.length ? 'mt-3' : '')}>
          <AvatarSelect b={b} selected={!!selected} selectMode={!!selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {b.read ? null : <UnreadDot />}
            <button
              type="button"
              data-author={b.author.handle}
              title={`@${b.author.handle}`}
              className="min-w-0 truncate rounded font-medium text-fg-2 hover:text-fg hover:underline"
              onClick={(e) => {
                e.stopPropagation();
                onSearch?.(fromAuthor(b.author.handle));
              }}
            >
              {b.author.name || `@${b.author.handle}`}
            </button>
            {b.author.verified ? <Verified className="size-3.5" /> : null}
            <PostDate b={b} by={dateBy} className="ml-0.5 shrink-0 whitespace-nowrap" />
          </div>
          <PostActions b={b} category={category} />
        </footer>
      </div>
    </article>
  );
});
