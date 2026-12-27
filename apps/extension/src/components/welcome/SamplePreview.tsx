import { DEFAULT_CATEGORIES } from '@twtdash/shared';
import { Search } from 'lucide-react';
import { catName, useT } from '@/i18n';
import { SAMPLE_TILES } from '@/lib/demo';
import { cn } from '@/components/ui/primitives';

/**
 * Two columns that end close to level: a short post set large next to a long one set small.
 * In a low window only the second row shows, so the steps under the picture fit the first screen.
 */
const COLUMNS = [
  [1, 3],
  [0, 2],
] as const;

const categoryName = (id: string) => {
  const c = DEFAULT_CATEGORIES.find((x) => x.id === id);
  return c ? catName({ id, name: c.name, builtin: true }) : '';
};

/**
 * What the library looks like once posts are in it: a small, still copy made of the sample posts.
 * Only the caption is read out; nothing inside takes focus.
 */
export function SamplePreview({ className }: { className?: string }) {
  const t = useT();
  return (
    <figure className={cn('m-0 min-w-0', className)}>
      <div aria-hidden data-sample-preview className="pointer-events-none rounded-xl bg-bg p-3.5 shadow-[0_0_0_1px_var(--line),var(--shadow-hover)] select-none">
        <div className="mb-3 flex h-[34px] items-center gap-2 rounded-lg bg-tile px-3 text-[13px] text-muted">
          <Search className="size-4 shrink-0" />
          <span className="truncate">{t('library.searchPlaceholder')}</span>
        </div>
        <div className="grid grid-cols-2 items-start gap-3">
          {COLUMNS.map((column) => (
            <div key={column[0]} className="grid min-w-0 gap-3">
              {column.map((i, row) => {
                const post = SAMPLE_TILES[i]!;
                return (
                  <div key={i} className={cn('rounded-xl border border-line p-[15px]', row === 0 && '[@media(max-height:799px)]:hidden')}>
                    <p lang={post.lang} className={cn('text-pretty text-fg', post.lead ? 'text-[17px] leading-[25px] font-medium tracking-[-0.01em]' : post.lang === 'hi' ? 'text-[14px] leading-[24px]' : 'text-[14px] leading-[22px]')}>
                      {post.text}
                    </p>
                    <p className="mt-3 flex items-baseline justify-between gap-2 text-[12px] leading-[18px]">
                      <span className="min-w-0 truncate text-fg-2">{post.author}</span>
                      <span className="shrink-0 text-muted">{categoryName(post.category)}</span>
                    </p>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <figcaption className="mt-3 text-[12px] leading-[18px] text-muted">{t('welcome.sampleCaption')}</figcaption>
    </figure>
  );
}
