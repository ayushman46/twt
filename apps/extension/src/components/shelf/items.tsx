/*
 * How each kind of link looks. A video is a picture, a book is a cover, an article is a headline,
 * a paper is an abstract, a course is a card with its school on top, code is a path in monospace;
 * the rest are plain lines. Opening the thing itself is always the title's link, which covers the
 * whole cell; the site and the posts it came from sit above it (z-10).
 */
import { Copy, Play } from 'lucide-react';
import { memo, useMemo, useState, type ReactNode } from 'react';
import { t, useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { fmtLongDate, fmtShortDate, isoTime } from '@/lib/format';
import { classifyUrl, cut, firstWords, isUnnamedPaper, type Resource, type ResourceType } from '@/lib/resources';
import type { Bookmark } from '@/lib/types';
import { copyText } from '../BookmarkMenu';
import { PostDate } from '../PostDate';
import { kindLabel } from '../ShelfWidget';
import { LazyTip } from '../ui/overlays';
import { cn } from '../ui/primitives';
import { bookTitle } from './bookTitle';
import { PostsButton, type ShelfActions } from './PostsButton';

type ItemProps = { r: Resource; actions: ShelfActions };

export interface KindForm {
  Item: (p: ItemProps) => ReactNode;
  /** Narrowest column, and the gaps between cells. */
  min: number;
  gapX: number;
  gapY: number;
  /** Cell height in a virtualised list. */
  height: (colWidth: number) => number;
  /** The columns, when they are not simply as many of `min` as fit. */
  grid?: string;
  /** Around the grid, windowed or not. */
  around?: string;
  /** How many to show before "Show all", when every kind is on the page. */
  peek: number;
}

const CELL = 'group relative isolate h-full min-w-0 rounded-lg has-[h3_a:focus-visible]:outline-2 has-[h3_a:focus-visible]:outline-offset-4 has-[h3_a:focus-visible]:outline-ring';

/** The words that make up a cell's title: a real heading holding a link that stretches over the cell. */
function Title({ r, className, children }: { r: Resource; className?: string; children?: ReactNode }) {
  return (
    <h3 dir="auto" className={cn('text-fg', className)}>
      <a href={r.url} target="_blank" rel="noreferrer noopener" title={r.title} className="underline-offset-[3px] outline-none group-hover:underline group-hover:decoration-line-strong after:absolute after:inset-0 after:content-['']">
        {children ?? r.title}
      </a>
    </h3>
  );
}

const Dot = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn('text-faint', className)}>
    ·
  </span>
);

/** Where it lives, how many saved posts link to it, when it was last saved (or that post's own date, when no save time is known). */
function Meta({ r, actions, lead, site = true, siteName, postedDate = true, end, surface = 'bg-bg', className }: ItemProps & { /** In place of the site's plain name. */ siteName?: string; /** Off where "Posted Dec 18, 2023" does not fit: a save time that is not known is then left out. */ postedDate?: boolean; /** What the copy button covers the row with: the cell's own background. */ surface?: string; lead?: ReactNode; site?: boolean; /** Right-aligned: the copy button goes first, so the dates still line up. */ end?: boolean; className?: string }) {
  const newest = useLibrary().byId.get(r.postIds[0]!);
  return (
    <div className={cn('relative flex min-h-5 min-w-0 items-center gap-1.5 text-[12px] text-muted', className)}>
      {lead ? (
        <>
          <span className="min-w-0 truncate">{lead}</span>
          <Dot />
        </>
      ) : null}
      {site ? (
        <>
          {/* Next to a name, the site gives way first, and on a phone altogether. */}
          <button type="button" onClick={() => actions.onSite(r.domain)} title={t('shelf.moreFrom', { domain: r.domain })} className={cn('relative z-10 min-w-0 truncate rounded text-left underline-offset-[3px] transition-colors duration-150 hover:text-fg hover:underline', lead && 'shrink-[1000] max-sm:hidden')}>
            {siteName ?? r.domain}
          </button>
          <Dot className={lead ? 'max-sm:hidden' : undefined} />
        </>
      ) : null}
      <PostsButton r={r} actions={actions} />
      {r.lastSavedKnown || postedDate ? <Dot /> : null}
      {!r.lastSavedKnown ? (
        postedDate && newest ? <PostDate b={newest} className="shrink-0 tabular-nums" /> : null
      ) : (
        <time dateTime={isoTime(r.lastSavedAt)} title={t('shelf.lastSaved', { date: fmtLongDate(r.lastSavedAt) })} className="shrink-0 tabular-nums">
          {fmtShortDate(r.lastSavedAt)}
        </time>
      )}
      {/* Over the end of the row, not in it: hidden, it must not take width from the names. */}
      <span className={cn('absolute right-0 bottom-0 z-10 -mb-0.5 rounded-md transition-opacity duration-150 pointer-coarse:hidden [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100', surface, end && 'sm:static sm:order-first sm:-my-1 sm:shrink-0 sm:bg-transparent')}>
        <LazyTip label={t('common.copyLink')}>
          <button type="button" onClick={() => void copyText(r.url)} aria-label={t('shelf.copyLinkTo', { title: r.title })} className="grid size-6 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-fg">
            <Copy className="size-3.5" />
          </button>
        </LazyTip>
      </span>
    </div>
  );
}

function Img({ src, className, fallback = null }: { src: string; className?: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>{fallback}</>;
  return <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={cn('bg-tile object-cover', className)} />;
}

/** The words of a post, its links removed. */
const wordsOf = (text: string | undefined) => (text ?? '').replace(/https?:\/\/\S+/g, '').trim();

const postsOf = (r: Resource, byId: ReadonlyMap<string, Bookmark>) => r.postIds.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b);

/** The link's own description, else what the post that shared it says: a quote, with whose words they are. */
function Blurb({ r, lines, sharerShown }: { r: Resource; lines: 'line-clamp-1' | 'line-clamp-2' | 'line-clamp-3'; /** The row below begins with who shared it. */ sharerShown?: boolean }) {
  const { byId } = useLibrary();
  const said = useMemo(() => (r.description ? null : firstWords(postsOf(r, byId))), [r, byId]);
  if (!r.description && !said) return null;
  const by = said?.post.author;
  const named = sharerShown && r.sharers.length === 1 && r.sharers[0]!.handle === by?.handle;
  return (
    <p dir="auto" className={cn('mt-1 text-[13px] leading-5 text-muted', lines)}>
      {by && !named ? (
        <>
          <bdi>{by.name || `@${by.handle}`}</bdi>:{' '}
        </>
      ) : null}
      {said ? `“${said.text}”` : r.description}
    </p>
  );
}

/** "Priya Raman", or "Priya Raman +2": whose posts brought it here. */
const sharerNames = (r: Resource) => {
  const first = r.sharers[0];
  return first ? `${first.name || `@${first.handle}`}${r.sharers.length > 1 ? ` +${r.sharers.length - 1}` : ''}` : null;
};

function VideoItem({ r, actions }: ItemProps) {
  // Without a picture the frame carries the site's name, so it still reads as a screen.
  const blank = <span className="grid size-full place-items-center px-6 text-center text-[13px] text-muted">{kindLabel(r)}</span>;
  return (
    <article className={CELL}>
      <div className="relative aspect-video overflow-hidden rounded-lg bg-tile">
        {r.image ? <Img src={r.image} className="size-full" fallback={blank} /> : blank}
        <span aria-hidden className="absolute bottom-2 left-2 grid size-7 place-items-center rounded-full bg-black/70 text-white">
          <Play className="size-3 translate-x-px fill-current" />
        </span>
      </div>
      <Title r={r} className="mt-2.5 line-clamp-2 text-[15px] leading-[21px] font-medium" />
      <Meta r={r} actions={actions} className="mt-0.5" />
    </article>
  );
}

/** Titles that only say where a book is sold: its link carried no name at all. */
const NAMELESS = /^(?:Google (?:Play )?Books|Apple Books|Book on Goodreads|Open Library book|Audiobook|ISBN [\dXx-]+)$/;

/**
 * How a book is called on this page (search, sorting and export keep the shelf's own title).
 * A name read from the link's address is put right by the post that shared it; with no name at all,
 * the post's own words stand in, in quotation marks: a quote, not a title. So they do for a paper known only
 * by its number, which then takes the place of the site's name (`code`): one post may link to several.
 */
function useNamed(r: Resource): { r: Resource; quote: boolean; code?: string } {
  const lib = useLibrary();
  return useMemo(() => {
    const paper = isUnnamedPaper(r);
    if (r.type !== 'book' && !paper) return { r, quote: false };
    const posts = postsOf(r, lib.byId);
    if (paper || r.title === t('shelf.bookOnAmazon') || NAMELESS.test(r.title)) {
      const said = firstWords(posts);
      return said ? { r: { ...r, title: `“${cut(said.text)}”` }, quote: true, code: paper ? r.title : undefined } : { r, quote: false };
    }
    const fromAddress = posts.some((b) => b.links.some((l) => ((c) => c?.key === r.key && c.title === r.title)(classifyUrl(l.url))));
    if (!fromAddress) return { r, quote: false };
    const title = bookTitle(r.title, posts.map((b) => wordsOf(b.text)));
    return { r: title === r.title ? r : { ...r, title }, quote: false };
  }, [r, lib.byId]);
}

/** One size and one quiet cover for every book: the name is what tells them apart. */
function BookItem({ r: book, actions }: ItemProps) {
  const { r, quote } = useNamed(book);
  return (
    <article className={cn(CELL, 'flex flex-col justify-end')}>
      <div className="relative flex aspect-[2/3] flex-col overflow-hidden rounded-[3px_8px_8px_3px] bg-tile py-4 pr-3 pl-5 transition-colors duration-150 group-hover:bg-tile-hover">
        <span aria-hidden className="absolute inset-y-0 left-2 w-px bg-line-strong" />
        <Title r={r} className={cn('break-words', quote ? 'line-clamp-7 text-[13px] leading-[19px] text-fg-2' : 'line-clamp-6 text-[15px] leading-5 font-medium')} />
        <span aria-hidden className="mt-auto truncate pt-2 text-[11px] text-muted">
          {r.domain}
        </span>
      </div>
      {/* The board the row stands on: every book draws it to the end of the row, so its colour has to be solid. */}
      <span aria-hidden data-board className="block h-px w-(--board,100%) bg-[color-mix(in_srgb,var(--fg)_14%,var(--bg))]" />
      <Meta r={r} actions={actions} site={false} postedDate={false} className="mt-2.5" />
    </article>
  );
}

function ArticleItem({ r, actions }: ItemProps) {
  return (
    <article className={cn(CELL, 'flex gap-4')}>
      <div className="min-w-0 flex-1">
        <Title r={r} className="line-clamp-2 text-lead" />
        <Blurb r={r} lines="line-clamp-2" sharerShown />
        <Meta r={r} actions={actions} lead={sharerNames(r)} className="mt-1.5" />
      </div>
      {r.image ? <Img src={r.image} className="mt-1 h-[72px] w-24 shrink-0 rounded-md" /> : null}
    </article>
  );
}

function PaperItem({ r, actions }: ItemProps) {
  return (
    <article className={CELL}>
      <Title r={r} className="line-clamp-2 text-[15px] leading-[22px] font-medium" />
      <Blurb r={r} lines="line-clamp-3" />
      <Meta r={r} actions={actions} className="mt-1.5" />
    </article>
  );
}

function CourseItem({ r, actions }: ItemProps) {
  return (
    <article className={cn(CELL, 'flex flex-col rounded-xl bg-tile p-4 transition-colors duration-150 hover:bg-tile-hover has-[h3_a:focus-visible]:outline-offset-1')}>
      <button type="button" onClick={() => actions.onSite(r.domain)} title={t('shelf.moreFrom', { domain: r.domain })} className="relative z-10 max-w-full self-start truncate rounded text-[12px] leading-5 text-muted underline-offset-[3px] hover:text-fg hover:underline">
        {r.domain}
      </button>
      <Title r={r} className="mt-1 line-clamp-2 text-[15px] leading-[22px] font-medium" />
      <Blurb r={r} lines="line-clamp-2" />
      <Meta r={r} actions={actions} site={false} surface="bg-tile-hover" className="mt-auto pt-3" />
    </article>
  );
}

function CodeItem({ r, actions }: ItemProps) {
  return (
    <article className={CELL}>
      <Title r={r} className="truncate font-mono text-[13px] leading-[22px] font-medium" />
      <Blurb r={r} lines="line-clamp-1" />
      <Meta r={r} actions={actions} className="mt-1" />
    </article>
  );
}

function ToolItem({ r, actions }: ItemProps) {
  return (
    <article className={CELL}>
      <Title r={r} className="line-clamp-1 text-[15px] leading-[22px] font-medium" />
      <Blurb r={r} lines="line-clamp-2" />
      <Meta r={r} actions={actions} className="mt-1.5" />
    </article>
  );
}

function PodcastItem({ r, actions }: ItemProps) {
  return (
    <article className={cn(CELL, 'flex items-center gap-4')}>
      {r.image ? <Img src={r.image} className="size-16 shrink-0 rounded-lg" /> : null}
      <div className="min-w-0 flex-1">
        <Title r={r} className="line-clamp-2 text-[15px] leading-[21px] font-medium" />
        <Meta r={r} actions={actions} className="mt-0.5" />
      </div>
    </article>
  );
}

/** One line: the compact layout for everything, and the only look a job or a stray link needs. */
function LineItem({ r: link, actions }: ItemProps) {
  const { r, code } = useNamed(link);
  return (
    <article className={cn(CELL, '-mx-2 flex min-h-10 items-center gap-4 px-2 transition-colors duration-150 hover:bg-hover max-sm:flex-col max-sm:items-stretch max-sm:justify-center max-sm:gap-0 max-sm:py-1.5 has-[h3_a:focus-visible]:-outline-offset-2')}>
      <Title r={r} className="min-w-0 flex-1 truncate text-[15px] leading-[22px]" />
      <Meta r={r} actions={actions} siteName={code} end className="shrink-0 sm:max-w-[60%]" />
    </article>
  );
}

/** A kind's only link, in the section such links share: the kind is a word at the start of the line. */
export function LoneItem({ r: link, actions, kind, href }: ItemProps & { kind: string; href: string }) {
  const { r, code } = useNamed(link);
  return (
    <article className={cn(CELL, 'grid grid-cols-1 items-center py-1.5 @xl:min-h-10 @xl:grid-cols-[128px_minmax(0,1fr)_auto] @xl:gap-4 @xl:py-0')}>
      <a href={href} className="relative z-10 max-w-full justify-self-start rounded py-0.5 text-[13px] leading-5 text-muted underline-offset-[3px] transition-colors duration-150 hover:text-fg hover:underline">
        {kind}
      </a>
      <Title r={r} className="truncate text-[15px] leading-[22px]" />
      <Meta r={r} actions={actions} siteName={code} end className="min-w-0" />
    </article>
  );
}

const line = (peek: number): KindForm => ({ Item: memoItem(LineItem), min: 100_000, gapX: 0, gapY: 0, height: () => (window.innerWidth < 640 ? 56 : 40), peek });

function memoItem(Item: (p: ItemProps) => ReactNode) {
  return memo(function ShelfItem(p: ItemProps) {
    useT();
    return Item(p);
  }) as unknown as (p: ItemProps) => ReactNode;
}

export const COMPACT: KindForm = line(8);

export const FORMS: Record<ResourceType, KindForm> = {
  video: { Item: memoItem(VideoItem), min: 220, gapX: 20, gapY: 28, height: (w) => (w * 9) / 16 + 78, peek: 6 },
  book: {
    Item: memoItem(BookItem),
    min: 140,
    gapX: 20,
    gapY: 28,
    height: (w) => w * 1.5 + 33,
    peek: 10,
    // Two to a phone's row, then as many of a book's width as fit.
    grid: 'grid-cols-[repeat(2,minmax(0,160px))] @sm:grid-cols-[repeat(auto-fill,minmax(140px,160px))] items-end',
    // The boards run to the end of the row and are cut there; 6px on the left is for the focus ring.
    around: '-ml-1.5 overflow-x-clip pl-1.5 [--board:100vw]',
  },
  article: { Item: memoItem(ArticleItem), min: 340, gapX: 40, gapY: 28, height: () => 126, peek: 6 },
  paper: { Item: memoItem(PaperItem), min: 340, gapX: 40, gapY: 28, height: () => 138, peek: 4 },
  course: { Item: memoItem(CourseItem), min: 260, gapX: 12, gapY: 12, height: () => 180, peek: 6 },
  repo: { Item: memoItem(CodeItem), min: 340, gapX: 40, gapY: 20, height: () => 74, peek: 8 },
  tool: { Item: memoItem(ToolItem), min: 260, gapX: 40, gapY: 24, height: () => 94, peek: 6 },
  podcast: { Item: memoItem(PodcastItem), min: 340, gapX: 40, gapY: 20, height: () => 68, peek: 6 },
  docs: line(6),
  dataset: { Item: memoItem(CodeItem), min: 340, gapX: 40, gapY: 20, height: () => 74, peek: 6 },
  job: line(6),
  other: line(6),
};
