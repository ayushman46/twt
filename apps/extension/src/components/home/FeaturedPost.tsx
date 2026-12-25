import { Shuffle, X } from 'lucide-react';
import { catName, useT } from '@/i18n';
import { fmtNumber, fmtRelative } from '@/lib/format';
import type { Bookmark, Category } from '@/lib/types';
import { searchLibrary } from '@/hooks/route';
import { fromAuthor } from '@/lib/query';
import { Avatar } from '@/components/Brand';
import { MediaGrid } from '@/components/Media';
import { StarButton, UnreadDot } from '@/components/TweetCard';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from '@/components/TweetParts';
import { TweetText } from '@/components/TweetText';
import { Button, cn } from '@/components/ui/primitives';
import { savedTimeKnown } from '@/lib/saved-time';

/** The shorter the post, the larger it is set. Indian scripts need more leading at every size. */
function textSize(b: Bookmark): string {
  const n = b.text.length;
  if (n <= 180) return 'text-[24px] leading-[34px] font-medium tracking-[-0.018em] [&:is(:lang(hi),:lang(mr),:lang(bn),:lang(pa),:lang(gu),:lang(ta),:lang(te),:lang(kn),:lang(ml))]:leading-[40px]';
  if (n <= 420) return 'text-lead font-normal';
  return 'text-read line-clamp-[9]';
}

export function FeaturedPost({
  b,
  category,
  active,
  position,
  onOpen,
  onNext,
  onDismiss,
}: {
  b: Bookmark;
  category?: Category;
  /** It is the post in the reading pane. */
  active: boolean;
  /** How many posts there are to shuffle through. */
  position: number;
  onOpen: (id: string) => void;
  onNext: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const media = b.media.slice(0, 1);
  const name = b.author.name || `@${b.author.handle}`;
  return (
    // With room, the buttons share the heading's line: they stay under the pointer however tall the next post is.
    <section aria-labelledby="home-featured" className="grid pt-4 @3xl:grid-cols-[minmax(0,1fr)_auto] @3xl:items-center @3xl:gap-x-6 @4xl:pt-8">
      <h2 id="home-featured" className="text-[13px] leading-5 text-muted">
        <span className="font-medium text-fg-2">{t('home.featured')}</span>
        {savedTimeKnown(b) ? <span> · {t('home.savedWhen', { when: fmtRelative(b.savedAt) })}</span> : null}
      </h2>

      <div key={b.id} className={cn('mt-4 grid min-w-0 animate-fade-in content-start gap-6 @3xl:col-span-2 @3xl:row-start-2 @3xl:min-h-[200px]', media.length && '@3xl:grid-cols-[minmax(0,1fr)_minmax(0,300px)] @3xl:gap-10')}>
        <div className="min-w-0 max-w-[720px]">
          {b.text ? (
            // The mouse can press the words themselves; the keyboard has the Open button below.
            <div data-featured-text onClick={() => onOpen(b.id)} className="cursor-pointer">
              <TweetText text={b.text} lang={b.lang} onHashtag={searchLibrary} onMention={(h) => searchLibrary(fromAuthor(h))} className={cn('text-fg', textSize(b))} />
            </div>
          ) : null}
          <div className="mt-4 max-w-[520px] space-y-3 empty:hidden">
            {b.article ? <ArticleCard article={b.article} url={b.url} /> : null}
            {b.poll ? <PollView poll={b.poll} /> : null}
            {b.card ? <LinkPreview card={b.card} noImage /> : null}
            {b.quoted ? <QuotedPost q={b.quoted} /> : null}
          </div>
          <div className="mt-5 flex min-w-0 items-center gap-2 text-[13px] text-muted">
            <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />
            {b.read ? null : (
              <>
                <UnreadDot />
                <span className="sr-only">{t('card.unread')}</span>
              </>
            )}
            <button type="button" onClick={() => searchLibrary(fromAuthor(b.author.handle))} title={`@${b.author.handle}`} className="min-w-0 truncate rounded font-medium text-fg-2 hover:text-fg hover:underline">
              {name}
            </button>
            {category ? <span className="shrink-0 truncate">· {catName(category)}</span> : null}
          </div>
        </div>
        {media.length ? <MediaGrid media={media} compact className="self-start border-0 @3xl:max-h-[200px]!" /> : null}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-1.5 @3xl:col-start-2 @3xl:row-start-1 @3xl:mt-0 @3xl:-mr-2 max-sm:gap-0 max-sm:[&>button+button]:px-2">
        <Button size="sm" data-resurface data-id={b.id} aria-current={active || undefined} onClick={() => onOpen(b.id)} className="mr-1">
          {t('home.open')}
        </Button>
        {position > 1 ? (
          <Button size="sm" variant="ghost" data-home-shuffle title={t('home.anotherOf', { count: fmtNumber(position) })} onClick={onNext}>
            <Shuffle className="max-sm:hidden" /> {t('home.another')}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" data-home-dismiss title={t('home.dismissHint')} onClick={onDismiss}>
          <X className="max-sm:hidden" /> {t('home.dismiss')}
        </Button>
        <StarButton b={b} />
      </div>
    </section>
  );
}
