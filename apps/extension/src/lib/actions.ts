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
import { changeInTurn, settled } from './journal';
import type { Change } from './library-store';
import { forgetNoteTime, takeNote, writeNote } from './note-time';
import type { Bookmark, Category, CategorySource, Collection } from './types';

/**
 * Change stored posts in one transaction: for changes that are part of a larger one, and for code without a screen.
 * What a person does to posts on screen goes through startChange (lib/bulk-write), as a ChangeSpec.
 * Returns what `fn` returned for the posts that changed.
 */
async function modify<U>(ids: string[], fn: Change<U>, wait = true): Promise<U[]> {
  const done: U[] = [];
  if (!ids.length) return done;
  if (wait) await settled();
  return db.transaction('rw', db.bookmarks, async () => {
    // Taken while the table is locked, so times never run behind an earlier write (see library-store).
    const updatedAt = await changeTime();
    await db.bookmarks
      .where('id')
      .anyOf(ids)
      .modify((b) => {
        const u = fn(b);
        if (u === false) return false;
        b.updatedAt = b.editedAt = updatedAt;
        done.push(u);
      });
    return done;
  });
}

/**
 * A change to posts as data, so that a large one can be written down and gone on with later (lib/journal).
 * A page of an older version may find one: a kind keeps its meaning for good.
 */
export type ChangeSpec =
  | { kind: 'flag'; field: Flag; on: boolean; undo?: boolean }
  | { kind: 'category'; category: string }
  | { kind: 'categoriesBack'; changes: CategoryChange[] }
  | { kind: 'tagsAdded'; tags: string[] }
  | { kind: 'tagRemoved'; tag: string }
  | { kind: 'tagsBack'; list: TagUndo[] }
  | { kind: 'collection'; id: string; on: boolean }
  | { kind: 'opened' }
  | { kind: 'imported' };

/** What each kind says about a post it changed: what Undo needs. */
interface UndoOf {
  flag: string;
  category: CategoryChange;
  categoriesBack: string;
  tagsAdded: TagUndo;
  tagRemoved: TagUndo;
  tagsBack: string;
  collection: string;
  opened: string;
  imported: string;
}
export type Undoes<S extends ChangeSpec> = UndoOf[S['kind']];

export function changeOf(spec: ChangeSpec): Change {
  switch (spec.kind) {
    case 'flag':
      return flagChange(spec.field, spec.on, spec.undo);
    case 'category':
      return categoryChange(spec.category);
    case 'categoriesBack':
      return categoriesBack(spec.changes);
    case 'tagsAdded':
      return tagsAdded(spec.tags);
    case 'tagRemoved':
      return tagRemoved(spec.tag);
    case 'tagsBack':
      return tagsBack(spec.list);
    case 'collection':
      return collectionChange(spec.id, spec.on);
    case 'opened':
      return opened;
    case 'imported':
      return importedAgain;
    default:
      // Written down by a newer version.
      return () => false;
  }
}

/** The part of a change that is about these posts. */
export function partOf(spec: ChangeSpec, ids: string[]): ChangeSpec {
  const mine = new Set(ids);
  if (spec.kind === 'categoriesBack') return { ...spec, changes: spec.changes.filter((c) => mine.has(c.id)) };
  if (spec.kind === 'tagsBack') return { ...spec, list: spec.list.filter((u) => mine.has(u.id)) };
  return spec;
}

export type Flag = 'starred' | 'archived' | 'read';
export const flagChange =
  (field: Flag, on: boolean, undo = false): Change<string> =>
  (b) => {
    if (!!b[field] === on) return false;
    b[field] = on ? 1 : 0;
    // Marking it read is a choice made here. Taking "Mark unread" back is not: an old import is still one.
    if (field === 'read' && on && !undo) delete b.imported;
    return b.id;
  };

export const setStarred = (ids: string[], on: boolean) => changeInTurn(ids, { kind: 'flag', field: 'starred', on });
export const setRead = (ids: string[], on: boolean) => changeInTurn(ids, { kind: 'flag', field: 'read', on });
const opened: Change<string> = (b) => {
  if (b.read && !b.imported) return false;
  b.read = 1;
  delete b.imported;
  return b.id;
};
/** The post was really opened. An old bookmark that came in as read counts as opened only from now on. */
export const markOpened = (ids: string[]) => changeInTurn(ids, { kind: 'opened' });
const importedAgain: Change<string> = (b) => {
  if (!b.read || b.imported) return false;
  b.imported = 1;
  return b.id;
};
/** Undo of a Recall answer on an old import: read as it came, and not opened after all. */
export const setImported = (ids: string[]) => changeInTurn(ids, { kind: 'imported' });
export const setArchived = (ids: string[], on: boolean) => changeInTurn(ids, { kind: 'flag', field: 'archived', on });
/** A post taken out of the archive is new to Recall again if "Not useful" there is what archived it. "Done with it" stays. */
export async function unarchived(ids: string[]): Promise<void> {
  if (ids.length) await db.recall.where('id').anyOf(ids).filter((c) => c.state === 'done' && c.lastRating === 'notUseful').delete();
}

/** One post's category before and after an action. */
export interface CategoryChange {
  id: string;
  from: { category: string; categorySource: CategorySource };
  to: { category: string; categorySource: CategorySource };
}

const categoryChange =
  (category: string): Change<CategoryChange> =>
  (b) => {
    if (b.category === category && b.categorySource === 'user') return false;
    const from = { category: b.category, categorySource: b.categorySource };
    const to = { category, categorySource: 'user' as const };
    Object.assign(b, to);
    return { id: b.id, from, to };
  };
export const setCategory = (ids: string[], category: string) => modify(ids, categoryChange(category));

/** Put categories back, with how they were chosen: a post sorted automatically must not stay locked as the user's choice. */
function categoriesBack(changes: CategoryChange[]): Change<string> {
  const byId = new Map(changes.map((c) => [c.id, c]));
  return (b) => {
    const { from, to } = byId.get(b.id)!;
    if (b.category !== to.category || b.categorySource !== to.categorySource) return false;
    Object.assign(b, from);
    return b.id;
  };
}
/** Their old categories, or Other for one that has been deleted since. */
export async function knownCategories(changes: CategoryChange[]): Promise<ChangeSpec & { kind: 'categoriesBack' }> {
  const known = new Set(await db.categories.toCollection().primaryKeys());
  return { kind: 'categoriesBack', changes: changes.map((c) => (known.has(c.from.category) ? c : { ...c, from: { category: FALLBACK_CATEGORY_ID, categorySource: 'rule' } })) };
}

export const MAX_TAG = 40;
export function normalizeTag(tag: string): string {
  const cut = tag.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, MAX_TAG);
  // Not half of an emoji: that is no valid text, and an address cannot be made of it.
  return cut.replace(/[\ud800-\udbff]$/, '').trimEnd();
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

/** Add tags; gives how to take them off again. */
function tagsAdded(tags: string[]): Change<TagUndo> {
  const clean = [...new Set(tags.map(normalizeTag).filter(Boolean))];
  return (b) => {
    const drop = clean.filter((t) => !b.tags.includes(t));
    const ai = clean.filter((t) => b.aiTags?.includes(t));
    if (!drop.length && !ai.length) return false;
    b.tags = [...b.tags, ...drop];
    // Added by hand: the user's own now, even if the AI had suggested it.
    setAiTags(b, (b.aiTags ?? []).filter((t) => !clean.includes(t)));
    return { id: b.id, drop, put: [], ai };
  };
}
export const addTags = (ids: string[], tags: string[]) => modify(ids, tagsAdded(tags));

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

/** Like `mergeAiTags`, but tags from an earlier AI answer that are not in this one go. The user's own stay. */
export function replaceAiTags(b: Bookmark, tags: string[]) {
  const stale = new Set((b.aiTags ?? []).filter((t) => !tags.includes(t)));
  if (stale.size) {
    b.tags = b.tags.filter((t) => !stale.has(t));
    setAiTags(b, b.aiTags!.filter((t) => !stale.has(t)));
  }
  mergeAiTags(b, tags);
}

/** Take a tag off; gives how to put it back. */
const tagRemoved =
  (tag: string): Change<TagUndo> =>
  (b) => {
    const at = b.tags.indexOf(tag);
    if (at < 0) return false;
    const ai = b.aiTags?.includes(tag) ? [tag] : [];
    b.tags = b.tags.filter((t) => t !== tag);
    setAiTags(b, (b.aiTags ?? []).filter((t) => t !== tag));
    return { id: b.id, drop: [], put: [{ tag, at }], ai };
  };
export const removeTag = (ids: string[], tag: string) => modify(ids, tagRemoved(tag));

function tagsBack(list: TagUndo[]): Change<string> {
  const byId = new Map(list.map((u) => [u.id, u]));
  return (b) => {
    const { only, drop, put, ai } = byId.get(b.id)!;
    if (only !== undefined && !b.tags.includes(only)) return false;
    const tags = b.tags.filter((t) => !drop.includes(t));
    for (const { tag, at } of put) if (!tags.includes(tag)) tags.splice(Math.min(at, tags.length), 0, tag);
    const aiTags = tags.filter((t) => ai.includes(t) || b.aiTags?.includes(t));
    if (tags.join('\n') === b.tags.join('\n') && aiTags.length === (b.aiTags?.length ?? 0)) return false;
    b.tags = tags;
    setAiTags(b, aiTags);
    return b.id;
  };
}

const collectionChange =
  (collectionId: string, on: boolean): Change<string> =>
  (b) => {
    if (b.collections.includes(collectionId) === on) return false;
    b.collections = on ? [...b.collections, collectionId] : b.collections.filter((c) => c !== collectionId);
    return b.id;
  };
export const addToCollection = (ids: string[], collectionId: string) => modify(ids, collectionChange(collectionId, true));
export const removeFromCollection = (ids: string[], collectionId: string) => modify(ids, collectionChange(collectionId, false));

/** Returns the note as it was, or undefined when nothing changed. `expected`: only while the note is still this one. */
export async function setNote(id: string, note: string, expected?: string): Promise<string | undefined> {
  const [before] = await modify([id], (b) => {
    if (b.note === note || (expected !== undefined && b.note !== expected)) return false;
    const was = b.note;
    writeNote(b, note, Date.now());
    // Undo that empties a note says nothing about the notes of other copies: a restore may still fill it in.
    if (expected !== undefined && !note.trim()) forgetNoteTime(b);
    return was;
    // No large change is about notes, so this one need not wait for them.
  }, false);
  return before;
}

/** Remove posts from twtdash. They stay saved on X, so it is remembered: syncing doesn't add them again. */
export async function deleteBookmarks(ids: string[]): Promise<Bookmark[]> {
  await settled();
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
  if (!now.note.trim()) takeNote(next, old);
  else if (old.note.trim() && !now.note.includes(old.note)) {
    next.note = `${now.note}\n\n${old.note}`;
    forgetNoteTime(next);
  }
  next.tags = [...new Set([...now.tags, ...old.tags])];
  // A tag is the AI's only while the user did not choose it on either copy.
  const chosen = (b: Bookmark, tag: string) => b.tags.includes(tag) && !b.aiTags?.includes(tag);
  setAiTags(next, next.tags.filter((tag) => !chosen(now, tag) && !chosen(old, tag)));
  next.collections = [...new Set([...now.collections, ...old.collections])];
  for (const flag of ['starred', 'read', 'archived'] as const) next[flag] = now[flag] || old[flag];
  // Opened on either copy is opened.
  const opened = (b: Bookmark) => b.read === 1 && !b.imported;
  if (opened(now) || opened(old)) delete next.imported;
  else if (old.imported) next.imported = 1;
  if (CATEGORY_RANK[old.categorySource] > CATEGORY_RANK[now.categorySource]) Object.assign(next, { category: old.category, categorySource: old.categorySource });
  if (!now.aiAt && old.aiAt) Object.assign(next, { aiAt: old.aiAt, summary: now.summary ?? old.summary });
  return next;
}

/** Undo of `deleteBookmarks`. */
export async function restoreBookmarks(posts: Bookmark[]): Promise<void> {
  await settled();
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
  if (!target || target === from) return [];
  await settled();
  return modify(await db.bookmarks.where('tags').equals(from).primaryKeys(), (b) => {
    const at = b.tags.indexOf(from);
    if (at < 0) return false;
    const undo: TagUndo = { id: b.id, only: target, drop: b.tags.includes(target) ? [] : [target], put: [{ tag: from, at }], ai: [from, target].filter((t) => b.aiTags?.includes(t)) };
    b.tags = [...new Set(b.tags.map((t) => (t === from ? target : t)))];
    // Naming a tag is the user's choice: from now on it is theirs.
    setAiTags(b, (b.aiTags ?? []).filter((t) => t !== from && t !== target));
    return undo;
  });
}

export async function deleteTag(tag: string): Promise<TagUndo[]> {
  await settled();
  return removeTag(await db.bookmarks.where('tags').equals(tag).primaryKeys(), tag);
}

// Collections

export const COLLECTION_COLORS = ['#7C5CFF', '#3B82F6', '#06B6D4', '#10B981', '#84CC16', '#EAB308', '#F97316', '#EF4444', '#EC4899', '#A855F7', '#64748B'];

export async function createCollection(input: Pick<Collection, 'name' | 'emoji' | 'color' | 'icon'> & { description?: string; id?: string }): Promise<Collection> {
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
export async function deleteCollection(id: string): Promise<{ collection: Collection; ids: string[] } | undefined> {
  await settled();
  return db.transaction('rw', db.collections, db.bookmarks, db.dismissed, async () => {
    const collection = await db.collections.get(id);
    if (collection?.xFolderId) await dismissFolder(collection.xFolderId);
    await db.collections.delete(id);
    const ids = await removeFromCollection(await db.bookmarks.where('collections').equals(id).primaryKeys(), id);
    return collection && { collection, ids };
  });
}

/** Undo of `deleteCollection`: the same collection (id, place, X folder), with the posts that still exist. */
export async function restoreCollection({ collection, ids }: { collection: Collection; ids: string[] }): Promise<number> {
  await settled();
  return db.transaction('rw', db.collections, db.bookmarks, db.dismissed, async () => {
    if (await db.collections.get(collection.id)) return 0;
    await db.collections.add(collection);
    if (collection.xFolderId) await db.dismissed.delete(folderMark(collection.xFolderId));
    await addToCollection(ids, collection.id);
    return 1;
  });
}

/** Undo of making a collection with these posts. Not once other posts were added to it. */
export async function uncreateCollection(id: string, ids: string[]): Promise<number> {
  await settled();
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
  const cat = await db.transaction('rw', db.categories, async () => {
    // After the last one there is, not after as many as there are: deleting a category leaves a gap in the numbers.
    const order = (await db.categories.toArray()).reduce((max, c) => (c.id === FALLBACK_CATEGORY_ID ? max : Math.max(max, c.order)), -1) + 1;
    const row: Category = {
      id: uid('cat_'),
      description: input.description ?? `Posts about ${input.name}.`,
      builtin: false,
      enabled: true,
      order,
      ...input,
    };
    await db.categories.add(row);
    // Keep "Other" last.
    await db.categories.update(FALLBACK_CATEGORY_ID, { order: order + 1 });
    return row;
  });
  invalidateCategories();
  return cat;
}

/** Delete a category; its posts move to Other. Returns the row and those posts, for Undo. */
export async function deleteCategory(id: string): Promise<{ category: Category; posts: CategoryChange[] } | undefined> {
  if (id === FALLBACK_CATEGORY_ID) return undefined;
  await settled();
  const gone = await db.transaction('rw', db.categories, db.bookmarks, async () => {
    const category = await db.categories.get(id);
    await db.categories.delete(id);
    const to = { category: FALLBACK_CATEGORY_ID, categorySource: 'rule' as const };
    const posts = await modify(await db.bookmarks.where('category').equals(id).primaryKeys(), (b): CategoryChange => {
      const from = { category: id, categorySource: b.categorySource };
      Object.assign(b, to);
      return { id: b.id, from, to };
    });
    return category && { category, posts };
  });
  invalidateCategories();
  return gone;
}

/** Undo of `deleteCategory`. Posts the user sorted elsewhere in the meantime stay there. */
export async function restoreCategory({ category, posts }: { category: Category; posts: CategoryChange[] }): Promise<number> {
  await settled();
  const n = await db.transaction('rw', db.categories, db.bookmarks, async () => {
    if (await db.categories.get(category.id)) return 0;
    await db.categories.add(category);
    await modify(posts.map((p) => p.id), categoriesBack((await knownCategories(posts)).changes));
    return 1;
  });
  invalidateCategories();
  return n;
}

// "Delete everything" lives in ./wipe (it also clears Recall and sync state).
