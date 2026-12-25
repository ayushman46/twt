/*
 * What a post carries besides its words. On a tile or in the reading pane each is a borderless block in
 * a translucent fill (`BLOCK`), so it reads on any surface in both themes.
 */
import { FileText, Link2 } from 'lucide-react';
import { useT } from '@/i18n';
import { fmtCompact, fmtLongDate, fmtShortDate, mediaUrl } from '@/lib/format';
import type { Article, LinkCard, Poll, QuotedTweet } from '@/lib/types';
import { Avatar, Verified } from './Brand';
import { MediaGrid } from './Media';
import { TweetText } from './TweetText';
import { cn } from './ui/primitives';

const BLOCK = 'block overflow-hidden rounded-lg bg-hover transition-colors duration-150 ease-out hover:bg-active';

export function QuotedPost({ q, highlight, className }: { q: QuotedTweet; highlight?: string[]; className?: string }) {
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
        <span className="truncate font-medium text-fg">{q.author.name}</span>
        {q.author.verified ? <Verified className="size-3.5" /> : null}
        <span className="truncate text-[12px] text-muted">
          @{q.author.handle}
          {q.createdAt ? (
            <>
              {' · '}
              <time dateTime={new Date(q.createdAt).toISOString()} title={fmtLongDate(q.createdAt)}>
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

/** `noImage`: the picture is already shown elsewhere (a tile puts it at its top edge). */
export function LinkPreview({ card, className, noImage }: { card: LinkCard; className?: string; noImage?: boolean }) {
  const large = !!card.image && !noImage;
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
            <span className="truncate">{card.domain}</span>
          </div>
          {card.title ? <div className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] font-medium text-fg">{card.title}</div> : null}
          {card.description && !card.image ? <div className="mt-0.5 line-clamp-1 text-[12px] text-muted">{card.description}</div> : null}
        </div>
      </div>
    </a>
  );
}

export function PollView({ poll }: { poll: Poll }) {
  const t = useT();
  const total = poll.options.reduce((s, o) => s + o.votes, 0) || 1;
  const max = Math.max(...poll.options.map((o) => o.votes));
  return (
    <div className="space-y-1.5">
      {poll.options.map((o) => {
        const pct = Math.round((o.votes / total) * 100);
        return (
          <div key={o.label} className="relative overflow-hidden rounded-md bg-hover px-3 py-1.5 text-[13px]">
            <div className={cn('absolute inset-y-0 left-0', o.votes === max ? 'bg-accent/20' : 'bg-active')} style={{ width: `${pct}%` }} />
            <div className="relative flex justify-between gap-3">
              <span className={cn('truncate', o.votes === max && 'font-medium')}>{o.label}</span>
              <span className="text-fg-2 tabular-nums">{pct}%</span>
            </div>
          </div>
        );
      })}
      <div className="text-[12px] text-muted">{t('parts.votes', { count: fmtCompact(total) })}</div>
    </div>
  );
}

export function ArticleCard({ article, url }: { article: Article; url: string }) {
  const t = useT();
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
