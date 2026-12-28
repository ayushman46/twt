import { db } from './db';
import { changeTime } from './ingest';
import { writeNote } from './note-time';
import type { Bookmark } from './types';

export type StoredNote = Pick<Bookmark, 'note' | 'updatedAt'>;

function merge(stored: string, text: string, seen?: string[]): string {
  if (!seen || seen.includes(stored) || !stored.trim()) return text;
  // Nothing to add, or already below it (a draft stored a second time).
  if (!text || stored === text || stored.endsWith(`\n\n${text}`)) return stored;
  return `${stored}\n\n${text}`;
}

/**
 * Write a post's note. `seen` is what the writer knew to be stored: any other text there was written
 * elsewhere (another tab) and has not been read, so it is kept and the new text goes below it.
 * Resolves to what is stored now and what was before, or undefined when the post is gone.
 */
export async function storeNote(id: string, text: string, seen?: string[]): Promise<(StoredNote & { before: string }) | undefined> {
  let row: Bookmark | undefined;
  let before = '';
  await db.transaction('rw', db.bookmarks, async () => {
    // Taken while the table is locked, so times never run behind an earlier write (see library-store).
    const updatedAt = await changeTime();
    await db.bookmarks.where('id').equals(id).modify((b) => {
      row = b;
      before = b.note;
      const note = merge(b.note, text.trim() ? text : '', seen);
      if (note === b.note) return false;
      writeNote(b, note, updatedAt);
      b.updatedAt = b.editedAt = updatedAt;
    });
  });
  return row && { note: row.note, updatedAt: row.updatedAt, before };
}
