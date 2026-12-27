/**
 * People who installed an earlier build already have a version-2 database.
 * Opening it with the current schema must keep every row and keep the indexes
 * the app queries working.
 */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it, vi } from 'vitest';

const V1 = {
  bookmarks: 'id, savedAt, createdAt, author.handle, category, *tags, *collections, *sources, *facets, starred, archived, read',
  categories: 'id, order',
  collections: 'id, order, xFolderId',
  syncRuns: 'id, startedAt',
};
const V2_BOOKMARKS = 'id, savedAt, createdAt, updatedAt, author.handle, category, [archived+category], *tags, *collections, *sources, *facets, starred, archived, read';

function oldBookmark(i: number) {
  return {
    id: String(1800000000000000000n + BigInt(i)),
    url: `https://x.com/someone/status/${i}`,
    text: `Saved post ${i}`,
    lang: 'en',
    createdAt: 1_700_000_000_000 + i,
    savedAt: 1_700_000_100_000 + i,
    capturedAt: 1_700_000_100_000 + i,
    updatedAt: 1_700_000_100_000 + i,
    author: { id: '1', name: 'Someone', handle: i % 2 ? 'alpha' : 'beta', avatar: '', verified: false },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: i, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    category: i % 3 ? 'ai' : 'dev',
    categorySource: 'rule',
    tags: i % 5 ? [] : ['keep'],
    collections: [],
    starred: (i % 7 === 0 ? 1 : 0) as 0 | 1,
    archived: (i % 11 === 0 ? 1 : 0) as 0 | 1,
    read: 0 as 0 | 1,
    note: i === 3 ? 'my note' : '',
    facets: [],
  };
}

describe('database upgrade from version 3 (the last release)', () => {
  it('keeps every row and adds an empty table for removed posts', async () => {
    const old = new Dexie('twtdash');
    old.version(1).stores(V1);
    old.version(2).stores({ bookmarks: V2_BOOKMARKS });
    old.version(3).stores({ recall: 'id, due, state' });
    await old.open();
    const rows = Array.from({ length: 250 }, (_, i) => oldBookmark(i));
    await old.table('bookmarks').bulkAdd(rows);
    await old.table('recall').add({ id: rows[0]!.id, due: 5, state: 'review' });
    await old.table('syncRuns').add({ id: 'run_1', source: 'bookmark', mode: 'full', startedAt: 1, found: 250, added: 250, status: 'done', ended: true });
    old.close();

    const { db } = await import('../db');
    await db.open();
    expect(db.verno).toBeGreaterThanOrEqual(6);
    expect(await db.bookmarks.toArray()).toEqual([...rows].sort((a, b) => (a.id < b.id ? -1 : 1)));
    expect(await db.recall.count()).toBe(1);
    expect(await db.syncRuns.count()).toBe(1);
    expect(await db.dismissed.count()).toBe(0);
    // And it is in use: a removed post is remembered.
    const { deleteBookmarks } = await import('../actions');
    await deleteBookmarks([rows[1]!.id]);
    expect(await db.dismissed.get(rows[1]!.id)).toMatchObject({ sources: ['bookmark'] });
    db.close();
    await Dexie.delete('twtdash');
  });
});

describe('database upgrade from version 4 (1.2.5)', () => {
  it('keeps 20,000 posts and all else as they were, and adds an empty table for read links', async () => {
    const old = new Dexie('twtdash');
    old.version(1).stores(V1);
    old.version(2).stores({ bookmarks: V2_BOOKMARKS });
    old.version(3).stores({ recall: 'id, due, state' });
    old.version(4).stores({ dismissed: 'id' });
    await old.open();
    const rows = Array.from({ length: 20_000 }, (_, i) => oldBookmark(i));
    const gone = { id: '5', sources: ['bookmark'], at: 9 };
    await old.table('bookmarks').bulkAdd(rows);
    await old.table('recall').add({ id: rows[0]!.id, due: 5, state: 'review' });
    await old.table('dismissed').add(gone);
    old.close();

    vi.resetModules();
    const { db } = await import('../db');
    await db.open();
    expect(db.verno).toBeGreaterThanOrEqual(6);
    const after = await db.bookmarks.toArray();
    expect(after).toHaveLength(rows.length);
    // Ids sort as they were made. One comparison, as a list of 20,000 is slow to compare deeply.
    expect(JSON.stringify(after) === JSON.stringify(rows)).toBe(true);
    expect(await db.bookmarks.where('author.handle').equals('alpha').count()).toBe(10_000);
    expect(await db.recall.count()).toBe(1);
    expect(await db.dismissed.toArray()).toEqual([gone]);
    expect(await db.linkMarks.count()).toBe(0);
    await db.linkMarks.put({ id: 'arxiv:1706.03762', read: 1, at: 1 });
    expect(await db.linkMarks.count()).toBe(1);
    // v6: papers that were looked up.
    expect(await db.papers.count()).toBe(0);
    db.close();
    await Dexie.delete('twtdash');
    vi.resetModules();
  }, 120_000);
});

describe.each([5, 6])('database upgrade from version %i (1.3.0, and a build before 1.4.0)', (from) => {
  it('goes on to the newest, with an older tab still open, and keeps what is there', async () => {
    const old = new Dexie('twtdash');
    old.version(1).stores(V1);
    old.version(2).stores({ bookmarks: V2_BOOKMARKS });
    old.version(3).stores({ recall: 'id, due, state' });
    old.version(4).stores({ dismissed: 'id' });
    old.version(5).stores({ linkMarks: 'id' });
    if (from === 6) old.version(6).stores({ papers: 'id' });
    await old.open();
    const rows = Array.from({ length: 50 }, (_, i) => oldBookmark(i));
    await old.table('bookmarks').bulkAdd(rows);
    await old.table('linkMarks').add({ id: 'arxiv:1', read: 1, at: 1 });
    const paper = { id: '10.1234/x', at: 1, kind: 'article', authors: [{ name: 'A' }] };
    if (from === 6) await old.table('papers').add(paper);

    vi.resetModules();
    const { db } = await import('../db');
    await db.open();
    expect(db.verno).toBe(7);
    expect(JSON.stringify(await db.bookmarks.toArray())).toBe(JSON.stringify(rows));
    expect(await db.linkMarks.count()).toBe(1);
    expect(await db.papers.toArray()).toEqual(from === 6 ? [paper] : []);
    expect(await db.journal.count()).toBe(0);
    old.close();
    db.close();
    await Dexie.delete('twtdash');
    vi.resetModules();
  });
});

describe('database upgrade from version 2', () => {
  it('keeps every bookmark, category, collection and index, and adds the Recall table', async () => {
    const old = new Dexie('twtdash');
    old.version(1).stores(V1);
    old.version(2).stores({ bookmarks: V2_BOOKMARKS });
    await old.open();
    const rows = Array.from({ length: 250 }, (_, i) => oldBookmark(i));
    await old.table('bookmarks').bulkAdd(rows);
    await old.table('categories').bulkAdd([
      { id: 'ai', name: 'AI & ML', emoji: '🤖', color: '#8b5cf6', description: '', keywords: 'llm', builtin: true, enabled: true, order: 0 },
      { id: 'mine', name: 'My category', emoji: '📌', color: '#000', description: '', keywords: '', builtin: false, enabled: true, order: 99 },
    ]);
    await old.table('collections').add({ id: 'c1', name: 'Read later', emoji: '📚', color: '#000', createdAt: 1, order: 0 });
    old.close();

    // The app's database module opens the same IndexedDB with the current schema.
    const { db, ensureCategories } = await import('../db');
    await db.open();
    expect(db.verno).toBeGreaterThanOrEqual(3);
    expect(db.tables.map((t) => t.name)).toContain('recall');
    expect(await db.recall.count()).toBe(0);

    expect(await db.bookmarks.count()).toBe(rows.length);
    const sample = await db.bookmarks.get(rows[3]!.id);
    expect(sample?.note).toBe('my note');
    // Indexes the dashboard relies on still answer correctly.
    expect(await db.bookmarks.where('[archived+category]').equals([0, 'ai']).count()).toBe(rows.filter((b) => !b.archived && b.category === 'ai').length);
    expect(await db.bookmarks.where('author.handle').equals('alpha').count()).toBe(rows.filter((b) => b.author.handle === 'alpha').length);
    expect(await db.bookmarks.where('tags').equals('keep').count()).toBe(rows.filter((b) => b.tags.includes('keep')).length);
    expect(await db.bookmarks.where('updatedAt').above(0).count()).toBe(rows.length);
    expect(await db.collections.get('c1')).toMatchObject({ name: 'Read later' });

    // New built-in categories are added without touching the user's own.
    await ensureCategories();
    const cats = await db.categories.toArray();
    expect(cats.find((c) => c.id === 'mine')).toMatchObject({ name: 'My category', builtin: false });
    expect(cats.find((c) => c.id === 'ai')).toMatchObject({ keywords: 'llm' });
    expect(cats.some((c) => c.id === 'sports')).toBe(true);
    db.close();
  });
});
