/**
 * Library actions as the UI performs them: change the data, say what happened (screen-reader
 * status and, where it matters, a toast with Undo), and remember how to reverse it for z / Ctrl+Z.
 *
 * Every change a person makes to the library goes through here. One that skipped it would leave
 * Ctrl+Z reversing the action before it.
 */
import { toast } from 'sonner';
import { FALLBACK_CATEGORY_ID } from '@twtdash/shared';
import { catName, t } from '@/i18n';
import { navigate, parseHash, scopeHash } from '@/hooks/route';
import { announce, useUi } from '@/store/ui';
import {
  addToCollection,
  categoriesBack,
  categoryChange,
  collectionChange,
  createCategory,
  createCollection,
  deleteBookmarks,
  deleteCategory,
  deleteCollection,
  deleteTag,
  flagChange,
  normalizeTag,
  renameTag,
  restoreBookmarks,
  restoreCategory,
  restoreCategoryFields,
  restoreCollection,
  restoreCollectionFields,
  setNote,
  tagRemoved,
  tagsAdded,
  tagsBack,
  unarchived,
  uncreateCollection,
  updateCategory,
  updateCollection,
  type CategoryChange,
  type Flag,
  type TagUndo,
} from './actions';
import { startChange, type Store } from './bulk-write';
import { db } from './db';
import { chose } from './last-choice';
import type { Change } from './library-store';
import type { Scope } from './query';
import type { Bookmark, Category, Collection } from './types';
import { peekUndo, popUndo, pushUndo, returnUndo, takeUndo, type UndoEntry } from './undo';

/** Toasts that carry an action stay long enough to reach with the keyboard (Alt+T) or a screen reader. */
export const ACTION_TOAST_MS = 10_000;

/** Removing more posts than this at once asks first: two keys (Ctrl+A, D) must not empty a library. */
export const ASK_BEFORE_REMOVING = 25;

const ids = (posts: Pick<Bookmark, 'id'>[]) => posts.map((p) => p.id);

/**
 * Actions and undos run one after the other. A bulk change can take a second on a big library:
 * Ctrl+Z pressed meanwhile waits for it and reverses it, not the action before it.
 */
let last: Promise<unknown> = Promise.resolve();
/** Jobs not finished. With more than one, a change that already shows waits behind another: closing the page would lose it. */
let open = 0;
const waits = (e: BeforeUnloadEvent) => e.preventDefault();
export function inOrder<T>(job: () => Promise<T>): Promise<T> {
  if (++open === 2) globalThis.addEventListener?.('beforeunload', waits);
  const run = last.then(job).finally(() => {
    if (--open === 1) globalThis.removeEventListener?.('beforeunload', waits);
  });
  last = run.catch(() => undefined);
  return run;
}

/** The "… · Undo" toast of each undoable action still on screen, by undo entry id. */
const undoToasts = new Map<number, string | number>();

export function record(label: string, touched: string[], run: () => Promise<number>, opts: { toast: boolean; description?: string }) {
  const entry = pushUndo({ label, ids: touched, run });
  if (opts.toast) {
    const toastId = toast.success(label, {
      description: opts.description,
      duration: ACTION_TOAST_MS,
      action: { label: t('common.undo'), onClick: () => void runUndo(() => takeUndo(entry.id), { fromToast: true }) },
      onDismiss: () => undoToasts.delete(entry.id),
      onAutoClose: () => undoToasts.delete(entry.id),
    });
    undoToasts.set(entry.id, toastId);
  } else {
    announce(label);
  }
  return entry;
}

function runUndo(take: () => UndoEntry | undefined, { fromToast = false } = {}) {
  return inOrder(async () => {
    const newest = peekUndo();
    const e = take();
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
    let restored: unknown;
    try {
      restored = await e.run();
    } catch (err) {
      console.error('[twtdash] undo failed', err);
      returnUndo(e);
      toast.error(t('recall.undoFailed'));
      return;
    }
    if (restored === 0) {
      // A newer action stands in the way: once that one is undone, this one can be.
      if (e !== newest) returnUndo(e);
      toast(t('ops.undoStale', { action: e.label }));
      return;
    }
    const msg = t('ops.undone', { action: e.label });
    if (fromToast) announce(msg);
    else toast(msg);
    // The toast that held the Undo button is gone (or focus was lost with the post): go back to the post it was about.
    const lost = !document.activeElement || document.activeElement === document.body;
    if ((fromToast || lost) && !useUi.getState().activeId) focusPost(e.ids, 30);
  });
}

/** The Undo button for a toast that reports an action recorded elsewhere (a restored backup). */
export function undoButton(id: number | undefined) {
  return id === undefined ? undefined : { label: t('common.undo'), onClick: () => void runUndo(() => takeUndo(id), { fromToast: true }) };
}

/** z / Ctrl+Z: reverse the newest library action. */
export function undoLast() {
  return runUndo(popUndo);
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

/** Leave the page of something that no longer exists. */
function leave(scope: Scope, to: Scope) {
  const route = parseHash(location.hash);
  if (route.page === 'library' && route.scope.kind === scope.kind && route.scope.value === scope.value) navigate(scopeHash(to));
}

/** "Starring 9,679 posts, 1,500 done". */
type Say = (p: { total: number; done: number }) => string;
/** Shorter than this, storing a change is not worth a word. */
const SLOW_MS = 400;
/** The count changes no more often than this: a screen reader reads each one. */
const SAY_MS = 1500;
const askFirst = (e: BeforeUnloadEvent) => e.preventDefault();

/** Store a change that already shows. If that takes long a toast counts, and closing the page asks first. */
async function finish<U>(store: Store<U>, say: Say) {
  const from = performance.now();
  let toastId: string | number | undefined;
  let said = 0;
  try {
    return await store((done, total) => {
      const now = performance.now();
      if (done >= total || now - from < SLOW_MS || (toastId !== undefined && now - said < SAY_MS)) return;
      // Only from now on: a page that always listens for this is not kept for Back.
      if (toastId === undefined) window.addEventListener('beforeunload', askFirst);
      said = now;
      toastId = toast.loading(say({ total, done }), { ...(toastId !== undefined && { id: toastId }), duration: Infinity });
    });
  } finally {
    if (toastId !== undefined) {
      toast.dismiss(toastId);
      window.removeEventListener('beforeunload', askFirst);
    }
  }
}

/** The change a person asked for. What was stored is returned, for Undo; the rest is announced. Nothing stored at all: throws, once it has been said. */
async function perform<U>(store: Store<U>, asked: number, say: Say): Promise<U[]> {
  const { done, error } = await finish(store, say);
  if (!error) return done;
  toast.error(done.length ? t('ops.partFailed', { done: done.length, total: asked }) : t('ops.changeFailed'));
  if (!done.length) throw error;
  console.error('[twtdash] part of a change was not stored', error);
  return done;
}

/**
 * Undo, which runs inside `inOrder`: the change it reverses is stored by then. If it fails, runUndo keeps the entry
 * and says so; asked again it does the rest, as posts that are back already need no change.
 */
async function reverse(postIds: string[], fn: Change<string>, after?: (done: string[]) => Promise<void>): Promise<number> {
  const { done, error } = await finish(startChange(postIds, fn), (p) => t('ops.undoing', p));
  await after?.(done);
  if (error) throw error;
  return done.length;
}
const putTagsBack = (undo: TagUndo[]) => reverse(ids(undo), tagsBack(undo));
const putCategoriesBack = async (changes: CategoryChange[]) => reverse(ids(changes), await categoriesBack(changes));

/** `onUndone`: called once the change was taken back, by the toast or by Ctrl+Z. */
interface ChangeOptions {
  onUndone?: () => void;
}
const thenCall = (run: () => Promise<number>, done?: () => void) => async () => {
  const n = await run();
  if (n) done?.();
  return n;
};

/**
 * Star, read, archive: only the posts that really changed count, and only they are changed back.
 * Not async before `startChange`: the change must be on screen when the event handler that asked for it returns.
 */
function flagPosts(field: Flag, posts: Bookmark[], value: boolean, say: Say, label: (count: number) => string, opts: (count: number) => { toast: boolean; description?: string }, onUndone?: () => void) {
  const store = startChange(ids(posts), flagChange(field, value));
  return inOrder(async () => {
    const changed = await perform(store, posts.length, say);
    if (field === 'archived' && !value) await unarchived(changed);
    if (changed.length) record(label(changed.length), changed, thenCall(() => reverse(changed, flagChange(field, !value, true), field === 'archived' && value ? unarchived : undefined), onUndone), opts(changed.length));
  });
}

export async function starPosts(posts: Bookmark[], value = !posts.every((p) => p.starred)) {
  await flagPosts('starred', posts, value, (p) => t(value ? 'ops.starring' : 'ops.unstarring', p), (count) => t(value ? 'ops.starred' : 'ops.unstarred', { count }), (n) => ({ toast: n > 1 }));
}

export async function readPosts(posts: Bookmark[], value = !posts.every((p) => p.read)) {
  await flagPosts('read', posts, value, (p) => t(value ? 'ops.markingRead' : 'ops.markingUnread', p), (count) => t(value ? 'ops.read' : 'ops.unread', { count }), (n) => ({ toast: n > 1 }));
}

/** Archive always shows "Archived · Undo" and where to look: the post leaves the view, so the change has to be visible. */
export async function archivePosts(posts: Bookmark[], value = !posts.every((p) => p.archived), { onUndone }: ChangeOptions = {}) {
  await flagPosts(
    'archived',
    posts,
    value,
    (p) => t(value ? 'ops.archiving' : 'ops.unarchiving', p),
    (count) => t(value ? 'ops.archived' : 'ops.unarchived', { count }),
    () => ({ toast: true, description: value ? t('ops.archivedDesc') : undefined }),
    onUndone,
  );
}

/** `say`: name the tag in a toast with Undo, also for one post. */
export async function tagPosts(posts: Bookmark[], raw: string[], { say = false } = {}) {
  const tags = [...new Set(raw.map(normalizeTag).filter(Boolean))];
  if (!posts.length || !tags.length) return;
  chose({ tag: tags.at(-1) });
  const store = startChange(ids(posts), tagsAdded(tags));
  await inOrder(async () => {
    const undo = await perform(store, posts.length, (p) => t('ops.tagging', p));
    if (!undo.length) return;
    const label = undo.length > 1 ? t('bulk.tagged', { count: undo.length, tag: tags.map((x) => `#${x}`).join(', ') }) : say ? t('tags.added', { tag: tags.join(', #') }) : t('ops.tagAdded');
    record(label, ids(undo), () => putTagsBack(undo), { toast: say || undo.length > 1 });
  });
}

export function untagPosts(posts: Bookmark[], tag: string) {
  const store = startChange(ids(posts), tagRemoved(tag));
  return inOrder(async () => {
    const undo = await perform(store, posts.length, (p) => t('ops.untagging', p));
    if (undo.length) record(t('ops.tagRemoved', { count: undo.length, tag: `#${tag}` }), ids(undo), () => putTagsBack(undo), { toast: true });
  });
}

/** Remove a tag from every post that has it, with Undo. */
export function deleteTagEverywhere(tag: string) {
  return inOrder(async () => {
    const undo = await deleteTag(tag);
    leave({ kind: 'tag', value: tag }, { kind: 'all' });
    if (undo.length) record(t('library.tagRemoved', { tag }), ids(undo), () => putTagsBack(undo), { toast: true });
  });
}

/** Rename a tag, or merge it into one that exists: Undo separates the two again. */
export function renameTagEverywhere(from: string, to: string) {
  return inOrder(async () => {
    const target = normalizeTag(to);
    const merged = target !== from && (await db.bookmarks.where('tags').equals(target).count()) > 0;
    const undo = await renameTag(from, target);
    if (!undo.length) return;
    // Tag pages follow the rename there and back.
    leave({ kind: 'tag', value: from }, { kind: 'tag', value: target });
    record(
      t(merged ? 'library.tagMerged' : 'library.tagRenamed', { from, to: target }),
      ids(undo),
      async () => {
        const n = await putTagsBack(undo);
        if (n && !(await db.bookmarks.where('tags').equals(target).count())) leave({ kind: 'tag', value: target }, { kind: 'tag', value: from });
        return n;
      },
      { toast: true },
    );
  });
}

/** Sort posts into a category by hand. */
export async function categorizePosts(posts: Bookmark[], category: string, name: string) {
  if (!posts.length) return;
  chose({ category: { id: category, name } });
  const store = startChange(ids(posts), categoryChange(category));
  await inOrder(async () => {
    const changes = await perform(store, posts.length, (p) => t('ops.moving', { ...p, name }));
    if (!changes.length) return void toast(t('ops.alreadyIn', { name }));
    record(t('ops.movedTo', { count: changes.length, name }), ids(changes), () => putCategoriesBack(changes), { toast: true });
  });
}

/** "Sort again": `run` re-sorts the library in the background worker; `before` is the whole library as it was. Returns how many posts moved. */
export function sortAgain(before: Bookmark[], run: () => Promise<number>) {
  return inOrder(async () => {
    const since = Date.now();
    const updated = await run();
    if (!updated) return 0;
    const was = new Map(before.map((b) => [b.id, b]));
    const changes: CategoryChange[] = [];
    await db.bookmarks
      .where('updatedAt')
      .aboveOrEqual(since)
      .each((b) => {
        const old = was.get(b.id);
        if (!old || old.categorySource === 'user' || b.categorySource === 'user') return;
        if (old.category === b.category && old.categorySource === b.categorySource) return;
        changes.push({ id: b.id, from: { category: old.category, categorySource: old.categorySource }, to: { category: b.category, categorySource: b.categorySource } });
      });
    // The worker also counts posts it wrote back as they were: those did not move.
    if (!changes.length) return 0;
    record(t('settings.resorted', { count: changes.length }), ids(changes), () => putCategoriesBack(changes), { toast: true });
    return changes.length;
  });
}

export async function addPostsToCollection(posts: Bookmark[], col: Pick<Collection, 'id' | 'name'>) {
  if (!posts.length) return;
  chose({ collection: { id: col.id, name: col.name } });
  const store = startChange(ids(posts), collectionChange(col.id, true));
  await inOrder(async () => {
    const added = await perform(store, posts.length, (p) => t('ops.adding', { ...p, name: col.name }));
    if (!added.length) return void toast(t('ops.alreadyIn', { name: col.name }));
    record(t('ops.addedTo', { count: added.length, name: col.name }), added, () => reverse(added, collectionChange(col.id, false)), { toast: true });
  });
}

export function removePostsFromCollection(posts: Bookmark[], col: Pick<Collection, 'id' | 'name'>) {
  const store = startChange(ids(posts), collectionChange(col.id, false));
  return inOrder(async () => {
    const removed = await perform(store, posts.length, (p) => t('ops.removing', { ...p, name: col.name }));
    // Not into a collection deleted since: once that is undone, this can be.
    const putBack = async () => ((await db.collections.get(col.id)) ? reverse(removed, collectionChange(col.id, true)) : 0);
    if (removed.length) record(t('ops.removedFrom', { count: removed.length, name: col.name }), removed, putBack, { toast: true });
  });
}

/** Make a collection, with these posts in it. Undo takes back both. */
export function newCollection(input: Parameters<typeof createCollection>[0], posts: Bookmark[] = []): Promise<Collection> {
  return inOrder(async () => {
    // Both or neither: trying again after a failure must not leave an empty collection beside the new one.
    const [col, added] = await db.transaction('rw', db.collections, db.bookmarks, async () => {
      const made = await createCollection(input);
      return [made, await addToCollection(ids(posts), made.id)] as const;
    });
    if (posts.length) chose({ collection: { id: col.id, name: col.name } });
    record(
      added.length ? t('ops.addedTo', { count: added.length, name: col.name }) : t('collection.created', { name: col.name }),
      added,
      async () => {
        const n = await uncreateCollection(col.id, added);
        if (n) leave({ kind: 'collection', value: col.id }, { kind: 'all' });
        return n;
      },
      { toast: added.length > 0 },
    );
    return col;
  });
}

export function editCollection(id: string, patch: Partial<Collection>) {
  return inOrder(async () => {
    const before = await updateCollection(id, patch);
    if (before) record(t('collection.updated'), [], () => restoreCollectionFields(id, before, patch), { toast: true });
  });
}

/** Delete a collection. The posts stay; Undo brings it back with everything that was in it. */
export function removeCollection(id: string) {
  return inOrder(async () => {
    const gone = await deleteCollection(id);
    if (!gone) return;
    leave({ kind: 'collection', value: id }, { kind: 'all' });
    record(t('collection.deleted', { name: gone.collection.name }), gone.ids, () => restoreCollection(gone), { toast: true, description: t('collection.deletedDesc') });
  });
}

/** Rename a category, change its keywords or switch it on or off. `label` says which. A name or a switch shows the change itself: no toast (Ctrl+Z works). */
export function editCategory(id: string, patch: Partial<Category>, label: string) {
  return inOrder(async () => {
    const before = await updateCategory(id, patch);
    if (before) record(label, [], () => restoreCategoryFields(id, before, patch), { toast: patch.keywords !== undefined });
  });
}

/** Make a category. Undo removes it again, but not once posts were sorted into it or it was edited: that has to be undone first. */
export function newCategory(input: Parameters<typeof createCategory>[0]): Promise<Category> {
  return inOrder(async () => {
    const cat = await createCategory(input);
    const uncreate = () =>
      db.transaction('rw', db.categories, db.bookmarks, async () => {
        const row = await db.categories.get(cat.id);
        const edited = !row || row.name !== cat.name || row.keywords !== cat.keywords;
        if (edited || (await db.bookmarks.where('category').equals(cat.id).count())) return 0;
        return (await deleteCategory(cat.id)) ? 1 : 0;
      });
    record(t('settings.categoryAdded', { name: cat.name }), [], uncreate, { toast: true });
    return cat;
  });
}

/** Move a category one place up or down. The whole move is one step to undo; "Other" always comes last. */
export function moveCategory(id: string, dir: -1 | 1) {
  return inOrder(async () => {
    const rows = await db.categories.orderBy('order').toArray();
    const next = rows.filter((c) => c.id !== FALLBACK_CATEGORY_ID);
    const from = next.findIndex((c) => c.id === id);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= next.length) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    // Renumber from 0 so the order stays clean.
    const changed = [...next, ...rows.filter((c) => c.id === FALLBACK_CATEGORY_ID)].map((c, order) => ({ id: c.id, was: c.order, order })).filter((c) => c.was !== c.order);
    await db.transaction('rw', db.categories, async () => {
      for (const c of changed) await updateCategory(c.id, { order: c.order });
    });
    const putBack = () =>
      db.transaction('rw', db.categories, async () => {
        const now = new Map((await db.categories.toArray()).map((c) => [c.id, c.order]));
        // Moved again elsewhere: half an old order on top of a new one would be neither. "Other" also shifts when a category is added.
        if (changed.some((c) => c.id !== FALLBACK_CATEGORY_ID && now.get(c.id) !== c.order)) return 0;
        let n = 0;
        for (const c of changed) n += await restoreCategoryFields(c.id, { order: c.was }, { order: c.order });
        return n;
      });
    record(t('settings.categoryMoved', { name: catName(moved!), position: to + 1 }), [], putBack, { toast: false });
  });
}

/** Delete a category; its posts move to Other. Undo brings back the category and its posts. */
export function removeCategory(id: string, name: string) {
  return inOrder(async () => {
    const gone = await deleteCategory(id);
    if (gone) record(t('settings.categoryDeleted', { name }), ids(gone.posts), () => restoreCategory(gone), { toast: true });
  });
}

/** The note being written: it saves itself every moment, but it is one thing to undo. */
let writing: { entry: number; id: string; before: string; now: string; at: number } | null = null;
const SAME_EDIT_MS = 60_000;

/** A post's note was stored: remember how it was. */
export function noteStored(id: string, before: string, note: string) {
  if (before === note) return;
  // Joined only when it goes on from this page's own last save: words another tab wrote in between are a step of their own.
  if (writing && writing.id === id && writing.now === before && peekUndo()?.id === writing.entry && Date.now() - writing.at < SAME_EDIT_MS) {
    if (note === writing.before) {
      // Back to how it was: there is nothing to undo, and Ctrl+Z belongs to the action before.
      takeUndo(writing.entry);
      writing = null;
      return;
    }
    writing.now = note;
    writing.at = Date.now();
    return;
  }
  const edit = { entry: 0, id, before, now: note, at: Date.now() };
  edit.entry = pushUndo({ label: t('ops.noteSaved'), ids: [id], run: async () => ((await setNote(id, edit.before, edit.now)) === undefined ? 0 : 1) }).id;
  writing = edit;
}

export function saveNote(id: string, note: string) {
  return inOrder(async () => {
    const before = await setNote(id, note);
    if (before !== undefined) noteStored(id, before, note);
  });
}

/** Remove posts from twtdash (they stay bookmarked on X), with Undo. False: it failed, and that has been said. */
export function removePosts(postIds: string[], { onUndone }: ChangeOptions = {}): Promise<boolean> {
  return inOrder(async () => {
    let removed: Bookmark[];
    try {
      removed = await deleteBookmarks(postIds);
    } catch (err) {
      console.error('[twtdash] removing posts failed', err);
      toast.error(t('ops.changeFailed'));
      return false;
    }
    if (!removed.length) return true;
    const undo = async () => {
      await restoreBookmarks(removed);
      return removed.length;
    };
    record(t('menu.removed', { count: removed.length }), ids(removed), thenCall(undo, onUndone), { toast: true, description: t('menu.removedDesc') });
    return true;
  });
}

/** Remove the selected posts. A large selection asks first (RemovePostsDialog); it stays selected until the answer is yes. */
export function removeSelected(postIds: string[]) {
  const ui = useUi.getState();
  if (postIds.length > ASK_BEFORE_REMOVING) return ui.setRemoving(postIds);
  ui.clearSelection();
  void removePosts(postIds).then((ok) => {
    // They are still here: select them again, unless something else was selected meanwhile.
    if (!ok && !useUi.getState().selection.size) useUi.getState().setSelection(postIds);
  });
}
