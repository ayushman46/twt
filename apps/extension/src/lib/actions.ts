/**
 * Library mutations used by the dashboard. Every change bumps `updatedAt`.
 *
 * Each one says what it really changed (ids, or what was there before), read while the rows are locked:
 * lib/library-ops keeps that for Undo. The restore* functions put back only what the action left as it is,
 * so undoing something old never overwrites a newer choice; they return how much they put back.
 */
import { FALLBACK_CATEGORY_ID } from '@twtdash/shared';
import type { EntityTable } from 'dexie';
import { db, uid } from './db';
import { dismiss, dismissFolder, folderMark, undismiss } from './dismissed';
import { changeTime, invalidateCategories } from './ingest';
import type { Bookmark, Category, CategorySource, Collection } from './types';

/** Change posts; `fn` returns false for one that needs no change. Returns the ids that changed. */
async function modify(ids: string[], fn: (b: Bookmark) => void | false): Promise<string[]> {
  const changed: string[] = [];
  if (!ids.length) return changed;
  return db.transaction('rw', db.bookmarks, async () => {
    // Taken while the table is locked, so times never run behind an earlier write (see library-store).
    const updatedAt = await changeTime();
    await db.bookmarks
      .where('id')
      .anyOf(ids)
      .modify((b) => {
        if (fn(b) === false) return false;
        b.updatedAt = updatedAt;
        changed.push(b.id);
      });
    return changed;
  });
}

const setFlag = (field: 'starred' | 'archived' | 'read') => (ids: string[], on: boolean) =>
  modify(ids, (b) => {
    if (!!b[field] === on) return false;
    b[field] = on ? 1 : 0;
  });

export const setStarred = setFlag('starred');
const flagArchived = setFlag('archived');
/** A post taken out of the archive is new to Recall again if "Not useful" there is what archived it. "Done with it" stays. */
export async function setArchived(ids: string[], on: boolean): Promise<string[]> {
  const changed = await flagArchived(ids, on);
  if (!on && changed.length) await db.recall.where('id').anyOf(changed).filter((c) => c.state === 'done' && c.lastRating === 'notUseful').delete();
  return changed;
}
export const setRead = setFlag('read');

/** One post's category before and after an action. */
export interface CategoryChange {
  id: string;
  from: { category: string; categorySource: CategorySource };
  to: { category: string; categorySource: CategorySource };
}

export async function setCategory(ids: string[], category: string): Promise<CategoryChange[]> {
  const changes: CategoryChange[] = [];
  const to = { category, categorySource: 'user' as const };
  await modify(ids, (b) => {
    if (b.category === category && b.categorySource === 'user') return false;
    changes.push({ id: b.id, from: { category: b.category, categorySource: b.categorySource }, to });
    Object.assign(b, to);
  });
  return changes;
}

/** Put categories back, with how they were chosen: a post sorted automatically must not stay locked as the user's choice. */
export async function restoreCategories(changes: CategoryChange[]): Promise<number> {
  const byId = new Map(changes.map((c) => [c.id, c]));
  const known = new Set(await db.categories.toCollection().primaryKeys());
  const done = await modify([...byId.keys()], (b) => {
    const { from, to } = byId.get(b.id)!;
    if (b.category !== to.category || b.categorySource !== to.categorySource) return false;
    // Its old category may have been deleted since.
    Object.assign(b, known.has(from.category) ? from : { category: FALLBACK_CATEGORY_ID, categorySource: 'rule' });
  });
  return done.length;
}

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 40);
}

/** How to put one post's tags back. Never the whole list: tags added since must stay. */
export interface TagUndo {
  id: string;
  /** Only while the post still has this tag. */
  only?: string;
  drop: string[];
  put: Array<{ tag: string; at: number }>;
  /** Which of these tags were the AI's. */
  ai: string[];
}

/** Add tags; returns how to take them off again. */
export async function addTags(ids: string[], tags: string[]): Promise<TagUndo[]> {
  const clean = [...new Set(tags.map(normalizeTag).filter(Boolean))];
  const undo: TagUndo[] = [];
  await modify(ids, (b) => {
    const drop = clean.filter((t) => !b.tags.includes(t));
    const ai = clean.filter((t) => b.aiTags?.includes(t));
    if (!drop.length && !ai.length) return false;
    undo.push({ id: b.id, drop, put: [], ai });
    b.tags = [...b.tags, ...drop];
    // Added by hand: the user's own now, even if the AI had suggested it.
    setAiTags(b, (b.aiTags ?? []).filter((t) => !clean.includes(t)));
  });
  return undo;
}

function setAiTags(b: Bookmark, aiTags: string[]) {
  if (aiTags.length) b.aiTags = aiTags;
  else delete b.aiTags;
}

/** Add tags the AI suggested, remembering which ones the user didn't choose. For use inside `modify()`. */
export function mergeAiTags(b: Bookmark, tags: string[]) {
  const fresh = [...new Set(tags)].filter((t) => !b.tags.includes(t));
  b.tags = [...b.tags, ...fresh];
  setAiTags(b, [...(b.aiTags ?? []), ...fresh]);
}

/** Take a tag off; returns how to put it back. */
export async function removeTag(ids: string[], tag: string): Promise<TagUndo[]> {
  const undo: TagUndo[] = [];
  await modify(ids, (b) => {
    const at = b.tags.indexOf(tag);
    if (at < 0) return false;
    undo.push({ id: b.id, drop: [], put: [{ tag, at }], ai: b.aiTags?.includes(tag) ? [tag] : [] });
    b.tags = b.tags.filter((t) => t !== tag);
    setAiTags(b, (b.aiTags ?? []).filter((t) => t !== tag));
  });
  return undo;
}

export async function restoreTags(list: TagUndo[]): Promise<number> {
  const byId = new Map(list.map((u) => [u.id, u]));
  const done = await modify([...byId.keys()], (b) => {
    const { only, drop, put, ai } = byId.get(b.id)!;
    if (only !== undefined && !b.tags.includes(only)) return false;
    const tags = b.tags.filter((t) => !drop.includes(t));
    for (const { tag, at } of put) if (!tags.includes(tag)) tags.splice(Math.min(at, tags.length), 0, tag);
    const aiTags = tags.filter((t) => ai.includes(t) || b.aiTags?.includes(t));
    if (tags.join('\n') === b.tags.join('\n') && aiTags.length === (b.aiTags?.length ?? 0)) return false;
    b.tags = tags;
    setAiTags(b, aiTags);
  });
  return done.length;
}

export const addToCollection = (ids: string[], collectionId: string) =>
  modify(ids, (b) => {
    if (b.collections.includes(collectionId)) return false;
    b.collections = [...b.collections, collectionId];
  });

export const removeFromCollection = (ids: string[], collectionId: string) =>
  modify(ids, (b) => {
    if (!b.collections.includes(collectionId)) return false;
    b.collections = b.collections.filter((c) => c !== collectionId);
  });

/** Returns the note as it was, or undefined when nothing changed. `expected`: only while the note is still this one. */
export async function setNote(id: string, note: string, expected?: string): Promise<string | undefined> {
  let before: string | undefined;
  await modify([id], (b) => {
    if (b.note === note || (expected !== undefined && b.note !== expected)) return false;
    before = b.note;
    b.note = note;
  });
  return before;
}

/** Remove posts from twtdash. They stay saved on X, so it is remembered: syncing doesn't add them again. */
export function deleteBookmarks(ids: string[]): Promise<Bookmark[]> {
  return db.transaction('rw', db.bookmarks, db.dismissed, async () => {
    const removed = (await db.bookmarks.bulkGet(ids)).filter((b): b is Bookmark => !!b);
    await db.bookmarks.bulkDelete(ids);
    await dismiss(removed);
    return removed;
  });
}

const CATEGORY_RANK: Record<CategorySource, number> = { rule: 0, author: 0, ai: 1, user: 2 };

/** The post came back on its own (a Full resync, or saved again): what was done to it since stays, and the old work is added. */
function addOldWork(now: Bookmark, old: Bookmark): Bookmark {
  const next: Bookmark = { ...now };
  if (!now.note.trim()) next.note = old.note;
  else if (old.note.trim() && !now.note.includes(old.note)) next.note = `${now.note}\n\n${old.note}`;
  next.tags = [...new Set([...now.tags, ...old.tags])];
  // A tag is the AI's only while the user did not choose it on either copy.
  const chosen = (b: Bookmark, tag: string) => b.tags.includes(tag) && !b.aiTags?.includes(tag);
  setAiTags(next, next.tags.filter((tag) => !chosen(now, tag) && !chosen(old, tag)));
  next.collections = [...new Set([...now.collections, ...old.collections])];
  for (const flag of ['starred', 'read', 'archived'] as const) next[flag] = now[flag] || old[flag];
  if (CATEGORY_RANK[old.categorySource] > CATEGORY_RANK[now.categorySource]) Object.assign(next, { category: old.category, categorySource: old.categorySource });
  if (!now.aiAt && old.aiAt) Object.assign(next, { aiAt: old.aiAt, summary: now.summary ?? old.summary });
  return next;
}

/** Undo of `deleteBookmarks`. */
export function restoreBookmarks(posts: Bookmark[]): Promise<void> {
  return db.transaction('rw', db.bookmarks, db.dismissed, db.collections, db.categories, async () => {
    // A category or collection deleted in the meantime no longer exists to go back to.
    const categories = new Set(await db.categories.toCollection().primaryKeys());
    const collections = new Set(await db.collections.toCollection().primaryKeys());
    const ids = posts.map((b) => b.id);
    const current = await db.bookmarks.bulkGet(ids);
    const updatedAt = await changeTime();
    await db.bookmarks.bulkPut(
      posts.map((old, i) => {
        const now = current[i];
        // The new time makes open pages notice a row they already show.
        const b = now ? { ...addOldWork(now, old), updatedAt } : { ...old };
        b.collections = b.collections.filter((id) => collections.has(id));
        if (categories.size && !categories.has(b.category)) Object.assign(b, { category: FALLBACK_CATEGORY_ID, categorySource: 'rule' });
        return b;
      }),
    );
    await undismiss(ids);
  });
}

/** Rename a tag everywhere; a post that already has the new one keeps one of the two. Returns how to separate them again. */
export async function renameTag(from: string, to: string): Promise<TagUndo[]> {
  const target = normalizeTag(to);
  const undo: TagUndo[] = [];
  if (!target || target === from) return undo;
  await modify(await db.bookmarks.where('tags').equals(from).primaryKeys(), (b) => {
    const at = b.tags.indexOf(from);
    if (at < 0) return false;
    undo.push({ id: b.id, only: target, drop: b.tags.includes(target) ? [] : [target], put: [{ tag: from, at }], ai: [from, target].filter((t) => b.aiTags?.includes(t)) });
    b.tags = [...new Set(b.tags.map((t) => (t === from ? target : t)))];
    // Naming a tag is the user's choice: from now on it is theirs.
    setAiTags(b, (b.aiTags ?? []).filter((t) => t !== from && t !== target));
  });
  return undo;
}

export async function deleteTag(tag: string): Promise<TagUndo[]> {
  return removeTag(await db.bookmarks.where('tags').equals(tag).primaryKeys(), tag);
}

// Collections

export const COLLECTION_COLORS = ['#7C5CFF', '#3B82F6', '#06B6D4', '#10B981', '#84CC16', '#EAB308', '#F97316', '#EF4444', '#EC4899', '#A855F7', '#64748B'];

export async function createCollection(input: Pick<Collection, 'name' | 'emoji' | 'color' | 'icon'> & { description?: string }): Promise<Collection> {
  const order = await db.collections.count();
  const col: Collection = { id: uid('col_'), createdAt: Date.now(), order, ...input, name: input.name.trim() || 'Untitled' };
  await db.collections.add(col);
  return col;
}

/** Edit a row; returns the values it had, or undefined when it is gone. */
function editRow<T extends { id: string }>(table: EntityTable<T, 'id'>, id: string, patch: Partial<T>): Promise<Partial<T> | undefined> {
  return db.transaction('rw', table, async () => {
    const row = await table.get(id as never);
    if (!row) return undefined;
    const keys = Object.keys(patch) as Array<keyof T>;
    await table.update(id as never, patch as never);
    return Object.fromEntries(keys.map((k) => [k, row[k]])) as Partial<T>;
  });
}

/** Undo of an edit: `before` comes back only while the row still says what the edit wrote. */
function restoreRow<T extends { id: string }>(table: EntityTable<T, 'id'>, id: string, before: Partial<T>, wrote: Partial<T>): Promise<number> {
  return db.transaction('rw', table, async () => {
    const row = await table.get(id as never);
    if (!row || (Object.keys(wrote) as Array<keyof T>).some((k) => row[k] !== wrote[k])) return 0;
    await table.update(id as never, before as never);
    return 1;
  });
}

export const updateCollection = (id: string, patch: Partial<Collection>) => editRow(db.collections, id, patch);
export const restoreCollectionFields = (id: string, before: Partial<Collection>, wrote: Partial<Collection>) => restoreRow(db.collections, id, before, wrote);

/** Delete a collection. Its posts stay; returns the row and the posts it held, for Undo. */
export function deleteCollection(id: string): Promise<{ collection: Collection; ids: string[] } | undefined> {
  return db.transaction('rw', db.collections, db.bookmarks, db.dismissed, async () => {
    const collection = await db.collections.get(id);
    if (collection?.xFolderId) await dismissFolder(collection.xFolderId);
    await db.collections.delete(id);
    const ids = await removeFromCollection(await db.bookmarks.where('collections').equals(id).primaryKeys(), id);
    return collection && { collection, ids };
  });
}

/** Undo of `deleteCollection`: the same collection (id, place, X folder), with the posts that still exist. */
export function restoreCollection({ collection, ids }: { collection: Collection; ids: string[] }): Promise<number> {
  return db.transaction('rw', db.collections, db.bookmarks, db.dismissed, async () => {
    if (await db.collections.get(collection.id)) return 0;
    await db.collections.add(collection);
    if (collection.xFolderId) await db.dismissed.delete(folderMark(collection.xFolderId));
    await addToCollection(ids, collection.id);
    return 1;
  });
}

/** Undo of making a collection with these posts. Not once other posts were added to it. */
export function uncreateCollection(id: string, ids: string[]): Promise<number> {
  return db.transaction('rw', db.collections, db.bookmarks, db.dismissed, async () => {
    const own = new Set(ids);
    const members = await db.bookmarks.where('collections').equals(id).primaryKeys();
    if (members.some((m) => !own.has(m))) return 0;
    return (await deleteCollection(id)) ? 1 : 0;
  });
}

// Categories

export async function updateCategory(id: string, patch: Partial<Category>) {
  const before = await editRow(db.categories, id, patch);
  invalidateCategories();
  return before;
}

export async function restoreCategoryFields(id: string, before: Partial<Category>, wrote: Partial<Category>) {
  const n = await restoreRow(db.categories, id, before, wrote);
  invalidateCategories();
  return n;
}

export async function createCategory(input: Pick<Category, 'name' | 'emoji' | 'color' | 'keywords'> & { description?: string }): Promise<Category> {
  const order = (await db.categories.count()) - 1;
  const cat: Category = {
    id: uid('cat_'),
    description: input.description ?? `Posts about ${input.name}.`,
    builtin: false,
    enabled: true,
    order,
    ...input,
  };
  await db.categories.add(cat);
  // Keep "Other" last.
  await db.categories.update(FALLBACK_CATEGORY_ID, { order: order + 1 });
  invalidateCategories();
  return cat;
}

/** Delete a category; its posts move to Other. Returns the row and those posts, for Undo. */
export async function deleteCategory(id: string): Promise<{ category: Category; posts: CategoryChange[] } | undefined> {
  if (id === FALLBACK_CATEGORY_ID) return undefined;
  const gone = await db.transaction('rw', db.categories, db.bookmarks, async () => {
    const category = await db.categories.get(id);
    await db.categories.delete(id);
    const posts: CategoryChange[] = [];
    const to = { category: FALLBACK_CATEGORY_ID, categorySource: 'rule' as const };
    await modify(await db.bookmarks.where('category').equals(id).primaryKeys(), (b) => {
      posts.push({ id: b.id, from: { category: id, categorySource: b.categorySource }, to });
      Object.assign(b, to);
    });
    return category && { category, posts };
  });
  invalidateCategories();
  return gone;
}

/** Undo of `deleteCategory`. Posts the user sorted elsewhere in the meantime stay there. */
export async function restoreCategory({ category, posts }: { category: Category; posts: CategoryChange[] }): Promise<number> {
  const n = await db.transaction('rw', db.categories, db.bookmarks, async () => {
    if (await db.categories.get(category.id)) return 0;
    await db.categories.add(category);
    await restoreCategories(posts);
    return 1;
  });
  invalidateCategories();
  return n;
}

// "Delete everything" lives in ./wipe (it also clears Recall and sync state).
