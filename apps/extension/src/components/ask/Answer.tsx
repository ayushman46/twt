import { HoverCard } from 'radix-ui';
import { Fragment, type ReactNode } from 'react';
import { t, useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { safeHref, type MdBlock, type MdInline } from '@/lib/ask';
import { fmtShortDate } from '@/lib/format';
import type { Bookmark } from '@/lib/types';
import { Avatar } from '../Brand';
import { savedTimeKnown } from '../home/saved-time';
import { PostDate } from '../PostDate';
import { CategoryChip } from '../TweetCard';
import { cn } from '../ui/primitives';

export function postText(b: Bookmark): string {
  return b.text || b.article?.title || b.card?.title || t('common.mediaPost');
}

function PostPreview({ b }: { b: Bookmark }) {
  const t = useT();
  const lib = useLibrary();
  return (
    <div className="text-left">
      <div className="flex items-center gap-2.5">
        <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={30} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-fg">{b.author.name}</div>
          <div className="truncate text-[12px] text-muted">
            @{b.author.handle} · {savedTimeKnown(b) ? t('ask.savedWhen', { when: fmtShortDate(b.savedAt) }) : <PostDate b={b} />}
          </div>
        </div>
      </div>
      <p dir="auto" className="mt-2.5 line-clamp-6 text-[13px] leading-5 whitespace-pre-line text-fg-2">
        {postText(b)}
      </p>
      <div className="mt-3 flex items-center justify-between gap-2">
        <CategoryChip category={lib.categoryMap.get(b.category)} />
        <span className="text-[12px] text-muted">{t('ask.clickToOpen')}</span>
      </div>
    </div>
  );
}

export function Citation({ n, b, onOpen }: { n: number; b?: Bookmark; onOpen: (id: string) => void }) {
  // The mark stays small in the line; the pseudo-element gives a finger or a shaky hand more to hit.
  const chip = 'relative mx-px inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] px-1 align-[2px] text-[11px] leading-none font-medium tabular-nums transition-colors duration-150 after:absolute after:-inset-1 after:content-[""]';
  if (!b) {
    return (
      <span className={cn(chip, 'bg-tile text-muted line-through')} title={t('ask.sourceGone')}>
        {n}
      </span>
    );
  }
  return (
    <HoverCard.Root openDelay={150} closeDelay={60}>
      <HoverCard.Trigger asChild>
        <button
          type="button"
          onClick={() => onOpen(b.id)}
          aria-label={t('ask.sourceLabel', { n, handle: b.author.handle })}
          className={cn(chip, 'bg-accent-soft text-accent hover:bg-accent-fill hover:text-accent-fill-fg')}
        >
          {n}
        </button>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content side="top" sideOffset={6} collisionPadding={12} className="z-[80] w-[320px] max-w-[calc(100vw-24px)] animate-fade-in rounded-xl border border-line bg-panel p-3.5 shadow-pop outline-none">
          <PostPreview b={b} />
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

export interface RenderCtx {
  cite: (n: number) => ReactNode;
  allowLink: (href: string) => boolean;
}

function Inline({ nodes, ctx }: { nodes: MdInline[]; ctx: RenderCtx }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.t) {
          case 'text':
            return <Fragment key={i}>{node.v}</Fragment>;
          case 'strong':
            return (
              <strong key={i} className="font-semibold text-fg">
                <Inline nodes={node.c} ctx={ctx} />
              </strong>
            );
          case 'em':
            return (
              <em key={i}>
                <Inline nodes={node.c} ctx={ctx} />
              </em>
            );
          case 'code':
            return (
              <code key={i} className="rounded-md bg-tile px-1.5 py-0.5 font-mono text-[0.88em] text-fg">
                {node.v}
              </code>
            );
          case 'link':
            return ctx.allowLink(node.href) ? (
              <a key={i} href={node.href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline decoration-accent/30 underline-offset-[3px] hover:decoration-accent">
                <Inline nodes={node.c} ctx={ctx} />
              </a>
            ) : (
              <span key={i} title={t('ask.linkNotSaved')}>
                <Inline nodes={node.c} ctx={ctx} />
              </span>
            );
          case 'cite':
            return <Fragment key={i}>{ctx.cite(node.n)}</Fragment>;
        }
      })}
    </>
  );
}

const caret = <span aria-hidden className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] animate-pulse rounded-full bg-fg-2" />;

export function Markdown({ blocks, ctx, streaming }: { blocks: MdBlock[]; ctx: RenderCtx; streaming?: boolean }) {
  if (!blocks.length) return streaming ? <p>{caret}</p> : null;
  return (
    <div className="space-y-4">
      {blocks.map((block, i) => {
        const tail = streaming && i === blocks.length - 1 ? caret : null;
        switch (block.t) {
          case 'p':
            return (
              <p key={i} dir="auto" className="whitespace-pre-line">
                <Inline nodes={block.c} ctx={ctx} />
                {tail}
              </p>
            );
          case 'h':
            return (
              <p key={i} dir="auto" className="pt-2 font-semibold text-fg">
                <Inline nodes={block.c} ctx={ctx} />
                {tail}
              </p>
            );
          case 'quote':
            return (
              <blockquote key={i} dir="auto" className="border-l-2 border-line-strong pl-3.5 text-muted">
                <Inline nodes={block.c} ctx={ctx} />
                {tail}
              </blockquote>
            );
          case 'pre':
            return (
              <pre key={i} className="overflow-x-auto rounded-lg bg-tile p-4 font-mono text-[13px] leading-5 text-fg">
                <code>{block.v}</code>
                {tail}
              </pre>
            );
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul';
            return (
              <ListTag key={i} start={block.ordered && block.start !== 1 ? block.start : undefined} className={cn('space-y-1.5 pl-5', block.ordered ? 'list-decimal marker:text-muted' : 'list-disc marker:text-faint')}>
                {block.items.map((item, j) => (
                  <li key={j} dir="auto" className={cn('pl-1', item.depth > 0 && 'ml-5 list-[circle]')}>
                    <Inline nodes={item.c} ctx={ctx} />
                    {tail && j === block.items.length - 1 ? tail : null}
                  </li>
                ))}
              </ListTag>
            );
          }
        }
      })}
    </div>
  );
}

/** Sites the cited posts link to: the only places an answer may link to. */
export function linkHosts(posts: Bookmark[]): Set<string> {
  const hosts = new Set<string>();
  const add = (url?: string) => {
    const href = url && safeHref(url);
    if (href) hosts.add(new URL(href).hostname.replace(/^www\./, ''));
  };
  for (const b of posts) {
    add(b.url);
    add(b.card?.url);
    for (const l of b.links) add(l.url);
    for (const m of b.text.match(/https?:\/\/\S+/g) ?? []) add(m);
  }
  return hosts;
}
