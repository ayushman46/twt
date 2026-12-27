/**
 * Bulk changes that are promised but not in every post yet.
 *
 * Rewriting a post takes about a millisecond (every index entry it has is written again), so thousands take many seconds
 * whatever is done, and a page can be closed at any moment of them. A large change is therefore first written down whole,
 * in one step: which posts, and what to do. That takes a moment, and from then on it counts as done. The posts follow in
 * parts of 500; each part leaves the journal in the same transaction that changes its posts, so none is done twice or
 * lost. Whoever finds something in the journal goes on with it: this page, the background, or the next start.
 *
 * Code that reads or writes posts outside a change like this one calls `settled` first.
 */
import Dexie from 'dexie';
import { changeOf, partOf, unarchived, type ChangeSpec } from './actions';
import { db, uid } from './db';
import { changeTime } from './ingest';
import type { Change } from './library-store';
import type { Bookmark } from './types';

export const CHUNK = 500;

/** Some posts of a change, in the order in which they were asked for. */
export interface JournalPart {
  seq?: number;
  /** The change it belongs to. */
  op: string;
  spec: ChangeSpec;
  ids: string[];
}

/** What a page shows of the changes that are on their way. Set by lib/bulk-write; the background has no screen. */
export const screen: {
  /** The time of a part, before it is committed. */
  claim?: (part: JournalPart, time: number) => void;
  /** A part is stored: its posts as they are now. */
  stored?: (part: JournalPart, rows: Bookmark[]) => void;
  /** The journal is empty. */
  done?: () => Promise<void> | void;
  /** Posts of a change that an earlier page had begun are stored. */
  resumed?: (count: number) => void;
  /** It could not go on. The rest stays in the journal. */
  failed?: (error: unknown) => void;
} = {};

/** What a part does to a post. A damaged part or post is passed over: it must not hold up the library, or the others, at every start. */
export function changeIn(spec: ChangeSpec): Change {
  const skip = (e: unknown) => {
    console.error('[twtdash] part of a change was passed over', e);
    return false as const;
  };
  try {
    const fn = changeOf(spec);
    return (b) => {
      try {
        return fn(b);
      } catch (e) {
        return skip(e);
      }
    };
  } catch (e) {
    skip(e);
    return () => false;
  }
}

/** Change these posts inside the caller's transaction. Gives them as they are afterwards, and what the change says about each it changed. */
export async function writeRows<U>(ids: string[], spec: ChangeSpec, onTime?: (time: number) => void, careful = false): Promise<{ rows: Bookmark[]; done: U[] }> {
  const fn = (careful ? changeIn(spec) : changeOf(spec)) as Change<U>;
  // Taken while the table is locked: later than every write before it, and nobody else's.
  const at = await changeTime();
  onTime?.(at);
  const done: U[] = [];
  const changed: Bookmark[] = [];
  const rows = (await db.bookmarks.bulkGet(ids)).flatMap((b) => {
    if (!b) return [];
    const next = { ...b };
    const u = fn(next);
    if (u === false) return [b];
    next.updatedAt = next.editedAt = at;
    changed.push(next);
    done.push(u);
    return [next];
  });
  if (changed.length) await db.bookmarks.bulkPut(changed);
  if (changed.length && spec.kind === 'flag' && spec.field === 'archived' && !spec.on) await unarchived(changed.map((b) => b.id));
  return { rows, done };
}

/** Tables a change needs (collections: for one that is made together with what goes into it). */
export const WRITES = [db.bookmarks, db.recall, db.journal, db.collections];

/** What the journal still holds, oldest first. */
export const pending = (): PromiseLike<JournalPart[]> => db.journal.orderBy(':id').toArray((parts) => parts.map(readable));
const readable = (p: JournalPart): JournalPart => (Array.isArray(p.ids) ? p : { ...p, ids: [] });

/** These posts as the changes on their way (`pending`, read in the same transaction) will leave them. */
export function promised(rows: Bookmark[], waiting: JournalPart[]): Bookmark[] {
  if (!waiting.length) return rows;
  const wanted = new Set(rows.map((b) => b.id));
  const changes = new Map<string, Change[]>();
  for (const p of waiting) {
    const fn = changeIn(p.spec);
    for (const id of p.ids) {
      if (!wanted.has(id)) continue;
      const list = changes.get(id);
      if (list) list.push(fn);
      else changes.set(id, [fn]);
    }
  }
  return rows.map((row) => {
    let b = row;
    for (const fn of changes.get(row.id) ?? []) {
      const next = { ...b };
      if (fn(next) !== false) b = next;
    }
    return b;
  });
}

/** Every post, never with half a change: also while one is being stored, or cannot be (a full disk must not spoil a backup). */
export const everyPost = (): Promise<Bookmark[]> =>
  db.transaction('r', db.bookmarks, db.journal, async () => {
    const waiting = await pending();
    return promised(await db.bookmarks.toArray(), waiting);
  });

/** A change to a few posts by code without Undo. It takes its turn after the ones on their way, so that what was asked for last wins. */
export async function changeInTurn(ids: string[], spec: ChangeSpec): Promise<string[]> {
  if (!ids.length) return [];
  const { done, waits } = await db.transaction('rw', WRITES, async () => {
    if (!(await db.journal.count())) return { done: (await writeRows<string>(ids, spec)).done, waits: false };
    await promise(uid('op_'), spec, ids, CHUNK);
    return { done: ids, waits: true };
  });
  if (waits) void drain();
  return done;
}

/** Write a large change down. Runs inside the caller's transaction. */
export async function promise(op: string, spec: ChangeSpec, ids: string[], size: number): Promise<void> {
  const parts: JournalPart[] = [];
  for (let i = 0; i < ids.length; i += size) {
    const part = ids.slice(i, i + size);
    parts.push({ op, spec: partOf(spec, part), ids: part });
  }
  await db.journal.bulkAdd(parts);
}

const TRIES = 3;
let running: Promise<void> | undefined;
let again = false;
let watchers: Array<(left: number) => void> = [];

/** Store what is in the journal. Only one page or the background does it at a time; the others wait for their turn, and take over from one that was closed. */
export function drain(): Promise<void> {
  again = true;
  return (running ??= run());
}

async function run(): Promise<void> {
  try {
    // Something may be added while the last part is being stored.
    while (again) {
      again = false;
      await (globalThis.navigator?.locks ? navigator.locks.request('twtdash:journal', work) : work());
    }
  } finally {
    running = undefined;
  }
}

async function work(): Promise<void> {
  let failures = 0;
  for (;;) {
    try {
      const part = await next();
      if (!part) break;
      failures = 0;
      if (watchers.length) {
        const left = (await pending()).reduce((n, p) => n + p.ids.length, 0);
        for (const w of watchers) w(left);
      }
    } catch (error) {
      if (++failures < TRIES) {
        await new Promise((r) => setTimeout(r, 300 * failures));
        continue;
      }
      console.error('[twtdash] a bulk change waits for the next start', error);
      screen.failed?.(error);
      return;
    }
  }
  await screen.done?.();
}

async function next(): Promise<JournalPart | undefined> {
  const stored = await db.transaction('rw', WRITES, async () => {
    const first = await db.journal.orderBy(':id').first();
    if (!first) return undefined;
    const part = readable(first);
    const { rows } = await writeRows(part.ids, part.spec, (time) => screen.claim?.(part, time), true);
    await db.journal.delete(part.seq!);
    return { part, rows };
  });
  if (stored) screen.stored?.(stored.part, stored.rows);
  return stored?.part;
}

/** Wait until every post is as the screen shows it. `onLeft`: how many posts are still to come. */
export async function settled(onLeft?: (left: number) => void): Promise<void> {
  // Inside a transaction its caller has waited, and waiting here would end it.
  if (Dexie.currentTransaction || !(await db.journal.count())) return;
  if (onLeft) watchers.push(onLeft);
  try {
    await drain();
  } finally {
    watchers = watchers.filter((w) => w !== onLeft);
  }
}
