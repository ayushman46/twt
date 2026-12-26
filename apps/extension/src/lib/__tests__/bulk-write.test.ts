/* lib/__tests__/bulk-write.test.ts. The vitest form has not run; plan-B.md says what a plain node script covered. */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { startChange } from '../bulk-write';
import { db } from '../db';
import { bookmarkStore, type Change } from '../library-store';
import type { Bookmark } from '../types';
import { announceWipe } from '../wipe-signal';

// fake-indexeddb takes about 8 ms a row: 45 rows in chunks of 10 is enough.
const N = 45;
const SIZE = 10;
const ids = Array.from({ length: N }, (_, i) => `p${String(i).padStart(2, '0')}`);
const row = (id: string, i: number) =>
  ({ id, url: '', text: id, author: { id: '1', handle: 'a', name: 'A', avatar: '', verified: false }, sources: ['bookmark'], savedBy: { bookmark: ['u1'] }, savedAt: i + 1, createdAt: 1, updatedAt: 1000 + i, category: 'dev', categorySource: 'rule', tags: [], collections: [], links: [], media: [], metrics: {}, starred: 0, archived: 0, read: 0, note: '', facets: [] }) as unknown as Bookmark;
const flag = (on: 0 | 1): Change<string> => (b) => (b.starred === on ? false : ((b.starred = on), b.id));
const shown = () => bookmarkStore.get().list.filter((b) => b.starred).length;
const stored = async () => (await db.bookmarks.toArray()).filter((b) => b.starred).length;
const get = (id: string) => bookmarkStore.get().list.find((b) => b.id === id)!;
let emits = 0;

beforeAll(() => void bookmarkStore.subscribe(() => emits++));
beforeEach(async () => {
  await db.bookmarks.clear();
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

it('shows at once, in one step, and stays silent when it is stored', async () => {
  const store = startChange(ids, flag(1), SIZE);
  expect(shown()).toBe(N);
  expect(emits).toBe(1);
  const at: number[] = [];
  const { done, error } = await store((n) => at.push(n));
  expect(error).toBeUndefined();
  expect(done).toEqual(ids);
  expect(at).toEqual([10, 20, 30, 40, 45]);
  await new Promise((r) => setTimeout(r, 150));
  expect(emits).toBe(1);
  expect(await stored()).toBe(N);
  // The accounts a post came from stay in the database and out of the screens.
  expect((await db.bookmarks.get(ids[0]!))!.savedBy).toEqual({ bookmark: ['u1'] });
  expect(get(ids[0]!).savedBy).toBeUndefined();
});

it('keeps what another tab changes meanwhile', async () => {
  const writing = startChange(ids, flag(1), SIZE)();
  await db.bookmarks.update(ids[N - 1]!, { note: 'other tab', updatedAt: Date.now() + 5 });
  await writing;
  await vi.waitFor(() => expect(get(ids[N - 1]!)).toMatchObject({ note: 'other tab', starred: 1 }));
  expect(await db.bookmarks.get(ids[N - 1]!)).toMatchObject({ note: 'other tab', starred: 1 });
});

it('a failed chunk: the rest goes back, what was stored stays and can be undone', async () => {
  const real = db.transaction.bind(db) as (...a: unknown[]) => unknown;
  let n = 0;
  vi.spyOn(db, 'transaction').mockImplementation(((...a: unknown[]) => (++n === 3 ? Promise.reject(new Error('quota')) : real(...a))) as never);
  const { done, error } = await startChange(ids, flag(1), SIZE)();
  expect(done).toHaveLength(20);
  expect(String(error)).toContain('quota');
  expect(shown()).toBe(20);
  expect(await stored()).toBe(20);
});

it('a change that failed halfway can be asked for again: the second time does only the rest', async () => {
  const real = db.transaction.bind(db) as (...a: unknown[]) => unknown;
  let n = 0;
  const spy = vi.spyOn(db, 'transaction').mockImplementation(((...a: unknown[]) => (++n === 2 ? Promise.reject(new Error('quota')) : real(...a))) as never);
  expect((await startChange(ids, flag(1), SIZE)()).done).toHaveLength(SIZE);
  spy.mockRestore();
  const again = await startChange(ids, flag(1), SIZE)();
  expect(again).toEqual({ done: ids.slice(SIZE) });
  expect([shown(), await stored()]).toEqual([N, N]);
});

it('no posts: nothing is shown, stored or left behind', async () => {
  expect(await startChange([], flag(1), SIZE)()).toEqual({ done: [] });
  expect(emits).toBe(0);
  expect((bookmarkStore as unknown as { open: unknown[] }).open).toHaveLength(0);
});

it('two changes under way: the newer one shows, whichever is stored first', async () => {
  const a = startChange(ids, flag(1), SIZE);
  const b = startChange(ids, flag(0), SIZE);
  expect(shown()).toBe(0);
  await a();
  expect(shown()).toBe(0);
  await b();
  expect([shown(), await stored()]).toEqual([0, 0]);
});

it('"Delete everything" during a write: nothing comes back and nothing is reported', async () => {
  const { done } = await startChange(ids, flag(1), SIZE)((n) => void (n === SIZE && db.bookmarks.clear().then(announceWipe)));
  await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(0));
  expect(await db.bookmarks.count()).toBe(0);
  expect(done).toEqual([]);
});
