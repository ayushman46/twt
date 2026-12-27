/** Another tool's posts in the library: added to, never overwritten; honest until a sync finds them; one Undo. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTags, setNote } from '../actions';
import { db, defaultCategories } from '../db';
import { exportJson, importJson } from '../export';
import { isFromFile, isLinkOnly } from '../from-file';
import { importPosts, lookUp } from '../import-posts';
import type { FoundPost } from '../import-table';
import { ingestTweets } from '../ingest';
import { savedTimeKnown } from '../saved-time';
import type { TweetData } from '../types';
import { clearUndo, takeUndo } from '../undo';
import { wipeEverything } from '../wipe';
import { forAiPost } from './for-ai-reader';

const AT = Date.UTC(2026, 9, 16, 12);
const id = (n: number) => String((BigInt(AT + n * 1000 - 1288834974657) << 22n) + BigInt(n));
const found = (n: number, patch: Partial<FoundPost> = {}): FoundPost => ({ id: id(n), handle: 'priya', name: '', text: '', posted: AT + n * 1000, collections: [], tags: [], note: '', ...patch });
const tweet = (n: number, text: string): TweetData => {
  const { sources: _s, savedAt: _a, capturedAt: _c, updatedAt: _u, category: _k, categorySource: _q, tags: _t, collections: _l, starred: _r, archived: _v, read: _d, note: _n, facets: _f, ...rest } = forAiPost(id(n), { text, author: { id: '7', handle: 'priya', name: 'Priya Sharma', avatar: 'https://pbs.twimg.com/a.jpg', verified: true }, url: `https://x.com/priya/status/${id(n)}` });
  return rest;
};
const all = async () => ({ posts: await db.bookmarks.toArray(), cols: await db.collections.toArray(), gone: await db.dismissed.toArray() });
const undo = async (undoId: number | undefined) => takeUndo(undoId!)!.run();

afterEach(() => vi.unstubAllGlobals());

beforeEach(async () => {
  clearUndo();
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.dismissed.clear(), db.recall.clear()]);
  await db.categories.bulkPut(defaultCategories());
});

describe('new posts', () => {
  it('known by a link say so, and hold nothing made up', async () => {
    const r = await importPosts([found(1, { handle: '' }), found(2, { text: 'Train a neural network with PyTorch', saved: AT + 9e6, collections: ['Work'], tags: ['ai'], note: 'mine' })]);
    expect(r).toMatchObject({ added: 2, updated: 0, unchanged: 0, collections: 1 });
    const { posts, cols } = await all();
    const [bare, full] = posts as [(typeof posts)[0], (typeof posts)[0]];
    expect(bare).toMatchObject({ partial: true, sources: [], text: '', url: `https://x.com/i/status/${id(1)}`, author: { handle: '', name: '' }, createdAt: AT + 1000, savedAtGuess: 1, note: '', starred: 0 });
    expect([isLinkOnly(bare), isFromFile(bare), savedTimeKnown(bare)]).toEqual([true, true, false]);
    expect(full).toMatchObject({ text: 'Train a neural network with PyTorch', savedAt: AT + 9e6, tags: ['ai'], collections: [cols[0]!.id], note: 'mine', category: 'ai' });
    expect([isLinkOnly(full), isFromFile(full), savedTimeKnown(full)]).toEqual([false, true, true]);
    expect(cols).toMatchObject([{ name: 'Work', order: 0 }]);
  });

  it('keep the order of the file', async () => {
    await importPosts([found(5), found(1), found(3)]);
    expect((await all()).posts.sort((a, b) => b.savedAt - a.savedAt).map((b) => b.id)).toEqual([id(5), id(1), id(3)]);
  });

  it('are filled in by the sync that finds them, and keep what is the person’s own', async () => {
    await importPosts([found(1, { text: 'cut sh…', note: 'mine', tags: ['t'], collections: ['Work'] }), found(2)]);
    const r = await ingestTweets([{ tweet: tweet(1, 'cut short no more: Kubernetes'), sortIndex: undefined }, { tweet: tweet(2, 'two') }], { source: 'bookmark' });
    expect(r).toMatchObject({ added: 0, updated: 2 });
    const { posts, cols } = await all();
    expect(posts[0]).toMatchObject({ text: 'cut short no more: Kubernetes', sources: ['bookmark'], note: 'mine', tags: ['t'], collections: [cols[0]!.id], author: { name: 'Priya Sharma' } });
    for (const b of posts) expect([b.partial, isFromFile(b)]).toEqual([undefined, false]);
  });

  it('removed here before come back, also for the next sync; Undo puts that back too', async () => {
    await db.dismissed.put({ id: id(1), sources: ['bookmark'], at: 5 });
    expect((await lookUp([id(1), id(2)])).removed).toEqual(new Set([id(1)]));
    const { undoId } = await importPosts([found(1)]);
    expect((await all()).gone).toEqual([]);
    await undo(undoId);
    expect(await all()).toEqual({ posts: [], cols: [], gone: [{ id: id(1), sources: ['bookmark'], at: 5 }] });
  });
});

describe('posts that are here', () => {
  const mine = forAiPost(id(1), { text: 'From X', note: 'My note', tags: ['mine', 'auto'], aiTags: ['auto'], collections: ['c1'], starred: 1, category: 'design', categorySource: 'user', savedAt: 1_700_000_000_000 });
  beforeEach(async () => {
    await db.bookmarks.put(structuredClone(mine));
    await db.collections.put({ id: 'c1', name: 'Reading  list', emoji: '', color: '#000', createdAt: 1, order: 0 });
  });

  it('are added to, never overwritten', async () => {
    const r = await importPosts([found(1, { text: 'Something else', name: 'Someone', handle: 'other', saved: AT + 5e6, note: 'Their note', tags: ['auto', 'new'], collections: ['reading list', 'More'] })]);
    expect(r).toMatchObject({ added: 0, updated: 1, collections: 1 });
    const { posts: [b], cols } = await all();
    expect(b).toMatchObject({ text: 'From X', author: mine.author, url: mine.url, savedAt: mine.savedAt, sources: ['bookmark'], starred: 1, category: 'design', note: 'My note\n\nTheir note', tags: ['mine', 'auto', 'new'], collections: ['c1', cols.find((c) => c.name === 'More')!.id] });
    expect(b!.aiTags).toBeUndefined();
    expect(b!.partial).toBeUndefined();
  });

  it('importing the same file again changes nothing, not even the time', async () => {
    const file = [found(1, { note: 'Their note', tags: ['new'], collections: ['Reading list'] }), found(2, { collections: ['More'] })];
    await importPosts(file);
    const before = await all();
    expect(await importPosts(file)).toEqual({ added: 0, updated: 0, unchanged: 2, collections: 0 });
    expect(await all()).toEqual(before);
  });

  it('a second file fills what the first one lacked', async () => {
    await importPosts([found(3, { handle: '' })]);
    await importPosts([found(3, { handle: 'dan', name: 'Dan', text: 'Words', saved: AT + 8e6 })]);
    const b = (await db.bookmarks.get(id(3)))!;
    expect(b).toMatchObject({ text: 'Words', url: `https://x.com/dan/status/${id(3)}`, author: { handle: 'dan', name: 'Dan' }, savedAt: AT + 8e6 });
    expect(b.savedAtGuess).toBeUndefined();
  });

  it('one Undo takes the whole import back', async () => {
    const before = await all();
    const { undoId } = await importPosts([found(1, { note: 'x', tags: ['y'], collections: ['New'] }), found(2, { collections: ['New'] }), found(3)]);
    await undo(undoId);
    const after = await all();
    expect(after.cols).toEqual(before.cols);
    expect(after.posts.map(({ updatedAt: _, ...b }) => b)).toEqual(before.posts.map(({ updatedAt: _, ...b }) => b));
  });

  it('Undo leaves what was changed since', async () => {
    const { undoId } = await importPosts([found(2, { collections: ['New'] }), found(3)]);
    await setNote(id(2), 'written after');
    await addTags([id(2)], ['later']);
    await undo(undoId);
    const { posts, cols } = await all();
    expect(posts.map((b) => b.id).sort()).toEqual([id(1), id(2)].sort());
    expect(posts.find((b) => b.id === id(2))).toMatchObject({ note: 'written after', tags: ['later'] });
    // It is still in use.
    expect(cols.map((c) => c.name)).toContain('New');
  });
});

it('sample posts nobody touched make room, as they do for a sync', async () => {
  const { loadDemoLibrary } = await import('../demo');
  await loadDemoLibrary();
  const samples = await db.bookmarks.count();
  expect(samples).toBeGreaterThan(10);
  const { undoId } = await importPosts([found(1)]);
  expect((await all()).posts.map((b) => b.id)).toEqual([id(1)]);
  await undo(undoId);
  expect(await db.bookmarks.count()).toBe(samples);
  expect(await db.bookmarks.get(id(1))).toBeUndefined();
});

it('a backup keeps imported posts as they are, and "Delete everything" leaves none', async () => {
  await importPosts([found(1, { handle: '' }), found(2, { text: 'x', note: 'n', collections: ['Work'] })]);
  const before = await all();
  let file!: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => ((file = b as Blob), 'blob:x'));
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {} }), body: { append() {} } });
  await exportJson(undefined, { silent: true });
  await wipeEverything({ includeSettings: false });
  expect((await all()).posts).toEqual([]);
  await importJson(new File([file], 'b.json'));
  const strip = (x: Awaited<ReturnType<typeof all>>) => ({ ...x, posts: x.posts.map(({ updatedAt: _, ...b }) => b) });
  expect(strip(await all())).toEqual(strip(before));
});

it('a write that fails leaves everything as it was', async () => {
  const before = await all();
  const bad = { ...found(2), id: undefined as unknown as string };
  await expect(importPosts([found(1, { collections: ['Work'] }), bad])).rejects.toThrow();
  expect(await all()).toEqual(before);
});

// 20,000 in a real browser: bench/e2e/groups/data.mjs.
it('hundreds of posts and dozens of collections, and back', async () => {
  const list = Array.from({ length: 300 }, (_, i) => found(i, { text: `Post ${i} about design`, collections: [`F${i % 40}`], tags: ['a'] }));
  const { undoId, ...r } = await importPosts(list);
  expect(r).toEqual({ added: 300, updated: 0, unchanged: 0, collections: 40 });
  await undo(undoId);
  expect(await db.bookmarks.count()).toBe(0);
  expect(await db.collections.count()).toBe(0);
});
