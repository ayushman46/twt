import { useMemo } from 'react';
import { useT } from '@/i18n';
import { DEMO_PREFIX } from '@/lib/demo';
import type { Bookmark } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { Avatar } from '@/components/Brand';
import { CategoryChip } from '@/components/TweetCard';
import { postDir, postLang } from '@/components/TweetText';

const SHOWN = 6;

/** The user's posts that came in last, newest arrival first. Sample posts did not arrive from X. */
export function latestArrivals(bookmarks: readonly Bookmark[], n = SHOWN): Bookmark[] {
  const top: Bookmark[] = [];
  for (const b of bookmarks) {
    if (b.partial || b.id.startsWith(DEMO_PREFIX) || (top.length === n && b.capturedAt <= top[n - 1]!.capturedAt)) continue;
    const at = top.findIndex((x) => x.capturedAt < b.capturedAt);
    top.splice(at < 0 ? top.length : at, 0, b);
    if (top.length > n) top.pop();
  }
  return top;
}

/** The first posts, shown as they arrive during an import: proof that it works, already sorted. */
export function Arrivals() {
  const t = useT();
  const lib = useLibrary();
  const posts = useMemo(() => latestArrivals(lib.bookmarks), [lib.bookmarks]);
  return (
    <section aria-labelledby="arrivals" aria-busy={!posts.length}>
      <h2 id="arrivals" className="text-section text-fg">
        {t('welcome.arriving')}
      </h2>
      {posts.length ? (
        <ul className="mt-2">
          {posts.map((b) => (
            <li key={b.id} className="flex animate-rise gap-3 py-3">
              <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={32} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] leading-5">
                  <span className="font-medium text-fg">{b.author.name || b.author.handle}</span> <span className="text-muted">@{b.author.handle}</span>
                </p>
                <p lang={postLang(b.lang)} dir={postDir(b.lang)} className="line-clamp-2 text-[13px] leading-5 break-words text-fg-2">
                  {b.text || b.article?.title || b.card?.title || b.url}
                </p>
                <CategoryChip category={lib.categoryMap.get(b.category)} className="mt-0.5" />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div aria-hidden className="mt-2">
          {[0.9, 0.7, 0.8].map((w) => (
            <div key={w} className="flex gap-3 py-3">
              <div className="skeleton size-8 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2 pt-1">
                <div className="skeleton h-3 w-32 rounded" />
                <div className="skeleton h-3 rounded" style={{ width: `${w * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
