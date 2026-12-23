import { Dialog as D } from 'radix-ui';
import { Archive, ArchiveRestore, ChevronDown, ChevronUp, CircleCheck, CircleDot, Copy, Ellipsis, ExternalLink, Plus, Star, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { catName, useT, type MessageKey } from '@/i18n';
import { setNote, setRead } from '@/lib/actions';
import { archivePosts, readPosts, removePostsFromCollection, starPosts, tagPosts, untagPosts } from '@/lib/library-ops';
import { fmtCompact, fmtLongDate, fmtNumber, fmtShortDate } from '@/lib/format';
import { fromAuthor } from '@/lib/query';
import type { Bookmark } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { announce, useUi } from '@/store/ui';
import { Avatar, Verified } from './Brand';
import { BookmarkMenu, CategoryMenuItems, CollectionMenuItems, copyText } from './BookmarkMenu';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { MediaGrid } from './Media';
import { TagCombobox } from './TagCombobox';
import { Metrics, RemovedFromXChip, popIcon } from './TweetCard';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from './TweetParts';
import { TranslateButton } from './TranslateButton';
import { TweetText } from './TweetText';
import { Menu, MenuContent, MenuTrigger, Tip, focusOrigin, returnFocus } from './ui/overlays';
import { Button, Textarea, cn } from './ui/primitives';

const SOURCE_LABEL: Record<Bookmark['categorySource'], MessageKey> = {
  rule: 'detail.source.rule',
  author: 'detail.source.author',
  ai: 'detail.source.ai',
  user: 'detail.source.user',
};

const LABEL = 'mb-2 text-[12px] font-medium text-muted';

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
        onPick={(tag) => void tagPosts([b], [tag])}
        onBackspaceEmpty={() => b.tags.length && void untagPosts([b], b.tags[b.tags.length - 1]!)}
      />
    </div>
  );
}

function NoteEditor({ b, textareaRef }: { b: Bookmark; textareaRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useT();
  const [value, setValue] = useState(b.note);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<{ id: string; note: string } | null>(null);
  const save = () => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p) void setNote(p.id, p.note).then(() => announce(t('ops.noteSaved'), 900));
  };
  useEffect(() => setValue(b.note), [b.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing the panel (or moving to the next post) mid-typing still saves the note.
  useEffect(() => () => save(), [b.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Textarea
      ref={textareaRef}
      id="detail-note"
      value={value}
      rows={3}
      placeholder={t('detail.notePlaceholder')}
      className="min-h-[88px] text-[14px]"
      onChange={(e) => {
        const v = e.target.value;
        setValue(v);
        pending.current = { id: b.id, note: v };
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(save, 400);
      }}
      onBlur={save}
      onKeyDown={(e) => e.stopPropagation()}
    />
  );
}

function MiniRow({ b, onOpen }: { b: Bookmark; onOpen: (id: string) => void }) {
  const t = useT();
  return (
    <button type="button" onClick={() => onOpen(b.id)} className="group flex w-full items-start gap-3 py-3 text-left">
      <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={28} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] text-muted">
          <span className="font-medium text-fg-2">{b.author.name}</span> · {fmtShortDate(b.createdAt)}
        </div>
        <div className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-fg-2 group-hover:text-fg">{b.text || b.card?.title || t('common.mediaPost')}</div>
      </div>
    </button>
  );
}

function Field({ label, children, id }: { label: string; children: ReactNode; id?: string }) {
  return (
    <div role="group" aria-labelledby={id}>
      <div id={id} className={LABEL}>
        {label}
      </div>
      {children}
    </div>
  );
}

/** Secondary header actions move into the More menu on very narrow screens (they are all in it). */
const SECONDARY = 'max-[400px]:hidden';

export function DetailPanel({ items, highlight, onSearch }: { items: Bookmark[]; highlight?: string[]; onSearch: (q: string) => void }) {
  const t = useT();
  const activeId = useUi((s) => s.activeId);
  const openDetail = useUi((s) => s.openDetail);
  const editor = useUi((s) => s.editor);
  const clearEditor = useUi((s) => s.clearEditor);
  const liveMessage = useUi((s) => s.liveMessage);
  const lib = useLibrary();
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

  const category = b ? lib.categoryMap.get(b.category) : undefined;
  const name = b ? b.author.name || `@${b.author.handle}` : '';

  return (
    <D.Root open={!!b} onOpenChange={(o) => !o && openDetail(null)}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 animate-fade-in bg-black/25 lg:bg-black/10" />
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
            <div data-detail aria-modal="true" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[540px] animate-slide-in flex-col border-l border-line bg-panel shadow-pop outline-none">
              <header className="flex h-14 shrink-0 items-center gap-1 border-b border-line px-3">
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
                  <span className="ml-1 hidden text-[12px] text-muted tabular-nums sm:inline">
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
                    <Button size="sm" variant="outline" className="ml-2 max-sm:w-9 max-sm:px-0" aria-label={t('common.openOnX')} aria-keyshortcuts="O" onClick={() => window.open(b.url, '_blank', 'noopener')}>
                      <ExternalLink /> <span className="hidden sm:inline">{t('common.openOnX')}</span>
                    </Button>
                  </Tip>
                  <Tip label={t('common.close')} shortcut="Esc">
                    <D.Close asChild>
                      <Button size="icon-sm" variant="ghost" className="ml-1" aria-label={t('common.close')}>
                        <X />
                      </Button>
                    </D.Close>
                  </Tip>
                </div>
              </header>

              {/* The app's status region is hidden behind this modal; repeat it here so "Tag added" and "Note saved" are still spoken. */}
              <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                {liveMessage}
              </div>

              <div ref={scrollRef} className="scroll-area flex-1">
                <div className="px-6 pt-6 pb-10">
                  <div className="flex items-center gap-3">
                    <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={44} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <D.Title asChild>
                          {/* Holds focus when the panel opens (and through j / k) so the author is read out. It is a position, not a control: no ring. */}
                          <h2 ref={headingRef} tabIndex={-1} className="truncate text-[14px] font-semibold outline-none">
                            {name}
                          </h2>
                        </D.Title>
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

                  {b.summary ? <div className="mt-5 rounded-xl bg-panel-2 px-3.5 py-3 text-[14px] leading-relaxed text-fg-2">{b.summary}</div> : null}

                  {b.text ? <TweetText text={b.text} lang={b.lang} highlight={highlight} onHashtag={onSearch} onMention={(h) => onSearch(fromAuthor(h))} className="mt-5 text-[16px] leading-[1.6]" /> : null}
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

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4 text-[12px] text-muted">
                    <time dateTime={new Date(b.createdAt).toISOString()}>{fmtLongDate(b.createdAt)}</time>
                    <Metrics b={b} />
                  </div>
                  {b.partial ? <p className="mt-3 rounded-lg bg-panel-2 px-3 py-2 text-[12px] text-muted">{t('detail.partial')}</p> : null}
                  {b.removedFromX ? (
                    <p className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                      <RemovedFromXChip b={b} />
                      {t('card.removedFromXHint')}
                    </p>
                  ) : null}

                  <div className="mt-6 space-y-6">
                    <Field label={t('common.category')} id="detail-f-category">
                      <div className="flex flex-wrap items-center gap-2">
                        <Menu>
                          <MenuTrigger asChild>
                            <button
                              type="button"
                              aria-label={`${t('common.category')}: ${category ? catName(category) : b.category}`}
                              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-panel-2 px-2.5 text-[12px] text-fg-2 outline-none transition-colors hover:bg-panel-3 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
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
                            <div key={id} className="flex h-9 items-center gap-2 border-b border-line text-[13px] text-fg-2">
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
                              className="mt-1 inline-flex h-7 w-fit items-center gap-1 rounded-md text-[13px] font-medium text-accent outline-none underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-accent"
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
                      <TagEditor b={b} inputRef={tagRef} />
                    </Field>

                    <div>
                      <label htmlFor="detail-note" className={cn(LABEL, 'block')}>
                        {t('common.note')}
                      </label>
                      <NoteEditor key={b.id} b={b} textareaRef={noteRef} />
                    </div>

                    <p className="text-[12px] leading-relaxed text-muted">
                      {t(b.sources.includes('like') ? (b.sources.includes('bookmark') ? 'detail.savedFromBoth' : 'detail.savedFromLikes') : 'detail.savedFromBookmarks', { date: fmtLongDate(b.savedAt) })}
                    </p>
                  </div>

                  {related.author.length ? (
                    <section className="mt-8" aria-labelledby="detail-more-from">
                      <h3 id="detail-more-from" className={LABEL}>
                        {t('detail.moreFrom', { handle: b.author.handle })}
                      </h3>
                      <div className="divide-y divide-line border-t border-line">
                        {related.author.map((x) => (
                          <MiniRow key={x.id} b={x} onOpen={openDetail} />
                        ))}
                      </div>
                    </section>
                  ) : null}
                  {related.similar.length ? (
                    <section className="mt-8" aria-labelledby="detail-related">
                      <h3 id="detail-related" className={LABEL}>
                        {t('detail.related')}
                      </h3>
                      <div className="divide-y divide-line border-t border-line">
                        {related.similar.map((x) => (
                          <MiniRow key={x.id} b={x} onOpen={openDetail} />
                        ))}
                      </div>
                    </section>
                  ) : null}
                </div>
              </div>
            </div>
          </D.Content>
        ) : null}
      </D.Portal>
    </D.Root>
  );
}
