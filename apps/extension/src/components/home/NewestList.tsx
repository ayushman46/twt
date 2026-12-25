import { useState } from 'react';
import { catName, useT } from '@/i18n';
import { fmtLongDate, fmtShortDate, mediaUrl } from '@/lib/format';
import type { Bookmark, Category } from '@/lib/types';
import { UnreadDot } from '@/components/TweetCard';
import { postLang } from '@/components/TweetText';
import { cn } from '@/components/ui/primitives';
import { plainText } from './featured';
import { savedTimeKnown } from './saved-time';

function Thumb({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img src={mediaUrl(url, 'small')} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="mt-0.5 size-14 shrink-0 rounded-lg bg-tile object-cover" />;
}

/** The newest saves as something to read down: the words, then one quiet line about them. */
export function NewestList({ posts, categories, activeId, onOpen }: { posts: Bookmark[]; categories: Map<string, Category>; activeId: string | null; onOpen: (id: string) => void }) {
  const t = useT();
  return (
    <ul className="-mx-3 mt-2">
      {posts.map((b) => {
        const category = categories.get(b.category);
        const image = b.media[0]?.url ?? b.card?.image;
        return (
          <li key={b.id}>
            <button
              type="button"
              data-id={b.id}
              aria-current={activeId === b.id || undefined}
              onClick={() => onOpen(b.id)}
              className={cn('flex w-full items-start gap-4 rounded-xl px-3 py-3 text-left transition-colors duration-150 ease-out hover:bg-tile', activeId === b.id && 'bg-tile-hover hover:bg-tile-hover')}
            >
              <span className="min-w-0 flex-1">
                <span lang={postLang(b.lang)} dir="auto" className="line-clamp-2 text-body break-words text-fg">
                  {plainText(b) || t('common.mediaPost')}
                </span>
                <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted">
                  {b.read ? null : (
                    <>
                      <UnreadDot />
                      <span className="sr-only">{t('card.unread')}</span>
                    </>
                  )}
                  <span className="min-w-0 truncate font-medium text-fg-2">{b.author.name || `@${b.author.handle}`}</span>
                  {savedTimeKnown(b) ? (
                    <time dateTime={new Date(b.savedAt).toISOString()} title={fmtLongDate(b.savedAt)} className="shrink-0">
                      · {fmtShortDate(b.savedAt)}
                    </time>
                  ) : null}
                  {category ? <span className="min-w-0 shrink-[2] truncate">· {catName(category)}</span> : null}
                </span>
              </span>
              {image ? <Thumb url={image} /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
