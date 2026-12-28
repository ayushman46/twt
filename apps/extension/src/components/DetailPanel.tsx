import { Dialog as D } from 'radix-ui';
import { backToCard } from '@/components/library/use-place';
import { Archive, ArchiveRestore, ArrowLeft, ChevronDown, ChevronUp, CircleCheck, CircleDot, Copy, Ellipsis, ExternalLink, FolderPlus, Layers, Plus, Share2, Trash, X } from 'lucide-react';
import { toast } from 'sonner';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { catName, getLocale, useT, type MessageKey } from '@/i18n';
import { markOpened } from '@/lib/actions';
import { editNote } from '@/lib/drafts';
import { archivePosts, readPosts, removePosts, removePostsFromCollection, starPosts, tagPosts, untagPosts } from '@/lib/library-ops';
import { fmtCompact, fmtLongDate, fmtNumber, isoTime } from '@/lib/format';
import { pageOf, postHidden, postPopped, postShown } from '@/lib/post-history';
import { fromAuthor } from '@/lib/query';
import { relatedPosts } from '@/lib/related-posts';
import { shareLabel, sharePost } from '@/lib/share-post';
import type { Bookmark } from '@/lib/types';
import { onWipe } from '@/lib/wipe-signal';
import { useLibrary } from '@/hooks/library';
import { announce, inOverlay, isTypingTarget, useUi } from '@/store/ui';
import { Avatar, Verified } from './Brand';
import { AuthorMenuItem, CategoryMenuItems, CollectionMenuItems, ShareMenuItem, copyText } from './BookmarkMenu';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { MediaGrid } from './Media';
import { Dot, PostDate } from './PostDate';
import { savedTimeKnown } from './home/saved-time';
import { CitePapers } from './shelf/CitePapers';
import { TagCombobox } from './TagCombobox';
import { Metrics, READ_TEXT, RemovedFromXChip, StarIcon, isIndic, readScale } from './TweetCard';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from './TweetParts';
import { HAS_AI } from '@/lib/build';
import { TranslateButton, isForeign } from './TranslateButton';
import { authorName, isFromFile, isLinkOnly } from '@/lib/from-file';
import { Highlight, TweetText, highlightRegex, postDir, postLang, postSummary } from './TweetText';
import { LazyTip, Menu, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger, Tip, focusOrigin, returnFocus } from './ui/overlays';
import { Button, Textarea, cn } from './ui/primitives';
import { ReadingPane, useReaderLayout } from './ui/reading-pane';

const SOURCE_LABEL: Record<Bookmark['categorySource'], MessageKey> = {
  rule: 'detail.source.rule',
  author: 'detail.source.author',
  ai: 'detail.source.ai',
  user: 'detail.source.user',
};

/** Section headings under the post. */
const LABEL = 'text-[13px] font-medium text-muted';
/** The id of the open post's author name: the docked pane is named after it. */
const TITLE_ID = 'detail-title';

function TagEditor({ b, phone, gone, inputRef, onDone }: { b: Bookmark; phone: boolean; gone: boolean; inputRef: RefObject<HTMLInputElement | null>; onDone: () => void }) {
  const t = useT();
  return (
    // The suggestions open under the field but line up with the whole row (`relative` here, `static` on the field), so they never leave the pane.
    <div className={cn('relative flex flex-wrap items-start gap-x-3', !phone && 'gap-y-1')}>
      {b.tags.map((tag) => (
        <span key={tag} className={cn('inline-flex max-w-full items-center text-fg-2', phone ? 'min-h-11 text-[15px]' : 'h-7 text-[13px]')}>
          <span className="min-w-0 truncate">#{tag}</span>
          <button
            type="button"
            onClick={() => void untagPosts([b], tag)}
            className={cn('grid shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg', phone ? 'h-11 w-9' : 'ml-0.5 size-5')}
            aria-label={t('detail.removeTag', { tag })}
          >
            <X className={phone ? 'size-4' : 'size-3'} />
          </button>
        </span>
      ))}
      <TagCombobox
        ref={inputRef}
        exclude={b.tags}
        label={t('detail.addTag')}
        placeholder={b.tags.length ? t('detail.addTag') : t('detail.addTags')}
        draftFor={b.id}
        hold={gone}
        touch={phone}
        className={cn('static', phone ? 'w-full' : 'min-w-40 flex-1')}
        onDone={onDone}
        // On a phone a new tag is named in a toast with Undo: a slip of the finger is easily made there and easily missed.
        onPick={(tag, created) => tagPosts([b], [tag], { say: phone && created })}
        onBackspaceEmpty={() => b.tags.length && void untagPosts([b], b.tags[b.tags.length - 1]!)}
      />
    </div>
  );
}

export function NoteEditor({ b, highlight, textareaRef }: { b: Bookmark; highlight?: string[]; textareaRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useT();
  // One per post (the pane renders this with a key), so words can never be saved to another one.
  const [note] = useState(() => editNote(b.id, b));
  const value = useSyncExternalStore(note.subscribe, note.getText);
  // Written elsewhere (another tab, a restored backup): show it, unless there are unsaved words here.
  useEffect(() => note.sync(b), [note, b.note, b.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing the panel, moving to the next post or leaving the page mid-typing still saves the note.
  useEffect(() => {
    const save = () => void note.save();
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [note]);
  // A field cannot mark a word: the same words stand behind it, unseen but for their marks.
  const re = useMemo(() => highlightRegex(highlight), [highlight]);
  const marked = !!re && value.search(re) >= 0;
  const behind = useRef<HTMLDivElement>(null);
  const follow = (el: HTMLTextAreaElement | null) => {
    if (el && behind.current) behind.current.scrollTop = el.scrollTop;
  };
  // Opened at the word that was looked for.
  useLayoutEffect(() => {
    const mark = behind.current?.querySelector('mark');
    if (!mark || !textareaRef.current) return;
    textareaRef.current.scrollTop = Math.max(0, mark.offsetTop - 32);
    follow(textareaRef.current);
  }, [re]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = (
    <Textarea
      ref={textareaRef}
      id="detail-note"
      value={value}
      rows={3}
      placeholder={t('detail.notePlaceholder')}
      className={cn('block min-h-[72px] border-transparent bg-tile text-[14px] leading-[22px] hover:bg-tile-hover focus:bg-panel max-sm:text-[16px]', marked && 'relative bg-transparent [scrollbar-gutter:stable] hover:bg-transparent focus:bg-transparent')}
      onScroll={(e) => follow(e.currentTarget)}
      onChange={(e) => note.change(e.target.value)}
      onBlur={() => void note.save()}
      // Letters typed here are words, never shortcuts. Escape goes on to the panel, which leaves the field.
      onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
    />
  );
  // The same elements with and without marks: the field keeps its focus when the last marked word is typed over.
  return (
    <div className="relative rounded-lg bg-tile hover:bg-tile-hover focus-within:bg-panel">
      {marked ? (
        <div ref={behind} aria-hidden className="absolute inset-0 overflow-hidden border border-transparent px-3 py-2.5 text-[14px] leading-[22px] wrap-break-word whitespace-pre-wrap text-transparent [scrollbar-gutter:stable] max-sm:text-[16px]">
          <Highlight text={value} re={re} />
        </div>
      ) : null}
      {field}
    </div>
  );
}

function MiniRow({ b, onOpen }: { b: Bookmark; onOpen: (id: string) => void }) {
  const t = useT();
  return (
    <button type="button" onClick={() => onOpen(b.id)} className="-mx-3 flex w-[calc(100%+24px)] items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 hover:bg-tile focus-visible:-outline-offset-2">
      <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />
      <div className="min-w-0 flex-1">
        <div className="flex text-[12px] whitespace-nowrap text-muted">
          <span className="min-w-0 truncate font-medium text-fg-2">{authorName(b.author)}</span>
          <Dot />
          <PostDate b={b} className="shrink-0" />
        </div>
        <div lang={b.text ? postLang(b.lang) : undefined} dir={postDir(b.text ? b.lang : undefined)} className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-fg">{b.text || b.card?.title || t(isLinkOnly(b) ? 'card.linkOnly' : 'common.mediaPost')}</div>
      </div>
    </button>
  );
}

/** On a phone the label column is 76px, and as wide as its longest word where a language needs more (Tamil, Malayalam). */
const PHONE_FIELDS = 'mt-6 grid grid-cols-[minmax(76px,max-content)_minmax(0,1fr)] gap-x-4';

/** One line of the properties list: a label column, then the value. `stacked`: the value under its label, over the full width. */
function Field({ label, children, id, htmlFor, phone, stacked }: { label: string; children: ReactNode; id: string; htmlFor?: string; phone: boolean; stacked?: boolean }) {
  const cls = cn('flex items-center self-start text-muted', phone ? 'min-h-11 max-w-[112px] text-[14px] leading-5 [overflow-wrap:anywhere]' : 'min-h-7 text-[13px]');
  return (
    <div
      role={htmlFor ? undefined : 'group'}
      aria-labelledby={htmlFor ? undefined : id}
      className={cn('grid', !stacked && 'gap-x-4', phone ? cn('col-span-2', stacked ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-subgrid') : 'grid-cols-[96px_minmax(0,1fr)]')}
    >
      {htmlFor ? (
        <label id={id} htmlFor={htmlFor} className={cls}>
          {label}
        </label>
      ) : (
        <div id={id} className={cls}>
          {label}
        </div>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** "12 December 2026 · from your bookmarks": the label beside it already says Saved. */
function savedText(b: Bookmark, t: ReturnType<typeof useT>): string {
  if (isFromFile(b)) return t('detail.savedOnFile', { date: fmtLongDate(b.savedAt) });
  const like = b.sources.includes('like');
  return t(like ? (b.sources.includes('bookmark') ? 'detail.savedOnBoth' : 'detail.savedOnLikes') : 'detail.savedOnBookmarks', { date: fmtLongDate(b.savedAt) });
}

/** Menu rows a finger can hit, as in the card's menu. */
const ROW = 'pointer-coarse:h-11';

/** The reader's More: only what has no button of its own on this screen (the phone's bars have Share, but no Copy link). */
function ReaderMenu({ b, phone, onSearch, onRemove, children }: { b: Bookmark; phone: boolean; onSearch: (q: string) => void; onRemove: () => void; children: ReactNode }) {
  const t = useT();
  return (
    <Menu modal={false}>
      {/* None on a phone: focus coming back from the menu would leave it over the post. LazyTip, so the next Escape still closes the reader. */}
      {phone ? <MenuTrigger asChild>{children}</MenuTrigger> : <LazyTip label={t('common.more')}><MenuTrigger asChild>{children}</MenuTrigger></LazyTip>}
      <MenuContent align="end" aria-label={t('common.more')} className="w-max max-w-72 min-w-56">
        {phone ? null : (
          <MenuItem className={ROW} onSelect={() => void readPosts([b], !b.read)} shortcut="R">
            {b.read ? <CircleDot /> : <CircleCheck />} {b.read ? t('menu.markAsUnread') : t('menu.markAsRead')}
          </MenuItem>
        )}
        <MenuItem className={ROW} onSelect={() => void copyText(b.url)}>
          <Copy /> {t('common.copyLink')}
        </MenuItem>
        {phone ? null : <ShareMenuItem b={b} />}
        <AuthorMenuItem b={b} onSearch={onSearch} />
        <MenuSeparator />
        <MenuSub>
          <MenuSubTrigger className={ROW}>
            <Layers /> {t('common.category')}
          </MenuSubTrigger>
          <MenuSubContent className="w-56">
            <CategoryMenuItems ids={[b.id]} current={b.category} />
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger className={ROW}>
            <FolderPlus /> {t('menu.addToCollection')}
          </MenuSubTrigger>
          <MenuSubContent className="w-56">
            <CollectionMenuItems ids={[b.id]} current={b.collections} />
          </MenuSubContent>
        </MenuSub>
        <MenuSeparator />
        <MenuItem danger className={ROW} onSelect={onRemove}>
          <Trash /> {t('bulk.removeFromTwtdash')}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

let forgetting: ReturnType<typeof setTimeout> | undefined;
/** "Post 5 of 64, Dan Ortiz: …": spoken, then taken out of the page again, where it would soon be about nothing on screen. */
function announcePosition(text: string) {
  announce(text);
  clearTimeout(forgetting);
  // The store may add a space to repeat the same words. Whatever was said since stays.
  forgetting = setTimeout(() => useUi.getState().liveMessage.trim() === text && useUi.setState({ liveMessage: '' }), 2000);
}

/** The latest other posts of the same author. Posts whose author X did not name are not one person's. */
export const moreFromAuthor = (b: Bookmark, all: Bookmark[]): Bookmark[] =>
  b.author.handle ? all.filter((x) => x.id !== b.id && x.author.handle === b.author.handle).sort((x, y) => y.savedAt - x.savedAt).slice(0, 3) : [];

/** What the panel shows. Kept after closing, so the words stay as they were while the panel leaves. */
interface Shown {
  b: Bookmark;
  index: number;
  total: number;
  before?: Bookmark;
  after?: Bookmark;
  related: { author: Bookmark[]; similar: Bookmark[] };
  highlight?: string[];
}

/** The note or a tag of the open post is being typed. Also while another window or tab is in front. */
const typingHere = () => !!document.activeElement?.closest('[data-detail]') && isTypingTarget(document.activeElement);

export function DetailPanel({ items, highlight, onSearch }: { items: Bookmark[]; highlight?: string[]; onSearch: (q: string) => void }) {
  const t = useT();
  const activeId = useUi((s) => s.activeId);
  const openDetail = useUi((s) => s.openDetail);
  const editor = useUi((s) => s.editor);
  const clearEditor = useUi((s) => s.clearEditor);
  const liveMessage = useUi((s) => s.liveMessage);
  const lib = useLibrary();
  const layout = useReaderLayout();
  const docked = layout === 'docked';
  const phone = layout === 'phone';
  const found = activeId ? lib.byId.get(activeId) : undefined;
  /**
   * The post was removed elsewhere (another tab, or on X) while its note or a tag is being typed: it stays open until
   * that field is left. Closing it would send the rest of the sentence to the page behind, as shortcuts on another post.
   */
  const kept = useRef<{ post?: Bookmark; gone: boolean }>({ gone: false });
  if (found) kept.current = { post: found, gone: false };
  else if (kept.current.post?.id !== activeId) kept.current = { gone: false };
  else if (!kept.current.gone) kept.current.gone = typingHere();
  const gone = !found && kept.current.gone;
  const b = found ?? (gone ? kept.current.post : undefined);
  const index = b ? items.findIndex((x) => x.id === b.id) : -1;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** The words inside the scroll area: they move a little when the next post takes over. */
  const bodyRef = useRef<HTMLDivElement>(null);
  /** A key is being held down: posts then change without any movement. */
  const held = useRef(false);
  const tagRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  /** The post on screen in this open session, and the last one shown (kept after close for focus return). */
  const session = useRef<{ id: string; index: number } | null>(null);
  const lastShown = useRef<string | null>(null);
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  /** A post whose archiving or removal from the reader was just undone, and where the reader had moved to. */
  const [undone, setUndone] = useState<{ post: Bookmark; to: string | null; page: string } | null>(null);
  const collectionsMenu = useRef<HTMLDivElement>(null);
  const categoryMenu = useRef<HTMLDivElement>(null);
  /** Opened with a key, so the first row takes the focus. */
  const focusFirst = useRef(false);

  // Back closes the panel over the page, and brings back the post you followed an author from (lib/post-history).
  const inHistory = useRef<{ id?: string; docked: boolean } | null>(null);
  useEffect(() => {
    const was = inHistory.current;
    inHistory.current = { id: b?.id, docked };
    // Just mounted: a post still open from the screen before is about to close, and one brought back by the address is there already.
    if (!was || (was.id === b?.id && was.docked === docked)) return;
    if (b) postShown(b.id, docked);
    else if (was.id) postHidden();
  }, [b?.id, docked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const page = pageOf(location.hash);
    const onPop = () => {
      if (pageOf(location.hash) !== page) return;
      const id = postPopped(useUi.getState().activeId, docked);
      if (id !== undefined) openDetail(id);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [docked, openDetail]);
  // A post that is gone (removed, or an old history entry) is not open.
  useEffect(() => {
    if (activeId && !b && !lib.loading && !lib.partial) openDetail(null);
  }, [activeId, b, lib.loading, lib.partial, openDetail]);

  // "Delete everything", also in another tab: nothing of the post stays, not even while its note is being typed.
  useEffect(
    () =>
      onWipe(() => {
        kept.current = { gone: false };
        openDetail(null);
      }),
    [openDetail],
  );
  useEffect(() => {
    if (!gone) return;
    toast(t('detail.postRemoved'), { description: t('detail.postRemovedDesc'), duration: 10_000 });
    const left = () => setTimeout(() => kept.current.gone && !typingHere() && useUi.getState().activeId === activeId && openDetail(null));
    window.addEventListener('focusout', left);
    return () => window.removeEventListener('focusout', left);
  }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mark as read after a moment on the post.
  const readTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!b || (b.read && !b.imported)) return;
    readTimer.current = setTimeout(() => void markOpened([b.id]), 900);
    return () => clearTimeout(readTimer.current);
  }, [b?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Marked read or unread by hand within that moment: the choice stands.
  const readWas = useRef<{ id: string; read: boolean } | null>(null);
  useEffect(() => {
    const was = readWas.current;
    readWas.current = b ? { id: b.id, read: !!b.read } : null;
    if (b && was?.id === b.id && was.read !== !!b.read) clearTimeout(readTimer.current);
  }, [b?.id, b?.read]); // eslint-disable-line react-hooks/exhaustive-deps

  // Moving between posts (j / k / ↑ / ↓) starts the next one at the top and says where you are.
  useLayoutEffect(() => {
    if (!b) {
      session.current = null;
      return;
    }
    const was = session.current;
    if (was && was.id !== b.id) {
      scrollRef.current?.scrollTo({ top: 0 });
      if (!held.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const before = items.findIndex((x) => x.id === was.id);
        const back = index >= 0 && index < (before >= 0 ? before : was.index);
        // Within the side padding, so nothing overflows.
        bodyRef.current?.animate([{ opacity: 0.4, transform: `translateX(${back ? -8 : 8}px)` }, { opacity: 1, transform: 'none' }], { duration: 120, easing: 'ease-out' });
      }
      if (index >= 0) announcePosition(t('detail.positionText', { n: index + 1, total: items.length, name: authorName(b.author), text: postSummary(b, 160) }));
    }
    session.current = { id: b.id, index };
    lastShown.current = b.id;
  }, [b?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!b) return;
    const onKey = (e: KeyboardEvent) => {
      held.current = e.type === 'keydown' && e.repeat;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      held.current = false;
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
  }, [!b]); // eslint-disable-line react-hooks/exhaustive-deps

  // t / n / m / c from the library: jump straight to tags, the note, the collection menu or the category menu.
  useEffect(() => {
    if (!b || !editor || editor.target !== 'detail') return;
    const raf = requestAnimationFrame(() => {
      if (editor.intent === 'tag') tagRef.current?.focus();
      else if (editor.intent === 'note') noteRef.current?.focus();
      else {
        focusFirst.current = true;
        if (editor.intent === 'category') setCategoryOpen(true);
        else setCollectionsOpen(true);
      }
      clearEditor();
    });
    return () => cancelAnimationFrame(raf);
  }, [editor, b?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A menu opened from code focuses its container, where Enter and Space do nothing: move to the first item.
  useEffect(() => {
    if (!(collectionsOpen || categoryOpen) || !focusFirst.current) return;
    focusFirst.current = false;
    let raf = 0;
    let tries = 20;
    const run = () => {
      const item = (collectionsMenu.current ?? categoryMenu.current)?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])');
      if (item) item.focus();
      else if (tries-- > 0) raf = requestAnimationFrame(run);
    };
    raf = requestAnimationFrame(run);
    return () => cancelAnimationFrame(raf);
  }, [collectionsOpen, categoryOpen]);

  const related = useMemo(() => {
    if (!b) return { author: [], similar: [] };
    const author = moreFromAuthor(b, lib.bookmarks);
    return { author, similar: relatedPosts(b, lib.bookmarks, author) };
  }, [b, lib.bookmarks]);

  /**
   * Where the reader is in the list, also while the open post is not in it (archived a moment ago, no longer unread, or
   * opened from "Related"): between two posts. The one that moved up is then the next, and the last one seen the previous.
   */
  const place = useRef<{ id: string; index: number } | null>(null);
  if (b && index >= 0) place.current = { id: b.id, index };
  else if (!b) place.current = null;
  const gap = () => {
    const p = place.current;
    if (!p) return 0;
    const now = items.findIndex((x) => x.id === p.id);
    return now >= 0 ? now + 1 : Math.min(p.index, items.length);
  };
  const before = index >= 0 ? items[index - 1] : b ? items[gap() - 1] : undefined;
  const after = index >= 0 ? items[index + 1] : b ? items[gap()] : undefined;

  const goTo = (next: Bookmark | undefined) => {
    if (!next) return;
    openDetail(next.id);
    useUi.getState().setFocus(next.id);
  };

  /**
   * Archive or remove where that takes the post away from under the reader: on to the next post first (from the last one
   * to the one before, with no other left the reader closes), then the change. Undo brings the post back, if the reader is
   * still where this left them.
   */
  const leaveWith = (change: (onUndone: () => void) => unknown) => {
    if (!b) return;
    const to = after ?? before;
    const page = location.hash;
    if (to) goTo(to);
    else openDetail(null);
    change(() => setUndone({ post: b, to: to?.id ?? null, page }));
  };
  // The library hears of the undone change a moment later: opened before that, a removed post would count as gone.
  useEffect(() => {
    if (!undone) return;
    const { post, to, page } = undone;
    const back = lib.byId.get(post.id);
    if (!back || !!back.archived !== !!post.archived) return;
    setUndone(null);
    if (location.hash === page && useUi.getState().activeId === to) goTo(back);
  }, [undone, lib.byId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** On close, focus the card of the post you were last looking at, else whatever opened the panel. */
  const returnToCard = () => {
    const id = lastShown.current ?? useUi.getState().focusId;
    const card = id ? document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`) : null;
    if (id && backToCard(id)) return;
    if (card) {
      useUi.getState().setFocus(id);
      card.focus();
      return;
    }
    // While the panel leaves, the page is still hidden from assistive technology, which returnFocus() takes for unusable.
    const from = origin.current;
    from?.focus();
    if (!from || document.activeElement !== from) returnFocus(from);
  };

  /** Focus the author's name when a post opens, unless the panel has the focus already. */
  const takeFocus = () => {
    const heading = headingRef.current;
    const active = document.activeElement;
    if (!heading || active?.closest('[data-detail]')) return;
    const from = active instanceof HTMLElement && active !== document.body ? active : focusOrigin();
    if (!from?.closest('[data-detail]')) origin.current = from;
    heading.focus({ preventScroll: true });
  };
  const focusLost = () => !document.activeElement || document.activeElement === document.body;

  // Docked, nothing traps or restores focus for us: the author's name takes it when a post opens …
  const isOpen = !!b;
  const wasDocked = useRef(false);
  useEffect(() => {
    if (isOpen && docked) {
      if (!wasDocked.current) takeFocus();
      wasDocked.current = true;
    } else if (!isOpen && wasDocked.current) {
      wasDocked.current = false;
      // … and the post's tile gets it back, unless the reader already put it somewhere else.
      if (focusLost()) returnToCard();
    } else wasDocked.current = false;
  }, [isOpen, docked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Over the page, the panel is still leaving when the keyboard is already back on the post's tile (Radix would wait for the
  // animation), and a post opened in that moment takes over the same panel: it mounts nothing, so nobody else moves the focus.
  const wasOver = useRef(false);
  useEffect(() => {
    if (isOpen && !docked) takeFocus();
    else if (!isOpen && wasOver.current) returnToCard();
    wasOver.current = isOpen && !docked;
  }, [isOpen, docked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes the docked pane from anywhere on the page, except from a field, a menu or a dialog.
  useEffect(() => {
    if (!isOpen || !docked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || isTypingTarget(e.target) || inOverlay(e.target)) return;
      // Used up: the page behind must not also end the selection or clear the search with it.
      e.preventDefault();
      openDetail(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, docked, openDetail]);

  /** Escape in a field of the pane leaves the field first. */
  const onPaneKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || !e.currentTarget.contains(e.target as Node) || !isTypingTarget(e.target)) return;
    e.stopPropagation();
    headingRef.current?.focus();
  };

  const last = useRef<Shown | null>(null);
  if (b) last.current = { b, index, total: items.length, before, after, related, highlight };
  const shown = last.current;

  if (docked && !b) return null;

  /** The post itself: the same in the docked pane and in the panel. `title` is the author's name, which holds focus when a post opens (and through j / k) so it is read out. It is a position, not a control: no ring. */
  const post = ({ b, index, total, before, after, related, highlight }: Shown, title: ReactNode) => {
    const category = lib.categoryMap.get(b.category);
    const foreign = isForeign(b.text, getLocale(), b.lang);
    // Beside or over the list the actions are small; where the post is the page they grow, and on a phone they are 44px.
    const size = phone || layout === 'page' ? 'icon' : 'icon-sm';
    const act = phone ? 'size-11 [&_svg]:size-5' : layout === 'page' ? 'pointer-coarse:size-11' : '';

    const position =
      index >= 0 ? (
        <span className={cn('whitespace-nowrap text-muted tabular-nums', phone ? 'ml-1 text-[13px]' : 'ml-1.5 text-[12px]')}>
          {fmtNumber(index + 1)} / {fmtNumber(total)}
        </span>
      ) : null;
    const previous = (
      <Tip label={t('common.previous')} shortcut="K">
        <Button size={size} variant="ghost" className={act} disabled={!before} onClick={() => goTo(before)} aria-label={t('common.previous')} aria-keyshortcuts="K">
          <ChevronUp />
        </Button>
      </Tip>
    );
    const next = (
      <Tip label={t('common.next')} shortcut="J">
        <Button size={size} variant="ghost" className={act} disabled={!after} onClick={() => goTo(after)} aria-label={t('common.next')} aria-keyshortcuts="J">
          <ChevronDown />
        </Button>
      </Tip>
    );
    const star = (
      <Tip label={b.starred ? t('common.unstar') : t('common.star')} shortcut="S">
        <Button
          size={size}
          variant="ghost"
          aria-pressed={!!b.starred}
          aria-keyshortcuts="S"
          onClick={() => void starPosts([b], !b.starred)}
          aria-label={t('common.star')}
          className={cn(act, 'forced-colors:aria-pressed:outline-1 forced-colors:aria-pressed:outline-solid')}
        >
          <StarIcon b={b} />
        </Button>
      </Tip>
    );
    const read = (
      <Tip label={b.read ? t('common.markUnread') : t('common.markRead')} shortcut="R">
        <Button size={size} variant="ghost" className={act} onClick={() => void readPosts([b], !b.read)} aria-label={b.read ? t('common.markUnread') : t('common.markRead')} aria-keyshortcuts="R">
          {b.read ? <CircleDot /> : <CircleCheck />}
        </Button>
      </Tip>
    );
    const archive = (
      <Tip label={b.archived ? t('common.unarchive') : t('common.archive')} shortcut="E">
        <Button size={size} variant="ghost" className={act} onClick={() => (phone ? leaveWith((onUndone) => archivePosts([b], !b.archived, { onUndone })) : void archivePosts([b], !b.archived))} aria-label={b.archived ? t('common.unarchive') : t('common.archive')} aria-keyshortcuts="E">
          {b.archived ? <ArchiveRestore /> : <Archive />}
        </Button>
      </Tip>
    );
    const more = (
      <ReaderMenu b={b} phone={phone} onSearch={onSearch} onRemove={() => leaveWith((onUndone) => removePosts([b.id], { onUndone }))}>
        <Button size={size} variant="ghost" className={act} aria-label={t('common.more')}>
          <Ellipsis />
        </Button>
      </ReaderMenu>
    );
    const share = (
      <Button size={size} variant="ghost" className={act} aria-label={t(shareLabel())} onClick={() => void sharePost(b)}>
        <Share2 />
      </Button>
    );
    const openOnX = (
      <Tip label={t('common.openOnX')} shortcut="O">
        <Button size={size} variant="ghost" className={act} aria-label={t('common.openOnX')} aria-keyshortcuts="O" onClick={() => window.open(b.url, '_blank', 'noopener')}>
          <ExternalLink />
        </Button>
      </Tip>
    );
    const close = (
      <Tip label={t('common.close')} shortcut="Esc">
        <Button size={size} variant="ghost" className={cn(act, !phone && 'ml-1')} aria-label={t('common.close')} aria-keyshortcuts="Escape" onClick={() => openDetail(null)}>
          {phone ? <ArrowLeft /> : <X />}
        </Button>
      </Tip>
    );
    /** A quiet control in the properties list. */
    const pick = cn('-ml-2 inline-flex max-w-full items-center gap-1.5 rounded-md px-2 transition-colors duration-150 hover:bg-hover', phone ? 'h-11 text-[15px]' : 'h-7 text-[13px]');
    const glyph = phone ? 'size-4' : 'size-3.5';

    return (
      <>
        <header className={cn('flex h-page-bar shrink-0 items-center', phone ? 'px-2' : 'gap-0.5 px-4')}>
          {phone ? (
            <>
              {close}
              {position}
              <div className="ml-auto flex items-center">
                {share}
                {openOnX}
              </div>
            </>
          ) : (
            <>
              {previous}
              {next}
              {position}
              <div className="ml-auto flex items-center gap-0.5">
                {star}
                {archive}
                {openOnX}
                {more}
                {close}
              </div>
            </>
          )}
        </header>

        <div ref={scrollRef} className="scroll-area min-h-0 flex-1">
          <div className={cn('pb-12', phone ? 'px-5 pt-3' : 'px-6', layout === 'page' ? 'mx-auto max-w-[640px] pt-7' : 'pt-3')}>
            <div ref={bodyRef}>
              <div className="flex items-center gap-3">
                <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    {title}
                    {b.author.verified ? <Verified /> : null}
                  </div>
                  <div className="text-[13px] text-muted">
                    {b.author.handle ? (
                      <button type="button" className={cn('hover:text-fg hover:underline', phone && 'relative after:absolute after:-inset-x-2 after:-inset-y-3')} onClick={() => onSearch(fromAuthor(b.author.handle))}>
                        @{b.author.handle}
                      </button>
                    ) : null}
                    {b.author.followers ? (
                      <>
                        {b.author.handle ? <Dot /> : null}
                        {t('detail.followers', { count: fmtCompact(b.author.followers) })}
                      </>
                    ) : null}
                  </div>
                </div>
              </div>

              {b.summary ? (
                <div className="mt-4 rounded-xl bg-tile px-4 py-3 text-body text-fg-2">
                  <div className="mb-0.5 text-[12px] leading-4 text-muted">{t('detail.aiSummary')}</div>
                  {b.summary}
                </div>
              ) : null}

              {HAS_AI && foreign ? (
                <div className="mt-3 -mb-2">
                  <TranslateButton key={b.id} text={b.text} label={b.lang} postId={b.id} resultClassName="mb-5" />
                </div>
              ) : null}
              {b.text ? (
                <div data-reader-words className="mt-4">
                  <TweetText text={b.text} lang={b.lang} fullLinks highlight={highlight} onHashtag={onSearch} onMention={(h) => onSearch(fromAuthor(h))} className={cn('text-pretty text-fg', READ_TEXT[readScale(b)][isIndic(b) ? 1 : 0])} />
                </div>
              ) : null}
              {b.article ? (
                <div className="mt-5">
                  <ArticleCard article={b.article} url={b.url} full />
                </div>
              ) : null}
              {b.media.length ? <MediaGrid media={b.media} post={b} tools className="mt-5" /> : null}
              {b.poll ? (
                <div className="mt-5">
                  <PollView poll={b.poll} />
                </div>
              ) : null}
              {b.card ? <LinkPreview card={b.card} full className="mt-5" /> : null}
              {b.quoted ? <QuotedPost q={b.quoted} full highlight={highlight} onHashtag={onSearch} onMention={(h) => onSearch(fromAuthor(h))} className="mt-5" /> : null}
              <CitePapers key={`cite-${b.id}`} b={b} touch={phone} className="mt-2" />

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
                <time dateTime={isoTime(b.createdAt)}>{fmtLongDate(b.createdAt)}</time>
                <Metrics b={b} />
              </div>
              {b.partial ? <p className="mt-3 text-[13px] text-muted">{t(!isFromFile(b) ? 'detail.partial' : isLinkOnly(b) ? 'detail.linkOnly' : 'detail.fromFile')}</p> : null}
              {b.removedFromX ? (
                <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                  <RemovedFromXChip b={b} />
                  {t('card.removedFromXHint')}
                </p>
              ) : null}

              <div className={phone ? PHONE_FIELDS : 'mt-8 space-y-3'}>
                <Field label={t('common.category')} id="detail-f-category" phone={phone}>
                  <div className={cn('flex', phone ? 'flex-col items-start' : 'flex-wrap items-center gap-2')}>
                    <Menu open={categoryOpen} onOpenChange={setCategoryOpen}>
                      <MenuTrigger asChild>
                        <button
                          type="button"
                          aria-keyshortcuts="C"
                          aria-label={`${t('common.category')}: ${category ? catName(category) : b.category}`}
                          className={cn(pick, 'text-fg')}
                        >
                          {category ? <CategoryGlyph category={category} className={cn(glyph, 'shrink-0 text-muted')} /> : null}
                          <span className={cn('truncate', !phone && 'max-w-[180px]')}>{category ? catName(category) : b.category}</span>
                          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted" />
                        </button>
                      </MenuTrigger>
                      <MenuContent ref={categoryMenu} align="start" className="w-56">
                        <CategoryMenuItems ids={[b.id]} current={b.category} />
                      </MenuContent>
                    </Menu>
                    {/* On a phone: 4px under the category's words, inside its 44px row. */}
                    <span className={cn('text-muted', phone ? 'pointer-events-none -mt-[7px] mb-2 text-[13px] leading-[18px]' : 'text-[12px]')}>{t(SOURCE_LABEL[b.categorySource])}</span>
                  </div>
                </Field>

                <Field label={t('common.collections')} id="detail-f-collections" phone={phone}>
                  <div className="flex flex-col">
                    {b.collections.map((id) => {
                      const c = lib.collectionMap.get(id);
                      if (!c) return null;
                      return (
                        <div key={id} className={cn('flex items-center gap-2 text-fg', phone ? 'h-11 text-[15px]' : 'h-7 text-[13px]')}>
                          <CollectionGlyph collection={c} className="text-[16px] text-muted" />
                          <span className="min-w-0 flex-1 truncate">{c.name}</span>
                          <button
                            type="button"
                            onClick={() => void removePostsFromCollection([b], c)}
                            className={cn('grid shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg', phone ? 'size-11' : 'size-6')}
                            aria-label={t('detail.removeFrom', { name: c.name })}
                          >
                            <X className={glyph} />
                          </button>
                        </div>
                      );
                    })}
                    <Menu open={collectionsOpen} onOpenChange={setCollectionsOpen}>
                      <MenuTrigger asChild>
                        <button
                          type="button"
                          aria-keyshortcuts="M"
                          className={cn(pick, 'w-fit text-muted hover:text-fg')}
                        >
                          <Plus aria-hidden className={cn(glyph, 'shrink-0')} /> <span className="truncate">{t('menu.addToCollection')}</span>
                        </button>
                      </MenuTrigger>
                      <MenuContent ref={collectionsMenu} align="start" className="w-56">
                        <CollectionMenuItems ids={[b.id]} current={b.collections} />
                      </MenuContent>
                    </Menu>
                  </div>
                </Field>

                <Field label={t('common.tags')} id="detail-f-tags" phone={phone}>
                  <TagEditor key={b.id} b={b} phone={phone} gone={gone} inputRef={tagRef} onDone={() => headingRef.current?.focus()} />
                </Field>

                <Field label={t('common.note')} id="detail-f-note" htmlFor="detail-note" phone={phone} stacked={phone}>
                  <NoteEditor key={b.id} b={b} highlight={highlight} textareaRef={noteRef} />
                </Field>

                {savedTimeKnown(b) ? (
                  <Field label={t('library.filterSaved')} id="detail-f-saved" phone={phone}>
                    <p className={cn('text-fg', phone ? 'py-[11px] text-[15px] leading-[22px]' : 'py-1 text-[13px] leading-5')}>{savedText(b, t)}</p>
                  </Field>
                ) : null}
              </div>

              {related.author.length ? (
                <section className="mt-9" aria-labelledby="detail-more-from">
                  <h3 id="detail-more-from" className={LABEL}>
                    {t('detail.moreFrom', { handle: b.author.handle })}
                  </h3>
                  <div className="mt-1.5">
                    {related.author.map((x) => (
                      <MiniRow key={x.id} b={x} onOpen={openDetail} />
                    ))}
                  </div>
                </section>
              ) : null}
              {related.similar.length ? (
                <section className="mt-9" aria-labelledby="detail-related">
                  <h3 id="detail-related" className={LABEL}>
                    {t('detail.related')}
                  </h3>
                  <div className="mt-1.5">
                    {related.similar.map((x) => (
                      <MiniRow key={x.id} b={x} onOpen={openDetail} />
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        </div>

        {phone ? (
          <footer className="shrink-0 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
            <div className="grid h-14 grid-cols-6 place-items-center px-2">
              {star}
              {read}
              {archive}
              {more}
              {previous}
              {next}
            </div>
          </footer>
        ) : null}
      </>
    );
  };
  const nameOf = (b: Bookmark) => authorName(b.author);
  const titleCls = 'truncate text-section text-fg outline-none';

  if (docked && shown) {
    return (
      <ReadingPane labelledBy={TITLE_ID} data-detail onKeyDown={onPaneKeyDown}>
        {post(
          shown,
          <h2 id={TITLE_ID} ref={headingRef} tabIndex={-1} className={titleCls}>
            {nameOf(shown.b)}
          </h2>,
        )}
      </ReadingPane>
    );
  }

  return (
    // Radix keeps the closed panel until its exit animation ends: `shown` still has the post by then, the store does not.
    <D.Root open={!!b} onOpenChange={(o) => !o && openDetail(null)}>
      <D.Portal>
        <D.Overlay
          className={cn(
            'fixed inset-0 z-40 animate-fade-in data-[state=closed]:pointer-events-none! data-[state=closed]:animate-fade-out',
            // Tablets: the post is the page, on the desk. Otherwise the list stays visible under the panel.
            layout === 'page' ? 'bg-ground' : 'bg-black/30',
          )}
        />
        {shown ? (
          <D.Content
            asChild
            aria-describedby={undefined}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              takeFocus();
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              // The focus went back when the panel started to leave; this is for what was not there to take it yet.
              if (focusLost()) returnToCard();
            }}
            onEscapeKeyDown={(e) => {
              // Esc in a text field leaves the field first.
              const el = e.target as HTMLElement;
              if (el.closest?.('input, textarea, [contenteditable="true"]')) {
                e.preventDefault();
                headingRef.current?.focus();
              }
            }}
            onInteractOutside={(e) => {
              // Toasts (Undo) stay usable while the panel is open. The margin around a post that is the page is not a way out.
              if (layout === 'page' || (e.target as HTMLElement | null)?.closest?.('[data-sonner-toaster]')) e.preventDefault();
            }}
          >
            <div
              data-detail
              aria-modal="true"
              className={cn(
                'fixed z-50 flex flex-col bg-bg outline-none data-[state=closed]:pointer-events-none! data-[state=closed]:animate-push-out',
                layout === 'side'
                  ? 'inset-y-0 right-0 w-full max-w-[560px] animate-slide-in shadow-pop dark:border-l dark:border-line'
                  : 'inset-0 animate-push-in',
                layout === 'page' && 'md:inset-2 md:overflow-hidden md:rounded-xl md:ring-1 md:ring-line',
              )}
            >
              {/* The app's status region is hidden behind this modal; repeat it here so "Tag added" and "Note saved" are still spoken. */}
              <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                {liveMessage}
              </div>

              {post(
                shown,
                <D.Title asChild>
                  <h2 ref={headingRef} tabIndex={-1} className={titleCls}>
                    {nameOf(shown.b)}
                  </h2>
                </D.Title>,
              )}
            </div>
          </D.Content>
        ) : null}
      </D.Portal>
    </D.Root>
  );
}
