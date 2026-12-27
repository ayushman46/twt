import { Search } from 'lucide-react';
import { useT } from '@/i18n';
import type { BestPosts } from '@/lib/best-posts';
import { fmtShortDate } from '@/lib/format';
import { authorName, wordless } from '@/lib/from-file';
import { postDate } from '@/lib/post-date';
import { wordsUsed } from '@/lib/scan-search';
import { Avatar } from '@/components/Brand';
import { closeNote } from '@/components/library/close-note';
import { excerpt, Highlight, postLang } from '@/components/TweetText';
import { cn } from '@/components/ui/primitives';

const ROW = 'relative flex cursor-default gap-3 rounded-lg px-2.5 text-[13px] text-fg-2 hover:bg-hover aria-selected:bg-active aria-selected:text-fg forced-colors:aria-selected:outline-2 forced-colors:aria-selected:outline-solid';

/** The best posts for what is being typed on Home, and the way to all of them. The field keeps the focus: `at` is the row the arrow keys are on. */
export function FoundPosts({ id, found, typed, mark, at, onPick }: { id: string; found: BestPosts; typed: string; mark: RegExp | null; at: number; /** A post, or without one the whole search. */ onPick: (post?: string) => void }) {
  const t = useT();
  const { posts, hits, total, archived } = found;
  // As the Library says it: these are not quite what was typed.
  const close = posts.length && hits ? closeNote(t, { partial: hits.partial, ...wordsUsed(posts, hits) }) : '';
  const note = posts.length ? [close, archived ? t('library.archivedMatch', { count: total }) : ''].filter(Boolean).join(' ') : t('home.foundNone');
  return (
    // The press must not take the focus out of the field, which would close the list before the click.
    <div data-found-posts onMouseDown={(e) => e.preventDefault()} className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-[min(440px,60vh)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-1.5 shadow-pop">
      <p role="status" className={note ? 'px-2.5 pt-1.5 pb-2 text-[13px] leading-5 text-muted' : 'sr-only'}>
        {note || t('home.found', { count: total })}
      </p>
      <ul role="listbox" id={id} aria-label={t('home.foundLabel')}>
        {posts.map((b, i) => (
          <li key={b.id} role="option" id={`${id}-${i}`} data-found={b.id} aria-selected={at === i} onClick={() => onPick(b.id)} className={cn(ROW, 'items-start py-2')}>
            <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />
            <span className="min-w-0 flex-1">
              <span className="flex gap-2 text-[12px] leading-5 text-muted">
                <span className="min-w-0 truncate font-medium">{authorName(b.author)}</span>
                <span className="shrink-0">{fmtShortDate(postDate(b).at)}</span>
              </span>
              <span dir="auto" lang={b.text ? postLang(b.lang) : undefined} className="line-clamp-2 text-[14px] leading-5 break-words">
                <Highlight text={excerpt(b.text || b.card?.title || wordless(b), mark)} re={mark} />
              </span>
            </span>
          </li>
        ))}
        {posts.length ? (
          <li role="option" id={`${id}-${posts.length}`} data-found-all aria-selected={at === posts.length} onClick={() => onPick()} className={cn(ROW, 'h-9 items-center pointer-coarse:h-11')}>
            <Search aria-hidden className="mx-0.5 size-4 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{t('home.foundAll', { count: total, query: typed.trim() })}</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
