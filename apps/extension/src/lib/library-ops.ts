/**
 * Library actions as the UI performs them: change the data, say what happened (screen-reader
 * status and, where it matters, a toast with Undo), and remember how to reverse it for z / Ctrl+Z.
 */
import { toast } from 'sonner';
import { t } from '@/i18n';
import { announce, useUi } from '@/store/ui';
import { addTags, addToCollection, deleteBookmarks, normalizeTag, removeFromCollection, removeTag, restoreBookmarks, setArchived, setRead, setStarred } from './actions';
import type { Bookmark, Collection } from './types';
import { popUndo, pushUndo, splitByPrevious, takeUndo, type UndoEntry } from './undo';

/** Toasts that carry an action stay long enough to reach with the keyboard (Alt+T) or a screen reader. */
export const ACTION_TOAST_MS = 10_000;

const ids = (posts: Pick<Bookmark, 'id'>[]) => posts.map((p) => p.id);

/** The "… · Undo" toast of each undoable action still on screen, by undo entry id. */
const undoToasts = new Map<number, string | number>();

function record(label: string, touched: string[], run: () => Promise<unknown>, opts: { toast: boolean; description?: string }) {
  const entry = pushUndo({ label, ids: touched, run });
  if (opts.toast) {
    const toastId = toast.success(label, {
      description: opts.description,
      duration: ACTION_TOAST_MS,
      action: { label: t('common.undo'), onClick: () => void runUndo(takeUndo(entry.id), { fromToast: true }) },
      onDismiss: () => undoToasts.delete(entry.id),
      onAutoClose: () => undoToasts.delete(entry.id),
    });
    undoToasts.set(entry.id, toastId);
  } else {
    announce(label);
  }
}

async function runUndo(e: UndoEntry | undefined, { fromToast = false } = {}) {
  if (!e) {
    announce(t('ops.nothingToUndo'));
    if (!fromToast) toast(t('ops.nothingToUndo'));
    return;
  }
  // The action is being reversed (Ctrl+Z, z or the palette): its own toast must not stay behind offering an Undo that is already used up.
  const shown = undoToasts.get(e.id);
  if (shown !== undefined) {
    undoToasts.delete(e.id);
    toast.dismiss(shown);
  }
  await e.run();
  const msg = t('ops.undone', { action: e.label });
  if (fromToast) announce(msg);
  else toast(msg);
  // The toast that held the Undo button is gone (or focus was lost with the post): go back to the post it was about.
  const lost = !document.activeElement || document.activeElement === document.body;
  if ((fromToast || lost) && !useUi.getState().activeId) focusPost(e.ids, 30);
}

/** z / Ctrl+Z: reverse the newest library action. */
export function undoLast() {
  return runUndo(popUndo());
}

/** Move keyboard focus to the card of the first of `postIds` that is on screen (retries while it mounts). */
export function focusPost(postIds: string[], tries = 8) {
  const attempt = (left: number) => {
    for (const id of postIds) {
      const el = document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`);
      if (el) {
        useUi.getState().setFocus(id);
        el.focus();
        return;
      }
    }
    if (left > 0) requestAnimationFrame(() => attempt(left - 1));
  };
  attempt(tries);
}

export async function starPosts(posts: Bookmark[], value = !posts.every((p) => p.starred)) {
  if (!posts.length) return;
  const { wasOn, wasOff } = splitByPrevious(posts, (p) => p.starred);
  await setStarred(ids(posts), value);
  record(t(value ? 'ops.starred' : 'ops.unstarred', { count: posts.length }), ids(posts), () => Promise.all([setStarred(wasOn, true), setStarred(wasOff, false)]), { toast: posts.length > 1 });
}

export async function readPosts(posts: Bookmark[], value = !posts.every((p) => p.read)) {
  if (!posts.length) return;
  const { wasOn, wasOff } = splitByPrevious(posts, (p) => p.read);
  await setRead(ids(posts), value);
  record(t(value ? 'ops.read' : 'ops.unread', { count: posts.length }), ids(posts), () => Promise.all([setRead(wasOn, true), setRead(wasOff, false)]), { toast: posts.length > 1 });
}

/** Archive always shows "Archived · Undo": the post leaves the view, so the change has to be visible. */
export async function archivePosts(posts: Bookmark[], value = !posts.every((p) => p.archived)) {
  if (!posts.length) return;
  const { wasOn, wasOff } = splitByPrevious(posts, (p) => p.archived);
  await setArchived(ids(posts), value);
  record(t(value ? 'ops.archived' : 'ops.unarchived', { count: posts.length }), ids(posts), () => Promise.all([setArchived(wasOn, true), setArchived(wasOff, false)]), { toast: true });
}

export async function tagPosts(posts: Bookmark[], raw: string[]) {
  const tags = [...new Set(raw.map(normalizeTag).filter(Boolean))];
  if (!posts.length || !tags.length) return;
  // Undo removes a tag only from posts that didn't already have it.
  const added = tags.map((tag) => ({ tag, on: posts.filter((p) => !p.tags.includes(tag)).map((p) => p.id) }));
  await addTags(ids(posts), tags);
  const label = posts.length === 1 ? t('ops.tagAdded') : t('bulk.tagged', { count: posts.length });
  record(label, ids(posts), () => Promise.all(added.map((a) => removeTag(a.on, a.tag))), { toast: posts.length > 1 });
}

export async function untagPosts(posts: Bookmark[], tag: string) {
  const had = posts.filter((p) => p.tags.includes(tag));
  if (!had.length) return;
  await removeTag(ids(had), tag);
  record(t('ops.tagRemoved'), ids(had), () => addTags(ids(had), [tag]), { toast: false });
}

/** Remove a tag from every post that has it, with Undo. */
export async function deleteTagEverywhere(all: Bookmark[], tag: string) {
  const had = all.filter((p) => p.tags.includes(tag));
  await removeTag(ids(had), tag);
  record(t('library.tagRemoved', { tag }), ids(had), () => addTags(ids(had), [tag]), { toast: true });
}

export async function addPostsToCollection(posts: Bookmark[], col: Pick<Collection, 'id' | 'name'>) {
  if (!posts.length) return;
  const fresh = posts.filter((p) => !p.collections.includes(col.id)).map((p) => p.id);
  await addToCollection(ids(posts), col.id);
  record(t('ops.addedTo', { count: posts.length, name: col.name }), ids(posts), () => removeFromCollection(fresh, col.id), { toast: true });
}

export async function removePostsFromCollection(posts: Bookmark[], col: Pick<Collection, 'id' | 'name'>) {
  const inIt = posts.filter((p) => p.collections.includes(col.id)).map((p) => p.id);
  if (!inIt.length) return;
  await removeFromCollection(inIt, col.id);
  record(t('ops.removedFrom', { name: col.name }), inIt, () => addToCollection(inIt, col.id), { toast: false });
}

/** Remove posts from twtdash (they stay bookmarked on X), with Undo. */
export async function removePosts(postIds: string[]) {
  const removed = await deleteBookmarks(postIds);
  if (!removed.length) return;
  record(t('menu.removed', { count: removed.length }), postIds, () => restoreBookmarks(removed), { toast: true, description: t('menu.removedDesc') });
}
