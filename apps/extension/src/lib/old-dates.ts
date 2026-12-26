/**
 * Up to version 1.2.4 a post's place in X's list was read as another kind of number (see bookmarkTimeFromSortIndex), and the
 * date it was saved came out years too early. The place itself was stored next to it, so the dates can be worked out again:
 * once for the library, a stretch at a time, and for every backup that is restored.
 *
 * Only a date that those versions made is touched. They made one in three ways, and each leaves a trace:
 *  1. the wrong reading itself, or a few milliseconds before it (posts in one list never got the same time);
 *  2. a time counted down, a millisecond a post, from the wrong reading of a post further up the list;
 *  3. a time counted down from the moment of the sync, where the wrong reading was impossible.
 * Any other date came from a person, a file or the moment of saving, and stays. So does one of the three when the right
 * reading is impossible too. Doing it again changes nothing.
 */
import { storage } from 'wxt/utils/storage';
import { db } from './db';
import { changeTime } from './ingest';
import { bookmarkTimeFromSortIndex, oldBookmarkTime } from './parse';
import type { Bookmark } from './types';

type Dated = Pick<Bookmark, 'savedAt' | 'capturedAt' | 'createdAt' | 'sortIndex' | 'sources'>;

const HOUR = 3_600_000;

/** Which list the position is from: a post that is both keeps that of the bookmark. */
const listOf = (b: Pick<Dated, 'sources'>) => (b.sources.includes('like') && !b.sources.includes('bookmark') ? 'like' : 'bookmark');

/** What has to be known about all posts before the date of one can be judged. */
export class OldDates {
  /** Every wrong reading a date can have been counted down from, sorted once all are in. */
  private readings: number[] = [];
  private sorted = false;
  private posts = 0;
  /** Positions in each list, and how many of them would lie in the future if read the new way. */
  private lists: Record<string, { all: number; ahead: number }> = {};

  constructor(private now = Date.now()) {}

  note(b: Dated): void {
    this.posts++;
    if (!b.sortIndex) return;
    const old = oldBookmarkTime(b.sortIndex, b.createdAt, this.now);
    if (old === undefined) return;
    this.readings.push(old);
    this.sorted = false;
    const list = (this.lists[listOf(b)] ??= { all: 0, ahead: 0 });
    list.all++;
    if (Number(BigInt(b.sortIndex) >> 20n) > this.now + 24 * HOUR) list.ahead++;
  }

  /** A post that was removed from the library, whose date others may have been counted down from. */
  notePlace(sortIndex: string | undefined): void {
    this.posts++;
    const old = oldBookmarkTime(sortIndex, 0, this.now);
    if (old !== undefined) this.readings.push(old);
    this.sorted = false;
  }

  /** The old reading was the right one for this list after all: whether X counts likes like bookmarks, nobody has said. */
  private wasRight(list: string): boolean {
    const n = this.lists[list];
    return !!n && n.ahead * 10 >= n.all;
  }

  /** The date of a post as it should have been, or undefined to leave it as it is. */
  corrected(b: Dated): number | undefined {
    if (!b.sortIndex || this.wasRight(listOf(b))) return undefined;
    const right = bookmarkTimeFromSortIndex(b.sortIndex, b.createdAt, this.now);
    if (right === undefined || right === b.savedAt || right === oldBookmarkTime(b.sortIndex, 0, this.now) || !this.madeByUs(b)) return undefined;
    return right;
  }

  private madeByUs(b: Dated): boolean {
    const old = oldBookmarkTime(b.sortIndex, 0, this.now);
    if (old === undefined) return false;
    // 1. No count went further down than one millisecond for each post.
    const drift = this.posts + 1000;
    if (b.savedAt <= old && old - b.savedAt <= drift) return true;
    if (oldBookmarkTime(b.sortIndex, b.createdAt, this.now) !== undefined) return false;
    // 3. The moment a post is saved in the browser has no such distance to it.
    const lag = b.capturedAt - b.savedAt;
    if (lag > 0 && lag < 3 * HOUR) return true;
    // 2. From a post above this one.
    const from = this.nextReading(Math.max(b.savedAt, old));
    return from !== undefined && from - b.savedAt <= drift;
  }

  /** The earliest reading at or after `ms`. */
  private nextReading(ms: number): number | undefined {
    const list = this.readings;
    if (!this.sorted) list.sort((a, b) => a - b);
    this.sorted = true;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < ms) lo = mid + 1;
      else hi = mid;
    }
    return list[lo];
  }
}

/** The posts of a backup, with the dates that an older version got wrong put right. */
export function withRightDates<T extends Dated>(posts: T[]): T[] {
  const old = new OldDates();
  for (const b of posts) old.note(b);
  return posts.map((b) => {
    const savedAt = old.corrected(b);
    return savedAt === undefined ? b : { ...b, savedAt, savedAtGuess: undefined };
  });
}

/** How far the library has been gone through. `after`: the id of the last post that was looked at. */
export const datesProgressItem = storage.defineItem<{ done?: boolean; after?: string; changed: number } | null>('local:savedDates', { fallback: null });

const READ = 2000;
const WRITE = 500;

let running: Promise<number> | undefined;

/**
 * Put the dates of the whole library right, once. The browser may end the background at any moment: what has been written
 * stays, and the next start goes on from there. Returns how many dates changed in all.
 */
export function fixSavedDates(): Promise<number> {
  return (running ??= run().finally(() => (running = undefined)));
}

async function run(): Promise<number> {
  const before = await datesProgressItem.getValue();
  if (before?.done) return before.changed;
  const old = new OldDates();
  for (let last = ''; ; ) {
    const rows = await db.bookmarks.where('id').above(last).limit(READ).toArray();
    for (const b of rows) old.note(b);
    if (rows.length < READ) break;
    last = rows.at(-1)!.id;
  }
  await db.dismissed.each((d) => old.notePlace(d.sortIndex));

  let after = before?.after ?? '';
  let changed = before?.changed ?? 0;
  for (;;) {
    // The dashboard edits the same posts: each stretch is read and written in one go.
    const rows = await db.transaction('rw', db.bookmarks, async () => {
      const part = await db.bookmarks.where('id').above(after).limit(WRITE).toArray();
      const right = part.flatMap((b) => {
        const savedAt = old.corrected(b);
        return savedAt === undefined ? [] : [{ ...b, savedAt, savedAtGuess: undefined }];
      });
      if (right.length) {
        const updatedAt = await changeTime();
        await db.bookmarks.bulkPut(right.map((b) => ({ ...b, updatedAt })));
        changed += right.length;
      }
      return part;
    });
    if (rows.length) after = rows.at(-1)!.id;
    const done = rows.length < WRITE;
    await datesProgressItem.setValue(done ? { done, changed } : { after, changed });
    if (done) return changed;
  }
}

