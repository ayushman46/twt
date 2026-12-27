/** Faults found where the parts of 1.5.0 meet. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { buildList } from '../copy-list';
import { db, defaultCategories } from '../db';
import { buildCsv, buildMarkdown, buildVault, importJson } from '../export';
import { importPosts } from '../import-posts';
import { guessColumns, readPosts, readTable, type FoundPost } from '../import-table';
import { ingestTweets, resetOrderCursor } from '../ingest';
import { answerToClipboard, retrieveForQuestion, selectContext } from '../ask';
import { savedSearchesItem, readSavedSearches } from '../saved-searches';
import { makeup } from '@/components/insights/analyze';
import { authorStats } from '@/hooks/library';
import { suggestionFor } from '../address-bar';
import { bookmarkStore } from '../library-store';
import { buildShelf, shelfToMarkdown } from '../resources';
import { shareWords } from '../share-post';
import type { Bookmark, TweetData } from '../types';
import { clearUndo, takeUndo } from '../undo';
import { forAiPost } from './for-ai-reader';
import { unzip } from './unzip';

const AT = Date.UTC(2026, 9, 16, 12);
const id = (n: number) => String((BigInt(AT + n * 1000 - 1288834974657) << 22n) + BigInt(n));
const found = (n: number, patch: Partial<FoundPost> = {}): FoundPost => ({ id: id(n), handle: 'priya', name: '', text: '', posted: AT + n * 1000, collections: [], tags: [], note: '', ...patch });
const tweet = (n: number, text: string): TweetData => {
  const { sources: _s, savedAt: _a, capturedAt: _c, updatedAt: _u, category: _k, categorySource: _q, tags: _t, collections: _l, starred: _r, archived: _v, read: _d, note: _n, facets: _f, ...rest } = forAiPost(id(n), { text, url: `https://x.com/priya/status/${id(n)}` });
  return rest;
};
const backup = (more: object) => new File([JSON.stringify({ app: 'twtdash', version: 1, bookmarks: [], collections: [], categories: [], ...more })], 'b.json');

beforeEach(async () => {
  fakeBrowser.reset();
  clearUndo();
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.dismissed.clear(), db.recall.clear()]);
  await db.categories.bulkPut(defaultCategories());
});
afterEach(() => vi.restoreAllMocks());

describe('import', () => {
  it('Undo is one step: cut off before its end, it has changed nothing', async () => {
    await db.dismissed.put({ id: id(1), sources: ['bookmark'], at: 5 });
    const { undoId } = await importPosts([found(1), found(2)]);
    const put = db.dismissed.bulkPut.bind(db.dismissed) as (rows: unknown) => never;
    const cut = vi.spyOn(db.dismissed, 'bulkPut').mockImplementation(((rows: readonly unknown[]) => {
      if (rows.length) throw new Error('the browser is gone');
      return put(rows);
    }) as never);
    await expect(Promise.resolve(takeUndo(undoId!)!.run())).rejects.toThrow();
    // Without this, the post is gone and the mark that it was removed is lost: the next sync brings it back.
    expect(await db.bookmarks.count()).toBe(2);
    cut.mockRestore();
    const again = await importPosts([found(3)]);
    await takeUndo(again.undoId!)!.run();
    expect(await db.bookmarks.count()).toBe(2);
  });
  it('Undo puts back the mark of a post that was removed here', async () => {
    const mark = { id: id(1), sources: ['bookmark' as const], at: 5 };
    await db.dismissed.put(mark);
    const { undoId } = await importPosts([found(1)]);
    expect(await db.dismissed.count()).toBe(0);
    await takeUndo(undoId!)!.run();
    expect([await db.bookmarks.count(), await db.dismissed.toArray()]).toEqual([0, [mark]]);
  });

  it('a file with a million columns, or one post twenty thousand times, does not hang the page', () => {
    const wide = readTable(`https://x.com/a/status/${id(1)},${'x,'.repeat(1_000_000)}\nhttps://x.com/a/status/${id(2)},b`);
    const t0 = performance.now();
    guessColumns(wide);
    expect(readPosts(wide, { link: 0 }).posts).toHaveLength(2);
    // Each is an option in nine menus.
    expect(wide.header.length).toBeLessThanOrEqual(200);
    const rows = Array.from({ length: 20_000 }, (_, i) => `https://x.com/a/status/${id(1)},folder ${i},tag${i},"${`note ${i} `.repeat(20)}"`);
    const again = readTable(`url,folder,tags,note\n${rows.join('\n')}`);
    const { posts } = readPosts(again, guessColumns(again));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.note.length).toBeLessThanOrEqual(100_000);
    // Still far too many: the preview says so.
    expect(posts[0]!.collections.length).toBeGreaterThan(300);
    expect(performance.now() - t0).toBeLessThan(20_000);
  }, 40_000);

  it('a link in a column past the ones that are offered is found all the same', () => {
    const table = readTable(`name,${'x,'.repeat(300)}url\n${`a,${'1,'.repeat(300)}https://x.com/a/status/${id(1)}`}`);
    expect(readPosts(table, guessColumns(table)).posts.map((p) => p.id)).toEqual([id(1)]);
  });

  it('our own spreadsheet of posts that are here changes nothing', async () => {
    await db.collections.add({ id: 'c1', name: 'Food, drink', emoji: '', color: '#000', createdAt: 1, order: 0 });
    await db.bookmarks.put(forAiPost(id(1), { url: `https://x.com/priya/status/${id(1)}`, note: ' =1+1; =2\nsecond  line ', tags: ['a b'], collections: ['c1'], createdAt: AT }));
    const table = readTable(await buildCsv(await db.bookmarks.toArray()));
    const { posts } = readPosts(table, guessColumns(table), new Set(['food, drink']));
    expect(await importPosts(posts)).toMatchObject({ added: 0, updated: 0, unchanged: 1, collections: 0 });
  });

  it('the day of saving in the file stays when X gives none', async () => {
    const saved = AT + 5 * 86_400_000;
    await importPosts([found(1, { saved }), found(2)]);
    resetOrderCursor('bookmark');
    await ingestTweets([{ tweet: tweet(1, 'one') }, { tweet: tweet(2, 'two') }], { source: 'bookmark' });
    const [a, b] = await db.bookmarks.bulkGet([id(1), id(2)]);
    expect([a!.savedAt, a!.savedAtGuess, a!.sources]).toEqual([saved, undefined, ['bookmark']]);
    expect(b!.savedAtGuess).toBe(1);
  });

  it('a backup that knows the words of a post fills in one known only by its link', async () => {
    await importPosts([found(1, { text: 'The words', handle: 'dan', name: 'Dan' })]);
    const file = backup({ bookmarks: await db.bookmarks.toArray(), categories: await db.categories.toArray() });
    await db.bookmarks.clear();
    await importPosts([found(1, { handle: '', note: 'mine' })]);
    await importJson(file);
    expect(await db.bookmarks.get(id(1))).toMatchObject({ text: 'The words', author: { handle: 'dan' }, note: 'mine', partial: true, sources: [] });
  });
});

describe('a post known only by its link', () => {
  const load = async () => {
    await importPosts([found(1, { handle: '', note: 'kubernetes talk', tags: ['kubernetes'] })]);
    return (await db.bookmarks.toArray()) as Bookmark[];
  };
  it('has no "@" without a name in any file or copy', async () => {
    const posts = await load();
    // The names and texts: the bytes between them hold the time, which can be an "@".
    const vault = unzip(await buildVault(posts)).map((f) => `${f.name}\n${f.text}`).join('\n');
    for (const [what, s] of Object.entries({ md: await buildMarkdown(posts), vault, csv: await buildCsv(posts), list: buildList(posts).text })) expect(s, what).not.toMatch(/@(?![\w])/);
  });
  it('is no source for an answer: there is nothing in it to answer from', async () => {
    const posts = await load();
    const { ranked } = retrieveForQuestion('kubernetes', posts);
    // Found by its tag, so it is listed; but nothing of it could be sent.
    expect(ranked).toHaveLength(1);
    expect(selectContext(ranked)).toEqual([]);
    expect(answerToClipboard('x [1]', [{ n: 1, b: posts[0]! }])).not.toContain('@');
  });
});

describe('saved searches of a backup', () => {
  const s = (sid: string, q: string) => ({ id: sid, name: q, q, sort: 'saved', scope: { kind: 'tag', value: 'x' }, at: 1 });
  it('two with one id are two searches, of which one can be removed', () => {
    const list = readSavedSearches([s('a', 'one'), s('a', 'two'), s('b', 'one')]);
    expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    expect(list.map((x) => x.q)).toEqual(['one', 'two', 'one']);
  });
  it('are taken out by Undo although Chrome hands its storage back with the names of the fields in another order', async () => {
    const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
    const real = savedSearchesItem.getValue.bind(savedSearchesItem);
    vi.spyOn(savedSearchesItem, 'getValue').mockImplementation(async () => sorted(await real()) as never);
    const { undoId } = await importJson(backup({ savedSearches: [s('a', 'one')] }));
    expect(await real()).toHaveLength(1);
    await takeUndo(undoId!)!.run();
    expect(await real()).toHaveLength(0);
  });
});

it('a name in Arabic without a handle does not pull the date into it', () => {
  const b = forAiPost('1', { author: { id: '', handle: '', name: 'أحمد', avatar: '', verified: false }, createdAt: AT, lang: 'ar' });
  const { html, text } = buildList([b]);
  expect(html).toContain('<bdi>أحمد</bdi>');
  expect(text).toMatch(/أحمد\u200e, /);
});

describe('posts of which nobody knows the author', () => {
  const load = async () => {
    await importPosts([1, 2, 3].map((n) => found(n, { handle: '', text: n === 1 ? 'Read https://example.com/guide and https://github.com/acme/tool' : '' })));
    return (await db.bookmarks.toArray()) as Bookmark[];
  };
  it('are not counted as one person who was saved often', async () => {
    const posts = await load();
    expect(makeup(posts).people).toEqual([]);
    expect(authorStats(posts)).toEqual([]);
  });
  it('are named as such when shared, in the address bar and beside a link they gave', async () => {
    const posts = await load();
    const links = buildShelf(posts);
    expect(links.resources.length).toBeGreaterThan(0);
    for (const s of [shareWords(posts[0]!), suggestionFor(posts[0]!, [], false).description, shelfToMarkdown(links.resources)]) expect(s).not.toMatch(/@(?!\w)/);
  });
});

it('a change made after posts from a day ahead were deleted still reaches an open page', async () => {
  const row = (n: number, updatedAt: number) => ({ ...forAiPost(id(n)), updatedAt });
  await db.bookmarks.put(row(1, Date.now() - 60_000));
  const off = bookmarkStore.subscribe(() => undefined);
  await vi.waitFor(() => expect(bookmarkStore.get().partial).toBe(false));
  await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(1));
  await db.bookmarks.put(row(2, Date.now() + 86_400_000));
  await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(2));
  await db.bookmarks.delete(id(2));
  await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(1));
  await db.bookmarks.update(id(1), { note: 'new', updatedAt: Date.now() });
  await vi.waitFor(() => expect(bookmarkStore.get().list[0]!.note).toBe('new'), 2000);
  off();
});
