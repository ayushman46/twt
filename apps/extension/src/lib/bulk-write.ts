/**
 * Changing posts: on screen at once, in the database right after.
 *
 * Up to 500 posts are changed in one transaction. More are written down in the journal in one (see ./journal), which is as
 * good as done: the posts follow, also when the page is closed meanwhile. Either way it is all of them or none.
 */
import { changeOf, type ChangeSpec, type Undoes } from './actions';
import { db, uid } from './db';
import { changeIn, CHUNK, drain, pending, promise, promised, screen, WRITES, writeRows } from './journal';
import { bookmarkStore, type Change, type OpenChange } from './library-store';
import { send } from './messages';
import type { Bookmark } from './types';
import { onWipe } from './wipe-signal';

export { CHUNK };

export interface Outcome<U> {
  done: U[];
  /** The change in the journal, for `instead`. */
  op?: string;
  /** Why nothing was stored. */
  error?: unknown;
}
export type Store<U> = () => Promise<Outcome<U>>;

/** The collection or category the posts were to go into has been deleted, in another tab: nothing was stored. */
export class TargetGone extends Error {
  constructor() {
    super('The collection or category is gone');
  }
}

/** Looked up in the transaction that writes the posts, so that it cannot go in between. */
async function checkTarget(spec: ChangeSpec) {
  if (spec.kind === 'collection' && spec.on && !(await db.collections.get(spec.id))) throw new TargetGone();
  // None at all: they are not made yet, as in a library that is being set up.
  if (spec.kind === 'category' && !(await db.categories.get(spec.category)) && (await db.categories.count())) throw new TargetGone();
}

/** Goes up with every "Delete everything": a write that began before it stops. */
let wipes = 0;
/** Changes on screen whose posts come from the journal. */
const onTheirWay = new Map<string, OpenChange>();
onWipe(() => {
  wipes++;
  onTheirWay.clear();
  bookmarkStore.forgetChanges();
});

const found = (rows: Array<Bookmark | undefined>) => rows.filter((b): b is Bookmark => !!b);

// Of a change that another page began, the posts come in as any that change elsewhere.
screen.claim = (part, time) => onTheirWay.has(part.op) && bookmarkStore.claim(time);
screen.stored = (part, rows) => {
  const change = onTheirWay.get(part.op);
  if (change) bookmarkStore.stored(change, part.ids, rows);
};
screen.done = async () => {
  // Posts that another page stored, or whose change was taken back there: as the database has them.
  const rest = [...onTheirWay];
  // Looked at after that list was made: a change may have come in this moment.
  const waiting = new Set((await pending()).map((p) => p.op));
  for (const [op, change] of rest) {
    if (waiting.has(op) || onTheirWay.get(op) !== change) continue;
    if (change.ids.size) bookmarkStore.rollBack(change, found(await db.bookmarks.bulkGet([...change.ids])));
    onTheirWay.delete(op);
  }
};

/**
 * Shows the change now; the returned function stores it. `instead`: the change this one takes back; if it is the last one
 * in the journal, what is left of it need not be done first. `also`: stored in the same transaction, also when there are no posts.
 */
export function startChange<S extends ChangeSpec>(ids: string[], spec: S, { size = CHUNK, instead, also }: { size?: number; instead?: string; also?: () => Promise<void> } = {}): Store<Undoes<S>> {
  type U = Undoes<S>;
  const all = [...new Set(ids)];
  const fn = changeOf(spec) as Change<U>;
  const change = bookmarkStore.patch(all, fn);
  const began = wipes;
  return async () => {
    if ((!all.length && !also) || began !== wipes) return { done: [] };
    let time: number | undefined;
    try {
      const wrote = await db.transaction('rw', [...WRITES, db.categories], async () => {
        await also?.();
        await checkTarget(spec);
        const waiting = await pending();
        if (!waiting.length && all.length <= size) return { ...(await writeRows<U>(all, spec, (at) => bookmarkStore.claim((time = at)))), op: undefined, dropped: false, changes: new Set<string>() };

        // Nothing is written to the posts yet: what the change will do to each is worked out on them as they will be by then.
        const rows = found(await db.bookmarks.bulkGet(all));
        const done: U[] = [];
        const changes = new Set<string>();
        for (const row of promised(rows, waiting)) {
          const b = { ...row };
          const u = fn(b);
          if (u === false) continue;
          done.push(u);
          changes.add(b.id);
        }
        const dropped = !!instead && done.length > 0 && waiting.at(-1)?.op === instead;
        if (dropped) await db.journal.where('op').equals(instead).delete();
        const op = uid('op_');
        if (changes.size) await promise(op, spec, [...changes], size);
        return { rows, done, op, dropped, changes };
      });
      if (began !== wipes) return { done: [] };
      if (!wrote.op) {
        bookmarkStore.stored(change, all, wrote.rows);
        // Changes this page could not finish, and another one did since: they must not cover this one.
        if (onTheirWay.size) await screen.done?.();
        return { done: wrote.done };
      }
      const { changes } = wrote;
      onTheirWay.set(wrote.op, change);
      const old = wrote.dropped ? onTheirWay.get(instead!) : undefined;
      if (old) {
        onTheirWay.delete(instead!);
        bookmarkStore.rollBack(old, wrote.rows);
      }
      // The others are as they should be already.
      bookmarkStore.stored(change, all.filter((id) => !changes.has(id)), wrote.rows.filter((b) => !changes.has(b.id)));
      void drain();
      // If this page is closed the background goes on with it. (Without one, as in the preview, the next start does.)
      if (all.length > size) void send('library/finish', {}).catch(() => undefined);
      return { done: wrote.done, op: wrote.op };
    } catch (error) {
      const now = await db.bookmarks.bulkGet(all).catch(() => undefined);
      if (began === wipes) bookmarkStore.rollBack(change, now && found(now), time);
      return { done: [], error };
    }
  };
}

/** A page opens while changes are on their way: its posts show as they will be. The returned function goes on with the changes. */
bookmarkStore.resume = async () => {
  const posts = await show();
  if (!posts) return undefined;
  return () => void drain().then(async () => (await db.journal.count()) || screen.resumed?.(posts));
};

/** The same for a change that another page writes down while this one is open. It takes over should that page close. */
bookmarkStore.follow = async () => {
  if (await show(true)) void drain();
};

/** Put the changes in the journal on screen that are not there yet. How many posts they are about. */
async function show(onlyNew = false): Promise<number> {
  const ops = new Map<string, Map<string, Change>>();
  for (const { op, spec, ids } of await pending()) {
    const mine = ops.get(op) ?? new Map<string, Change>();
    ops.set(op, mine);
    const fn = changeIn(spec);
    for (const id of ids) mine.set(id, fn);
  }
  const posts = new Set<string>();
  for (const [op, mine] of ops) {
    const known = onTheirWay.has(op);
    if (!known || !onlyNew) for (const id of mine.keys()) posts.add(id);
    if (!known) onTheirWay.set(op, bookmarkStore.patch([...mine.keys()], (b) => mine.get(b.id)?.(b) ?? false));
  }
  return posts.size;
}
