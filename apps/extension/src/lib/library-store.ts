/**
 * In-memory mirror of the bookmarks table.
 *
 * Before: a live `toArray()` re-read and re-deserialized the whole table on
 * every change (a star on one post cost a full 10k-row read). Now:
 *  1. the newest posts load first so the first screen paints immediately,
 *  2. the rest streams in small pages that yield to the UI,
 *  3. afterwards only rows changed since the last read (via the `updatedAt`
 *     index) are fetched; deletions are reconciled from primary keys,
 *  4. a change made on this page shows at once (`patch`) and is stored afterwards (lib/bulk-write).
 */
import { liveQuery, type Subscription } from 'dexie';
import { rebuildTweet, wellFormed } from './captured';
import { db } from './db';
import { mark, perfStat } from './perf';
import type { Bookmark } from './types';

export interface StoreSnapshot {
  list: Bookmark[];
  /** True until the full library has been read. */
  partial: boolean;
  version: number;
  /** The database could not be opened or read. */
  failed: boolean;
}

const FIRST_SLICE = 150;
const PAGE = 400;
/** Re-read this much before the newest change seen: a write that started earlier may land after it. Unchanged rows are skipped. */
const OVERLAP_MS = 10_000;

/** A row as the screens get it. */
export function showable(b: Bookmark): Bookmark {
  // Ids of the user's X accounts: only for syncing, and must not travel in a selection exported for someone else.
  delete b.savedBy;
  // An earlier version may have stored broken parts; shown as empty ones, they can't take a whole screen down.
  return wellFormed(b) ? b : { ...(b as Bookmark), ...rebuildTweet(b as never) };
}

/**
 * A change to a post: edits the row it is given (puts new arrays in place, never alters the ones there) and returns what
 * Undo needs, or false when the post needs no change. The same function runs on the rows on screen and on the stored ones,
 * so it may not do anything else.
 */
export type Change<U = unknown> = (b: Bookmark) => U | false;

/** A change on screen that is not stored yet. */
export interface OpenChange {
  /** Posts still to be stored. */
  ids: Set<string>;
  fn: Change;
  /** How they looked before, should storing fail. */
  was: Map<string, Bookmark>;
}

/** Equal but for the times of the change? */
const sameButTime = (a: Bookmark, b: Bookmark) => JSON.stringify({ ...a, updatedAt: 0, editedAt: undefined }) === JSON.stringify({ ...b, updatedAt: 0, editedAt: undefined });

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

class BookmarkStore {
  private map = new Map<string, Bookmark>();
  private snapshot: StoreSnapshot = { list: [], partial: true, version: 0, failed: false };
  private listeners = new Set<() => void>();
  private started = false;
  private loaded = false;
  private cursor = 0;
  /** Rows in the database, as last counted. */
  private count = 0;
  private subs: Subscription[] = [];
  /** Changes on screen that are not stored yet, oldest first. */
  private open: OpenChange[] = [];
  /** Times of this page's own bulk writes: `stored` hands their rows over, so `recent` leaves them out. */
  private own: number[] = [];

  /** Set by lib/bulk-write: puts changes that an earlier page left unfinished on screen, and gives how to go on with them. */
  resume?: () => Promise<(() => void) | undefined>;
  /** Set by lib/bulk-write: another page may have written down a large change. */
  follow?: () => Promise<void>;

  get = (): StoreSnapshot => this.snapshot;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    void this.start();
    return () => {
      this.listeners.delete(fn);
    };
  };

  private emit(partial: boolean) {
    this.snapshot = { list: Array.from(this.map.values()), partial, version: this.snapshot.version + 1, failed: false };
    for (const l of this.listeners) l();
  }

  private absorb(rows: Bookmark[]) {
    for (const b of rows.map(showable)) {
      this.map.set(b.id, this.withOpen(b));
      if (b.updatedAt > this.cursor) this.cursor = b.updatedAt;
    }
  }

  /** A stored row as the screens get it: with the changes that are still on their way to the database. */
  private withOpen(b: Bookmark): Bookmark {
    for (const c of this.open) {
      if (!c.ids.has(b.id)) continue;
      const next = { ...b };
      if (c.fn(next) !== false) b = next;
    }
    return b;
  }

  /** Show a change now. The caller stores it, then says so with `stored` or `rollBack`. */
  patch(ids: string[], fn: Change): OpenChange {
    const change: OpenChange = { ids: new Set(ids), fn, was: new Map() };
    // Without posts there is nothing to store, so nothing would ever take it off the list again.
    if (!change.ids.size) return change;
    this.open.push(change);
    for (const id of change.ids) {
      const b = this.map.get(id);
      if (!b) continue;
      const next = { ...b };
      if (fn(next) === false) continue;
      change.was.set(id, b);
      this.map.set(id, next);
    }
    if (change.was.size) this.emit(this.snapshot.partial);
    return change;
  }

  /** Before a bulk write is committed: its time, so its rows are not read back. */
  claim(time: number) {
    this.own.push(time);
  }

  /** These posts are stored; `rows` are the ones the database really changed. Silent unless one differs from what is on screen. */
  stored(change: OpenChange, ids: string[], rows: Bookmark[]) {
    for (const id of ids) change.ids.delete(id);
    if (!change.ids.size) this.open = this.open.filter((c) => c !== change);
    let changed = false;
    for (const row of rows) {
      const prev = this.map.get(row.id);
      if (row.updatedAt > this.cursor) this.cursor = row.updatedAt;
      // Removed in the meantime: it does not come back.
      if (!prev) continue;
      const next = this.withOpen(showable(row));
      if (sameButTime(prev, next)) Object.assign(prev, { updatedAt: next.updatedAt, editedAt: next.editedAt });
      else {
        this.map.set(row.id, next);
        changed = true;
      }
    }
    if (changed) this.emit(this.snapshot.partial);
  }

  /** The rest of the change could not be stored: back to `rows` (as the database has them), else to how the posts looked before. */
  rollBack(change: OpenChange, rows: Bookmark[] | undefined, time?: number) {
    this.open = this.open.filter((c) => c !== change);
    this.own = this.own.filter((t) => t !== time);
    const stored = new Map((rows ?? []).map((b) => [b.id, showable(b)]));
    for (const id of change.ids) {
      const back = stored.get(id) ?? change.was.get(id);
      if (back && this.map.has(id)) this.map.set(id, this.withOpen(back));
    }
    this.emit(this.snapshot.partial);
  }

  /** "Delete everything": nothing that was on its way counts any more. */
  forgetChanges() {
    this.open = [];
  }

  /**
   * Where to look for changes from. Not past the clock: after posts from a day when it was wrong were deleted, the next
   * change has the right time again (changeTime), which lies before the newest one seen.
   */
  private since = () => Math.min(this.cursor, Date.now()) - OVERLAP_MS;

  /**
   * Rows changed lately, but for this page's own bulk writes. Finds them by index keys alone: a large import gives all its
   * rows one time, and every change has a time of its own (changeTime), so a row with the time on screen is that same row.
   */
  private async recent(): Promise<Bookmark[]> {
    const since = this.since();
    this.own = this.own.filter((t) => t >= since).sort((a, b) => a - b);
    const ranges: Array<[number, number]> = [];
    let from = since;
    for (const t of this.own) {
      if (t > from) ranges.push([from, t]);
      from = t + 1;
    }
    const ids: string[] = [];
    await db.bookmarks
      .where('updatedAt')
      .inAnyRange([...ranges, [from, Infinity]])
      .eachKey((at, c) => {
        const id = c.primaryKey;
        if (this.map.get(id)?.updatedAt !== at) ids.push(id);
      });
    return ids.length ? (await db.bookmarks.bulkGet(ids)).filter((b): b is Bookmark => !!b) : [];
  }

  /**
   * Load the library; on failure say so (a blocked or damaged database would otherwise look like
   * loading for ever). Only a new page tries again: Dexie never reopens a database that failed to open.
   */
  private async start() {
    if (this.started) return;
    this.started = true;
    try {
      await this.load();
    } catch (e) {
      console.error('[twtdash] the library did not load', e);
      for (const s of this.subs.splice(0)) s.unsubscribe();
      this.started = false;
      this.snapshot = { ...this.snapshot, failed: true };
      for (const l of this.listeners) l();
    }
  }

  private async load() {
    (globalThis as { __twtdashProgressive?: boolean }).__twtdashProgressive = true;
    const t0 = performance.now();
    const startedAt = Date.now();

    // Before the first post, so that none is seen as it was.
    const goOn = await this.resume?.();
    const first = await db.bookmarks.orderBy('savedAt').reverse().limit(FIRST_SLICE).toArray();
    this.absorb(first);
    perfStat('loadFirst', performance.now() - t0);
    const total = await db.bookmarks.count();
    this.emit(total > first.length);
    if (total > first.length) {
      let last: string | undefined;
      for (;;) {
        await yieldToUi();
        const page = last === undefined ? await db.bookmarks.orderBy(':id').limit(PAGE).toArray() : await db.bookmarks.where(':id').above(last).limit(PAGE).toArray();
        this.absorb(page);
        if (page.length < PAGE) break;
        last = page[page.length - 1]!.id;
      }
      this.emit(false);
    }
    this.loaded = true;
    this.count = this.map.size;
    // Rows that changed after their page was read, while the rest was still loading.
    this.cursor = Math.min(this.cursor, startedAt);
    perfStat('loadAll', performance.now() - t0);
    mark('data:complete');

    this.subs.push(
      // Shown whole, not in the parts in which its posts come in.
      liveQuery(() => db.journal.orderBy(':id').lastKey()).subscribe({
        next: (newest) => void (newest !== undefined && this.follow?.().catch((e: unknown) => console.error('[twtdash] live changes failed', e))),
        error: (e) => console.error('[twtdash] live changes failed', e),
      }),
      liveQuery(() => db.bookmarks.where('updatedAt').aboveOrEqual(this.since()).count()).subscribe({
        next: () => this.catchUp(),
        error: (e) => console.error('[twtdash] live updates failed', e),
      }),
      liveQuery(() => db.bookmarks.count()).subscribe({
        next: (n) => void this.reconcile(n),
        error: (e) => console.error('[twtdash] live count failed', e),
      }),
    );
    goOn?.();
  }

  private catching?: Promise<void>;
  private behind = false;
  /**
   * Take in what changed. Not inside the live query: that one starts again with every write, so while another page or the
   * background stores a large change it would read ever more posts and never get to hand them over.
   */
  private catchUp() {
    this.behind = true;
    this.catching ??= (async () => {
      try {
        while (this.behind) {
          this.behind = false;
          this.applyChanges(await this.recent());
        }
      } catch (e) {
        console.error('[twtdash] live updates failed', e);
      } finally {
        this.catching = undefined;
      }
    })();
  }

  private applyChanges(rows: Bookmark[]) {
    let changed = false;
    for (const row of rows.map(showable)) {
      const b = this.withOpen(row);
      const prev = this.map.get(b.id);
      if (b.updatedAt > this.cursor) this.cursor = b.updatedAt;
      if (prev && sameButTime(prev, b)) {
        // Part of a large change that is on screen already: 20,000 posts are not drawn again for every 500.
        Object.assign(prev, { updatedAt: b.updatedAt, editedAt: b.editedAt });
        continue;
      }
      changed = true;
      this.map.set(b.id, b);
    }
    if (changed) this.emit(false);
    // As many posts deleted as added in one step: the count alone looks unchanged, or came before these rows did.
    if (this.map.size !== this.count) void this.reconcile(this.count);
  }

  /** Row count changed without an `updatedAt` bump (delete, restore, clear). */
  private async reconcile(count: number) {
    this.count = count;
    if (!this.loaded || count === this.map.size) return;
    const keys = new Set(await db.bookmarks.toCollection().primaryKeys());
    let changed = false;
    for (const id of [...this.map.keys()]) {
      if (!keys.has(id)) {
        this.map.delete(id);
        changed = true;
      }
    }
    const missing = [...keys].filter((k) => !this.map.has(k));
    if (missing.length) {
      this.absorb((await db.bookmarks.bulkGet(missing)).filter((b): b is Bookmark => !!b));
      changed = true;
    }
    if (changed) this.emit(false);
  }
}

export const bookmarkStore = new BookmarkStore();
