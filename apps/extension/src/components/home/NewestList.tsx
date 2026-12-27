import { useState, type CSSProperties } from 'react';
import { catName, useT } from '@/i18n';
import { mediaUrl } from '@/lib/format';
import { authorName, isLinkOnly } from '@/lib/from-file';
import type { Bookmark, Category } from '@/lib/types';
import { PostDate } from '@/components/PostDate';
import { UnreadDot } from '@/components/TweetCard';
import { postDir, postLang } from '@/components/TweetText';
import { cn } from '@/components/ui/primitives';
import { columnStarts, listWords } from './featured';
import { itemClass, ONE_LINE } from './styles';

const pictureOf = (b: Bookmark) => b.media[0]?.url ?? b.card?.image;

/** A post as a list shows it: its words, then one quiet line about them. */
export function ItemWords({ b, category, className }: { b: Bookmark; category?: Category; className: string }) {
  const t = useT();
  const { text, lang } = listWords(b);
  return (
    <span className="block min-w-0 flex-1">
      <span lang={postLang(lang)} dir={postDir(lang)} className={cn('fp-words text-body text-pretty break-words text-fg', className)}>
        {text || t(isLinkOnly(b) ? 'card.linkOnly' : 'common.mediaPost')}
      </span>
      <span className="mt-1.5 flex min-w-0 items-center gap-[5px] text-[12px] leading-4 whitespace-nowrap text-muted">
        {b.read ? null : (
          <>
            <UnreadDot className="mr-0.5" />
            <span className="sr-only">{t('card.unread')}</span>
          </>
        )}
        <span className={cn(ONE_LINE, 'min-w-0 font-medium text-fg-2')}>{authorName(b.author)}</span>
        <span className="shrink-0">
          · <PostDate b={b} />
        </span>
        {category ? <span className={cn(ONE_LINE, 'min-w-0 shrink-[2]')}>· {catName(category)}</span> : null}
      </span>
    </span>
  );
}

/** Over the words in a column, a small square beside them on a phone. */
function Picture({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img src={mediaUrl(url, 'small')} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="fp-thumb bg-tile object-cover" />;
}

/** The newest saves in up to three columns, read downwards. */
export function NewestList({ posts, categories, activeId, onOpen }: { posts: Bookmark[]; categories: Map<string, Category>; activeId: string | null; onOpen: (id: string) => void }) {
  // One picture for every third of the list, so that each column has its own: enough to break up the words, not a gallery.
  const third = Math.ceil(posts.length / 3);
  const pictured = new Set([0, 1, 2].map((i) => posts.slice(i * third, (i + 1) * third).find(pictureOf)?.id));
  // About how tall each post is in a column: its words (up to four lines), its byline, and its picture.
  const heights = posts.map((b) => Math.min(4, Math.ceil(listWords(b).text.length / 44)) * 23 + 46 + (pictured.has(b.id) ? 210 : 0));
  const [two, three] = [columnStarts(heights, 2), columnStarts(heights, 3)];
  return (
    <ul className="fp-columns" style={{ '--n': Math.min(3, posts.length) } as CSSProperties}>
      {posts.map((b, i) => (
        <li key={b.id} className={cn(two.includes(i) && 'fp-of-2', three.includes(i) && 'fp-of-3')}>
          <button type="button" data-id={b.id} aria-current={activeId === b.id || undefined} onClick={() => onOpen(b.id)} className={cn('fp-item', itemClass(activeId === b.id))}>
            {pictured.has(b.id) ? <Picture url={pictureOf(b)!} /> : null}
            <ItemWords b={b} category={categories.get(b.category)} className="line-clamp-3 @min-[36rem]:line-clamp-4" />
          </button>
        </li>
      ))}
    </ul>
  );
}
