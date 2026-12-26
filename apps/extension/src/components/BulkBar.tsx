import { Toolbar } from 'radix-ui';
import { Archive, ArchiveRestore, Bot, CircleCheck, CircleDot, Download, FolderPlus, Layers, Star, Tag, Trash, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentPropsWithRef } from 'react';
import { useT } from '@/i18n';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian, type ExportContext } from '@/lib/export';
import { draftTag } from '@/lib/drafts';
import { archivePosts, readPosts, removeSelected, starPosts, tagPosts } from '@/lib/library-ops';
import type { Bookmark } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { useUi } from '@/store/ui';
import { CategoryMenuItems, CollectionMenuItems } from './BookmarkMenu';
import { runExport } from './run-export';
import { TagCombobox } from './TagCombobox';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Popover, PopoverContent, PopoverTrigger, Tip } from './ui/overlays';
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
/** An action of the phone's bar: one of eight columns, 52px tall, a 20px icon. */
const ICON_PHONE = 'h-[52px] w-full max-sm:h-[52px] max-sm:w-full rounded-lg px-0 data-[state=open]:bg-active data-[state=open]:text-fg [&_svg]:size-5';

/** Whose half-typed tag the bar's field holds: closing it by accident does not lose the word, ending the selection does. */
const DRAFT = 'selection';

/**
 * Actions for the selected posts. Rendered before the results in the DOM (so it is a few Tabs
 * away, not hundreds) while it stays pinned to the bottom of the screen: a floating ink bar, and on a
 * phone a docked paper one in the tab bar's place.
 */
export function BulkBar({ items, onAi, aiAvailable, exportContext }: { items: Bookmark[]; onAi: (ids: string[]) => void; aiAvailable: boolean; exportContext?: ExportContext }) {
  const t = useT();
  const { byId } = useLibrary();
  const selection = useUi((s) => s.selection);
  const setSelection = useUi((s) => s.setSelection);
  const clear = useUi((s) => s.clearSelection);
  const editor = useUi((s) => s.editor);
  const clearEditor = useUi((s) => s.clearEditor);
  const [tagOpen, setTagOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches);
  const ids = useMemo(() => [...selection], [selection]);
  const n = ids.length;
  const selected = useMemo(() => ids.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b), [ids, byId]);
  const allStarred = selected.length > 0 && selected.every((b) => b.starred);
  const allRead = selected.length > 0 && selected.every((b) => b.read);
  const allArchived = selected.length > 0 && selected.every((b) => b.archived);
  const tagsOnAll = useMemo(() => (selected.length ? selected[0]!.tags.filter((tag) => selected.every((b) => b.tags.includes(tag))) : []), [selected]);

  // t / m with a selection open the tag field or the collection menu here.
  useEffect(() => {
    if (!n || !editor || editor.target !== 'bulk') return;
    if (editor.intent === 'tag') setTagOpen(true);
    if (editor.intent === 'collection') setCollectionOpen(true);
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
    const root = document.documentElement;
    const lift = () => {
      root.style.setProperty('--toast-bottom', `${el.offsetHeight + (phone ? 0 : BAR_BOTTOM) + TOAST_GAP}px`);
      // Docked, it is taller than the tab bar it replaces: a post that takes focus still scrolls clear of it. (The list's own end padding clears it at the last post.)
      if (phone) root.style.scrollPaddingBottom = `${el.offsetHeight}px`;
    };
    lift();
    const ro = new ResizeObserver(lift);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--toast-bottom');
      root.style.removeProperty('scroll-padding-bottom');
    };
  }, [open, phone]);

  if (!n) return null;

  const icon = phone ? ICON_PHONE : ICON;
  const named = phone ? ICON_PHONE : cn(FLOAT, '@max-[739px]:w-9 @max-[739px]:px-0');
  const nameCls = phone ? 'sr-only' : '@max-[739px]:hidden';

  const count = (
    <span role="status" className={cn('whitespace-nowrap text-fg tabular-nums', phone ? 'col-span-3 truncate pl-3 text-[15px] font-medium' : 'px-2 text-[13px] font-medium')}>
      {t('bulk.selected', { count: n })}
    </span>
  );
  const selectAll =
    n < items.length ? (
      <Item>
        <Button size="sm" variant="ghost" className={phone ? 'h-11 w-full justify-end px-3 text-[15px]' : FLOAT} onClick={() => setSelection(items.map((b) => b.id))} aria-keyshortcuts="Control+A">
          {t('bulk.selectAll', { count: items.length })}
        </Button>
      </Item>
    ) : null;
  const close = (
    <Tip label={t('bulk.clear')} shortcut="Esc">
      <Item>
        <Button size="icon-sm" variant="ghost" className={cn(icon, phone && 'h-11 max-sm:h-11')} onClick={clear} aria-label={t('bulk.clear')} aria-keyshortcuts="Escape">
          <X />
        </Button>
      </Item>
    </Tip>
  );

  const actions = (
    <>
      <Tip label={allStarred ? t('common.unstar') : t('common.star')} shortcut="S">
        <Item>
          <Button size="icon-sm" variant="ghost" className={icon} onClick={() => void starPosts(selected, !allStarred)} aria-label={allStarred ? t('common.unstar') : t('common.star')} aria-keyshortcuts="S">
            <Star className={allStarred ? 'fill-star text-star' : ''} />
          </Button>
        </Item>
      </Tip>
      <Tip label={allRead ? t('common.markUnread') : t('common.markRead')} shortcut="R">
        <Item>
          <Button size="icon-sm" variant="ghost" className={icon} onClick={() => void readPosts(selected, !allRead)} aria-label={allRead ? t('common.markUnread') : t('common.markRead')} aria-keyshortcuts="R">
            {allRead ? <CircleDot /> : <CircleCheck />}
          </Button>
        </Item>
      </Tip>
      <Tip label={allArchived ? t('common.unarchive') : t('common.archive')} shortcut="⇧E">
        <Item>
          <Button
            size="icon-sm"
            variant="ghost"
            className={icon}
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
      <Menu>
        <Tip label={t('bulk.changeCategory')}>
          <MenuTrigger asChild>
            <Item>
              <Button size="sm" variant="ghost" className={named} aria-label={t('bulk.changeCategory')}>
                <Layers />
                <span className={nameCls}>{t('common.category')}</span>
              </Button>
            </Item>
          </MenuTrigger>
        </Tip>
        <MenuContent side="top" align="center" className="w-56">
          {/* Eight places on a phone: sorting them again with AI is one more way to change the category. First, as the list is taller than the screen. */}
          {phone && aiAvailable ? (
            <>
              <MenuItem onSelect={() => onAi(ids)}>
                <Bot /> {t('bulk.rerunAi')}
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <CategoryMenuItems ids={ids} />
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
          <CollectionMenuItems ids={ids} />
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
          <TagCombobox
            autoFocus
            draftFor={DRAFT}
            onDone={() => setTagOpen(false)}
            side="top"
            touch={phone}
            exclude={tagsOnAll}
            label={t('bulk.addTag')}
            placeholder={t('bulk.tagPlaceholder')}
            inputClassName="w-full"
            className="w-full"
            onPick={(tag) => void tagPosts(selected, [tag])}
          />
        </PopoverContent>
      </Popover>
      {aiAvailable && !phone ? (
        <Tip label={t('bulk.rerunAi')}>
          <Item>
            <Button size="icon-sm" variant="ghost" className={icon} onClick={() => onAi(ids)} aria-label={t('bulk.rerunAi')}>
              <Bot />
            </Button>
          </Item>
        </Tip>
      ) : null}
      <Menu>
        <Tip label={t('bulk.export')}>
          <MenuTrigger asChild>
            <Item>
              <Button size="icon-sm" variant="ghost" className={icon} aria-label={t('bulk.export')}>
                <Download />
              </Button>
            </Item>
          </MenuTrigger>
        </Tip>
        <MenuContent side="top" align="center">
          <MenuItem onSelect={() => void runExport(() => copyMarkdown(selected, exportContext))}>{t('export.copyNotion')}</MenuItem>
          <MenuItem onSelect={() => void runExport(() => exportMarkdown(selected, exportContext))}>{t('common.exportMd')}</MenuItem>
          <MenuItem onSelect={() => void runExport(() => exportCsv(selected, exportContext))}>{t('common.exportCsv')}</MenuItem>
          <MenuItem onSelect={() => void runExport(() => exportObsidian(selected, exportContext))}>{t('export.obsidian')}</MenuItem>
          {/* A selection may be meant for someone else: whether your notes go along is said before, not found out after. */}
          {selected.some((b) => b.note.trim()) ? (
            <>
              <MenuItem onSelect={() => void runExport(() => exportJson(selected, exportContext))}>{t('export.jsonWithNotes')}</MenuItem>
              <MenuItem onSelect={() => void runExport(() => exportJson(selected.map((b) => ({ ...b, note: '' })), exportContext))}>{t('export.jsonWithoutNotes')}</MenuItem>
            </>
          ) : (
            <MenuItem onSelect={() => void runExport(() => exportJson(selected, exportContext))}>{t('common.exportJson')}</MenuItem>
          )}
        </MenuContent>
      </Menu>
      <Tip label={t('bulk.removeFromTwtdash')}>
        <Item>
          <Button size="icon-sm" variant="ghost" className={cn(icon, 'hover:text-bad')} aria-label={t('bulk.removeFromTwtdash')} onClick={() => removeSelected(ids)}>
            <Trash />
          </Button>
        </Item>
      </Tip>
    </>
  );

  // On a phone it is docked where the tab bar was: paper, two rows, one place for each action.
  if (phone) {
    return (
      <div className="fixed inset-x-0 bottom-0 z-[33] animate-sheet-in border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
        <Toolbar.Root ref={bar} data-bulk aria-label={t('bulk.toolbar')} loop className="grid grid-cols-8 items-center px-1">
          {count}
          <div className="col-span-4 min-w-0">{selectAll}</div>
          {close}
          {actions}
        </Toolbar.Root>
      </div>
    );
  }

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
        {selectAll}
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        {actions}
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        {close}
      </Toolbar.Root>
    </div>
  );
}
