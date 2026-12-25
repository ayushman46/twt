import { Toolbar } from 'radix-ui';
import { Archive, ArchiveRestore, Bot, CircleCheck, CircleDot, Download, FolderPlus, Layers, Star, Tag, Trash, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentPropsWithRef } from 'react';
import { useT } from '@/i18n';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian, type ExportContext } from '@/lib/export';
import { archivePosts, readPosts, removeSelected, starPosts, tagPosts } from '@/lib/library-ops';
import type { Bookmark } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { useUi } from '@/store/ui';
import { CategoryMenuItems, CollectionMenuItems } from './BookmarkMenu';
import { TagCombobox } from './TagCombobox';
import { Menu, MenuContent, MenuItem, MenuTrigger, Popover, PopoverContent, PopoverTrigger, Tip } from './ui/overlays';
import { Button, cn } from './ui/primitives';

/** A toolbar button: one Tab stop for the whole bar, ←/→ move between actions. */
function Item(props: ComponentPropsWithRef<typeof Toolbar.Button>) {
  // Forwards ref and props: Tip and menu triggers wrap it with asChild.
  return <Toolbar.Button asChild {...props} />;
}

/** `bottom-5` in pixels, and the space between the bar and a toast above it. */
const BAR_BOTTOM = 20;
const TOAST_GAP = 12;

/**
 * Actions for the selected posts. Rendered before the results in the DOM (so it is a few Tabs
 * away, not hundreds) while it stays pinned to the bottom of the screen.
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

  // Centred on the page, not the window: clear of the sidebar and of a post open beside the list.
  const open = n > 0;
  const [page, setPage] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    if (!open || !main) return;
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
  }, [open]);

  // Toasts sit in the same corner: they move up by the bar's height (it wraps on narrow windows), so no button is covered.
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!open || !el) return;
    const root = document.documentElement;
    const lift = () => root.style.setProperty('--toast-bottom', `${el.offsetHeight + BAR_BOTTOM + TOAST_GAP}px`);
    lift();
    const ro = new ResizeObserver(lift);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--toast-bottom');
    };
  }, [open]);

  if (!n) return null;

  return (
    <div className="pointer-events-none @container fixed inset-x-3 bottom-5 z-30 flex justify-center" style={page ? { left: page.left + 12, width: page.width - 24 } : undefined}>
      <Toolbar.Root
        ref={bar}
        data-bulk
        aria-label={t('bulk.toolbar')}
        loop
        className="pointer-events-auto flex max-w-full animate-rise flex-wrap items-center justify-center gap-0.5 rounded-xl border border-line bg-panel p-1.5 shadow-pop"
      >
        <span role="status" className="px-2 text-[13px] font-medium whitespace-nowrap text-fg tabular-nums">
          {t('bulk.selected', { count: n })}
        </span>
        {n < items.length ? (
          <Item>
            <Button size="sm" variant="ghost" onClick={() => setSelection(items.map((b) => b.id))} aria-keyshortcuts="Control+A">
              {t('bulk.selectAll', { count: items.length })}
            </Button>
          </Item>
        ) : null}
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        <Tip label={allStarred ? t('common.unstar') : t('common.star')} shortcut="S">
          <Item>
            <Button size="icon-sm" variant="ghost" onClick={() => void starPosts(selected, !allStarred)} aria-label={allStarred ? t('common.unstar') : t('common.star')} aria-keyshortcuts="S">
              <Star className={allStarred ? 'fill-amber-400 text-amber-400' : ''} />
            </Button>
          </Item>
        </Tip>
        <Tip label={allRead ? t('common.markUnread') : t('common.markRead')} shortcut="R">
          <Item>
            <Button size="icon-sm" variant="ghost" onClick={() => void readPosts(selected, !allRead)} aria-label={allRead ? t('common.markUnread') : t('common.markRead')} aria-keyshortcuts="R">
              {allRead ? <CircleDot /> : <CircleCheck />}
            </Button>
          </Item>
        </Tip>
        <Tip label={allArchived ? t('common.unarchive') : t('common.archive')} shortcut="⇧E">
          <Item>
            <Button
              size="icon-sm"
              variant="ghost"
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
                <Button size="sm" variant="ghost" className="@max-[739px]:w-9 @max-[739px]:px-0" aria-label={t('bulk.changeCategory')}>
                  <Layers />
                  <span className="@max-[739px]:hidden">{t('common.category')}</span>
                </Button>
              </Item>
            </MenuTrigger>
          </Tip>
          <MenuContent side="top" align="center" className="w-56">
            <CategoryMenuItems ids={ids} />
          </MenuContent>
        </Menu>
        <Menu open={collectionOpen} onOpenChange={setCollectionOpen}>
          <Tip label={t('menu.addToCollection')} shortcut="M">
            <MenuTrigger asChild>
              <Item>
                <Button size="sm" variant="ghost" className="@max-[739px]:w-9 @max-[739px]:px-0" aria-label={t('menu.addToCollection')} aria-keyshortcuts="M">
                  <FolderPlus />
                  <span className="@max-[739px]:hidden">{t('common.collection')}</span>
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
                <Button size="sm" variant="ghost" className="@max-[739px]:w-9 @max-[739px]:px-0" aria-label={t('bulk.addTag')} aria-keyshortcuts="T">
                  <Tag />
                  <span className="@max-[739px]:hidden">{t('common.tag')}</span>
                </Button>
              </Item>
            </PopoverTrigger>
          </Tip>
          <PopoverContent side="top" align="center" className="w-72" aria-label={t('bulk.addTag')}>
            <TagCombobox
              autoFocus
              escapeCancels
              side="top"
              exclude={tagsOnAll}
              label={t('bulk.addTag')}
              placeholder={t('bulk.tagPlaceholder')}
              inputClassName="w-full"
              className={cn('w-full')}
              onPick={(tag) => void tagPosts(selected, [tag])}
            />
          </PopoverContent>
        </Popover>
        {aiAvailable ? (
          <Tip label={t('bulk.rerunAi')}>
            <Item>
              <Button size="icon-sm" variant="ghost" onClick={() => onAi(ids)} aria-label={t('bulk.rerunAi')}>
                <Bot />
              </Button>
            </Item>
          </Tip>
        ) : null}
        <Menu>
          <Tip label={t('bulk.export')}>
            <MenuTrigger asChild>
              <Item>
                <Button size="icon-sm" variant="ghost" aria-label={t('bulk.export')}>
                  <Download />
                </Button>
              </Item>
            </MenuTrigger>
          </Tip>
          <MenuContent side="top" align="center">
            <MenuItem onSelect={() => void copyMarkdown(selected, exportContext)}>{t('export.copyNotion')}</MenuItem>
            <MenuItem onSelect={() => void exportMarkdown(selected, exportContext)}>{t('common.exportMd')}</MenuItem>
            <MenuItem onSelect={() => void exportCsv(selected, exportContext)}>{t('common.exportCsv')}</MenuItem>
            <MenuItem onSelect={() => void exportObsidian(selected, exportContext)}>{t('export.obsidian')}</MenuItem>
            <MenuItem onSelect={() => void exportJson(selected, exportContext)}>{t('common.exportJson')}</MenuItem>
          </MenuContent>
        </Menu>
        <Tip label={t('bulk.removeFromTwtdash')}>
          <Item>
            <Button
              size="icon-sm"
              variant="ghost"
              className="hover:text-bad"
              aria-label={t('bulk.removeFromTwtdash')}
              onClick={() => removeSelected(ids)}
            >
              <Trash />
            </Button>
          </Item>
        </Tip>
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        <Tip label={t('bulk.clear')} shortcut="Esc">
          <Item>
            <Button size="icon-sm" variant="ghost" onClick={clear} aria-label={t('bulk.clear')} aria-keyshortcuts="Escape">
              <X />
            </Button>
          </Item>
        </Tip>
      </Toolbar.Root>
    </div>
  );
}
