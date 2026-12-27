import { ArrowRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { fmtShortDate } from '@/lib/format';
import { authorName, wordless } from '@/lib/from-file';
import type { Resource } from '@/lib/resources';
import type { Bookmark } from '@/lib/types';
import { Avatar } from '../Brand';
import { savedTimeKnown } from '../home/saved-time';
import { PostDate } from '../PostDate';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/overlays';
import { cn } from '../ui/primitives';

export interface ShelfActions {
  onOpenPost: (r: Resource, id?: string) => void;
  onFind: (r: Resource) => void;
  onSite: (domain: string) => void;
  /** Keys of the links marked read. */
  read: ReadonlySet<string>;
  onRead: (r: Resource) => void;
  onCite: (r: Resource) => void;
}

/** Two people or more is worth saying. One is only whoever posted it. */
export const sharedByMany = (r: Pick<Resource, 'people'>) => r.people > 1;

function PostsList({ r, onPick, onFind }: { r: Resource; onPick: (id: string) => void; onFind: () => void }) {
  const t = useT();
  const lib = useLibrary();
  const posts = useMemo(() => r.postIds.slice(0, 50).map((id) => lib.byId.get(id)).filter((b): b is Bookmark => !!b), [r, lib.byId]);
  return (
    <PopoverContent align="start" aria-label={t('shelf.savedIn', { count: r.count })} className="w-[min(360px,calc(100vw-24px))] p-1.5" onKeyDown={(e) => e.stopPropagation()}>
      <div className="px-2.5 pt-1.5 pb-2 text-[12px] text-muted max-md:hidden">{t('shelf.savedIn', { count: r.count })}</div>
      <div className="max-h-[320px] overflow-y-auto">
        {posts.map((b) => (
          <button key={b.id} type="button" onClick={() => onPick(b.id)} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors duration-150 hover:bg-hover active:bg-active focus-visible:-outline-offset-2">
            <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={24} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] text-muted">
                <span className="font-medium text-fg">{authorName(b.author)}</span> · {savedTimeKnown(b) ? t('shelf.savedWhen', { when: fmtShortDate(b.savedAt) }) : <PostDate b={b} />}
              </span>
              <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-fg-2">{b.text || b.card?.title || b.article?.title || wordless(b)}</span>
            </span>
          </button>
        ))}
      </div>
      <button type="button" onClick={onFind} className="mt-1 flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg focus-visible:-outline-offset-2">
        {r.count > posts.length ? t('shelf.seeAll', { count: r.count }) : t('shelf.findInLibrary')}
        <ArrowRight className="ml-auto size-4 text-muted" />
      </button>
    </PopoverContent>
  );
}

/**
 * "in 2 posts": one post opens straight in the reading pane, several open a list to pick from. When several people
 * shared the link it says so instead, in as many words as there is room for.
 */
export function PostsButton({ r, actions, say = 'full', className }: { r: Resource; actions: ShelfActions; say?: 'full' | 'short' | 'number'; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const cls = cn('relative z-10 shrink-0 rounded whitespace-nowrap underline-offset-[3px] transition-colors duration-150 hover:text-fg hover:underline', className);
  if (r.count === 1) {
    return (
      <button type="button" className={cls} onClick={() => actions.onOpenPost(r, r.postIds[0])}>
        {t('shelf.inPosts', { count: 1 })}
        <span className="sr-only">{t('shelf.openPostSr', { title: r.title })}</span>
      </button>
    );
  }
  const many = sharedByMany(r) ? t('shelf.sharedBy', { count: r.people }) : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(cls, 'font-medium text-fg-2')} title={say === 'full' ? undefined : many} data-people={many ? r.people : undefined}>
          {!many ? t('shelf.inPosts', { count: r.count }) : say === 'full' ? many : t(say === 'short' ? 'shelf.sharedByShort' : 'shelf.people', { count: r.people })}
          <span className="sr-only">{t('shelf.showPostsSr', { title: r.title })}</span>
        </button>
      </PopoverTrigger>
      {open ? (
        <PostsList
          r={r}
          onPick={(id) => {
            setOpen(false);
            actions.onOpenPost(r, id);
          }}
          onFind={() => {
            setOpen(false);
            actions.onFind(r);
          }}
        />
      ) : null}
    </Popover>
  );
}
