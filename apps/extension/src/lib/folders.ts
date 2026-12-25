/** Collections that mirror X bookmark folders (X Premium). */
import { db, uid } from './db';
import type { Collection } from './types';

const UNNAMED = 'X folder';

/**
 * The collection of an X folder, created on first sight. The folder's name and its first posts arrive
 * at almost the same time: one transaction, so the second capture finds what the first one added.
 */
export async function ensureFolderCollection(folderId: string, name?: string): Promise<Collection | undefined> {
  if (!folderId) return undefined;
  return db.transaction('rw', db.collections, async () => {
    const existing = await db.collections.where('xFolderId').equals(folderId).first();
    if (existing) {
      if (name && existing.name !== name) await db.collections.update(existing.id, { name });
      return existing;
    }
    const col: Collection = {
      id: uid('col_'),
      name: name ?? UNNAMED,
      emoji: '',
      icon: 'folder',
      color: '#7C5CFF',
      description: 'Imported from your X bookmark folders',
      xFolderId: folderId,
      createdAt: Date.now(),
      order: await db.collections.count(),
    };
    await db.collections.add(col);
    return col;
  });
}

/** Earlier versions could create two collections for one X folder: join them, keeping every post. */
export async function mergeDuplicateFolders(): Promise<number> {
  return db.transaction('rw', db.collections, db.bookmarks, async () => {
    const byFolder = new Map<string, Collection[]>();
    for (const c of await db.collections.toArray()) if (c.xFolderId) byFolder.set(c.xFolderId, [...(byFolder.get(c.xFolderId) ?? []), c]);
    let merged = 0;
    for (const cols of byFolder.values()) {
      if (cols.length < 2) continue;
      // The one with the folder's real name, else the oldest.
      cols.sort((a, b) => Number(a.name === UNNAMED) - Number(b.name === UNNAMED) || a.createdAt - b.createdAt);
      const [keep, ...extra] = cols as [Collection, ...Collection[]];
      const gone = new Set(extra.map((c) => c.id));
      await db.bookmarks
        .where('collections')
        .anyOf([...gone])
        .distinct()
        .modify((b) => {
          b.collections = [...new Set(b.collections.map((id) => (gone.has(id) ? keep.id : id)))];
          b.updatedAt = Date.now();
        });
      await db.collections.bulkDelete([...gone]);
      merged += gone.size;
    }
    return merged;
  });
}
