/**
 * What the user removed or renamed stays that way: through a backup, X's folder list and "Delete everything";
 * and what a damaged backup still gives back.
 */
import 'fake-indexeddb/auto';
import { readdirSync, statSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { deleteBookmarks, deleteCollection, updateCollection } from '../actions';
import { db, ensureCategories } from '../db';
import { loadDemoLibrary } from '../demo';
import { buildIndiaDemoPosts } from './eval/demo-india';
import { DEMO_PICTURES, localizeDemoPictures } from '../demo-images';
import { undismissFolders } from '../dismissed';
import { buildCsv, buildMarkdown, DamagedBackupError, exportJson, importJson } from '../export';
import { ensureFolderCollection } from '../folders';
import { ingestTweets, invalidateCategories, resetOrderCursor } from '../ingest';
import type { TimelineTweet } from '../parse';
import type { TweetData } from '../types';
import { wipeEverything } from '../wipe';

const tweet = (id: string, text = `Post ${id}`): TweetData => ({
  id,
  url: `https://x.com/priya/status/${id}`,
  text,
  lang: 'en',
  createdAt: Date.UTC(2026, 0, 1),
  author: { id: 'u1', handle: 'priya', name: 'Priya Sharma', avatar: '', verified: false },
  metrics: { likes: 1, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
  media: [],
  links: [],
  hashtags: [],
  mentions: [],
  isReply: false,
  isNote: false,
});
/** X's bookmark list: the higher the sort index, the later it was bookmarked. */
const item = (n: number, sortIndex = 2_020_000_000_000_000_000n + BigInt(n)): TimelineTweet => ({ tweet: tweet(String(100 + n)), sortIndex: String(sortIndex) });
const sync = (items: TimelineTweet[]) => {
  resetOrderCursor('bookmark');
  return ingestTweets(items, { source: 'bookmark' });
};
const TEN = Array.from({ length: 10 }, (_, i) => item(10 - i));
const ids = async () => ((await db.bookmarks.toCollection().primaryKeys()) as string[]).sort();

const blobs: Blob[] = [];
async function backup(): Promise<string> {
  await exportJson(undefined, { silent: true });
  return blobs.at(-1)!.text();
}
const fileOf = (text: string) => new File([text], 'backup.json', { type: 'application/json' });
const refusal = async (text: string) => {
  const err = await importJson(fileOf(text)).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(DamagedBackupError);
  return err as DamagedBackupError;
};
async function newComputer() {
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.recall.clear(), db.dismissed.clear()]);
  await ensureCategories();
  invalidateCategories();
}

beforeEach(async () => {
  fakeBrowser.reset();
  blobs.length = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    blobs.push(b as Blob);
    return 'blob:test';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {} }), body: { append() {} } });
  await newComputer();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('removed posts and backups', () => {
  it('stay removed after a restore on a new computer and a sync (skeptic-7, backup-loses-removals)', async () => {
    await sync(TEN);
    await deleteBookmarks(['103', '107']);
    const file = await backup();
    await newComputer();
    await importJson(fileOf(file));
    expect(await sync(TEN)).toMatchObject({ added: 0 });
    expect(await ids()).toEqual(['101', '102', '104', '105', '106', '108', '109', '110']);
    // Bookmarked again on X since: a new save, so it comes back.
    await sync([item(3, 2_020_000_000_000_000_999n), ...TEN.slice(0, 5)]);
    expect(await ids()).toContain('103');
  });

  it('a post that is in the library now wins over the removal in the file', async () => {
    await sync(TEN.slice(0, 2));
    await deleteBookmarks(['110']);
    const file = await backup();
    await newComputer();
    await sync(TEN.slice(0, 2));
    await importJson(fileOf(file));
    expect(await db.dismissed.count()).toBe(0);
    expect(await ids()).toEqual(['109', '110']);
  });

  it('a selection does not say what was removed; older backups without the list restore as before', async () => {
    await sync(TEN);
    await deleteBookmarks(['103']);
    await exportJson(await db.bookmarks.limit(2).toArray(), { silent: true });
    expect(await blobs.at(-1)!.text()).not.toMatch(/dismissed|"103"/);
    const { dismissed: _d, ...older } = JSON.parse(await backup());
    await newComputer();
    expect(await importJson(fileOf(JSON.stringify(older)))).toMatchObject({ added: 9 });
    expect(await db.dismissed.count()).toBe(0);
  });
});

describe('damaged backups (skeptic-4)', () => {
  async function library() {
    await sync(TEN);
    await db.collections.add({ id: 'col_a', name: 'Reading', emoji: '', color: '', createdAt: 1, order: 0 });
    await db.collections.add({ id: 'col_b', name: 'Work', emoji: '', color: '', createdAt: 1, order: 1 });
    await db.bookmarks.update('101', { collections: ['col_a', 'col_b'], note: 'mine' });
    return backup();
  }

  it('one bad post is refused first, then the other nine come back and the bad one is named', async () => {
    const data = JSON.parse(await library());
    data.bookmarks.find((b: TweetData) => b.id === '104').note = 5;
    data.collections[1].name = null;
    await newComputer();
    const err = await refusal(JSON.stringify(data));
    expect(err.message).toMatch(/^2 items .*Nothing was changed/);
    expect(await db.bookmarks.count()).toBe(0);
    expect(err.readable).toBe(9);
    expect(err.damage).toMatchObject({ bookmarks: 1, collections: 1, categories: 0, recall: 0, dismissed: 0, cut: false, links: ['https://x.com/priya/status/104'] });
    expect(await err.restoreReadable()).toMatchObject({ added: 9, collections: 1 });
    expect(await ids()).not.toContain('104');
    // Not filed under a collection that does not exist.
    expect((await db.bookmarks.get('101'))!).toMatchObject({ collections: ['col_a'], note: 'mine' });
  });

  it('a file whose end is missing says so, and gives back every whole post with its collections', async () => {
    const text = await library();
    await newComputer();
    const err = await refusal(text.slice(0, -200));
    expect(err.message).toMatch(/cut short/);
    expect(err.damage).toMatchObject({ cut: true, bookmarks: 0, collections: 0 });
    expect(await db.bookmarks.count()).toBe(0);
    await err.restoreReadable();
    expect(await db.bookmarks.count()).toBe(9);
    expect((await db.bookmarks.get('101'))!.collections).toEqual(['col_a', 'col_b']);
  });

  it('survives a cut at any place', async () => {
    const text = JSON.stringify(JSON.parse(await library()));
    await newComputer();
    let last = 0;
    for (let n = 1; n < text.length; n += 97) {
      const err = (await importJson(fileOf(text.slice(0, n))).catch((e: unknown) => e)) as Error;
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toMatch(n < 17 ? /not a twtdash backup/ : /cut short/);
      const readable = err instanceof DamagedBackupError ? err.readable : 0;
      expect(readable).toBeGreaterThanOrEqual(last);
      last = readable;
    }
    expect(last).toBeGreaterThanOrEqual(9);
    expect(await db.bookmarks.count()).toBe(0);
  });

  it('wrong bytes inside one post cost that post only; padding after the end costs nothing', async () => {
    const text = await library();
    await newComputer();
    const err = await refusal(text.replace('"Post 105"', '"Post \u0000 105"'));
    expect(err.damage).toMatchObject({ bookmarks: 1, cut: false });
    expect(err.readable).toBe(9);
    expect(await importJson(fileOf(text + '\u0000'.repeat(500)))).toMatchObject({ added: 10 });
  });

  it('works for files from older versions, where the posts come first', async () => {
    const { bookmarks, app, version, dismissed: _d, ...rest } = JSON.parse(await library());
    await newComputer();
    const text = JSON.stringify({ app, version, bookmarks, ...rest });
    const err = await refusal(text.slice(0, text.indexOf('"collections":[{') + 14));
    expect(err.readable).toBe(10);
    expect(await err.restoreReadable()).toMatchObject({ added: 10 });
    expect((await db.bookmarks.get('101'))!.collections).toEqual([]);
  });
});

describe('collections made from X folders (x-folder-edits-revert)', () => {
  const only = async () => (await db.collections.toArray()).map((c) => c.name);

  it("a renamed one keeps the user's name; one never renamed follows X", async () => {
    const col = (await ensureFolderCollection('77', 'Reads'))!;
    await ensureFolderCollection('77', 'Reads 2026');
    expect(await only()).toEqual(['Reads 2026']);
    await updateCollection(col.id, { name: 'Work reading' });
    await ensureFolderCollection('77', 'Reads 2026');
    await ensureFolderCollection('77', 'Reads 2027');
    expect(await only()).toEqual(['Work reading']);
  });

  it('one from an earlier version keeps the name it has', async () => {
    await db.collections.add({ id: 'c', name: 'My name', emoji: '', color: '', xFolderId: '77', createdAt: 1, order: 0 });
    await ensureFolderCollection('77', 'Reads');
    await ensureFolderCollection('77', 'Reads');
    expect(await only()).toEqual(['My name']);
    await ensureFolderCollection('88');
    await ensureFolderCollection('88', 'Recipes');
    expect(await only()).toContain('Recipes');
  });

  it('a deleted one stays deleted, also after a backup and restore, until a Full resync', async () => {
    const col = (await ensureFolderCollection('77', 'Reads'))!;
    await deleteCollection(col.id);
    expect(await ensureFolderCollection('77', 'Reads')).toBeUndefined();
    expect(await ensureFolderCollection('77')).toBeUndefined();
    await sync(TEN);
    const file = await backup();
    await newComputer();
    await importJson(fileOf(file));
    expect(await ensureFolderCollection('77', 'Reads')).toBeUndefined();
    // Undo puts the row back: from then on it is a normal collection.
    await db.collections.add(col);
    expect(await ensureFolderCollection('77', 'Reads')).toMatchObject({ id: col.id });
    await db.collections.clear();
    await undismissFolders();
    expect(await ensureFolderCollection('77', 'Reads')).toBeDefined();
  });

  it("the user's name in a backup beats the name X gives the folder on a new computer", async () => {
    const col = (await ensureFolderCollection('77', 'Reads'))!;
    await updateCollection(col.id, { name: 'Work reading' });
    await sync(TEN);
    const file = await backup();
    await newComputer();
    await ensureFolderCollection('77', 'Reads');
    await importJson(fileOf(file));
    await ensureFolderCollection('77', 'Reads');
    expect(await only()).toEqual(['Work reading']);
  });

  it('a page of a deleted folder does not bring removed posts back', async () => {
    await sync(TEN);
    await deleteBookmarks(['105']);
    await ingestTweets([item(5, 2_030_000_000_000_000_000n)], { source: 'bookmark', fromFolder: true });
    expect(await ids()).not.toContain('105');
  });
});

describe('Delete everything and open tabs (skeptic-8, wipe-keeps-ask)', () => {
  it('stops running answers and forgets the Ask conversation and translations, here and in another tab', async () => {
    const store = new Map<string, string>();
    const session = { get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null, getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    vi.stubGlobal('sessionStorage', session);
    const tab = async () => ({ ask: await import('@/components/ask/store'), lib: await import('../ask') });
    const here = await tab();
    vi.resetModules();
    const other = await tab();
    expect(other.ask.useAsk).not.toBe(here.ask.useAsk);
    const running = [here, other].map(({ ask, lib }) => {
      ask.useAsk.getState().add({ id: 't', question: 'my salary question', at: 1, status: 'done', mode: 'ai', answer: 'a', contextIds: [], citedIds: [], matchIds: [] });
      ask.persistSession();
      lib.setCachedTranslation('twtdash:tr:1:hi:x', 'private');
      const c = new AbortController();
      ask.controllers.set('t2', c);
      return c;
    });
    // The other tab wrote its copy after this one was swept.
    await wipeEverything();
    await vi.waitFor(() => expect(other.ask.useAsk.getState().turns).toEqual([]));
    expect(here.ask.useAsk.getState().turns).toEqual([]);
    expect(running.map((c) => c.signal.aborted)).toEqual([true, true]);
    expect([...store.keys()]).toEqual([]);
    expect([here, other].map(({ lib }) => lib.getCachedTranslation('twtdash:tr:1:hi:x'))).toEqual([undefined, undefined]);
  });
});

describe('sample pictures (skeptic-5)', () => {
  const dir = new URL('../../../public/demo/', import.meta.url);

  it('ship with twtdash: every sample post uses a bundled file, and exports leave them out', async () => {
    const files = readdirSync(dir);
    expect(Object.values(DEMO_PICTURES).map((n) => `${n}.webp`).sort()).toEqual([...files].sort());
    expect(files.reduce((n, f) => n + statSync(new URL(f, dir)).size, 0)).toBeLessThan(150 * 1024);
    await loadDemoLibrary();
    const posts = await db.bookmarks.toArray();
    const used = posts.flatMap((b) => [...b.media.map((m) => m.url), ...(b.quoted?.media.map((m) => m.url) ?? []), ...(b.card?.image ? [b.card.image] : []), ...(b.author.avatar ? [b.author.avatar] : [])]);
    // Every bundled file is used, but for the three that only libraries made before December 2026 show.
    const earlier = [...new Set(buildIndiaDemoPosts().flatMap((b) => b.media.map((m) => m.url)))].sort();
    expect(earlier).toEqual(['/demo/chai.webp', '/demo/record.webp', '/demo/spices.webp']);
    expect([...new Set([...used, ...earlier])].sort()).toEqual(files.map((f) => `/demo/${f}`).sort());
    for (const u of earlier) expect(used).not.toContain(u);
    for (const u of used) expect(files.map((f) => `/demo/${f}`)).toContain(u);
    expect((await buildMarkdown(posts)) + (await buildCsv(posts))).not.toContain('/demo/');
  });

  it('replace the remote ones of sample posts an earlier version added', async () => {
    await loadDemoLibrary();
    await db.bookmarks.bulkAdd(buildIndiaDemoPosts());
    const before = await db.bookmarks.toArray();
    const key = new Map(Object.entries(DEMO_PICTURES).map(([k, v]) => [`/demo/${v}.webp`, k]));
    const remote = (u: string) => `https://picsum.photos/seed/twtdash-${key.get(u)}/1200/800.jpg`;
    await db.bookmarks.toCollection().modify((b) => {
      b.media = b.media.map((m) => ({ ...m, url: remote(m.url) }));
      if (b.card?.image) b.card.image = remote(b.card.image);
    });
    await localizeDemoPictures();
    const pictures = (l: typeof before) => l.map((b) => [b.id, b.card?.image, ...b.media.map((m) => m.url)]);
    expect(pictures(await db.bookmarks.toArray())).toEqual(pictures(before));
  });
});
