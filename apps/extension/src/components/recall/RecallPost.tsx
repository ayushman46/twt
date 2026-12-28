import { Clock, ExternalLink, Pencil, StickyNote } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useT } from '@/i18n';
import { editNote } from '@/lib/drafts';
import { starPosts } from '@/lib/library-ops';
import { fmtLongDate, isoTime } from '@/lib/format';
import { recallReasons } from '@/lib/recall';
import type { Bookmark, Category, RecallCard } from '@/lib/types';
import { Avatar, Verified } from '../Brand';
import { CategoryChip, StarIcon } from '../TweetCard';
import { ArticleCard, PollView, QuotedPost } from '../TweetParts';
import { TweetText, postDir, postLang } from '../TweetText';
import { Tip } from '../ui/overlays';
import { Button, Kbd, Textarea, cn } from '../ui/primitives';
import { savedTimeKnown } from '../home/saved-time';
import { LinkPicture, PostPictures } from './Picture';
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
    <div className="mt-6 scroll-mt-6 scroll-mb-40 max-sm:scroll-mb-60 [@media(max-height:599px)]:scroll-mb-20" ref={box}>
      <Textarea
        autoFocus
        rows={3}
        value={value}
        aria-label={t('recall.noteLabel')}
        placeholder={t('recall.notePlaceholder')}
        onChange={(e) => note.change(e.target.value)}
        onBlur={(e) => {
          void note.save();
          // A press on an answer lands first: in a short window the answers move up as the field goes.
          if (e.relatedTarget?.closest('[data-recall-dock]')) window.setTimeout(() => close(false), 200);
          else close(false);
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
      {/* A phone's keyboard has no Esc: a button closes the note instead. */}
      <div className="mt-1.5 text-[12px] text-muted [@media(hover:none)]:hidden">{t('recall.noteHint')}</div>
      <div className="mt-1.5 flex items-center justify-between gap-3 text-[12px] text-muted [@media(hover:hover)]:hidden">
        <span>{t('recall.noteHintTouch')}</span>
        {/* Keeping the focus in the field until the click: losing it closes the note, and the button with it. */}
        <Button size="sm" className="h-11 px-4" onMouseDown={(e) => e.preventDefault()} onClick={() => (void note.save(), close(true))}>
          {t('recall.noteDone')}
        </Button>
      </div>
    </div>
  );
}

function Note({ b, editing, setEditing, keys }: { b: Bookmark; editing: boolean; setEditing: (v: boolean) => void; keys: boolean }) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  /** The field was closed from the keyboard: the focus goes to the button that opens it again. Saving takes a moment, and then "Add a note" gives way to "Edit note", or the other way round. */
  const back = useRef(false);
  useEffect(() => {
    if (editing) back.current = false;
    if (!back.current) return;
    const at = document.activeElement;
    // The reader has gone on by themselves.
    if (at && at !== document.body && at !== button.current && !at.matches('[data-add-note]')) back.current = false;
    else (button.current ?? [...document.querySelectorAll<HTMLElement>('[data-add-note]')].find((x) => x.offsetWidth))?.focus({ preventScroll: true });
  }, [editing, b.note]);
  if (editing) {
    return (
      <NoteField
        b={b}
        close={(refocus) => {
          if (refocus) back.current = true;
          setEditing(false);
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
            className="touch-44 -my-0.5 grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-fg focus-visible:-outline-offset-2 active:bg-active"
            aria-label={t('recall.editNote')}
            aria-keyshortcuts={keys ? 'N' : undefined}
          >
            <Pencil className="size-3.5" />
          </button>
        </Tip>
      </div>
    );
  }
  return null;
}

/** "Read tomorrow": not now, and without an answer. Under the post on a phone, beside Skip elsewhere. */
export function ReadLater({ onClick, className }: { onClick: () => void; className?: string }) {
  const t = useT();
  return (
    <Button data-recall-later size="sm" variant="ghost" onClick={onClick} className={cn('text-muted hover:text-fg', className)}>
      <Clock /> {t('recall.readLater')}
    </Button>
  );
}

/** Under the post on a phone; from 640px beside Skip, where the answers cannot cover it. */
export function AddNote({ onClick, keys, className }: { onClick: () => void; keys: boolean; className?: string }) {
  const t = useT();
  return (
    <Button data-add-note size="sm" variant="ghost" onClick={onClick} aria-keyshortcuts={keys ? 'N' : undefined} className={cn('text-muted hover:text-fg', className)}>
      <StickyNote /> {t('recall.addNote')}
      {keys ? <Kbd className="ml-0.5 hidden sm:inline-flex">N</Kbd> : null}
    </Button>
  );
}

/** The words set the size: a line or two is a statement, a paragraph is a page to read. Indian scripts take more line height, no tracking, and no medium: their fonts jump to bold. */
function textClass(b: Bookmark): string {
  const n = b.text.length;
  if (n <= 140 && !b.media.length)
    return 'text-[24px] leading-[34px] font-medium tracking-[-0.018em] max-sm:text-[21px] max-sm:leading-[30px] [&:lang(hi,mr,bn,pa,gu,ta,te,kn,ml)]:leading-[40px] [&:lang(hi,mr,bn,pa,gu,ta,te,kn,ml)]:font-normal [&:lang(hi,mr,bn,pa,gu,ta,te,kn,ml)]:tracking-normal max-sm:[&:lang(hi,mr,bn,pa,gu,ta,te,kn,ml)]:leading-[36px]';
  if (n <= 420) return 'text-[19px] leading-[30px] tracking-[-0.01em] [&:lang(hi,mr,bn,pa,gu,ta,te,kn,ml)]:leading-[34px] [&:lang(hi,mr,bn,pa,gu,ta,te,kn,ml)]:tracking-normal';
  return 'text-read';
}

export function RecallPost({
  b,
  card,
  category,
  now,
  opening,
  revealed,
  noteOpen,
  setNoteOpen,
  onOpen,
  onLater,
  keys,
}: {
  b: Bookmark;
  card?: RecallCard;
  category?: Category;
  now: number;
  /** Only this much of the post is shown, with a question; the rest is not in the page at all. */
  opening?: string | null;
  /** The rest was just asked for: it fades in. */
  revealed?: boolean;
  noteOpen: boolean;
  setNoteOpen: (v: boolean) => void;
  onOpen: () => void;
  onLater: () => void;
  keys: boolean;
}) {
  const t = useT();
  const reasons = useMemo(() => recallReasons(b, card, now), [b, card, now]);
  // Why it is back. Being starred shows on the star itself, "new" says nothing the reader needs.
  const dated = savedTimeKnown(b);
  const why = [...(dated ? [savedAgo(b.savedAt, now)] : []), ...reasons.filter((r) => r === 'again' || r === 'due' || r === 'unopened').map((r) => t(`recall.reason.${r}`)), ...(card?.reviews ? [t('recall.seen', { count: card.reviews })] : [])];
  const wordless = !b.text && !b.media.length && !b.card && !b.article && !b.quoted && !b.poll;
  const iconBtn = 'grid size-9 place-items-center rounded-lg max-md:size-11 text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active';
  const name = b.author.name || b.author.handle;
  const posted = t('card.postedOn', { date: fmtLongDate(b.createdAt) });

  return (
    <>
      {/* Who said it and why it is back, then the words. The handle and the post's own date are a hover, or a listen, away. */}
      <div className="mb-4 flex items-center gap-3">
        <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={32} />
        <div className="min-w-0 flex-1 text-[13px] leading-[18px]">
          <div className="flex min-w-0 items-center gap-1" title={`@${b.author.handle} · ${posted}`}>
            <h2 className="truncate font-medium text-fg">{name}</h2>
            {b.author.verified ? <Verified className="size-3.5" /> : null}
            <span className="sr-only">
              , @{b.author.handle}, <time dateTime={isoTime(b.createdAt)}>{posted}</time>
            </span>
          </div>
          <div className="text-pretty text-muted" title={dated ? t('recall.savedOn', { date: fmtLongDate(b.savedAt) }) : undefined}>
            {why.length ? why.join(' · ') : `@${b.author.handle}`}
          </div>
        </div>
        <CategoryChip category={category} className="max-sm:hidden" />
        <div className="-mr-2 flex shrink-0 items-center max-md:-mr-3.5">
          <Tip label={b.starred ? t('common.unstar') : t('common.star')}>
            <button type="button" onClick={() => void starPosts([b], !b.starred)} className={iconBtn} aria-label={t('common.star')} aria-pressed={!!b.starred}>
              <StarIcon b={b} className="size-4 max-md:size-[18px]" />
            </button>
          </Tip>
          <Tip label={t('common.openOnX')} shortcut={keys ? 'O' : undefined}>
            <button type="button" onClick={onOpen} className={iconBtn} aria-label={t('common.openOnX')} aria-keyshortcuts={keys ? 'O' : undefined}>
              <ExternalLink className="size-4 max-md:size-[18px]" />
            </button>
          </Tip>
        </div>
      </div>

      {opening ? (
        <>
          {/* As large as the whole post will be, so the words that are here stay as they are. */}
          <p lang={postLang(b.lang)} dir={postDir(b.lang)} data-recall-opening className={cn('text-pretty break-words text-fg', textClass(b))}>
            {opening}
          </p>
          <p className="mt-3 text-[15px] leading-[23px] text-muted">{t('recall.whatRest')}</p>
          {b.note.trim() ? <p className="mt-6 border-l-2 border-line-strong pl-4 text-[15px] leading-[23px] text-fg-2">{t('recall.haveNote')}</p> : null}
        </>
      ) : (
        <div className={revealed ? 'recall-show' : undefined}>
          {b.text ? <TweetText text={b.text} lang={b.lang} className={cn('text-pretty text-fg', textClass(b))} /> : wordless ? <p className="text-[15px] leading-[23px] text-fg-2">{t('recall.noText')}</p> : null}

          {b.article ? (
            <div className="mt-6">
              <ArticleCard article={b.article} url={b.url} />
            </div>
          ) : null}
          {b.media.length ? <PostPictures media={b.media} post={b} /> : null}
          {b.poll ? (
            <div className="mt-6">
              <PollView poll={b.poll} />
            </div>
          ) : null}
          {!b.media.length && b.card ? <LinkPicture card={b.card} noImage={!!b.article} keys={keys} /> : null}
          {b.quoted ? <QuotedPost q={b.quoted} className="mt-6" /> : null}

          <Note key={b.id} b={b} editing={noteOpen} setEditing={setNoteOpen} keys={keys} />
        </div>
      )}
      <div className="mt-3 -ml-3 flex flex-wrap sm:hidden">
        {opening || noteOpen || b.note.trim() ? null : <AddNote onClick={() => setNoteOpen(true)} keys={keys} className="h-11" />}
        <ReadLater onClick={onLater} className="h-11" />
      </div>
    </>
  );
}
