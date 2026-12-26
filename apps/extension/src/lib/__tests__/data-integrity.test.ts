/** Edits, removals and settings that a sync or a re-sort running at the same moment must respect. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { addTags, deleteBookmarks, deleteCollection, removeTag, renameTag, setCategory, setNote, setStarred } from '../actions';
import { db, ensureCategories } from '../db';
import { ingestTweets, invalidateCategories, recategorizeAll, removeSource, resetOrderCursor } from '../ingest';
import { DEFAULT_SETTINGS, IDLE_SYNC, settingsItem, syncStateItem } from '../storage';
import { clearUndo, popUndo, pushUndo, undoSize } from '../undo';
import { wipeEverything } from '../wipe';
import { idOf, item, range, savedAt, snowflake, startBackground, tweet } from './sync-sim';

// Many small transactions: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(async () => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureCategories();
  invalidateCategories();
  resetOrderCursor('bookmark');
  resetOrderCursor('like');
});

const get = async (i: number) => (await db.bookmarks.get(idOf(i)))!;
const tick = (n: number) => Array.from({ length: n }).reduce<Promise<void>>((p) => p.then(() => new Promise((r) => setImmediate(r))), Promise.resolve());

describe('editing while a page is being saved (sync-lost-edits-ingest, data-ingest-lost-update)', () => {
  it('never loses a note, a star or a removal, whenever it lands', async () => {
    await ingestTweets(range(0, 20).map(item), { source: 'bookmark' });
    for (let k = 0; k < 40; k++) {
      await setStarred([idOf(3)], false);
      const fresh = range(0, 20).map((i) => ({ ...item(i), tweet: tweet(i, { metrics: { likes: k + 2, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 } }) }));
      const saving = ingestTweets(fresh, { source: 'bookmark' });
      await tick(k);
      await Promise.all([setNote(idOf(4), `note ${k}`), setStarred([idOf(3)], true), k === 20 ? deleteBookmarks([idOf(5)]) : null]);
      await saving;
      expect((await get(3)).starred, `star at ${k}`).toBe(1);
      expect((await get(4)).note).toBe(`note ${k}`);
      expect((await get(3)).metrics.likes).toBe(k + 2);
      if (k >= 20) expect(await get(5), `removed at ${k}`).toBeUndefined();
    }
  });

  it('un-bookmarking on X does not undo an edit made at the same moment', async () => {
    for (let k = 0; k < 12; k++) {
      await ingestTweets([item(1)], { source: 'bookmark', savedNow: true });
      const removing = removeSource(idOf(1), 'bookmark', true);
      await tick(k);
      await setNote(idOf(1), 'keep');
      await removing;
      const row = await get(1);
      if (row) expect(row.note).toBe('keep');
      await db.bookmarks.clear();
    }
  });
});

describe('sorting again (sync-recategorize-clobber, data-recategorize-stale-write, data-live-cursor-misses-rows)', () => {
  it('changes only the category, only on posts that are still there and not sorted by hand', async () => {
    await ingestTweets(range(0, 60).map(item), { source: 'bookmark' });
    await db.bookmarks.toCollection().modify({ category: 'news' });
    const read = db.bookmarks.toArray.bind(db.bookmarks);
    // The user acts between the read and the first write.
    let edited = 0;
    vi.spyOn(db.bookmarks, 'toArray').mockImplementationOnce((async () => {
      const all = await read();
      await setStarred([idOf(1)], true);
      await setCategory([idOf(2)], 'finance');
      await deleteBookmarks([idOf(3)]);
      edited = (await get(1)).updatedAt;
      await new Promise((r) => setTimeout(r, 5));
      return all;
    }) as never);
    const n = await recategorizeAll(true);
    expect(n).toBe(58);
    expect(await get(1)).toMatchObject({ starred: 1, category: 'other' });
    expect(await get(2)).toMatchObject({ category: 'finance', categorySource: 'user' });
    expect(await get(3)).toBeUndefined();
    // Written later, so stamped later: an open dashboard, which looks for newer changes, sees it.
    expect((await get(4)).updatedAt).toBeGreaterThan(edited);
  });

  it('an open dashboard also sees a change stamped a little earlier than the newest one', async () => {
    await ingestTweets(range(0, 5).map(item), { source: 'bookmark' });
    const { bookmarkStore } = await import('../library-store');
    const off = bookmarkStore.subscribe(() => {});
    const seen = (i: number) => bookmarkStore.get().list.find((b) => b.id === idOf(i));
    await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(5));
    await tick(50);
    await setStarred([idOf(0)], true);
    await vi.waitFor(() => expect(seen(0)?.starred).toBe(1));
    await db.bookmarks.update(idOf(1), { note: 'late', updatedAt: (await get(0)).updatedAt - 500 });
    await vi.waitFor(() => expect(seen(1)?.note).toBe('late'));
    off();
  });

  it('an open dashboard drops deleted posts when as many come in with them', async () => {
    await ingestTweets(range(0, 5).map(item), { source: 'bookmark' });
    const { bookmarkStore } = await import('../library-store');
    const off = bookmarkStore.subscribe(() => {});
    const ids = () => bookmarkStore.get().list.map((b) => b.id).sort().join();
    const want = async () => (await db.bookmarks.toCollection().primaryKeys()).sort().join();
    await vi.waitFor(async () => expect(ids()).toBe(await want()));
    await tick(50);
    // The count is the same as before and, as rows take longer to read, can be there before them.
    const store = bookmarkStore as unknown as { applyChanges(rows: unknown[]): void };
    const apply = store.applyChanges.bind(store);
    store.applyChanges = (rows) => void setTimeout(() => apply(rows), 40);
    try {
      const from = await get(0);
      await db.transaction('rw', db.bookmarks, async () => {
        await db.bookmarks.bulkDelete([idOf(0), idOf(1)]);
        await db.bookmarks.bulkPut([20, 21].map((i) => ({ ...from, id: idOf(i), updatedAt: Date.now() })));
      });
      await vi.waitFor(async () => expect(ids()).toBe(await want()));
    } finally {
      delete (store as { applyChanges?: unknown }).applyChanges;
    }
    off();
  });
});

describe('what the user chose', () => {
  it('a category picked for a post scraped from the page survives the full data (sync-user-category-overwritten)', async () => {
    const post = { ...item(1), tweet: tweet(1, { text: 'TypeScript tip: use satisfies with React props' }) };
    await ingestTweets([post], { source: 'bookmark', partial: true, savedNow: true });
    await setCategory([idOf(1)], 'finance');
    await ingestTweets([post], { source: 'bookmark' });
    expect(await get(1)).toMatchObject({ category: 'finance', categorySource: 'user' });
  });

  it('a like never moves a bookmark in time (tests-likes-sync-uncovered)', async () => {
    await ingestTweets([item(1), item(9)], { source: 'bookmark' });
    const before = await get(1);
    const t = tweet(1);
    const old = snowflake(savedAt(9000));
    for (const like of [() => ingestTweets([{ tweet: t, sortIndex: old }], { source: 'like' }), () => ingestTweets([{ tweet: t }], { source: 'like' }), () => ingestTweets([{ tweet: t }], { source: 'like', savedNow: true })]) {
      await db.bookmarks.put(before);
      await like();
      expect(await get(1)).toMatchObject({ savedAt: before.savedAt, sortIndex: before.sortIndex, sources: ['bookmark', 'like'] });
    }
    // The other way round the bookmark date does win.
    await ingestTweets([{ tweet: tweet(2), sortIndex: old }], { source: 'like' });
    await ingestTweets([item(2)], { source: 'bookmark' });
    expect((await get(2)).savedAt).toBe(savedAt(2));
  });

  it('tags from the AI alone do not keep an un-bookmarked post; the user’s do (data-ai-tags-count-as-curation)', async () => {
    const { mergeAiTags } = await import('../actions');
    const ai = (i: number) => db.bookmarks.where('id').equals(idOf(i)).modify((b) => mergeAiTags(b, ['react', 'css']));
    const drop = (i: number) => removeSource(idOf(i), 'bookmark', true);
    await ingestTweets(range(1, 6).map(item), { source: 'bookmark' });
    await ai(1);
    expect((await get(1)).tags).toEqual(['react', 'css']);
    expect(await drop(1)).toBe('removed');
    // Typed by the user before or after the AI suggested it.
    await addTags([idOf(2)], ['react']);
    await ai(2);
    expect((await get(2)).aiTags).toEqual(['css']);
    expect(await drop(2)).toBe('kept');
    await ai(3);
    await addTags([idOf(3)], ['css']);
    expect(await drop(3)).toBe('kept');
    // Removing the user's one leaves the AI's.
    await ai(4);
    await addTags([idOf(4)], ['mine']);
    await removeTag([idOf(4)], 'mine');
    expect(await drop(4)).toBe('removed');
    await ai(5);
    await renameTag('react', 'React JS');
    expect(await drop(5)).toBe('kept');
  });
});

describe('removed posts (sync-removed-posts-return)', () => {
  const sync = (i: number, sortIndex = item(i).sortIndex) => ingestTweets([{ tweet: tweet(i), sortIndex }], { source: 'bookmark' });

  it('stay away until they are saved again on X', async () => {
    await sync(1);
    await deleteBookmarks([idOf(1)]);
    expect((await sync(1)).added).toBe(0);
    expect((await sync(1, snowflake(Date.now()))).added).toBe(1); // re-bookmarked on a phone
    await deleteBookmarks([idOf(1)]);
    expect((await ingestTweets([{ tweet: tweet(1) }], { source: 'bookmark', savedNow: true })).added).toBe(1);
    expect(await db.dismissed.count()).toBe(0);
  });

  it('un-bookmarked on X and saved there again later: back', async () => {
    await sync(1);
    await deleteBookmarks([idOf(1)]);
    await removeSource(idOf(1), 'bookmark', true);
    expect((await sync(1)).added).toBe(1);
  });

  it('a removed bookmark does not block a like', async () => {
    await sync(1);
    await deleteBookmarks([idOf(1)]);
    expect((await ingestTweets([item(1)], { source: 'like' })).added).toBe(1);
    await sync(1);
    expect((await get(1)).sources).toEqual(['like']);
  });

  it('a row restored from a backup is a normal one', async () => {
    await sync(1);
    const [row] = await deleteBookmarks([idOf(1)]);
    await db.bookmarks.put(row!);
    await sync(1);
    expect((await get(1)).sources).toEqual(['bookmark']);
    expect(await db.dismissed.count()).toBe(0);
  });
});

describe('the background', () => {
  it('Undo on the save toast holds after the next sync (sync-removed-posts-return)', async () => {
    const bg = await startBackground();
    await bg.call({ type: 'capture/saved', source: 'bookmark', tweetId: idOf(1), tweet: tweet(1) });
    expect(await get(1)).toBeDefined();
    await bg.call({ type: 'capture/undo', source: 'bookmark', tweetId: idOf(1) });
    for (let i = 0; i < 2; i++) expect(await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: [item(1)], entryCount: 3 })).toMatchObject({ added: 0 });
    expect(await get(1)).toBeUndefined();
  });

  it('likes are saved only when the user asked for them (ext-security-1)', async () => {
    const bg = await startBackground();
    const look = (tab = 7) => bg.call({ type: 'capture/timeline', source: 'like', op: 'Likes', tweets: [item(1)], entryCount: 3 }, tab);
    const run = (source: 'like' | 'bookmark') => syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', source, runId: 'r', tabId: 7 });
    expect(await look()).toMatchObject({ count: 0, added: 0 });
    await run('bookmark');
    expect(await look()).toMatchObject({ added: 0 });
    await run('like');
    expect(await look(8)).toMatchObject({ added: 0 });
    expect(await db.bookmarks.count()).toBe(0);
    expect(await look()).toMatchObject({ added: 1 });
    await db.bookmarks.clear();
    await syncStateItem.setValue(IDLE_SYNC);
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, captureLikes: true });
    expect(await look()).toMatchObject({ added: 1 });
  });

  it('one collection per X folder, also when its name and posts arrive together (sync-duplicate-folder-collections, data-folder-collection-race)', async () => {
    const bg = await startBackground();
    const page = (i: number) => bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'BookmarkFolderTimeline', tweets: [item(i)], entryCount: 3, folderId: '77' });
    await Promise.all([page(1), bg.call({ type: 'capture/folders', folders: [{ id: '77', name: 'Recipes' }] }), page(2)]);
    const cols = await db.collections.toArray();
    expect(cols.map((c) => c.name)).toEqual(['Recipes']);
    expect((await get(1)).collections).toEqual([cols[0]!.id]);
  });

  it('a deleted X folder stays deleted while its posts are still saved (x-folder-edits-revert)', async () => {
    const bg = await startBackground();
    const folders = () => bg.call({ type: 'capture/folders', folders: [{ id: '77', name: 'Recipes' }] });
    await folders();
    await deleteCollection((await db.collections.toArray())[0]!.id);
    await folders();
    await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'BookmarkFolderTimeline', tweets: [item(1)], entryCount: 3, folderId: '77' });
    expect(await db.collections.count()).toBe(0);
    expect((await get(1)).collections).toEqual([]);
  });

  it('an update joins duplicates an earlier version made', async () => {
    const bg = await startBackground();
    const col = { emoji: '', color: '#000', xFolderId: '77', order: 0 };
    await db.collections.bulkAdd([{ ...col, id: 'a', name: 'X folder', createdAt: 1 }, { ...col, id: 'b', name: 'Recipes', createdAt: 2 }, { ...col, id: 'c', name: 'Mine', xFolderId: undefined, createdAt: 3 }]);
    await ingestTweets([item(1)], { source: 'bookmark', collectionId: 'a' });
    await ingestTweets([item(1), item(2)], { source: 'bookmark', collectionId: 'b' });
    await ingestTweets([item(3)], { source: 'bookmark', collectionId: 'c' });
    await bg.events.installed!({ reason: 'update' });
    expect((await db.collections.toArray()).map((c) => c.id)).toEqual(['b', 'c']);
    expect([(await get(1)).collections, (await get(2)).collections, (await get(3)).collections]).toEqual([['b'], ['b'], ['c']]);
  });
});

describe('Delete everything', () => {
  it('leaves nothing to undo, here or in another tab (data-undo-survives-wipe)', async () => {
    clearUndo();
    vi.resetModules();
    const other = await import('../undo'); // another dashboard tab
    pushUndo({ label: 'x', ids: ['1'], run: () => undefined });
    other.pushUndo({ label: 'y', ids: ['2'], run: () => undefined });
    await deleteBookmarks(['1']);
    await wipeEverything();
    expect(popUndo()).toBeUndefined();
    expect(undoSize()).toBe(0);
    await vi.waitFor(() => expect(other.undoSize()).toBe(0));
    expect(await db.dismissed.count()).toBe(0);
  });
});
