import { Shuffle, X } from 'lucide-react';
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { catName, useT } from '@/i18n';
import { fmtNumber, fmtRelative, mediaUrl } from '@/lib/format';
import type { Bookmark, Category } from '@/lib/types';
import { searchLibrary } from '@/hooks/route';
import { fromAuthor } from '@/lib/query';
import { Avatar } from '@/components/Brand';
import { MediaGrid } from '@/components/Media';
import { hasSelectionIn, StarButton, UnreadDot } from '@/components/TweetCard';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from '@/components/TweetParts';
import { TweetText } from '@/components/TweetText';
import { Button, cn } from '@/components/ui/primitives';
import { savedTimeKnown } from '@/lib/saved-time';
import { leadParts } from './featured';
import { ItemWords } from './NewestList';
import { itemClass, ONE_LINE } from './styles';

const PICTURE = 'w-full rounded-lg max-h-[240px]! @min-[36rem]:max-h-none!';
/** On a phone the pressable height is 44px, though the button is drawn smaller. */
const REACH = 'max-sm:relative max-sm:h-9 max-sm:after:absolute max-sm:after:-inset-x-px max-sm:after:-inset-y-[5px]';

const onHashtag = searchLibrary;
const onMention = (handle: string) => searchLibrary(fromAuthor(handle));

/** The post itself: opening words large, the rest under them, a picture beside them. Its height never depends on the post. */
function Story({ b, category, fade, onOpen }: { b: Bookmark; category?: Category; fade: boolean; onOpen: (id: string) => void }) {
  const t = useT();
  const [noPicture, setNoPicture] = useState(false);
  const { headline, body, size, solo, lines, headLines, attachment, borrowed } = useMemo(() => leadParts(b), [b]);
  const media = b.media.slice(0, 1);
  const image = media.length ? undefined : b.card?.image;
  const picture = !noPicture && (media.length > 0 || !!image);
  const name = b.author.name || `@${b.author.handle}`;
  return (
    <div className={cn('fp-story', picture && 'fp-pictured', solo && 'fp-solo')}>
      {/* The tile of a post of words alone stays where it is: only what stands on it fades. */}
      <div className={cn('min-w-0', fade && 'animate-fade-in')}>
        {/* The mouse can press the words themselves; the keyboard has the Open button above. */}
        <div data-featured-text onClick={(e) => hasSelectionIn(e.currentTarget) || onOpen(b.id)} className="cursor-pointer" style={{ '--lines': lines, '--head-lines': headLines } as CSSProperties}>
          <TweetText text={headline} lang={b.lang} onHashtag={onHashtag} onMention={onMention} className={cn('fp-type fp-headline text-fg', `fp-${size}`)} />
          {body ? (
            <div className="mt-3 max-w-[660px]">
              <TweetText text={body} lang={b.lang} onHashtag={onHashtag} onMention={onMention} className="fp-type fp-clamp fp-body text-fg-2" />
            </div>
          ) : null}
        </div>
        {attachment ? (
          <div className="mt-3.5 max-w-[520px]">
            {attachment === 'poll' ? (
              <PollView poll={b.poll!} compact />
            ) : attachment === 'article' ? (
              // Without words of its own the title is the headline already: say something else about it, or only where it leads.
              <ArticleCard article={borrowed ? { ...b.article!, title: b.article!.preview ?? '' } : b.article!} url={b.url} compact />
            ) : attachment === 'quote' ? (
              <QuotedPost q={b.quoted!} compact />
            ) : (
              <LinkPreview card={borrowed ? { ...b.card!, title: b.card!.description } : b.card!} compact />
            )}
          </div>
        ) : null}
        <div className="fp-byline mt-4 flex min-w-0 items-center gap-[5px] text-[13px] leading-5 whitespace-nowrap text-muted">
          {b.author.avatar ? <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} className="mr-1" /> : null}
          {b.read ? null : (
            <>
              <UnreadDot className="mr-0.5" />
              <span className="sr-only">{t('card.unread')}</span>
            </>
          )}
          <button
            type="button"
            onClick={() => searchLibrary(fromAuthor(b.author.handle))}
            title={`@${b.author.handle}`}
            className={cn(ONE_LINE, 'min-w-0 rounded font-medium text-fg-2 hover:text-fg hover:underline max-sm:-my-3 max-sm:py-3')}
          >
            {name}
          </button>
          {savedTimeKnown(b) ? <span className="shrink-0">· {t('home.savedWhen', { when: fmtRelative(b.savedAt) })}</span> : null}
          {category ? <span className={cn(ONE_LINE, 'min-w-0 shrink-[2]')}>· {catName(category)}</span> : null}
        </div>
      </div>
      {!picture ? null : media.length ? (
        // Not for an error in the viewer, which is a child here too: it offers another try, and must not close.
        <div className={cn('min-w-0', fade && 'animate-fade-in')} onErrorCapture={(e) => e.currentTarget.contains(e.target as Node) && setNoPicture(true)}>
          <div className="group/picture relative">
            <MediaGrid media={media} all={b.media} post={b} compact className={cn(PICTURE, 'aspect-[3/2]! border-0')} />
            {b.media.length > 1 ? (
              <span data-media-count className="group-has-[video]/picture:hidden pointer-events-none absolute right-2 bottom-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                {t('media.position', { n: 1, total: b.media.length })}
              </span>
            ) : null}
          </div>
        </div>
      ) : (
        // The link's own block is right beside it and leads to the same place: one stop for the keyboard is enough.
        <a
          href={b.card!.url}
          target="_blank"
          rel="noreferrer noopener"
          className={cn('block min-w-0', fade && 'animate-fade-in')}
          {...(attachment === 'link' ? { tabIndex: -1, 'aria-hidden': true } : { 'aria-label': b.card!.title || b.card!.domain || b.card!.url })}
        >
          <img src={mediaUrl(image!, 'medium')} alt="" decoding="async" onError={() => setNoPicture(true)} className={cn(PICTURE, 'aspect-[3/2] bg-tile object-cover')} />
        </a>
      )}
    </div>
  );
}

export function FeaturedPost({
  b,
  category,
  categories,
  next,
  activeId,
  position,
  onOpen,
  onNext,
  onDismiss,
}: {
  b: Bookmark;
  category?: Category;
  categories: Map<string, Category>;
  /** The two posts that come after this one, or none. */
  next: Bookmark[];
  /** The post in the reading pane. */
  activeId: string | null;
  /** How many posts there are to shuffle through. */
  position: number;
  onOpen: (id: string) => void;
  onNext: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  // The first post is simply there; one that takes its place fades in.
  const first = useRef(b.id);
  const changed = useRef(false);
  if (b.id !== first.current) changed.current = true;
  return (
    <section aria-labelledby="home-featured" className={cn('fp-lead', !next.length && 'fp-few')}>
      {/*
       * The buttons are above the post, on the heading's line: they stay under the pointer however tall the next post is.
       * Where a language needs more room (Tamil, Malayalam) they take the next line, for every post alike.
       */}
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <h2 id="home-featured" className="text-section max-sm:w-full">
          {t('home.featured')}
        </h2>
        <div className="-mr-2 flex flex-wrap items-center gap-x-0.5 gap-y-2 max-sm:mr-0 max-sm:gap-x-0 max-sm:[&>button+button]:px-2">
          <Button size="sm" data-resurface data-id={b.id} aria-current={activeId === b.id || undefined} onClick={() => onOpen(b.id)} className={cn('mr-1', REACH)}>
            {t('home.open')}
          </Button>
          {position > 1 ? (
            <Button size="sm" variant="ghost" data-home-shuffle title={t('home.anotherOf', { count: fmtNumber(position) })} onClick={onNext} className={REACH}>
              <Shuffle className="max-sm:hidden" /> {t('home.another')}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" data-home-dismiss title={t('home.dismissHint')} onClick={onDismiss} className={REACH}>
            <X className="max-sm:hidden" /> {t('home.dismiss')}
          </Button>
          <StarButton b={b} className={cn(REACH, 'max-sm:w-9')} />
        </div>
      </div>

      <Story key={b.id} b={b} category={category} fade={changed.current} onOpen={onOpen} />

      {next.length ? (
        <div className="fp-next">
          {next.map((n) => (
            <div key={n.id} className="min-w-0">
              <button type="button" data-id={n.id} data-home-next aria-current={activeId === n.id || undefined} onClick={() => onOpen(n.id)} className={itemClass(activeId === n.id)}>
                <ItemWords b={n} category={categories.get(n.category)} className="line-clamp-2" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
