/**
 * Changing posts: on screen at once, in the database right after, 500 at a time so that nobody waits for thousands.
 *
 * The rows a transaction really changed come back with what Undo needs. If one fails, everything from there on goes back
 * to how the database has it, and what was stored before stays and can be undone.
 */
import { db } from './db';
import { changeTime } from './ingest';
import { bookmarkStore, type Change } from './library-store';
import type { Bookmark } from './types';
import { onWipe } from './wipe-signal';

export const CHUNK = 500;

export interface Outcome<U> {
  done: U[];
  /** Why the rest was not stored. */
  error?: unknown;
}
export type Store<U> = (onProgress?: (done: number, total: number) => void) => Promise<Outcome<U>>;

/** Goes up with every "Delete everything": a write that began before it stops. */
let wipes = 0;
onWipe(() => {
  wipes++;
  bookmarkStore.forgetChanges();
});

/** Shows the change now; the returned function stores it. `size`: for tests (fake-indexeddb takes about 8 ms a row). */
export function startChange<U>(ids: string[], fn: Change<U>, size = CHUNK): Store<U> {
  const all = [...new Set(ids)];
  const change = bookmarkStore.patch(all, fn);
  const began = wipes;
  return async (onProgress) => {
    const done: U[] = [];
    for (let i = 0; i < all.length; i += size) {
      if (began !== wipes) return { done: [] };
      const part = all.slice(i, i + size);
      const undo: U[] = [];
      const rows: Bookmark[] = [];
      let time: number | undefined;
      try {
        await db.transaction('rw', db.bookmarks, async () => {
          // Taken while the table is locked: later than every write before it, and nobody else's.
          const at = await changeTime();
          time = at;
          bookmarkStore.claim(at);
          await db.bookmarks
            .where('id')
            .anyOf(part)
            .modify((b) => {
              const u = fn(b);
              if (u === false) return false;
              b.updatedAt = b.editedAt = at;
              undo.push(u);
              rows.push({ ...b });
            });
        });
      } catch (error) {
        const now = await db.bookmarks.bulkGet(all.slice(i)).catch(() => undefined);
        if (began === wipes) bookmarkStore.rollBack(change, now?.filter((b): b is Bookmark => !!b), time);
        return { done, error };
      }
      if (began !== wipes) return { done: [] };
      bookmarkStore.stored(change, part, rows);
      for (const u of undo) done.push(u);
      onProgress?.(Math.min(i + size, all.length), all.length);
    }
    return { done };
  };
}
