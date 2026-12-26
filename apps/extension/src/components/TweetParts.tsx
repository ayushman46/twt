/*
 * What a post carries besides its words. On a tile or in the reading pane each is a borderless block in
 * a translucent fill (`BLOCK`), so it reads on any surface in both themes.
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

const BLOCK = 'block overflow-hidden rounded-lg bg-hover transition-colors duration-150 ease-out hover:bg-active';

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

export function QuotedPost({ q, highlight, className, compact }: { q: QuotedTweet; highlight?: string[]; className?: string; compact?: boolean }) {
  if (compact) return <CompactLink href={q.url} source={q.author.name || `@${q.author.handle}`} title={q.text.replace(/\s+/g, ' ')} className={className} />;
  return (
    <a
      href={q.url}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e) => e.stopPropagation()}
      className={cn(BLOCK, 'p-3', className)}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
        <Avatar src={q.author.avatar} name={q.author.name} handle={q.author.handle} size={18} />
        <span className={cn(ONE_LINE, 'min-w-0 font-medium text-fg')}>{q.author.name}</span>
        {q.author.verified ? <Verified className="size-3.5" /> : null}
        <span className={cn(ONE_LINE, 'min-w-0 text-[12px] text-muted')}>
          @{q.author.handle}
          {q.createdAt ? (
            <>
              <Dot />
              <time dateTime={isoTime(q.createdAt)} title={fmtLongDate(q.createdAt)}>
                {fmtShortDate(q.createdAt)}
              </time>
            </>
          ) : null}
        </span>
      </div>
      {q.text ? <TweetText text={q.text} highlight={highlight} className="mt-1.5 line-clamp-5 text-[13px] leading-5 text-fg-2" /> : null}
      {q.media.length ? <MediaGrid media={q.media} compact className="mt-2 rounded-md border-0" /> : null}
    </a>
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
 * `fit` (px): the whole picture instead of a cropped one, no taller than this, with the link under it.
 */
export function LinkPreview({ card, className, noImage, fit, compact }: { card: LinkCard; className?: string; noImage?: boolean; fit?: number; compact?: boolean }) {
  if (compact) return <CompactLink href={card.url} source={card.domain} title={card.title} className={className} />;
  const large = !!card.image && !noImage;
  if (large && fit !== undefined) return <LinkFigure card={card} className={className} fit={fit} />;
  return (
    <a
      href={card.url}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e) => e.stopPropagation()}
      className={cn(BLOCK, className)}
    >
      {large ? (
        <div className="aspect-[1.91/1] overflow-hidden bg-hover">
          <img src={mediaUrl(card.image!, 'medium')} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        </div>
      ) : null}
      <div className="px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12px] leading-4 text-muted">
            <Link2 aria-hidden className="size-3.5 shrink-0" />
            <span className={cn(ONE_LINE, 'min-w-0')}>{card.domain}</span>
          </div>
          {card.title ? <div className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] font-medium text-fg">{card.title}</div> : null}
          {card.description && !card.image ? <div className="mt-0.5 line-clamp-1 text-[12px] text-muted">{card.description}</div> : null}
        </div>
      </div>
    </a>
  );
}

/** `compact`: the answers alone, in neutral rows of one height. */
export function PollView({ poll, compact }: { poll: Poll; compact?: boolean }) {
  const t = useT();
  const total = poll.options.reduce((s, o) => s + o.votes, 0) || 1;
  const max = Math.max(...poll.options.map((o) => o.votes));
  if (compact) {
    return (
      <div className="grid gap-1">
        {poll.options.map((o) => {
          const pct = Math.round((o.votes / total) * 100);
          return (
            <div key={o.label} className="relative flex h-6 items-center justify-between gap-3 overflow-hidden rounded-md bg-hover px-2.5 text-[13px]">
              <span aria-hidden className="absolute inset-y-0 left-0 bg-active" style={{ width: `${pct}%` }} />
              <span dir="auto" className={cn(ONE_LINE, 'relative min-w-0 text-fg', o.votes === max && 'font-medium')}>
                {o.label}
              </span>
              <span className="relative text-fg-2 tabular-nums">{pct}%</span>
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {poll.options.map((o) => {
        const pct = Math.round((o.votes / total) * 100);
        return (
          <div key={o.label} className="relative overflow-hidden rounded-md bg-hover px-3 py-1.5 text-[13px]">
            <div className={cn('absolute inset-y-0 left-0', o.votes === max ? 'bg-accent/20' : 'bg-active')} style={{ width: `${pct}%` }} />
            <div className="relative flex justify-between gap-3">
              <span className={cn(ONE_LINE, 'min-w-0', o.votes === max && 'font-medium')}>{o.label}</span>
              <span className="text-fg-2 tabular-nums">{pct}%</span>
            </div>
          </div>
        );
      })}
      <div className="text-[12px] text-muted">{t('parts.votes', { count: fmtCompact(total) })}</div>
    </div>
  );
}

export function ArticleCard({ article, url, compact }: { article: Article; url: string; compact?: boolean }) {
  const t = useT();
  if (compact) return <CompactLink href={url} source={t('parts.article')} title={article.title} />;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className={BLOCK}>
      {article.cover ? <img src={article.cover} alt="" loading="lazy" className="aspect-[2.4/1] w-full object-cover" /> : null}
      <div className="px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-[12px] text-muted">
          <FileText className="size-3.5" /> {t('parts.article')}
        </div>
        <div className="mt-0.5 line-clamp-2 text-[15px] leading-5 font-medium text-fg">{article.title}</div>
        {article.preview ? <div className="mt-1 line-clamp-2 text-[12px] leading-[18px] text-muted">{article.preview}</div> : null}
      </div>
    </a>
  );
}
