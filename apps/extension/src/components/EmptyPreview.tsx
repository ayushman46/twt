import type { ReactNode } from 'react';
import { Code, FileText, Film, Search } from 'lucide-react';
import { useT } from '@/i18n';
import { cn } from './ui/primitives';

/** A line of text that is not there yet. */
const Line = ({ w, className }: { w: string; className?: string }) => <span className={cn('block h-1.5 rounded-full bg-line-strong', className)} style={{ width: w }} />;

/** What each screen will be made of, as the outlines of its own parts: posts, chips, rows, bars. */
const SHAPES = {
  posts: (
    <div className="flex w-full max-w-[200px] flex-col gap-2 rounded-lg border border-line-strong bg-panel p-3">
      <span className="flex items-center gap-2">
        <span className="size-4 rounded-full bg-line-strong" />
        <Line w="40%" />
      </span>
      <Line w="100%" />
      <Line w="72%" />
    </div>
  ),
  categories: (
    <div className="flex w-full max-w-[200px] flex-col gap-2.5">
      {['34%', '56%', '44%', '28%'].map((w) => (
        <span key={w} className="flex items-center gap-2">
          <span className="size-2.5 rounded-[3px] bg-line-strong" />
          <Line w={w} />
          <Line w="8%" className="ml-auto" />
        </span>
      ))}
    </div>
  ),
  search: (
    <div className="flex w-full max-w-[200px] flex-col gap-2.5">
      <span className="flex h-7 items-center gap-2 rounded-lg border border-line-strong bg-panel px-2 text-muted">
        <Search className="size-3" />
        <Line w="30%" />
      </span>
      <Line w="88%" />
      <Line w="64%" />
    </div>
  ),
  video: <Row icon={<Film />} />,
  article: <Row icon={<FileText />} />,
  tool: <Row icon={<Code />} />,
  bars: (
    <div className="flex w-full max-w-[200px] flex-col gap-2.5">
      {['96%', '70%', '48%', '26%'].map((w) => (
        <Line key={w} w={w} className="h-2 rounded-sm" />
      ))}
    </div>
  ),
  people: (
    <div className="flex w-full max-w-[200px] flex-col gap-2">
      {['52%', '38%', '46%'].map((w) => (
        <span key={w} className="flex items-center gap-2">
          <span className="size-4 rounded-full bg-line-strong" />
          <Line w={w} />
          <Line w="10%" className="ml-auto" />
        </span>
      ))}
    </div>
  ),
  months: (
    <div className="flex h-14 w-full max-w-[200px] items-end gap-1.5">
      {[30, 55, 40, 75, 60, 100, 45, 70].map((h, i) => (
        <span key={i} className="flex-1 rounded-t-[3px] bg-line-strong" style={{ height: `${h}%` }} />
      ))}
    </div>
  ),
};

function Row({ icon }: { icon: ReactNode }) {
  return (
    <div className="flex w-full max-w-[200px] items-center gap-3 rounded-lg border border-line-strong bg-panel p-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-tile text-muted [&_svg]:size-4">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <Line w="84%" />
        <Line w="46%" />
      </span>
    </div>
  );
}

const SCREENS = {
  library: ['posts', 'categories', 'search'],
  shelf: ['video', 'article', 'tool'],
  insights: ['bars', 'people', 'months'],
} as const;

/** Under an empty screen: what will be on it, each part as its outline with a line of words. */
export function EmptyPreview({ screen }: { screen: keyof typeof SCREENS }) {
  const t = useT();
  const id = `will-be-${screen}`;
  return (
    <section data-empty-preview aria-labelledby={id} className="mx-auto -mt-8 max-w-3xl pb-16">
      <h3 id={id} className="mb-3 text-center text-[13px] text-muted">
        {t('empty.willBe')}
      </h3>
      <ul className="grid gap-3 sm:grid-cols-3">
        {SCREENS[screen].map((shape) => (
          <li key={shape} className="flex items-center gap-4 rounded-xl border border-line p-4 sm:flex-col sm:items-stretch">
            <span aria-hidden className="grid h-20 w-32 shrink-0 place-items-center sm:h-24 sm:w-auto">
              {SHAPES[shape]}
            </span>
            <span className="min-w-0 text-[13px] leading-5 text-pretty text-fg-2">{t(`empty.${shape}`)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
