import { ExternalLink, Pencil, Star, StickyNote } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useT } from '@/i18n';
import { editNote } from '@/lib/drafts';
import { starPosts } from '@/lib/library-ops';
import { fmtLongDate, fmtShortDate } from '@/lib/format';
import { recallReasons } from '@/lib/recall';
import type { Bookmark, Category, RecallCard } from '@/lib/types';
import { Avatar, Verified } from '../Brand';
import { MediaGrid } from '../Media';
import { CategoryChip } from '../TweetCard';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from '../TweetParts';
import { TweetText } from '../TweetText';
import { Tip } from '../ui/overlays';
import { Button, Kbd, Textarea, cn } from '../ui/primitives';
import { savedTimeKnown } from '../home/saved-time';
import { savedAgo } from './shared';

/** The open note field. It shares the reading pane's editor, so words survive a closed tab and never overwrite another tab's. */
function NoteField({ b, close }: { b: Bookmark; close: (refocus: boolean) => void }) {
  const t = useT();
  const [note] = useState(() => editNote(b.id, b));
  const value = useSyncExternalStore(note.subscribe, note.getText);
  const box = useRef<HTMLDivElement>(null);
  // The field opens below the post, behind the answers when the post is long: bring all of it into view.
  // (Braces on purpose: Chrome's scrollIntoView returns a promise, which must not become the effect's cleanup.)
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => note.sync(b), [note, b.note, b.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // Answering, or leaving the screen or the page, mid-sentence still keeps what was typed.
  useEffect(() => {
    const save = () => void note.save();
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [note]);
  return (
    <div className="mt-6 scroll-mt-24 scroll-mb-40" ref={box}>
      <Textarea
        autoFocus
        rows={3}
        value={value}
        aria-label={t('recall.noteLabel')}
        placeholder={t('recall.notePlaceholder')}
        onChange={(e) => note.change(e.target.value)}
        onBlur={() => {
          void note.save();
          close(false);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
            e.preventDefault();
            void note.save();
            close(true);
          }
        }}
        className="text-[15px] leading-[23px]"
      />
      <div className="mt-1.5 text-[12px] text-muted">{t('recall.noteHint')}</div>
    </div>
  );
}

function Note({ b, editing, setEditing, keys }: { b: Bookmark; editing: boolean; setEditing: (v: boolean) => void; keys: boolean }) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  if (editing) {
    return (
      <NoteField
        b={b}
        close={(refocus) => {
          setEditing(false);
          if (refocus) requestAnimationFrame(() => button.current?.focus());
        }}
      />
    );
  }
  if (b.note.trim()) {
    return (
      <div className="mt-6 flex items-start gap-3 border-l-2 border-line-strong pl-4 text-[15px] leading-[23px] text-fg-2">
        <span dir="auto" className="min-w-0 flex-1 break-words whitespace-pre-wrap">
          <span className="sr-only">{t('recall.noteLabel')}: </span>
          {b.note}
        </span>
        <Tip label={t('recall.editNote')} shortcut={keys ? 'N' : undefined}>
          <button
            ref={button}
            type="button"
            onClick={() => setEditing(true)}
            className="-my-0.5 grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-fg"
            aria-label={t('recall.editNote')}
            aria-keyshortcuts={keys ? 'N' : undefined}
          >
            <Pencil className="size-3.5" />
          </button>
        </Tip>
      </div>
    );
  }
  return (
    <Button ref={button} size="sm" variant="ghost" onClick={() => setEditing(true)} aria-keyshortcuts={keys ? 'N' : undefined} className="mt-4 -ml-3 text-muted hover:text-fg">
      <StickyNote /> {t('recall.addNote')}
      {keys ? <Kbd className="ml-0.5 hidden sm:inline-flex">N</Kbd> : null}
    </Button>
  );
}

/** The words set the size: a line or two is a statement, a paragraph is a page to read. */
function textClass(b: Bookmark): string {
  const n = b.text.length;
  if (n <= 140 && !b.media.length) return 'text-[24px] leading-[34px] font-medium tracking-[-0.018em] max-sm:text-[21px] max-sm:leading-[30px] [&:lang(hi)]:leading-[40px] max-sm:[&:lang(hi)]:leading-[36px]';
  if (n <= 420) return 'text-[19px] leading-[30px] tracking-[-0.01em] [&:lang(hi)]:leading-[34px]';
  return 'text-read';
}

export function RecallPost({
  b,
  card,
  category,
  now,
  noteOpen,
  setNoteOpen,
  onOpen,
  keys,
}: {
  b: Bookmark;
  card?: RecallCard;
  category?: Category;
  now: number;
  noteOpen: boolean;
  setNoteOpen: (v: boolean) => void;
  onOpen: () => void;
  keys: boolean;
}) {
  const t = useT();
  const reasons = useMemo(() => recallReasons(b, card, now), [b, card, now]);
  // Why it is back. Being starred shows on the star itself, "new" says nothing the reader needs.
  const dated = savedTimeKnown(b);
  const why = [...(dated ? [savedAgo(b.savedAt, now)] : []), ...reasons.filter((r) => r === 'again' || r === 'due' || r === 'unopened').map((r) => t(`recall.reason.${r}`)), ...(card?.reviews ? [t('recall.seen', { count: card.reviews })] : [])];
  const wordless = !b.text && !b.media.length && !b.card && !b.article && !b.quoted && !b.poll;
  const iconBtn = 'grid size-9 place-items-center rounded-lg text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active';
  const name = b.author.name || b.author.handle;

  return (
    <>
      <p className="text-[13px] leading-5 text-muted" title={dated ? t('recall.savedOn', { date: fmtLongDate(b.savedAt) }) : undefined}>
        {why.join(' · ')}
      </p>

      {b.text ? <TweetText text={b.text} lang={b.lang} className={cn('mt-3 text-fg', textClass(b))} /> : wordless ? <p className="mt-3 text-[15px] leading-[23px] text-fg-2">{t('recall.noText')}</p> : null}

      {b.article ? (
        <div className="mt-6">
          <ArticleCard article={b.article} url={b.url} />
        </div>
      ) : null}
      {b.media.length ? <MediaGrid media={b.media} className="mt-6 border-0" /> : null}
      {b.poll ? (
        <div className="mt-6">
          <PollView poll={b.poll} />
        </div>
      ) : null}
      {!b.media.length && b.card ? <LinkPreview card={b.card} className="mt-6 [&>div:not(:last-child)]:aspect-auto [&>div:not(:last-child)]:h-[min(300px,34vh)]" noImage={!!b.article} /> : null}
      {b.quoted ? <QuotedPost q={b.quoted} className="mt-6" /> : null}

      <footer className="mt-6 flex items-center gap-3">
        <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={32} />
        <div className="min-w-0 flex-1 text-[13px] leading-[18px]">
          <div className="flex min-w-0 items-center gap-1">
            <span className="truncate font-medium text-fg">{name}</span>
            {b.author.verified ? <Verified className="size-3.5" /> : null}
          </div>
          <div className="truncate text-muted">
            @{b.author.handle} · <time dateTime={new Date(b.createdAt).toISOString()} title={fmtLongDate(b.createdAt)}>{fmtShortDate(b.createdAt)}</time>
          </div>
        </div>
        <CategoryChip category={category} className="max-sm:hidden" />
        <div className="-mr-2 flex shrink-0 items-center">
          <Tip label={b.starred ? t('common.unstar') : t('common.star')}>
            <button type="button" onClick={() => void starPosts([b], !b.starred)} className={iconBtn} aria-label={t('common.star')} aria-pressed={!!b.starred}>
              <Star className={cn('size-4', b.starred && 'fill-amber-400 text-amber-400')} />
            </button>
          </Tip>
          <Tip label={t('common.openOnX')} shortcut={keys ? 'O' : undefined}>
            <button type="button" onClick={onOpen} className={iconBtn} aria-label={t('common.openOnX')} aria-keyshortcuts={keys ? 'O' : undefined}>
              <ExternalLink className="size-4" />
            </button>
          </Tip>
        </div>
      </footer>

      <Note key={b.id} b={b} editing={noteOpen} setEditing={setNoteOpen} keys={keys} />
    </>
  );
}
