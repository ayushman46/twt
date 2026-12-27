/** Bulk changes: on screen at once, all or none in the database, and finished later if the page goes away meanwhile. */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { changeOf, type ChangeSpec } from '../actions';
import { startChange } from '../bulk-write';
import { db } from '../db';
import * as journal from '../journal';
import { bookmarkStore } from '../library-store';
import type { Bookmark } from '../types';
import { announceWipe } from '../wipe-signal';

// fake-indexeddb takes about 8 ms a row: 45 rows in chunks of 10 is enough.
const N = 45;
const SIZE = 10;
const ids = Array.from({ length: N }, (_, i) => `p${String(i).padStart(2, '0')}`);
const row = (id: string, i: number) =>
  ({ id, url: '', text: id, author: { id: '1', handle: 'a', name: 'A', avatar: '', verified: false }, sources: ['bookmark'], savedBy: { bookmark: ['u1'] }, savedAt: i + 1, createdAt: 1, updatedAt: 1000 + i, category: 'dev', categorySource: 'rule', tags: [], collections: [], links: [], media: [], metrics: {}, starred: 0, archived: 0, read: 0, note: '', facets: [] }) as unknown as Bookmark;
const flag = (on: 0 | 1) => ({ kind: 'flag', field: 'starred', on: !!on }) as const;
const start = <S extends ChangeSpec>(list: string[], spec: S, instead?: string) => startChange(list, spec, { size: SIZE, instead });
/** Hold the journal back, as if the page went away right after the change was written down. */
const hold = () => {
  const real = db.journal.orderBy.bind(db.journal);
  return vi.spyOn(db.journal, 'orderBy').mockImplementation(((k: string) => {
    const c = real(k);
    return { toArray: () => c.toArray(), first: () => Promise.reject(new Error('gone')) };
  }) as never);
};
const shown = () => bookmarkStore.get().list.filter((b) => b.starred).length;
const stored = async () => (await db.bookmarks.toArray()).filter((b) => b.starred).length;
const get = (id: string) => bookmarkStore.get().list.find((b) => b.id === id)!;
let emits = 0;

beforeAll(() => void bookmarkStore.subscribe(() => emits++));
beforeEach(async () => {
  await journal.settled();
  await Promise.all([db.bookmarks.clear(), db.recall.clear()]);
  // Seen empty first: the new rows have old times and the same count, which the store would not notice.
  await vi.waitFor(() => {
    expect(bookmarkStore.get()).toMatchObject({ partial: false });
    expect(bookmarkStore.get().list).toHaveLength(0);
  });
  await db.bookmarks.bulkPut(ids.map(row));
  await vi.waitFor(() => {
    expect(bookmarkStore.get()).toMatchObject({ partial: false });
    expect(bookmarkStore.get().list).toHaveLength(N);
    expect(shown()).toBe(0);
  });
  emits = 0;
});
afterEach(() => vi.restoreAllMocks());

it('shows at once, in one step, and stays silent while it is stored', async () => {
  const store = start(ids, flag(1));
  expect(shown()).toBe(N);
  expect(emits).toBe(1);
  const { done, error, op } = await store();
  expect(error).toBeUndefined();
  expect(done).toEqual(ids);
  // Written down, which is as good as done.
  expect(op).toBeTruthy();
  await journal.settled();
  await new Promise((r) => setTimeout(r, 150));
  expect(emits).toBe(1);
  expect(await stored()).toBe(N);
  // The accounts a post came from stay in the database and out of the screens.
  expect((await db.bookmarks.get(ids[0]!))!.savedBy).toEqual({ bookmark: ['u1'] });
  expect(get(ids[0]!).savedBy).toBeUndefined();
});

it('a small change does not go through the journal', async () => {
  const add = vi.spyOn(db.journal, 'bulkAdd');
  const { done, op } = await start(ids.slice(0, SIZE), flag(1))();
  expect([done.length, op, add.mock.calls.length]).toEqual([SIZE, undefined, 0]);
  expect(await stored()).toBe(SIZE);
});

it('keeps what another tab changes meanwhile', async () => {
  const writing = start(ids, flag(1))();
  await db.bookmarks.update(ids[N - 1]!, { note: 'other tab', updatedAt: Date.now() + 5 });
  await writing;
  await journal.settled();
  await vi.waitFor(() => expect(get(ids[N - 1]!)).toMatchObject({ note: 'other tab', starred: 1 }));
  expect(await db.bookmarks.get(ids[N - 1]!)).toMatchObject({ note: 'other tab', starred: 1 });
});

it('all or nothing: one that cannot be written down changes no post, and the screen goes back', async () => {
  vi.spyOn(db, 'transaction').mockImplementation((() => Promise.reject(new Error('quota'))) as never);
  const { done, error } = await start(ids, flag(1))();
  vi.restoreAllMocks();
  expect(done).toEqual([]);
  expect(String(error)).toContain('quota');
  expect([shown(), await stored(), await db.journal.count()]).toEqual([0, 0, 0]);
});

it('a page that goes away in the middle: the next one shows the change at once and finishes it', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let parts = 0;
  const real = db.bookmarks.bulkPut.bind(db.bookmarks);
  const put = vi.spyOn(db.bookmarks, 'bulkPut').mockImplementation(((...a: unknown[]) => (++parts > 2 ? Promise.reject(new Error('gone')) : (real as (...a: unknown[]) => unknown)(...a))) as never);
  expect((await start(ids, flag(1))()).done).toHaveLength(N);
  await journal.settled();
  expect(await stored()).toBe(2 * SIZE);
  expect(await db.journal.count()).toBe(3);
  put.mockRestore();

  vi.resetModules();
  const next = await import('../bulk-write').then(async () => ({ store: (await import('../library-store')).bookmarkStore, journal: await import('../journal'), db: (await import('../db')).db }));
  const first = await new Promise<number>((r) => {
    const off = next.store.subscribe(() => {
      r(next.store.get().list.filter((b) => b.starred).length);
      setTimeout(() => off());
    });
  });
  expect(first).toBe(N);
  await vi.waitFor(async () => expect(await next.db.journal.count()).toBe(0));
  expect(await stored()).toBe(N);
  // This page takes note as well.
  await journal.drain();
  expect((bookmarkStore as unknown as { open: unknown[] }).open).toHaveLength(0);
}, 20_000);

it('Undo while it is being stored: what is left is not done first, and every post is as it was', async () => {
  const before = (await db.bookmarks.toArray()).map((b) => ({ ...b, updatedAt: 0 }));
  const held = hold();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { done, op } = await start(ids, { kind: 'category', category: 'ai' })();
  held.mockRestore();
  const writes = vi.spyOn(db.bookmarks, 'bulkPut');
  const back = await start(ids, { kind: 'categoriesBack', changes: done }, op)();
  expect(back.done).toHaveLength(N);
  await journal.settled();
  const written = writes.mock.calls.reduce((n, [rows]) => n + rows.length, 0);
  expect(written).toBeLessThanOrEqual(SIZE);
  expect((await db.bookmarks.toArray()).map((b) => { const { editedAt: _, ...rest } = b; return { ...rest, updatedAt: 0 }; })).toEqual(before);
  expect(bookmarkStore.get().list.every((b) => b.category === 'dev' && b.categorySource === 'rule')).toBe(true);
});

it('two changes under way: the newer one wins, and a small one waits its turn', async () => {
  const a = start(ids, flag(1));
  const b = start(ids.slice(0, 3), flag(0));
  expect(shown()).toBe(N - 3);
  await a();
  expect(shown()).toBe(N - 3);
  expect((await b()).done).toHaveLength(3);
  await journal.settled();
  expect([shown(), await stored()]).toEqual([N - 3, N - 3]);
});

it('out of the archive takes "Not useful" back with it, in the same step', async () => {
  await db.bookmarks.toCollection().modify({ archived: 1 });
  await db.recall.bulkPut(ids.map((id) => ({ id, state: 'done', lastRating: 'notUseful', due: 0 }) as never));
  await start(ids, { kind: 'flag', field: 'archived', on: false })();
  await journal.settled();
  expect(await db.recall.count()).toBe(0);
});

it('no posts: nothing is shown, stored or left behind', async () => {
  expect(await start([], flag(1))()).toEqual({ done: [] });
  expect(emits).toBe(0);
  expect((bookmarkStore as unknown as { open: unknown[] }).open).toHaveLength(0);
});

it('a kind this version does not know is passed over', () => {
  expect(changeOf({ kind: 'later' } as never)({} as Bookmark)).toBe(false);
});

it('"Delete everything" during a write: nothing comes back', async () => {
  await start(ids, flag(1))();
  await db.transaction('rw', db.bookmarks, db.journal, () => Promise.all([db.bookmarks.clear(), db.journal.clear()]));
  announceWipe();
  await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(0));
  await journal.settled();
  expect(await db.bookmarks.count()).toBe(0);
});
