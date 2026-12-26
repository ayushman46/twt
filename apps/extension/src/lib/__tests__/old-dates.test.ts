/** Dates that versions up to 1.2.4 got wrong: which are put right, which are left alone, and that it happens once and safely. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { db, ensureCategories } from '../db';
import { savedAgain } from '../dismissed';
import { importJson } from '../export';
import { ingestTweets, resetOrderCursor } from '../ingest';
import { datesProgressItem, fixSavedDates, OldDates, withRightDates } from '../old-dates';
import { bookmarkTimeFromSortIndex, oldBookmarkTime, placeOf } from '../parse';
import { savedTimeKnown } from '../saved-time';
import { reachedFrontier, type Frontier, type SyncPage } from '../sync-frontier';
import type { Bookmark } from '../types';
import { idOf, position, savedAt, tweet } from './sync-sim';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 21);
/** When the old version read the list. */
const SYNCED = NOW - 3 * DAY;

/** A post saved `i` hours before the newest, as version 1.2.4 stored it. `posted`: when it was written. */
function old124(i: number, posted: number, patch: Partial<Bookmark> = {}): Bookmark {
  const sortIndex = position(savedAt(i));
  const wrong = oldBookmarkTime(sortIndex, posted, NOW);
  return { ...tweet(i, { createdAt: posted }), sources: ['bookmark'], category: 'other', categorySource: 'rule', savedAt: wrong ?? SYNCED - i - 1, capturedAt: SYNCED, updatedAt: SYNCED, sortIndex, tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...patch } as Bookmark;
}
/** Written long ago: the wrong reading was possible, and was taken. */
const LONG_AGO = Date.UTC(2012, 0, 1);
/** Written shortly before it was saved, as most are: the wrong reading was impossible, and a placeholder was stored. */
const LATELY = (i: number) => savedAt(i) - DAY;

const put = (rows: Bookmark[]) => db.bookmarks.bulkPut(rows);
const dates = async () => new Map((await db.bookmarks.toArray()).map((b) => [b.id, b.savedAt]));

beforeEach(async () => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureCategories();
  resetOrderCursor('bookmark');
});
afterEach(() => void vi.useRealTimers());

describe('the two readings', () => {
  it('a place in the list is Unix time; the one of a public report is 8 December 2026', () => {
    const at = Date.UTC(2026, 11, 26);
    expect(new Date(bookmarkTimeFromSortIndex('1884042626049677855', 0, at)!).toISOString().slice(0, 10)).toBe('2026-12-08');
    expect(new Date(oldBookmarkTime('1884042626049677855', 0, at)!).getUTCFullYear()).toBe(2025);
  });
  it('neither possible: no time at all', () => {
    expect(bookmarkTimeFromSortIndex(position(NOW + 30 * DAY), NOW - DAY, NOW)).toBeUndefined();
    expect(bookmarkTimeFromSortIndex('abc', 0, NOW)).toBeUndefined();
    expect(bookmarkTimeFromSortIndex(undefined, 0, NOW)).toBeUndefined();
  });
});

describe('the library, once', () => {
  it('puts both kinds of wrong date right, and marks them as known', async () => {
    await put([old124(1, LONG_AGO), old124(2, LATELY(2)), old124(3, LONG_AGO)]);
    const before = await db.bookmarks.toArray();
    expect(before.every((b) => b.savedAt !== b.savedAtGuess && b.savedAt !== savedAt(1))).toBe(true);
    expect(await fixSavedDates()).toBe(3);
    const after = await db.bookmarks.toArray();
    expect(after.map((b) => b.savedAt).sort()).toEqual([3, 2, 1].map(savedAt));
    expect(after.every(savedTimeKnown)).toBe(true);
    // Open screens look for changes by this; nothing else about a post changes.
    expect(after.every((b) => b.updatedAt >= NOW)).toBe(true);
    const rest = (b: Bookmark) => ({ ...b, savedAt: 0, savedAtGuess: 0, updatedAt: 0 });
    expect(after.map(rest)).toEqual(before.map(rest));
  });

  it('a date counted down from a post above it', async () => {
    const from = old124(1, LONG_AGO);
    await put([from, old124(2, LATELY(2), { savedAt: from.savedAt - 1 }), old124(3, LATELY(3), { savedAt: from.savedAt - 2 })]);
    await fixSavedDates();
    expect(await dates()).toEqual(new Map([1, 2, 3].map((i) => [idOf(i), savedAt(i)])));
  });

  it('never touches a date of a person, a file or the moment of saving, nor one that has no better reading', async () => {
    const keep = [
      old124(1, LATELY(1), { savedAt: Date.UTC(2020, 5, 5) }), // from an imported file
      old124(2, LONG_AGO, { savedAt: Date.UTC(2019, 1, 2, 3, 4, 5) }),
      old124(3, LATELY(3), { savedAt: SYNCED, capturedAt: SYNCED }), // saved in this browser
      old124(4, LATELY(4), { sortIndex: undefined }),
      old124(5, NOW + 400 * DAY), // written after any reading of its place
      old124(6, LATELY(6), { savedAt: savedAt(6) }), // right already
      old124(7, LATELY(7), { sortIndex: 'not a place' }),
    ];
    await put(keep);
    const before = await db.bookmarks.toArray();
    expect(await fixSavedDates()).toBe(0);
    expect(await db.bookmarks.toArray()).toEqual(before);
  });

  it('a second time changes nothing, also when it is made to look again', async () => {
    await put([old124(1, LONG_AGO), old124(2, LATELY(2))]);
    await fixSavedDates();
    const once = await db.bookmarks.toArray();
    const write = vi.spyOn(db.bookmarks, 'bulkPut');
    expect(await fixSavedDates()).toBe(2);
    await datesProgressItem.setValue(null);
    expect(await fixSavedDates()).toBe(0);
    expect(write).not.toHaveBeenCalled();
    expect(await db.bookmarks.toArray()).toEqual(once);
  });

  it('a list whose places really are snowflakes keeps its dates', async () => {
    const flake = (ms: number) => String((BigInt(ms) - 1288834974657n) << 22n);
    await put(Array.from({ length: 20 }, (_, i) => old124(i, LONG_AGO, { sources: ['like'], sortIndex: flake(savedAt(i)), savedAt: savedAt(i) })));
    const before = await db.bookmarks.toArray();
    expect(await fixSavedDates()).toBe(0);
    expect(await db.bookmarks.toArray()).toEqual(before);
  });

  it('ended halfway by the browser: goes on where it was, and comes to the same', async () => {
    // Most are right already: this stand-in for the browser's database takes quadratic time to rewrite rows.
    const wrong = (i: number) => i % 100 === 0;
    const rows = Array.from({ length: 1800 }, (_, i) => old124(i, LATELY(i), wrong(i) ? {} : { savedAt: savedAt(i) }));
    await put(rows);
    const real = db.bookmarks.bulkPut.bind(db.bookmarks);
    let writes = 0;
    vi.spyOn(db.bookmarks, 'bulkPut').mockImplementation(((r: Bookmark[]) => {
      if (++writes === 3) throw new Error('worker stopped');
      return real(r);
    }) as never);
    await expect(fixSavedDates()).rejects.toThrow('worker stopped');
    expect(await datesProgressItem.getValue()).toMatchObject({ changed: 10 });
    // Meanwhile the user stars one that is done and takes out one that is not.
    await db.bookmarks.update(rows[0]!.id, { starred: 1 });
    await db.bookmarks.delete(rows[1500]!.id);
    expect(await fixSavedDates()).toBe(17);
    const now = await dates();
    expect(rows.filter((_, i) => i !== 1500 && now.get(rows[i]!.id) !== savedAt(i))).toEqual([]);
    expect((await db.bookmarks.get(rows[0]!.id))!.starred).toBe(1);
    expect(await datesProgressItem.getValue()).toEqual({ done: true, changed: 17 });
  }, 60_000);

  it('two starts at the same time do it once', async () => {
    await put([old124(1, LONG_AGO)]);
    const write = vi.spyOn(db.bookmarks, 'bulkPut');
    expect(await Promise.all([fixSavedDates(), fixSavedDates()])).toEqual([1, 1]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('judges 100,000 posts in well under a few seconds', () => {
    const rows = Array.from({ length: 100_000 }, (_, i) => old124(i % 20_000, i % 3 ? LATELY(i % 20_000) : LONG_AGO, { id: String(i) }));
    const at = performance.now();
    const right = withRightDates(rows);
    const ms = performance.now() - at;
    console.info(`100,000 posts judged in ${Math.round(ms)} ms`);
    expect(right.every((b, i) => b.savedAt === savedAt(i % 20_000))).toBe(true);
    expect(ms).toBeLessThan(5000);
  }, 60_000);
});

describe('what depends on the dates', () => {
  it('the order of the library stays X’s order', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => old124(i, i % 2 ? LONG_AGO : LATELY(i)));
    await put(rows);
    await fixSavedDates();
    expect(await db.bookmarks.orderBy('savedAt').reverse().primaryKeys()).toEqual(rows.map((b) => b.id));
  });

  it('a sync afterwards agrees, writes nothing, and puts new posts on top', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => old124(i + 1, LATELY(i + 1)));
    await put(rows);
    await fixSavedDates();
    const before = await db.bookmarks.toArray();
    const page = [0, 1, 2, 3, 4, 5].map((i) => ({ tweet: tweet(i, { createdAt: i ? LATELY(i) : tweet(0).createdAt }), sortIndex: position(savedAt(i)) }));
    await ingestTweets(page, { source: 'bookmark' });
    expect(await db.bookmarks.bulkGet(rows.map((b) => b.id))).toEqual(before.sort((a, b) => b.savedAt - a.savedAt));
    expect((await db.bookmarks.orderBy('savedAt').last())!.id).toBe(idOf(0));
  });

  it('a quick sync stops at the mark that 1.2.4 left, real or worked out from the history', () => {
    const page = (from: number, added: string[] = []): SyncPage => ({ entryCount: 22, unreadable: 0, added, posts: Array.from({ length: 20 }, (_, i) => ({ id: idOf(from + i), sortIndex: position(savedAt(from + i)) })) });
    const mark = (sortIndex: string): Frontier => ({ sortIndex, ids: [] });
    // From a page of X.
    expect(reachedFrontier([page(0)], mark(position(savedAt(10))))).toBe(true);
    expect(reachedFrontier([page(0)], mark(position(savedAt(40))))).toBe(false);
    // Written by twtdash itself as a snowflake: put on the same scale, not taken for a time years ago.
    const own = (ms: number) => String((BigInt(ms) - 1288834974657n) << 22n);
    expect(reachedFrontier([page(0)], mark(own(savedAt(10))))).toBe(true);
    expect(reachedFrontier([page(0)], mark(own(savedAt(40))))).toBe(false);
    expect(placeOf(own(savedAt(10)))! >> 20n).toBe(BigInt(savedAt(10)));
  });

  it('"saved again" still tells a new save from the old one', () => {
    const d = { id: idOf(1), at: savedAt(10), sources: ['bookmark'], sortIndex: position(savedAt(20)) } as never;
    const seen = (i: number) => ({ tweet: tweet(1), sortIndex: position(savedAt(i)) });
    expect([savedAgain(d, seen(20)), savedAgain(d, seen(5))]).toEqual([false, true]);
  });
});

describe('a backup of 1.2.4', () => {
  it('comes back with the right dates, and those of a person stay', async () => {
    const mine = Date.UTC(2020, 5, 5);
    const rows = [old124(1, LONG_AGO), old124(2, LATELY(2)), old124(3, LATELY(3), { savedAt: mine })];
    await importJson(new File([JSON.stringify({ app: 'twtdash', version: 1, exportedAt: SYNCED, bookmarks: rows, categories: [], collections: [] })], 'b.json'));
    expect(await dates()).toEqual(new Map([[idOf(1), savedAt(1)], [idOf(2), savedAt(2)], [idOf(3), mine]]));
  });

  it('nothing to put right: the same posts, untouched', () => {
    const rows = [old124(1, LATELY(1), { savedAt: savedAt(1) })];
    expect(withRightDates(rows)[0]).toBe(rows[0]);
    expect(new OldDates(NOW).corrected(rows[0]!)).toBeUndefined();
  });
});
