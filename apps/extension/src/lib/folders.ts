/** Collections that mirror X bookmark folders (X Premium). */
import { changeTime } from './ingest';
import { db, uid } from './db';
import { folderMark } from './dismissed';
import type { Collection } from './types';

const UNNAMED = 'X folder';

/**
 * The collection of an X folder, created on first sight. The folder's name and its first posts arrive
 * at almost the same time: one transaction, so the second capture finds what the first one added.
 * The user's edits win: a collection they renamed keeps its name, one they deleted is not made again (undefined).
 */
export async function ensureFolderCollection(folderId: string, name?: string): Promise<Collection | undefined> {
  if (!folderId) return undefined;
  return db.transaction('rw', db.collections, db.dismissed, async () => {
    const existing = await db.collections.where('xFolderId').equals(folderId).first();
    if (existing) {
      if (!name || name === existing.xFolderName) return existing;
      // Collections from before X's name was kept: a different name may be the user's, so it stays.
      const patch: Partial<Collection> = { xFolderName: name };
      if (existing.name === UNNAMED || existing.name === existing.xFolderName) patch.name = name;
      await db.collections.update(existing.id, patch);
      return { ...existing, ...patch };
    }
    if (await db.dismissed.get(folderMark(folderId))) return undefined;
    const col: Collection = {
      id: uid('col_'),
      name: name ?? UNNAMED,
      emoji: '',
      icon: 'folder',
      color: '#7C5CFF',
      description: 'Imported from your X bookmark folders',
      xFolderId: folderId,
      ...(name ? { xFolderName: name } : {}),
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
      const updatedAt = await changeTime();
      await db.bookmarks
        .where('collections')
        .anyOf([...gone])
        .distinct()
        .modify((b) => {
          b.collections = [...new Set(b.collections.map((id) => (gone.has(id) ? keep.id : id)))];
          b.updatedAt = updatedAt;
        });
      await db.collections.bulkDelete([...gone]);
      merged += gone.size;
    }
    return merged;
  });
}
