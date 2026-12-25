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

export function undoSize(): number {
  return stack.length;
}

export function clearUndo() {
  stack = [];
}

/** Other dashboard tabs hold their own stacks. */
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('twtdash:undo');
if (channel) {
  channel.onmessage = (e) => {
    if (e.data === 'clear') clearUndo();
  };
  // Node (tests): don't keep the process alive.
  (channel as { unref?: () => void }).unref?.();
}

/** After "Delete everything": no Undo, in any open tab, may write old posts back. */
export function clearUndoEverywhere() {
  clearUndo();
  channel?.postMessage('clear');
}

/**
 * Groups ids by their previous boolean value so an undo can restore a mixed selection exactly:
 * starring 3 posts where 1 was already starred un-stars only the other 2.
 */
export function splitByPrevious<T extends { id: string }>(items: T[], get: (x: T) => unknown): { wasOn: string[]; wasOff: string[] } {
  const wasOn: string[] = [];
  const wasOff: string[] = [];
  for (const x of items) (get(x) ? wasOn : wasOff).push(x.id);
  return { wasOn, wasOff };
}
