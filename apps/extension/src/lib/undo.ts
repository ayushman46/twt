import { onWipe } from './wipe-signal';

/**
 * Undo stack for library actions (star, read, archive, tags, collections, delete).
 * `z` / Ctrl+Z pops the newest entry; a toast's Undo button takes its own entry.
 */
export interface UndoEntry {
  id: number;
  /** What was done, already translated ("Archived 4 posts"). */
  label: string;
  /** Post ids the action touched, so focus can return to one of them. */
  ids: string[];
  /** Puts things back. 0 means there was nothing left to put back: something else changed it since. */
  run: () => Promise<unknown> | unknown;
}

const LIMIT = 30;
let seq = 0;
let stack: UndoEntry[] = [];

export function pushUndo(entry: Omit<UndoEntry, 'id'>): UndoEntry {
  const e = { ...entry, id: ++seq };
  stack = [...stack, e].slice(-LIMIT);
  return e;
}

/** Remove and return the newest entry. */
export function popUndo(): UndoEntry | undefined {
  const e = stack[stack.length - 1];
  if (e) stack = stack.slice(0, -1);
  return e;
}

/** Remove and return a specific entry (a toast's own Undo), wherever it sits in the stack. */
export function takeUndo(id: number): UndoEntry | undefined {
  const e = stack.find((x) => x.id === id);
  if (e) stack = stack.filter((x) => x.id !== id);
  return e;
}

/** The newest entry, left where it is. */
export function peekUndo(): UndoEntry | undefined {
  return stack[stack.length - 1];
}

/** Put an entry that could not run back in its place, by age. */
export function returnUndo(e: UndoEntry) {
  stack = [...stack.filter((x) => x.id < e.id), e, ...stack.filter((x) => x.id > e.id)].slice(-LIMIT);
}

export function undoSize(): number {
  return stack.length;
}

export function clearUndo() {
  stack = [];
}

/** After "Delete everything": no Undo, in any open tab, may write old posts back. */
onWipe(clearUndo);
