/**
 * When a note was last written. `editedAt` cannot say it: a star or a tag moves that too, so a restore could take an
 * old note for the newer one. Only the note's own time is compared.
 *
 * An older version of twtdash changes a note without knowing of its time, and keeps the time as it was. A checksum of
 * the text shows that: a time that belongs to another text counts as none.
 */
import type { Bookmark } from './types';

type Noted = Pick<Bookmark, 'note' | 'noteAt' | 'noteSum'>;

const DAY_MS = 86_400_000;

function sumOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Write a note the user changed at this time. */
export function writeNote(b: Noted, note: string, at: number) {
  b.note = note;
  // A clock that was set back must not make the newer note look like the older one.
  b.noteAt = Math.max(at, (b.noteAt ?? 0) + 1);
  b.noteSum = sumOf(note);
}

export function forgetNoteTime(b: Partial<Noted>) {
  delete b.noteAt;
  delete b.noteSum;
}

/** Take over the note of another copy, with its time. */
export function takeNote(to: Noted, from: Noted) {
  to.note = from.note;
  forgetNoteTime(to);
  if (from.noteAt !== undefined) to.noteAt = from.noteAt;
  if (from.noteSum !== undefined) to.noteSum = from.noteSum;
}

/** When this very text was written, if that is known. Not from a clock that was days ahead. */
const timeOf = (b: Noted) => (b.noteAt !== undefined && b.noteAt <= Date.now() + DAY_MS && b.noteSum === sumOf(b.note) ? b.noteAt : undefined);

const parts = (note: string) => note.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
/** All of this note is in the other one: as it is, or as the parts of an earlier joining, in any order. */
function holds(note: string, other: string): boolean {
  if (note.includes(other)) return true;
  const have = new Set(parts(note));
  return parts(other).every((p) => have.has(p));
}

/**
 * Which note a post has after a restore. `sameRow`: both are copies of one row, so a note changed here since stays as it
 * is, also when it was emptied. In every other case no words go, a later note from the file included: the longer note if
 * it holds the other one, otherwise both. A restore never takes away what is written here.
 */
export function mergeNote(next: Noted, mine: Noted, theirs: Noted & { updatedAt: number }, sameRow: boolean) {
  if (!theirs.note.trim()) return;
  // Backups from before notes had a time: no note in them is newer than the last change of its row.
  const [here, there] = sameRow ? [timeOf(mine), timeOf(theirs) ?? theirs.updatedAt] : [];
  if (here !== undefined && here > there!) return;
  if (!mine.note.trim()) takeNote(next, theirs);
  else if (holds(mine.note, theirs.note)) return;
  else if (holds(theirs.note, mine.note)) takeNote(next, theirs);
  else {
    // Only what is missing: two computers that restore each other must not double the rest every time.
    const have = new Set(parts(mine.note));
    next.note = [mine.note, ...parts(theirs.note).filter((p) => !have.has(p))].join('\n\n');
    forgetNoteTime(next);
  }
}
