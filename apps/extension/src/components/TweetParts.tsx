/*
 * What a post carries besides its words. On a tile or in the reading pane each is a borderless block in
 * a translucent fill (`BLOCK`), so it reads on any surface in both themes. `plain`, for a tile: no fill. What leads elsewhere is
 * a band under a hairline from edge to edge, and what somebody else said stands behind a rule at its left.
 */
import { FileText, Link2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useT } from '@/i18n';
import { fmtCompact, fmtLongDate, fmtShortDate, mediaUrl, isoTime } from '@/lib/format';
import type { Article, LinkCard, Poll, QuotedTweet } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { ONE_LINE } from './home/styles';
import { MediaGrid } from './Media';
import { TweetText } from './TweetText';
import { Dot } from './PostDate';
import { cn } from './ui/primitives';

const FILL = 'block overflow-hidden rounded-lg bg-hover';
const BLOCK = `${FILL} transition-colors duration-150 ease-out hover:bg-active`;
/** In a tile's 16px of padding. First in the tile there is nothing to divide it from. */
const BAND = 'group/band block -mx-4 border-t border-line px-4 pt-3 first:border-t-0 first:pt-0 focus-visible:-outline-offset-2';
const BAND_TITLE = 'decoration-line-strong underline-offset-[3px] group-hover/band:underline';
/** Saved words of a link or an article, whole. */
const FULL_TEXT = 'mt-1 break-words text-[13px] leading-5 text-fg-2';

/** `compact`: where it leads and one line of its title, always the same height. For a post that is set as a headline. */
function CompactLink({ href, source, title, className }: { href: string; source?: ReactNode; title?: string; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className={cn(BLOCK, 'px-3.5 py-2.5', className)}>
      {source ? <span className={cn(ONE_LINE, 'min-w-0 block text-[12px] leading-4 text-muted')}>{source}</span> : null}
      {title ? (
        <span dir="auto" className={cn(ONE_LINE, 'min-w-0 mt-0.5 block text-[13px] leading-5 font-medium text-fg first:mt-0')}>
          {title}
        </span>
      ) : null}
    </a>
  );
}

interface QuotedPostProps {
  q: QuotedTweet;
  highlight?: string[];
  className?: string;
  compact?: boolean;
  /** All its words, with whole addresses, for the reader. */
  full?: boolean;
  plain?: boolean;
  onHashtag?: (tag: string) => void;
  onMention?: (handle: string) => void;
}

export function QuotedPost({ q, highlight, className, compact, full, plain, onHashtag, onMention }: QuotedPostProps) {
  const t = useT();
  if (compact) return <CompactLink href={q.url} source={q.author.name || (q.author.handle ? `@${q.author.handle}` : undefined)} title={q.text.replace(/\s+/g, ' ')} className={className} />;
  // Only the author's row leads to X: the words have links of their own, and a click on the media opens the picture or plays the video.
  return (
    <div className={cn(plain ? 'border-l-2 border-line-strong pl-3' : FILL, className)}>
      <a
        href={q.url}
        target="_blank"
        rel="noreferrer noopener"
        onClick={(e) => e.stopPropagation()}
        className={cn('group/quote block rounded-lg focus-visible:-outline-offset-2', !plain && 'px-3 pt-3', q.text ? (plain ? 'pb-1' : 'pb-1.5') : q.media.length ? 'pb-2' : !plain && 'pb-3')}
      >
        <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
          <Avatar src={q.author.avatar} name={q.author.name} handle={q.author.handle} size={18} />
          <span className={cn(ONE_LINE, 'min-w-0 font-medium text-fg group-hover/quote:underline')}>{q.author.name || (q.author.handle ? '' : t('common.openOnX'))}</span>
          {q.author.verified ? <Verified className="size-3.5" /> : null}
          <span className={cn(ONE_LINE, 'min-w-0 text-[12px] text-muted')}>
            {q.author.handle ? `@${q.author.handle}` : null}
            {q.createdAt ? (
              <>
                {q.author.handle ? <Dot /> : null}
                <time dateTime={isoTime(q.createdAt)} title={fmtLongDate(q.createdAt)}>
                  {fmtShortDate(q.createdAt)}
                </time>
              </>
            ) : null}
          </span>
        </div>
      </a>
      {q.text ? (
        // The space under the words is outside them: a cut sixth line would show in it.
        <div className={cn(!plain && 'px-3', q.media.length ? 'pb-2' : !plain && 'pb-3')}>
          <TweetText text={q.text} highlight={highlight} fullLinks={full} onHashtag={onHashtag} onMention={onMention} className={cn('text-fg-2', full ? 'text-[15px] leading-6' : 'line-clamp-5 text-[13px] leading-5')} />
        </div>
      ) : null}
      {q.media.length ? <MediaGrid media={q.media} post={q} compact className={cn('rounded-md border-0', !plain && 'mx-3 mb-3')} /> : null}
    </div>
  );
}

/** Until the picture has loaded, the shape link pictures usually have. */
const CARD_RATIO = 1.91;

/** A link with its whole picture, no taller than `fit` px and never enlarged, on the page itself: no fill around it. */
function LinkFigure({ card, className, fit }: { card: LinkCard; className?: string; fit: number }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const ratio = size ? size.w / size.h : CARD_RATIO;
  const width = Math.round(Math.min(fit * ratio, size?.w ?? Infinity));
  return (
    <a href={card.url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className={cn('group/link block rounded-lg', className)}>
      {failed ? null : (
        <img
          src={mediaUrl(card.image!, 'medium')}
          alt=""
          decoding="async"
          onLoad={(e) => e.currentTarget.naturalWidth && setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          onError={() => setFailed(true)}
          style={{ aspectRatio: String(ratio), width: `min(100%, ${width}px)` }}
          className="mb-2.5 block rounded-lg object-contain"
        />
      )}
      <span className="flex items-center gap-1.5 text-[12px] leading-4 text-muted">
        <Link2 aria-hidden className="size-3.5 shrink-0" />
        <span className={cn(ONE_LINE, 'min-w-0')}>{card.domain}</span>
      </span>
      {card.title ? <span className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] font-medium text-fg decoration-line-strong underline-offset-[3px] group-hover/link:underline">{card.title}</span> : null}
    </a>
  );
}

/**
 * `noImage`: the picture is already shown elsewhere (a tile puts it at its top edge).
 * `full`: all the saved words, for the reader.
 * `fit` (px): the whole picture instead of a cropped one, no taller than this, with the link under it.
 */
export function LinkPreview({ card, className, noImage, fit, compact, full, plain }: { card: LinkCard; className?: string; noImage?: boolean; fit?: number; compact?: boolean; full?: boolean; plain?: boolean }) {
  if (compact) return <CompactLink href={card.url} source={card.domain} title={card.title} className={className} />;
  const large = !!card.image && !noImage;
  if (large && fit !== undefined) return <LinkFigure card={card} className={className} fit={fit} />;
  return (
    <a
      href={card.url}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e) => e.stopPropagation()}
      className={cn(plain ? BAND : BLOCK, className)}
    >
      {large ? (
        <div className="aspect-[1.91/1] overflow-hidden bg-hover">
          <img src={mediaUrl(card.image!, 'medium')} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        </div>
      ) : null}
      <div className={plain ? undefined : 'px-3 py-2.5'}>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12px] leading-4 text-muted">
            <Link2 aria-hidden className="size-3.5 shrink-0" />
            <span className={cn(ONE_LINE, 'min-w-0')}>{card.domain}</span>
          </div>
          {card.title ? <div dir="auto" className={cn('mt-0.5 text-[13px] leading-[18px] font-medium break-words text-fg', !full && 'line-clamp-2', plain && BAND_TITLE)}>{card.title}</div> : null}
          {card.description && (full || !card.image) ? <div dir="auto" className={full ? FULL_TEXT : 'mt-0.5 line-clamp-1 text-[12px] text-muted'}>{card.description}</div> : null}
        </div>
      </div>
    </a>
  );
}

/** `compact`: the answers alone, in neutral rows of one height. A poll saved without its votes shows its answers and no numbers. */
export function PollView({ poll, compact }: { poll: Poll; compact?: boolean }) {
  const t = useT();
  const total = poll.options.reduce((s, o) => s + o.votes, 0);
  const max = Math.max(...poll.options.map((o) => o.votes));
  if (compact) {
    return (
      <div className="grid gap-1">
        {poll.options.map((o) => {
          const pct = total ? Math.round((o.votes / total) * 100) : 0;
          return (
            <div key={o.label} className="relative flex h-6 items-center justify-between gap-3 overflow-hidden rounded-md bg-hover px-2.5 text-[13px]">
              {total ? <span aria-hidden className="absolute inset-y-0 left-0 bg-active" style={{ width: `${pct}%` }} /> : null}
              <span dir="auto" className={cn(ONE_LINE, 'relative min-w-0 text-fg', !!total && o.votes === max && 'font-medium')}>
                {o.label}
              </span>
              {total ? <span className="relative text-fg-2 tabular-nums">{pct}%</span> : null}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {poll.options.map((o) => {
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        return (
          <div key={o.label} className="relative overflow-hidden rounded-md bg-hover px-3 py-1.5 text-[13px]">
            {total ? <div className={cn('absolute inset-y-0 left-0', o.votes === max ? 'bg-accent/20' : 'bg-active')} style={{ width: `${pct}%` }} /> : null}
            <div className="relative flex justify-between gap-3">
              <span className={cn(ONE_LINE, 'min-w-0', !!total && o.votes === max && 'font-medium')}>{o.label}</span>
              {total ? <span className="text-fg-2 tabular-nums">{pct}%</span> : null}
            </div>
          </div>
        );
      })}
      {total ? <div className="text-[12px] text-muted">{t('parts.votes', { count: fmtCompact(total) })}</div> : null}
    </div>
  );
}

/** `full`: the whole title and preview, for the reader. */
export function ArticleCard({ article, url, compact, full, plain }: { article: Article; url: string; compact?: boolean; full?: boolean; plain?: boolean }) {
  const t = useT();
  if (compact) return <CompactLink href={url} source={t('parts.article')} title={article.title} />;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className={plain ? BAND : BLOCK}>
      {article.cover ? <img src={article.cover} alt="" loading="lazy" className={cn('aspect-[2.4/1] w-full object-cover', plain && 'mb-2.5 rounded-lg')} /> : null}
      <div className={plain ? undefined : 'px-3 py-2.5'}>
        <div className="flex items-center gap-1.5 text-[12px] text-muted">
          <FileText className="size-3.5" /> {t('parts.article')}
        </div>
        <div dir="auto" className={cn('mt-0.5 text-[15px] leading-5 font-medium break-words text-fg', !full && 'line-clamp-2', plain && BAND_TITLE)}>{article.title}</div>
        {article.preview ? <div dir="auto" className={full ? FULL_TEXT : 'mt-1 line-clamp-2 text-[12px] leading-[18px] text-muted'}>{article.preview}</div> : null}
      </div>
    </a>
  );
}
