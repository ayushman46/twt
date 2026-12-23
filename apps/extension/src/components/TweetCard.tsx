import { Check, ExternalLink, Eye, Heart, MessageCircle, Ellipsis, Repeat2, Star, StickyNote } from 'lucide-react';
import { memo, useState, type MouseEvent } from 'react';
import { catName, useT, type MessageKey } from '@/i18n';
import { starPosts } from '@/lib/library-ops';
import { fmtCompact, fmtLongDate, fmtRelative, fmtShortDate } from '@/lib/format';
import { fromAuthor } from '@/lib/query';
import type { Bookmark, Category, Collection } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { BookmarkMenu } from './BookmarkMenu';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { MediaGrid } from './Media';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from './TweetParts';
import { TweetText } from './TweetText';
import { LazyTip } from './ui/overlays';
import { cn } from './ui/primitives';

/** Body text is clamped to this many lines in grid cards (keep in sync with `line-clamp-[8]` below). */
export const CARD_LINES = 8;
const CLAMP_AT = 360;

export interface CardProps {
  b: Bookmark;
  /** Entrance animation (first paint of the library only). */
  animate?: boolean;
  category?: Category;
  collections?: Map<string, Collection>;
  highlight?: string[];
  selected?: boolean;
  /** The keyboard's current post: it holds the list's one Tab stop. */
  focused?: boolean;
  tabStop?: boolean;
  selectMode?: boolean;
  showSummary?: boolean;
  showMetrics?: boolean;
  /** Position in the results, for "Post 3 of 64". */
  index?: number;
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
      {items.length ? <span className="sr-only">{items.map(({ v, label }) => t(label, { count: v })).join(', ')}</span> : null}
      {items.map(({ icon: Icon, v, label }) => (
        <span key={label} aria-hidden className="inline-flex items-center gap-1" title={t(label, { count: v })}>
          <Icon className="size-3.5" />
          {fmtCompact(v)}
        </span>
      ))}
    </div>
  );
}

/**
 * Selection checkbox. The tick is drawn only when checked (in high-contrast mode an
 * invisible tick would show on every card). The hit area is the full avatar slot.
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
      className={cn('group/sel grid size-9 shrink-0 place-items-center rounded-lg', className)}
    >
      <span
        className={cn(
          'grid size-5 place-items-center rounded-md border transition-colors',
          checked
            ? 'border-accent bg-accent text-accent-fg forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none'
            : 'border-line-strong bg-panel group-hover/sel:border-accent/70 forced-colors:border-[CanvasText]',
        )}
      >
        {checked ? <Check aria-hidden className="size-3.5" strokeWidth={3} /> : null}
      </span>
    </button>
  );
}

/** The 36px leading slot: the avatar, swapped for the checkbox (120ms crossfade) on hover, focus and in select mode. */
export function AvatarSelect({ b, selected, selectMode, onToggle, size = 36 }: { b: Bookmark; selected: boolean; selectMode: boolean; onToggle: (e: MouseEvent) => void; size?: number }) {
  const t = useT();
  const showBox = selected || selectMode;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <SelectBox
        checked={selected}
        onToggle={onToggle}
        label={t('card.selectPost', { name: b.author.name || b.author.handle })}
        className={cn(
          'peer absolute inset-0 z-10 size-full transition-opacity duration-[120ms] focus-visible:opacity-100 motion-reduce:transition-none',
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

/** Star toggle with a small 1 → 1.15 → 1 pop (skipped with reduced motion). */
export function popIcon(el: Element | null) {
  if (!el || typeof el.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }, { transform: 'scale(1)' }], { duration: 180, easing: 'ease-out' });
}

/** Accessible name of a post: "Maya Chen, 2 days ago" (plus "unread"). */
export function postHeading(b: Bookmark, t: ReturnType<typeof useT>): string {
  const base = t('card.heading', { name: b.author.name || `@${b.author.handle}`, when: fmtRelative(b.createdAt) });
  return b.read ? base : `${base}, ${t('card.unread').toLowerCase()}`;
}

export const TweetCard = memo(function TweetCard({
  b,
  animate = false,
  category,
  collections,
  highlight,
  selected,
  focused,
  tabStop,
  selectMode,
  showSummary = true,
  showMetrics = true,
  onOpen,
  onToggleSelect,
  onSearch,
}: CardProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const long = b.text.length > CLAMP_AT || (b.text.match(/\n/g)?.length ?? 0) > 5;
  const headingId = `post-h-${b.id}`;

  return (
    <article
      data-id={b.id}
      tabIndex={tabStop ? 0 : -1}
      aria-labelledby={headingId}
      onClick={(e) => cardClick(e, b.id, !!selectMode, onOpen, onToggleSelect)}
      className={cn(
        animate && 'animate-fade-in',
        'group relative cursor-pointer rounded-xl border bg-panel p-4 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
        selected
          ? 'border-accent bg-accent-soft forced-colors:outline-2 forced-colors:outline-solid forced-colors:outline-[Highlight]'
          : focused
            ? 'border-accent/60'
            : 'border-line hover:border-line-strong',
      )}
    >
      <h2 id={headingId} className="sr-only">
        {postHeading(b, t)}
      </h2>
      {!b.read ? <span aria-hidden title={t('card.unread')} className="absolute top-[26px] left-[5px] size-1.5 rounded-full bg-accent forced-colors:bg-[CanvasText]" /> : null}
      <header className="flex items-start gap-3">
        <AvatarSelect b={b} selected={!!selected} selectMode={!!selectMode} onToggle={(e) => onToggleSelect(b.id, e.shiftKey)} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[14px] leading-5 font-semibold text-fg">{b.author.name || b.author.handle}</span>
            {b.author.verified ? <Verified className="size-3.5" /> : null}
          </div>
          <div className="truncate text-[12px] leading-4 text-muted">
            <button
              type="button"
              className="hover:text-fg hover:underline"
              onClick={(e) => {
                e.stopPropagation();
                onSearch?.(fromAuthor(b.author.handle));
              }}
            >
              @{b.author.handle}
            </button>{' '}
            ·{' '}
            <time dateTime={new Date(b.createdAt).toISOString()} title={fmtLongDate(b.createdAt)}>
              {fmtShortDate(b.createdAt)}
            </time>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <LazyTip label={b.starred ? t('common.unstar') : t('common.star')} shortcut="S">
            <button
              type="button"
              aria-pressed={!!b.starred}
              aria-keyshortcuts="S"
              onClick={(e) => {
                e.stopPropagation();
                if (!b.starred) popIcon(e.currentTarget.querySelector('svg'));
                void starPosts([b], !b.starred);
              }}
              className={cn(
                'grid size-7 place-items-center rounded-lg transition-colors hover:bg-hover max-sm:size-9 forced-colors:aria-pressed:outline-1 forced-colors:aria-pressed:outline-solid',
                b.starred ? 'text-amber-500' : 'text-muted hover:text-fg',
              )}
              aria-label={t('common.star')}
            >
              <Star className={cn('size-4', b.starred && 'fill-amber-400 text-amber-400 forced-colors:fill-[CanvasText]')} />
            </button>
          </LazyTip>
          <LazyTip label={t('common.openOnX')} shortcut="O">
            <a
              href={b.url}
              target="_blank"
              rel="noreferrer noopener"
              onClick={(e) => e.stopPropagation()}
              className="grid size-7 place-items-center rounded-lg text-muted opacity-0 transition-[opacity,color,background-color] group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 max-sm:opacity-100"
              aria-label={t('common.openOnX')}
            >
              <ExternalLink className="size-4" />
            </a>
          </LazyTip>
          <BookmarkMenu b={b} tip={t('card.moreActions')}>
            <button type="button" onClick={(e) => e.stopPropagation()} className="grid size-7 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg max-sm:size-9" aria-label={t('card.moreActions')}>
              <Ellipsis className="size-4" />
            </button>
          </BookmarkMenu>
        </div>
      </header>

      {showSummary && b.summary ? <p className="mt-3 rounded-lg bg-panel-2 px-3 py-2 text-[13px] leading-[1.5] text-fg-2">{b.summary}</p> : null}

      {b.text ? (
        <div className="mt-2.5">
          <TweetText
            text={b.text}
            lang={b.lang}
            highlight={highlight}
            onHashtag={(tag) => onSearch?.(tag)}
            onMention={(h) => onSearch?.(fromAuthor(h))}
            className={cn('text-[14px] leading-[1.55] text-fg-2', long && !expanded && 'line-clamp-[8]')}
          />
          {long ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((x) => !x);
              }}
              className="mt-1 text-[13px] font-medium text-accent hover:underline"
            >
              {expanded ? t('card.showLess') : t('card.showMore')}
            </button>
          ) : null}
        </div>
      ) : null}

      {b.article ? (
        <div className="mt-3">
          <ArticleCard article={b.article} url={b.url} />
        </div>
      ) : null}
      {b.media.length ? <MediaGrid media={b.media} className="mt-3" /> : null}
      {b.poll ? (
        <div className="mt-3">
          <PollView poll={b.poll} />
        </div>
      ) : null}
      {!b.media.length && b.card ? <LinkPreview card={b.card} className="mt-3" /> : null}
      {b.quoted ? <QuotedPost q={b.quoted} highlight={highlight} className="mt-3" /> : null}

      {b.note.trim() ? (
        <div className="mt-3 flex gap-2 rounded-lg border border-line bg-panel-2 px-3 py-2 text-[13px] text-fg-2">
          <StickyNote aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted" />
          <span className="sr-only">{t('common.note')}:</span>
          <span className="line-clamp-3 whitespace-pre-wrap">{b.note}</span>
        </div>
      ) : null}

      <footer className="mt-3.5 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1.5">
        <CategoryChip category={category} />
        <CollectionChip ids={b.collections} collections={collections} />
        <RemovedFromXChip b={b} />
        {b.tags.slice(0, 3).map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSearch?.(`tag:"${tag}"`);
            }}
            className="max-w-[140px] truncate text-[12px] text-muted hover:text-fg hover:underline"
          >
            #{tag}
          </button>
        ))}
        {b.tags.length > 3 ? <span className="text-[12px] text-muted">+{b.tags.length - 3}</span> : null}
        {showMetrics ? <Metrics b={b} className="ml-auto" /> : null}
      </footer>
    </article>
  );
});
