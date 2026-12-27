import { Toolbar } from 'radix-ui';
import { Archive, ArchiveRestore, Bot, ChevronDown, CircleCheck, CircleDot, Download, Ellipsis, FolderPlus, Layers, FolderMinus, Star, Tag, Trash, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentPropsWithRef, type ReactNode } from 'react';
import { useT } from '@/i18n';
import { HAS_AI } from '@/lib/build';
import { asShown } from '@/lib/copy-list';
import type { ExportContext } from '@/lib/export';
import { draftTag } from '@/lib/drafts';
import { archivePosts, readPosts, removeSelected, removePostsFromCollection, starPosts, tagPosts, untagPosts } from '@/lib/library-ops';
import { dropBottomBar, setBottomBar } from '@/lib/scroll-room';
import { askToSort } from '@/lib/send-to-ai';
import type { Bookmark } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { useRoute } from '@/hooks/route';
import { useLongPressSelect } from '@/hooks/use-long-press';
import { useUi } from '@/store/ui';
import { CategoryMenuItems, CollectionMenuItems, countBy } from './BookmarkMenu';
import { ExportItems } from './ExportItems';
import { SendToAiDialog } from './SendToAiDialog';
import { TagCombobox } from './TagCombobox';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Popover, PopoverAnchor, PopoverContent, PopoverTrigger, Tip } from './ui/overlays';
import { Button, cn } from './ui/primitives';

/** A toolbar button: one Tab stop for the whole bar, ←/→ move between actions. */
function Item(props: ComponentPropsWithRef<typeof Toolbar.Button>) {
  // Forwards ref and props: Tip and menu triggers wrap it with asChild.
  return <Toolbar.Button asChild {...props} />;
}

/** The floating bar's `bottom-5` in pixels, and the space between the bar and a toast above it. */
const BAR_BOTTOM = 20;
const TOAST_GAP = 12;

const PHONE = '(max-width: 639px)';
const subscribePhone = (cb: () => void) => {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

/** An action on the ink bar. While its menu is open, or it is pressed, its words are fg: muted text is too faint on that fill. */
const FLOAT = 'active:text-fg data-[state=open]:bg-active data-[state=open]:text-fg';
const ICON = `${FLOAT} rounded-lg`;
/** Rows a finger can hit, as in the post's own menu. */
const ROW = 'pointer-coarse:h-11';

/** An action of the phone's bar: one of five columns, 56px tall, a 20px icon over its name. The name on it is its accessible name. */
function Slot({ icon, label, ...props }: { icon: ReactNode; label: string } & ComponentPropsWithRef<'button'>) {
  return (
    <Item>
      <button
        type="button"
        {...props}
        className="flex h-14 w-full min-w-0 flex-col items-center justify-center gap-[3px] rounded-lg px-0.5 text-fg-2 select-none focus-visible:-outline-offset-2 active:bg-active data-[state=open]:bg-active data-[state=open]:text-fg [&_svg]:size-5"
      >
        {icon}
        <span className="max-w-full truncate text-[11px] leading-[14px]">{label}</span>
      </button>
    </Item>
  );
}

const NO_TAGS: string[] = [];

/** Whose half-typed tag the bar's field holds: closing it by accident does not lose the word, ending the selection does. */
const DRAFT = 'selection';

interface BarProps {
  /** The posts the list shows. */
  items: Bookmark[];
  /** Lists the selected posts alone. */
  onShowSelected: () => void;
  aiAvailable: boolean;
  exportContext?: ExportContext;
}

/** `onAi` is called once the person has seen how many posts go where, and said yes. */
export function BulkBar({ onAi, ...bar }: BarProps & { onAi: (ids: string[], force: boolean) => void }) {
  return (
    <>
      <Bar {...bar} />
      {HAS_AI ? <SendToAiDialog onSend={onAi} /> : null}
    </>
  );
}

/**
 * Actions for the selected posts. Rendered before the results in the DOM (so it is a few Tabs
 * away, not hundreds) while it stays pinned to the bottom of the screen: a floating ink bar, and on a
 * phone a docked paper one in the tab bar's place.
 */
function Bar({ items, onShowSelected, aiAvailable, exportContext }: BarProps) {
  const t = useT();
  const { byId, collectionMap } = useLibrary();
  const { scope } = useRoute();
  /** The collection whose page this is. */
  const here = scope.kind === 'collection' ? collectionMap.get(scope.value ?? '') : undefined;
  const selection = useUi((s) => s.selection);
  const setSelection = useUi((s) => s.setSelection);
  const clear = useUi((s) => s.clearSelection);
  const editor = useUi((s) => s.editor);
  const clearEditor = useUi((s) => s.clearEditor);
  const [tagOpen, setTagOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  /** "Add tag" was chosen in More: its field opens once the menu is gone and has given the focus back. */
  const tagNext = useRef(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  useLongPressSelect();
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches);
  const ids = useMemo(() => [...selection], [selection]);
  const n = ids.length;
  /** Selected before the search or a filter changed: they stay selected, and the bar says so. */
  const unseen = useMemo(() => {
    if (!ids.length) return ids;
    const listed = new Set(items.map((b) => b.id));
    return ids.filter((id) => !listed.has(id));
  }, [ids, items]);
  const selected = useMemo(() => ids.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b), [ids, byId]);
  const allStarred = selected.length > 0 && selected.every((b) => b.starred);
  const allRead = selected.length > 0 && selected.every((b) => b.read);
  const allArchived = selected.length > 0 && selected.every((b) => b.archived);
  const tagCounts = useMemo(() => countBy(tagOpen ? selected : [], (b) => b.tags), [tagOpen, selected]);

  // t / m / c with a selection open the tag field, the collection menu or the category menu here.
  useEffect(() => {
    if (!n || !editor || editor.target !== 'bulk') return;
    if (editor.intent === 'tag') setTagOpen(true);
    if (editor.intent === 'collection') setCollectionOpen(true);
    if (editor.intent === 'category') setCategoryOpen(true);
    clearEditor();
  }, [editor, n, clearEditor]);

  useEffect(() => {
    if (!n) draftTag(DRAFT, '');
  }, [n]);

  // Centred on the page, not the window: clear of the sidebar and of a post open beside the list.
  const open = n > 0;
  const [page, setPage] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    if (!open || phone || !main) return;
    const measure = () => {
      const { left, width } = main.getBoundingClientRect();
      setPage((p) => (p?.left === left && p.width === width ? p : { left, width }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(main);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [open, phone]);

  // Toasts sit in the same corner: they move up by the bar's height (it wraps on narrow windows), so no button is covered.
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The docked bar's outer box has the hairline and the safe area; the floating one stands clear of the edge.
    const el = phone ? bar.current?.parentElement : bar.current;
    if (!open || !el) return;
    const by = {};
    // Docked, it is taller than the tab bar it replaces: a post that takes focus still scrolls clear of it. (The list's own end padding clears it at the last post.)
    const lift = () => setBottomBar(by, el.offsetHeight + (phone ? 0 : BAR_BOTTOM) + TOAST_GAP, phone ? el.offsetHeight : undefined);
    lift();
    const ro = new ResizeObserver(lift);
    ro.observe(el);
    return () => {
      ro.disconnect();
      dropBottomBar(by);
    };
  }, [open, phone]);

  if (!n) return null;

  const named = cn(FLOAT, '@max-[739px]:w-9 @max-[739px]:px-0');
  const nameCls = '@max-[739px]:hidden';

  // Said by the page (`announce` in LibraryView): a status region here would say it twice.
  const count = (
    <span data-bulk-count className={cn('font-medium text-fg tabular-nums', phone ? 'col-span-2 min-w-0 pl-3 text-[15px] leading-5 [&:lang(ml,ta)]:text-[13px]' : 'px-2 text-[13px] whitespace-nowrap')}>
      {t('bulk.selected', { count: n })}
    </span>
  );
  const elsewhere = unseen.length ? (
    <Menu>
      <MenuTrigger asChild>
        <Item>
          <Button size="sm" variant="ghost" data-bulk-unseen className={phone ? 'h-11 w-full justify-start px-3 text-[13px] whitespace-nowrap' : cn(FLOAT, '-ml-1 px-1.5')}>
            {t('bulk.unseen', { count: unseen.length })}
            <ChevronDown aria-hidden className="size-3.5" />
          </Button>
        </Item>
      </MenuTrigger>
      <MenuContent side="top" align="start" className="w-max max-w-72">
        <MenuItem className={ROW} onSelect={onShowSelected}>
          {t('bulk.showSelected')}
        </MenuItem>
        <MenuItem
          className={ROW}
          onSelect={() => {
            const gone = new Set(unseen);
            setSelection(ids.filter((id) => !gone.has(id)));
          }}
        >
          {t('bulk.dropUnseen', { count: unseen.length })}
        </MenuItem>
        {/* On a phone this button is where "Select all" was. */}
        {phone && n - unseen.length < items.length ? (
          <MenuItem className={ROW} onSelect={() => setSelection([...ids, ...items.map((b) => b.id)])}>
            {t('bulk.selectAll', { count: items.length })}
          </MenuItem>
        ) : null}
      </MenuContent>
    </Menu>
  ) : null;
  const selectAll =
    n - unseen.length < items.length ? (
      <Item>
        <Button size="sm" variant="ghost" className={phone ? 'h-auto min-h-11 w-full justify-end px-3 text-right text-[15px] leading-5 whitespace-normal [&:lang(ml)]:px-1 [&:lang(ml)]:text-[13px]' : FLOAT} onClick={() => setSelection([...ids, ...items.map((b) => b.id)])} aria-keyshortcuts="Control+A">
          {t('bulk.selectAll', { count: items.length })}
        </Button>
      </Item>
    ) : null;
  const close = (
    <Tip label={t('bulk.clear')} shortcut="Esc">
      <Item>
        <Button size="icon-sm" variant="ghost" className={phone ? 'h-11 w-full rounded-lg px-0 max-sm:h-11 max-sm:w-full [&_svg]:size-5' : ICON} onClick={clear} aria-label={t('bulk.clear')} aria-keyshortcuts="Escape">
          <X />
        </Button>
      </Item>
    </Tip>
  );

  // In the order of the list, not of the clicks.
  const exports = <ExportItems posts={asShown(selected, items)} context={exportContext} />;
  const collectionItems = (
    <>
      {here ? (
        <>
          <MenuItem
            className={ROW}
            onSelect={() => {
              // They leave this page, as with Archive.
              void removePostsFromCollection(selected, here);
              clear();
            }}
          >
            <FolderMinus /> <span className="truncate">{t('detail.removeFrom', { name: here.name })}</span>
          </MenuItem>
          <MenuSeparator />
        </>
      ) : null}
      <CollectionMenuItems ids={ids} current={selected.length === 1 ? selected[0]!.collections : undefined} here={here?.id} />
    </>
  );
  const tagField = (
    <TagCombobox
      autoFocus
      draftFor={DRAFT}
      onDone={() => setTagOpen(false)}
      side="top"
      touch={phone}
      exclude={NO_TAGS}
      among={{ counts: tagCounts, total: selected.length, onRemove: (tag) => void untagPosts(selected, tag) }}
      label={t('bulk.addTag')}
      placeholder={t('bulk.tagPlaceholder')}
      inputClassName="w-full"
      className="w-full"
      onPick={(tag) => void tagPosts(selected, [tag])}
    />
  );

  // On a phone it is docked where the tab bar was: paper, two rows, five actions with their names, the rest under More.
  if (phone) {
    return (
      <div className="fixed inset-x-0 bottom-0 z-[33] animate-sheet-in border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
        <Toolbar.Root ref={bar} data-bulk aria-label={t('bulk.toolbar')} loop className="grid grid-cols-5 items-center px-1">
          {count}
          <div className="col-span-2 min-w-0">{elsewhere ?? selectAll}</div>
          {close}
          <Slot icon={<Star className={allStarred ? 'fill-star text-star' : ''} />} label={t('bulk.slotStar')} aria-pressed={allStarred} onClick={() => void starPosts(selected, !allStarred)} />
          <Slot
            icon={allArchived ? <ArchiveRestore /> : <Archive />}
            label={t(allArchived ? 'bulk.slotUnarchive' : 'bulk.slotArchive')}
            onClick={() => {
              void archivePosts(selected, !allArchived);
              clear();
            }}
          />
          <Menu open={categoryOpen} onOpenChange={setCategoryOpen}>
            <MenuTrigger asChild>
              <Slot icon={<Layers />} label={t('common.category')} />
            </MenuTrigger>
            <MenuContent side="top" align="center" className="w-56">
              <CategoryMenuItems ids={ids} current={selected.length === 1 ? selected[0]!.category : undefined} />
            </MenuContent>
          </Menu>
          <Menu open={collectionOpen} onOpenChange={setCollectionOpen}>
            <MenuTrigger asChild>
              <Slot icon={<FolderPlus />} label={t('common.collection')} />
            </MenuTrigger>
            <MenuContent side="top" align="center" className="w-56">
              {collectionItems}
            </MenuContent>
          </Menu>
          {/* Not a sheet: one field, with its list above it, over the keyboard. */}
          <Popover open={tagOpen} onOpenChange={setTagOpen} sheet={false}>
            <PopoverAnchor asChild>
              <div className="min-w-0">
                <Menu>
                  <MenuTrigger asChild>
                    <Slot ref={moreButton} icon={<Ellipsis />} label={t('common.more')} />
                  </MenuTrigger>
                  <MenuContent
                    side="top"
                    align="end"
                    className="w-max max-w-72 min-w-56"
                    onCloseAutoFocus={(e) => {
                      if (!tagNext.current) return;
                      // Focus going back to the button would close the field again.
                      tagNext.current = false;
                      e.preventDefault();
                      setTagOpen(true);
                    }}
                  >
                    <MenuItem className={ROW} onSelect={() => void readPosts(selected, !allRead)}>
                      {allRead ? <CircleDot /> : <CircleCheck />} {t(allRead ? 'menu.markAsUnread' : 'menu.markAsRead')}
                    </MenuItem>
                    <MenuItem className={ROW} onSelect={() => (tagNext.current = true)}>
                      <Tag /> {t('bulk.addTag')}
                    </MenuItem>
                    {HAS_AI && aiAvailable ? (
                      <MenuItem className={ROW} onSelect={() => askToSort(selected)}>
                        <Bot /> {t('bulk.rerunAi')}
                      </MenuItem>
                    ) : null}
                    <MenuSeparator />
                    <MenuLabel>{t('bulk.export')}</MenuLabel>
                    {exports}
                    <MenuSeparator />
                    <MenuItem danger className={ROW} onSelect={() => removeSelected(ids, unseen.length)}>
                      <Trash /> {t('bulk.removeFromTwtdash')}
                    </MenuItem>
                  </MenuContent>
                </Menu>
              </div>
            </PopoverAnchor>
            <PopoverContent
              side="top"
              align="end"
              className="w-72"
              aria-label={t('bulk.addTag')}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                moreButton.current?.focus({ preventScroll: true });
              }}
            >
              {tagField}
            </PopoverContent>
          </Popover>
        </Toolbar.Root>
      </div>
    );
  }

  const actions = (
    <>
      <Tip label={allStarred ? t('common.unstar') : t('common.star')} shortcut="S">
        <Item>
          <Button size="icon-sm" variant="ghost" className={ICON} onClick={() => void starPosts(selected, !allStarred)} aria-label={allStarred ? t('common.unstar') : t('common.star')} aria-keyshortcuts="S">
            <Star className={allStarred ? 'fill-star text-star' : ''} />
          </Button>
        </Item>
      </Tip>
      <Tip label={allRead ? t('common.markUnread') : t('common.markRead')} shortcut="R">
        <Item>
          <Button size="icon-sm" variant="ghost" className={ICON} onClick={() => void readPosts(selected, !allRead)} aria-label={allRead ? t('common.markUnread') : t('common.markRead')} aria-keyshortcuts="R">
            {allRead ? <CircleDot /> : <CircleCheck />}
          </Button>
        </Item>
      </Tip>
      <Tip label={allArchived ? t('common.unarchive') : t('common.archive')} shortcut="⇧E">
        <Item>
          <Button
            size="icon-sm"
            variant="ghost"
            className={ICON}
            aria-label={allArchived ? t('common.unarchive') : t('common.archive')}
            aria-keyshortcuts="Shift+E E"
            onClick={() => {
              void archivePosts(selected, !allArchived);
              clear();
            }}
          >
            {allArchived ? <ArchiveRestore /> : <Archive />}
          </Button>
        </Item>
      </Tip>
      <Menu open={categoryOpen} onOpenChange={setCategoryOpen}>
        <Tip label={t('bulk.changeCategory')} shortcut="C">
          <MenuTrigger asChild>
            <Item>
              <Button size="sm" variant="ghost" className={named} aria-label={t('bulk.changeCategory')} aria-keyshortcuts="C">
                <Layers />
                <span className={nameCls}>{t('common.category')}</span>
              </Button>
            </Item>
          </MenuTrigger>
        </Tip>
        <MenuContent side="top" align="center" className="w-56">
          <CategoryMenuItems ids={ids} current={selected.length === 1 ? selected[0]!.category : undefined} />
        </MenuContent>
      </Menu>
      <Menu open={collectionOpen} onOpenChange={setCollectionOpen}>
        <Tip label={t('menu.addToCollection')} shortcut="M">
          <MenuTrigger asChild>
            <Item>
              <Button size="sm" variant="ghost" className={named} aria-label={t('menu.addToCollection')} aria-keyshortcuts="M">
                <FolderPlus />
                <span className={nameCls}>{t('common.collection')}</span>
              </Button>
            </Item>
          </MenuTrigger>
        </Tip>
        <MenuContent side="top" align="center" className="w-56">
          {collectionItems}
        </MenuContent>
      </Menu>
      <Popover open={tagOpen} onOpenChange={setTagOpen}>
        <Tip label={t('bulk.addTag')} shortcut="T">
          <PopoverTrigger asChild>
            <Item>
              <Button size="sm" variant="ghost" className={named} aria-label={t('bulk.addTag')} aria-keyshortcuts="T">
                <Tag />
                <span className={nameCls}>{t('common.tag')}</span>
              </Button>
            </Item>
          </PopoverTrigger>
        </Tip>
        <PopoverContent side="top" align="center" className="w-72" aria-label={t('bulk.addTag')}>
          {tagField}
        </PopoverContent>
      </Popover>
      {HAS_AI && aiAvailable ? (
        <Tip label={t('bulk.rerunAi')}>
          <Item>
            <Button size="icon-sm" variant="ghost" className={ICON} onClick={() => askToSort(selected)} aria-label={t('bulk.rerunAi')}>
              <Bot />
            </Button>
          </Item>
        </Tip>
      ) : null}
      <Menu>
        <Tip label={t('bulk.export')}>
          <MenuTrigger asChild>
            <Item>
              <Button size="icon-sm" variant="ghost" className={ICON} aria-label={t('bulk.export')}>
                <Download />
              </Button>
            </Item>
          </MenuTrigger>
        </Tip>
        <MenuContent side="top" align="center">
          {exports}
        </MenuContent>
      </Menu>
      <Tip label={t('bulk.removeFromTwtdash')}>
        <Item>
          <Button size="icon-sm" variant="ghost" className={cn(ICON, 'hover:text-bad')} aria-label={t('bulk.removeFromTwtdash')} onClick={() => removeSelected(ids, unseen.length)}>
            <Trash />
          </Button>
        </Item>
      </Tip>
    </>
  );

  return (
    <div className="pointer-events-none @container fixed inset-x-3 bottom-5 z-30 flex justify-center" style={page ? { left: page.left + 12, width: page.width - 24 } : undefined}>
      <Toolbar.Root
        ref={bar}
        data-bulk
        aria-label={t('bulk.toolbar')}
        loop
        className="on-ink pointer-events-auto flex max-w-full animate-rise flex-wrap items-center justify-center gap-0.5 rounded-xl border border-transparent bg-ink p-1.5 text-ink-fg shadow-pop"
      >
        {count}
        {elsewhere}
        {selectAll}
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        {actions}
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        {close}
      </Toolbar.Root>
    </div>
  );
}
