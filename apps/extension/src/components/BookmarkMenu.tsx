import { Archive, ArchiveRestore, Check, CircleCheck, CircleDot, Copy, ExternalLink, FolderPlus, Layers, PanelRight, Plus, Share2, Star, Trash, UserRound } from 'lucide-react';
import { cloneElement, useRef, useState, type KeyboardEvent, type ReactElement, type SyntheticEvent } from 'react';
import { toast } from 'sonner';
import { catName, t, useT } from '@/i18n';
import { addPostsToCollection, archivePosts, categorizePosts, readPosts, removePosts, removePostsFromCollection, starPosts } from '@/lib/library-ops';
import { fromAuthor } from '@/lib/query';
import { shareLabel, sharePost } from '@/lib/share-post';
import type { Bookmark } from '@/lib/types';
import { searchLibrary } from '@/hooks/route';
import { useLibrary } from '@/hooks/library';
import { useUi } from '@/store/ui';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { LazyTip, Menu, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from './ui/overlays';

export async function copyText(text: string, label = t('common.linkCopied')) {
  await navigator.clipboard.writeText(text);
  toast.success(label);
}

/** Remove posts from twtdash with an Undo toast (kept for callers that only have ids). */
export async function deleteWithUndo(ids: string[]) {
  await removePosts(ids);
}

/** Menu rows a finger can hit: 44px on touch, 32px with a mouse. */
const ROW = 'pointer-coarse:h-11';

export function CategoryMenuItems({ ids, current }: { ids: string[]; current?: string }) {
  useT();
  const { categories, byId } = useLibrary();
  const posts = ids.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b);
  return (
    <>
      {categories
        .filter((c) => c.enabled)
        .map((c) => (
          <MenuItem key={c.id} className={ROW} onSelect={() => void categorizePosts(posts, c.id, catName(c))}>
            <span className="grid w-4 place-items-center text-[16px] text-muted">
              <CategoryGlyph category={c} />
            </span>
            <span className="truncate">{catName(c)}</span>
            {current === c.id ? <Check aria-hidden className="ml-auto !text-fg" /> : null}
          </MenuItem>
        ))}
    </>
  );
}

/** Send the post to someone. */
export function ShareMenuItem({ b }: { b: Bookmark }) {
  useT();
  return (
    <MenuItem className={ROW} onSelect={() => void sharePost(b)}>
      <Share2 /> {t(shareLabel())}
    </MenuItem>
  );
}

/** Everything saved from this post's author. `onSearch`: how the screen it is on opens a search. */
export function AuthorMenuItem({ b, onSearch = searchLibrary }: { b: Bookmark; onSearch?: (q: string) => void }) {
  useT();
  return (
    <MenuItem className={ROW} onSelect={() => onSearch(fromAuthor(b.author.handle))}>
      <UserRound /> <span className="truncate">{t('detail.moreFrom', { handle: b.author.handle })}</span>
    </MenuItem>
  );
}

/** "Add to collection" items. Picking a collection the posts are already in takes them out. */
export function CollectionMenuItems({ ids, current = [] }: { ids: string[]; current?: string[] }) {
  useT();
  const { collections, byId } = useLibrary();
  const openCollectionDialog = useUi((s) => s.openCollectionDialog);
  const posts = ids.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b);
  return (
    <>
      {collections.map((c) => {
        const inIt = current.includes(c.id);
        return (
          <MenuItem key={c.id} className={ROW} onSelect={() => void (inIt ? removePostsFromCollection(posts, c) : addPostsToCollection(posts, c))}>
            <span className="grid w-4 place-items-center text-[16px] text-muted">
              <CollectionGlyph collection={c} />
            </span>
            <span className="truncate">{c.name}</span>
            {inIt ? <Check aria-hidden className="ml-auto !text-fg" /> : null}
            {inIt ? <span className="sr-only">{t('menu.inCollection')}</span> : null}
          </MenuItem>
        );
      })}
      {collections.length ? <MenuSeparator /> : null}
      <MenuItem className={ROW} onSelect={() => openCollectionDialog({ addIds: ids })}>
        <Plus /> {t('menu.newCollection')}
      </MenuItem>
    </>
  );
}

type TriggerProps = { onPointerDown?: (e: SyntheticEvent) => void; onKeyDown?: (e: KeyboardEvent<Element>) => void };

export function BookmarkMenu({ b, children, align = 'end', tip }: { b: Bookmark; children: ReactElement<TriggerProps>; align?: 'start' | 'end'; tip?: string }) {
  useT();
  const openDetail = useUi((s) => s.openDetail);
  const isOpen = useUi((s) => s.activeId === b.id);
  // The Radix menu is mounted on first interaction, so idle cards stay cheap to render.
  const [armed, setArmed] = useState(false);
  const armedAt = useRef(0);
  const content = useRef<HTMLDivElement>(null);
  const ids = [b.id];
  if (!armed) {
    const trigger = cloneElement(children, {
      onPointerDown: (e: SyntheticEvent) => {
        children.props.onPointerDown?.(e);
        armedAt.current = performance.now();
        setArmed(true);
      },
      onKeyDown: (e: KeyboardEvent<Element>) => {
        children.props.onKeyDown?.(e);
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
          e.preventDefault();
          setArmed(true);
        }
      },
    });
    return tip ? <LazyTip label={tip}>{trigger}</LazyTip> : trigger;
  }
  return (
    <Menu modal={false} defaultOpen>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent
        ref={content}
        align={align}
        aria-label={tip}
        onClick={(e) => e.stopPropagation()}
        // Arming swaps the plain button for the menu's trigger mid-click, and the click then focuses the
        // card behind it. That first focus change must not close the menu that just opened.
        onFocusOutside={(e) => {
          if (performance.now() - armedAt.current > 500) return;
          e.preventDefault();
          content.current?.focus({ preventScroll: true });
        }}
        className="w-max max-w-72 min-w-56"
      >
        <ShareMenuItem b={b} />
        {isOpen ? null : (
          <MenuItem className={ROW} onSelect={() => openDetail(b.id)} shortcut="↵">
            <PanelRight /> {t('menu.openDetails')}
          </MenuItem>
        )}
        <MenuItem className={ROW} onSelect={() => window.open(b.url, '_blank', 'noopener')} shortcut="O">
          <ExternalLink /> {t('common.openOnX')}
        </MenuItem>
        <MenuItem className={ROW} onSelect={() => void copyText(b.url)}>
          <Copy /> {t('common.copyLink')}
        </MenuItem>
        <AuthorMenuItem b={b} />
        <MenuSeparator />
        <MenuItem className={ROW} onSelect={() => void starPosts([b], !b.starred)} shortcut="S">
          <Star className={b.starred ? '!fill-star !text-star' : ''} /> {b.starred ? t('common.unstar') : t('common.star')}
        </MenuItem>
        <MenuItem className={ROW} onSelect={() => void readPosts([b], !b.read)} shortcut="R">
          {b.read ? <CircleDot /> : <CircleCheck />} {b.read ? t('menu.markAsUnread') : t('menu.markAsRead')}
        </MenuItem>
        <MenuItem className={ROW} onSelect={() => void archivePosts([b], !b.archived)} shortcut="E">
          {b.archived ? <ArchiveRestore /> : <Archive />} {b.archived ? t('common.unarchive') : t('common.archive')}
        </MenuItem>
        <MenuSeparator />
        <MenuSub>
          <MenuSubTrigger className={ROW}>
            <Layers /> {t('common.category')}
          </MenuSubTrigger>
          <MenuSubContent className="w-56">
            <CategoryMenuItems ids={ids} current={b.category} />
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger className={ROW}>
            <FolderPlus /> {t('menu.addToCollection')}
          </MenuSubTrigger>
          <MenuSubContent className="w-56">
            <CollectionMenuItems ids={ids} current={b.collections} />
          </MenuSubContent>
        </MenuSub>
        <MenuSeparator />
        <MenuItem danger className={ROW} onSelect={() => void removePosts(ids)}>
          <Trash /> {t('bulk.removeFromTwtdash')}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
