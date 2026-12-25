import { Dialog as D } from 'radix-ui';
import { Archive, ArchiveRestore, ChevronDown, ChevronUp, CircleCheck, CircleDot, Copy, Ellipsis, ExternalLink, Plus, Star, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { catName, useT, type MessageKey } from '@/i18n';
import { setRead } from '@/lib/actions';
import { editNote } from '@/lib/drafts';
import { archivePosts, readPosts, removePostsFromCollection, starPosts, tagPosts, untagPosts } from '@/lib/library-ops';
import { fmtCompact, fmtLongDate, fmtNumber } from '@/lib/format';
import { pageOf, postHidden, postPopped, postShown } from '@/lib/post-history';
import { fromAuthor } from '@/lib/query';
import type { Bookmark } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { announce, inOverlay, isTypingTarget, useUi } from '@/store/ui';
import { Avatar, Verified } from './Brand';
import { BookmarkMenu, CategoryMenuItems, CollectionMenuItems, copyText } from './BookmarkMenu';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { MediaGrid } from './Media';
import { PostDate } from './PostDate';
import { savedTimeKnown } from './home/saved-time';
import { TagCombobox } from './TagCombobox';
import { Metrics, RemovedFromXChip, popIcon } from './TweetCard';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from './TweetParts';
import { TranslateButton } from './TranslateButton';
import { TweetText, postLang } from './TweetText';
import { Menu, MenuContent, MenuTrigger, Tip, focusOrigin, returnFocus } from './ui/overlays';
import { Button, Textarea, cn } from './ui/primitives';
import { ReadingPane, useReadingPaneDocked } from './ui/reading-pane';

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

function TagEditor({ b, inputRef }: { b: Bookmark; inputRef: RefObject<HTMLInputElement | null> }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {b.tags.map((tag) => (
        <span key={tag} className="inline-flex h-7 items-center text-[13px] text-fg-2">
          #{tag}
          <button type="button" onClick={() => void untagPosts([b], tag)} className="ml-0.5 grid size-5 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" aria-label={t('detail.removeTag', { tag })}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <TagCombobox
        ref={inputRef}
        exclude={b.tags}
        label={t('detail.addTag')}
        placeholder={b.tags.length ? t('detail.addTag') : t('detail.addTags')}
        draftFor={b.id}
        onPick={(tag) => tagPosts([b], [tag])}
        onBackspaceEmpty={() => b.tags.length && void untagPosts([b], b.tags[b.tags.length - 1]!)}
      />
    </div>
  );
}

function NoteEditor({ b, textareaRef }: { b: Bookmark; textareaRef: RefObject<HTMLTextAreaElement | null> }) {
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
  return (
    <Textarea
      ref={textareaRef}
      id="detail-note"
      value={value}
      rows={3}
      placeholder={t('detail.notePlaceholder')}
      className="block min-h-[72px] border-transparent bg-tile text-[14px] leading-[22px] hover:bg-tile-hover focus:bg-panel max-sm:text-[16px]"
      onChange={(e) => note.change(e.target.value)}
      onBlur={() => void note.save()}
      // Letters typed here are words, never shortcuts. Escape goes on to the panel, which leaves the field.
      onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
    />
  );
}

function MiniRow({ b, onOpen }: { b: Bookmark; onOpen: (id: string) => void }) {
  const t = useT();
  return (
    <button type="button" onClick={() => onOpen(b.id)} className="-mx-3 flex w-[calc(100%+24px)] items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 hover:bg-tile focus-visible:-outline-offset-2">
      <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] text-muted">
          <span className="font-medium text-fg-2">{b.author.name}</span> · <PostDate b={b} />
        </div>
        <div lang={b.text ? postLang(b.lang) : undefined} dir="auto" className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-fg">{b.text || b.card?.title || t('common.mediaPost')}</div>
      </div>
    </button>
  );
}

/** One line of the properties list: a 96px label column, then the value. */
function Field({ label, children, id, htmlFor }: { label: string; children: ReactNode; id: string; htmlFor?: string }) {
  const cls = 'flex min-h-7 items-center self-start text-[13px] text-muted';
  return (
    <div role={htmlFor ? undefined : 'group'} aria-labelledby={htmlFor ? undefined : id} className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-4">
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
  const like = b.sources.includes('like');
  return t(like ? (b.sources.includes('bookmark') ? 'detail.savedOnBoth' : 'detail.savedOnLikes') : 'detail.savedOnBookmarks', { date: fmtLongDate(b.savedAt) });
}

/** Secondary header actions move into the More menu on very narrow screens (they are all in it). */
const SECONDARY = '@max-[400px]:hidden';

export function DetailPanel({ items, highlight, onSearch }: { items: Bookmark[]; highlight?: string[]; onSearch: (q: string) => void }) {
  const t = useT();
  const activeId = useUi((s) => s.activeId);
  const openDetail = useUi((s) => s.openDetail);
  const editor = useUi((s) => s.editor);
  const clearEditor = useUi((s) => s.clearEditor);
  const liveMessage = useUi((s) => s.liveMessage);
  const lib = useLibrary();
  const docked = useReadingPaneDocked();
  const b = activeId ? lib.byId.get(activeId) : undefined;
  const index = b ? items.findIndex((x) => x.id === b.id) : -1;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  /** The post on screen in this open session, and the last one shown (kept after close for focus return). */
  const session = useRef<string | null>(null);
  const lastShown = useRef<string | null>(null);
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const collectionsMenu = useRef<HTMLDivElement>(null);
  /** The collection menu was opened with `m`: put the keyboard on its first item, as a key press on the button would. */
  const focusCollections = useRef(false);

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

  // Mark as read after a moment on the post.
  useEffect(() => {
    if (!b || b.read) return;
    const timer = setTimeout(() => void setRead([b.id], true), 900);
    return () => clearTimeout(timer);
  }, [b?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Moving between posts (j / k / ↑ / ↓) starts the next one at the top and says where you are.
  useEffect(() => {
    if (!b) {
      session.current = null;
      return;
    }
    if (session.current && session.current !== b.id) {
      scrollRef.current?.scrollTo({ top: 0 });
      if (index >= 0) announce(t('detail.position', { n: index + 1, total: items.length, name: b.author.name || `@${b.author.handle}` }));
    }
    session.current = b.id;
    lastShown.current = b.id;
  }, [b?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // t / n / m from the library: jump straight to tags, the note or the collection menu.
  useEffect(() => {
    if (!b || !editor || editor.target !== 'detail') return;
    const raf = requestAnimationFrame(() => {
      if (editor.intent === 'tag') tagRef.current?.focus();
      else if (editor.intent === 'note') noteRef.current?.focus();
      else {
        focusCollections.current = true;
        setCollectionsOpen(true);
      }
      clearEditor();
    });
    return () => cancelAnimationFrame(raf);
  }, [editor, b?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A menu opened from code focuses its container, where Enter and Space do nothing: move to the first item.
  useEffect(() => {
    if (!collectionsOpen || !focusCollections.current) return;
    focusCollections.current = false;
    let raf = 0;
    let tries = 20;
    const run = () => {
      const item = collectionsMenu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])');
      if (item) item.focus();
      else if (tries-- > 0) raf = requestAnimationFrame(run);
    };
    raf = requestAnimationFrame(run);
    return () => cancelAnimationFrame(raf);
  }, [collectionsOpen]);

  const related = useMemo(() => {
    if (!b) return { author: [], similar: [] };
    const author = lib.bookmarks.filter((x) => x.id !== b.id && x.author.handle === b.author.handle).sort((x, y) => y.savedAt - x.savedAt).slice(0, 3);
    const seen = new Set([b.id, ...author.map((a) => a.id)]);
    const similar = lib.bookmarks
      .filter((x) => !seen.has(x.id) && !x.archived && x.category === b.category)
      .map((x) => ({ x, s: x.tags.filter((tag) => b.tags.includes(tag)).length * 3 + x.savedAt / 1e13 }))
      .sort((p, q) => q.s - p.s)
      .slice(0, 4)
      .map((p) => p.x);
    return { author, similar };
  }, [b, lib.bookmarks]);

  const go = (d: number) => {
    const next = items[index + d];
    if (next) {
      openDetail(next.id);
      useUi.getState().setFocus(next.id);
    }
  };

  /** On close, focus the card of the post you were last looking at, else whatever opened the panel. */
  const returnToCard = () => {
    const id = lastShown.current ?? useUi.getState().focusId;
    const card = id ? document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`) : null;
    if (card) {
      useUi.getState().setFocus(id);
      card.focus();
    } else returnFocus(origin.current);
  };

  // Docked, nothing traps or restores focus for us: the author's name takes it when a post opens …
  const isOpen = !!b;
  const wasDocked = useRef(false);
  useEffect(() => {
    if (isOpen && docked) {
      if (!wasDocked.current) {
        const from = focusOrigin();
        if (!from?.closest('[data-detail]')) origin.current = from;
        headingRef.current?.focus({ preventScroll: true });
      }
      wasDocked.current = true;
    } else if (!isOpen && wasDocked.current) {
      wasDocked.current = false;
      // … and the post's tile gets it back, unless the reader already put it somewhere else.
      if (!document.activeElement || document.activeElement === document.body) returnToCard();
    } else wasDocked.current = false;
  }, [isOpen, docked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes the docked pane from anywhere on the page, except from a field, a menu or a dialog.
  useEffect(() => {
    if (!isOpen || !docked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || isTypingTarget(e.target) || inOverlay(e.target)) return;
      openDetail(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, docked, openDetail]);

  /** Escape in a field of the pane leaves the field first (a combobox closes its list itself). */
  const onPaneKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || !e.currentTarget.contains(e.target as Node) || !isTypingTarget(e.target)) return;
    e.stopPropagation();
    if ((e.target as HTMLElement).getAttribute('aria-expanded') !== 'true') headingRef.current?.focus();
  };

  const category = b ? lib.categoryMap.get(b.category) : undefined;
  const name = b ? b.author.name || `@${b.author.handle}` : '';

  if (docked && !b) return null;

  /** The post itself: the same in the docked pane and in the panel. `title` is the author's name, which holds focus when a post opens (and through j / k) so it is read out. It is a position, not a control: no ring. */
  const post = (b: Bookmark, title: ReactNode) => (
    <>
      <header className="@container flex h-page-bar shrink-0 items-center gap-0.5 px-4">
        <Tip label={t('common.previous')} shortcut="K">
          <Button size="icon-sm" variant="ghost" disabled={index <= 0} onClick={() => go(-1)} aria-label={t('common.previous')} aria-keyshortcuts="K">
            <ChevronUp />
          </Button>
        </Tip>
        <Tip label={t('common.next')} shortcut="J">
          <Button size="icon-sm" variant="ghost" disabled={index < 0 || index >= items.length - 1} onClick={() => go(1)} aria-label={t('common.next')} aria-keyshortcuts="J">
            <ChevronDown />
          </Button>
        </Tip>
        {index >= 0 ? (
          <span className="ml-1.5 text-[12px] whitespace-nowrap text-muted tabular-nums @max-[340px]:sr-only">
            {fmtNumber(index + 1)} / {fmtNumber(items.length)}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-0.5">
          <Tip label={b.starred ? t('common.unstar') : t('common.star')} shortcut="S">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-pressed={!!b.starred}
              aria-keyshortcuts="S"
              onClick={(e) => {
                if (!b.starred) popIcon(e.currentTarget.querySelector('svg'));
                void starPosts([b], !b.starred);
              }}
              aria-label={t('common.star')}
              className="forced-colors:aria-pressed:outline-1 forced-colors:aria-pressed:outline-solid"
            >
              <Star className={cn(b.starred && 'fill-amber-400 text-amber-400')} />
            </Button>
          </Tip>
          <Tip label={b.read ? t('common.markUnread') : t('common.markRead')} shortcut="R">
            <Button size="icon-sm" variant="ghost" className={SECONDARY} onClick={() => void readPosts([b], !b.read)} aria-label={b.read ? t('common.markUnread') : t('common.markRead')} aria-keyshortcuts="R">
              {b.read ? <CircleDot /> : <CircleCheck />}
            </Button>
          </Tip>
          <Tip label={b.archived ? t('common.unarchive') : t('common.archive')} shortcut="E">
            <Button size="icon-sm" variant="ghost" className={SECONDARY} onClick={() => void archivePosts([b], !b.archived)} aria-label={b.archived ? t('common.unarchive') : t('common.archive')} aria-keyshortcuts="E">
              {b.archived ? <ArchiveRestore /> : <Archive />}
            </Button>
          </Tip>
          <Tip label={t('common.copyLink')}>
            <Button size="icon-sm" variant="ghost" className={SECONDARY} onClick={() => void copyText(b.url, t('common.linkCopied'))} aria-label={t('common.copyLink')}>
              <Copy />
            </Button>
          </Tip>
          <BookmarkMenu b={b} tip={t('common.more')}>
            <Button size="icon-sm" variant="ghost" aria-label={t('common.more')}>
              <Ellipsis />
            </Button>
          </BookmarkMenu>
          <Tip label={t('common.openOnX')} shortcut="O">
            <Button size="icon-sm" variant="ghost" aria-label={t('common.openOnX')} aria-keyshortcuts="O" onClick={() => window.open(b.url, '_blank', 'noopener')}>
              <ExternalLink />
            </Button>
          </Tip>
          <Tip label={t('common.close')} shortcut="Esc">
            <Button size="icon-sm" variant="ghost" className="ml-1" aria-label={t('common.close')} aria-keyshortcuts="Escape" onClick={() => openDetail(null)}>
              <X />
            </Button>
          </Tip>
        </div>
      </header>

      <div ref={scrollRef} className="scroll-area min-h-0 flex-1">
        <div className="px-6 pt-3 pb-12 max-sm:px-5">
          <div className="flex items-center gap-3">
            <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={36} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                {title}
                {b.author.verified ? <Verified /> : null}
              </div>
              <div className="text-[13px] text-muted">
                <button type="button" className="hover:text-fg hover:underline" onClick={() => onSearch(fromAuthor(b.author.handle))}>
                  @{b.author.handle}
                </button>
                {b.author.followers ? ` · ${t('detail.followers', { count: fmtCompact(b.author.followers) })}` : ''}
              </div>
            </div>
          </div>

          {b.summary ? <div className="mt-4 rounded-xl bg-tile px-4 py-3 text-body text-fg-2">{b.summary}</div> : null}

          {b.text ? <TweetText text={b.text} lang={b.lang} highlight={highlight} onHashtag={onSearch} onMention={(h) => onSearch(fromAuthor(h))} className="mt-4 text-read text-fg" /> : null}
          {b.text ? <TranslateButton key={b.id} text={b.text} postId={b.id} className="mt-3" /> : null}
          {b.article ? (
            <div className="mt-5">
              <ArticleCard article={b.article} url={b.url} />
            </div>
          ) : null}
          {b.media.length ? <MediaGrid media={b.media} className="mt-5" /> : null}
          {b.poll ? (
            <div className="mt-5">
              <PollView poll={b.poll} />
            </div>
          ) : null}
          {b.card ? <LinkPreview card={b.card} className="mt-5" /> : null}
          {b.quoted ? <QuotedPost q={b.quoted} highlight={highlight} className="mt-5" /> : null}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px] text-muted">
            <time dateTime={new Date(b.createdAt).toISOString()}>{fmtLongDate(b.createdAt)}</time>
            <Metrics b={b} />
          </div>
          {b.partial ? <p className="mt-3 text-[13px] text-muted">{t('detail.partial')}</p> : null}
          {b.removedFromX ? (
            <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <RemovedFromXChip b={b} />
              {t('card.removedFromXHint')}
            </p>
          ) : null}

          <div className="mt-8 space-y-3">
            <Field label={t('common.category')} id="detail-f-category">
              <div className="flex flex-wrap items-center gap-2">
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={`${t('common.category')}: ${category ? catName(category) : b.category}`}
                      className="-ml-2 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-fg transition-colors duration-150 hover:bg-hover"
                    >
                      {category ? <CategoryGlyph category={category} className="size-3.5 text-muted" /> : null}
                      <span className="max-w-[180px] truncate">{category ? catName(category) : b.category}</span>
                      <ChevronDown aria-hidden className="size-3.5 text-muted" />
                    </button>
                  </MenuTrigger>
                  <MenuContent align="start" className="w-56">
                    <CategoryMenuItems ids={[b.id]} current={b.category} />
                  </MenuContent>
                </Menu>
                <span className="text-[12px] text-muted">{t(SOURCE_LABEL[b.categorySource])}</span>
              </div>
            </Field>

            <Field label={t('common.collections')} id="detail-f-collections">
              <div className="flex flex-col">
                {b.collections.map((id) => {
                  const c = lib.collectionMap.get(id);
                  if (!c) return null;
                  return (
                    <div key={id} className="flex h-7 items-center gap-2 text-[13px] text-fg">
                      <CollectionGlyph collection={c} className="text-[16px] text-muted" />
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      <button
                        type="button"
                        onClick={() => void removePostsFromCollection([b], c)}
                        className="grid size-6 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg"
                        aria-label={t('detail.removeFrom', { name: c.name })}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  );
                })}
                <Menu open={collectionsOpen} onOpenChange={setCollectionsOpen}>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      aria-keyshortcuts="M"
                      className="-ml-2 inline-flex h-7 w-fit items-center gap-1.5 rounded-md px-2 text-[13px] text-muted transition-colors duration-150 hover:bg-hover hover:text-fg"
                    >
                      <Plus aria-hidden className="size-3.5" /> {t('menu.addToCollection')}
                    </button>
                  </MenuTrigger>
                  <MenuContent ref={collectionsMenu} align="start" className="w-56">
                    <CollectionMenuItems ids={[b.id]} current={b.collections} />
                  </MenuContent>
                </Menu>
              </div>
            </Field>

            <Field label={t('common.tags')} id="detail-f-tags">
              <TagEditor key={b.id} b={b} inputRef={tagRef} />
            </Field>

            <Field label={t('common.note')} id="detail-f-note" htmlFor="detail-note">
              <NoteEditor key={b.id} b={b} textareaRef={noteRef} />
            </Field>

            {savedTimeKnown(b) ? (
              <Field label={t('library.filterSaved')} id="detail-f-saved">
                <p className="py-1 text-[13px] leading-5 text-fg">{savedText(b, t)}</p>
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
    </>
  );
  const titleCls = 'truncate text-section text-fg outline-none';

  if (docked && b) {
    return (
      <ReadingPane labelledBy={TITLE_ID} data-detail onKeyDown={onPaneKeyDown}>
        {post(
          b,
          <h2 id={TITLE_ID} ref={headingRef} tabIndex={-1} className={titleCls}>
            {name}
          </h2>,
        )}
      </ReadingPane>
    );
  }

  return (
    <D.Root open={!!b} onOpenChange={(o) => !o && openDetail(null)}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 animate-fade-in bg-black/30" />
        {b ? (
          <D.Content
            asChild
            aria-describedby={undefined}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              origin.current = focusOrigin();
              headingRef.current?.focus();
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              returnToCard();
            }}
            onEscapeKeyDown={(e) => {
              // Esc in a text field leaves the field first (a combobox closes its list itself).
              const el = e.target as HTMLElement;
              if (el.closest?.('input, textarea, [contenteditable="true"]')) {
                e.preventDefault();
                if (el.getAttribute('aria-expanded') !== 'true') headingRef.current?.focus();
              }
            }}
            onInteractOutside={(e) => {
              // Toasts (Undo) stay usable while the panel is open.
              if ((e.target as HTMLElement | null)?.closest?.('[data-sonner-toaster]')) e.preventDefault();
            }}
          >
            <div data-detail aria-modal="true" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[560px] animate-slide-in flex-col bg-bg shadow-pop dark:border-l dark:border-line outline-none">
              {/* The app's status region is hidden behind this modal; repeat it here so "Tag added" and "Note saved" are still spoken. */}
              <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                {liveMessage}
              </div>

              {post(
                b,
                <D.Title asChild>
                  <h2 ref={headingRef} tabIndex={-1} className={titleCls}>
                    {name}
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
