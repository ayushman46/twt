import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, ensureCategories } from '../db';
import { ingestTweets, recategorizeAll, removeSource, resetOrderCursor } from '../ingest';
import { normalizeTweet, parseTimeline } from '../parse';
import { bookmarksPage, cardTweet } from './fixtures';

beforeEach(async () => {
  await db.bookmarks.clear();
  await db.categories.clear();
  await ensureCategories();
  resetOrderCursor('bookmark');
});

describe('ingestTweets', () => {
  it('adds new posts with categories, facets and bookmark-time ordering', async () => {
    const page = parseTimeline(bookmarksPage);
    const res = await ingestTweets(page.tweets, { source: 'bookmark' });
    expect(res).toMatchObject({ count: 4, added: 4, updated: 0 });

    const all = await db.bookmarks.orderBy('savedAt').reverse().toArray();
    expect(all.map((b) => b.id)).toEqual(page.tweets.map((t) => t.tweet.id));
    const ai = await db.bookmarks.get('1790000000000000001');
    expect(ai).toMatchObject({ category: 'ai', categorySource: 'rule', read: 0, starred: 0, sources: ['bookmark'] });
    expect(ai!.facets).toEqual(expect.arrayContaining(['media', 'image', 'link']));
  });

  it('merges fresh data without losing the user’s organization', async () => {
    const t = normalizeTweet(cardTweet)!;
    await ingestTweets([{ tweet: t }], { source: 'bookmark' });
    await db.bookmarks.update(t.id, { tags: ['fonts'], note: 'use in redesign', category: 'learning', categorySource: 'user', starred: 1 });

    const fresher = { ...t, metrics: { ...t.metrics, likes: 999 } };
    const res = await ingestTweets([{ tweet: fresher }], { source: 'like' });
    expect(res).toMatchObject({ added: 0, updated: 1 });
    const b = await db.bookmarks.get(t.id);
    expect(b).toMatchObject({ tags: ['fonts'], note: 'use in redesign', category: 'learning', categorySource: 'user', starred: 1 });
    expect(b!.metrics.likes).toBe(999);
    expect(b!.sources).toEqual(['bookmark', 'like']);
  });

  it('does not let a partial DOM capture overwrite full data', async () => {
    const t = normalizeTweet(cardTweet)!;
    await ingestTweets([{ tweet: t }], { source: 'bookmark' });
    await ingestTweets([{ tweet: { ...t, text: 'scraped', card: undefined } }], { source: 'bookmark', partial: true });
    const b = await db.bookmarks.get(t.id);
    expect(b!.text).toBe(t.text);
    expect(b!.card).toBeDefined();
  });

  it('removes posts un-bookmarked on X when mirroring is on', async () => {
    const t = normalizeTweet(cardTweet)!;
    await ingestTweets([{ tweet: t }], { source: 'bookmark' });
    expect(await removeSource(t.id, 'bookmark', true)).toBe('removed');
    expect(await db.bookmarks.get(t.id)).toBeUndefined();
  });

  it('keeps un-bookmarked posts when mirroring is off, marked as removed from X', async () => {
    const t = normalizeTweet(cardTweet)!;
    await ingestTweets([{ tweet: t }], { source: 'bookmark' });
    expect(await removeSource(t.id, 'bookmark', false)).toBe('unchanged');
    const b = await db.bookmarks.get(t.id);
    expect(b!.sources).toEqual([]);
    expect(b!.removedFromX).toBeGreaterThan(0);
  });

  it('never deletes a post the user curated (note, tags, star or own collection)', async () => {
    const page = parseTimeline(bookmarksPage);
    await ingestTweets(page.tweets, { source: 'bookmark' });
    const [a, b, c, d] = page.tweets.map((x) => x.tweet.id) as [string, string, string, string];
    await db.collections.bulkAdd([
      { id: 'col_mine', name: 'Read later', emoji: '', color: '#64748B', createdAt: 1, order: 0 },
      { id: 'col_xfolder', name: 'X folder', emoji: '', color: '#64748B', xFolderId: '99', createdAt: 1, order: 1 },
    ]);
    await db.bookmarks.update(a, { note: 'cite this in the talk' });
    await db.bookmarks.update(b, { tags: ['talk'] });
    await db.bookmarks.update(c, { starred: 1 });
    await db.bookmarks.update(d, { collections: ['col_mine'] });
    for (const id of [a, b, c, d]) {
      expect(await removeSource(id, 'bookmark', true)).toBe('kept');
      const kept = await db.bookmarks.get(id);
      expect(kept, id).toBeDefined();
      expect(kept!.sources).toEqual([]);
      expect(kept!.removedFromX).toBeGreaterThan(0);
    }
    // An X bookmark folder is not the user's own organization.
    await db.collections.clear();
    await db.collections.add({ id: 'col_xfolder', name: 'X folder', emoji: '', color: '#64748B', xFolderId: '99', createdAt: 1, order: 0 });
    const t = normalizeTweet(cardTweet)!;
    await ingestTweets([{ tweet: t }], { source: 'bookmark', collectionId: 'col_xfolder' });
    expect(await removeSource(t.id, 'bookmark', true)).toBe('removed');
    await db.collections.clear();
  });

  it('only drops the one source when a post is both bookmarked and liked', async () => {
    const t = normalizeTweet(cardTweet)!;
    await ingestTweets([{ tweet: t }], { source: 'bookmark' });
    await ingestTweets([{ tweet: t }], { source: 'like' });
    expect(await removeSource(t.id, 'bookmark', true)).toBe('unchanged');
    expect((await db.bookmarks.get(t.id))!.sources).toEqual(['like']);
    // Removing a source the post doesn't have changes nothing.
    expect(await removeSource(t.id, 'bookmark', true)).toBe('unchanged');
  });

  it('bookmarking a kept post again clears "removed from X"', async () => {
    const t = normalizeTweet(cardTweet)!;
    await ingestTweets([{ tweet: t }], { source: 'bookmark' });
    await db.bookmarks.update(t.id, { note: 'keep' });
    await removeSource(t.id, 'bookmark', true);
    expect((await db.bookmarks.get(t.id))!.removedFromX).toBeGreaterThan(0);
    await ingestTweets([{ tweet: t }], { source: 'bookmark', savedNow: true });
    const b = await db.bookmarks.get(t.id);
    expect(b!.sources).toEqual(['bookmark']);
    expect(b!.removedFromX).toBeUndefined();
    expect(b!.note).toBe('keep');
  });

  it('re-sorts the library but keeps manual choices', async () => {
    const page = parseTimeline(bookmarksPage);
    await ingestTweets(page.tweets, { source: 'bookmark' });
    await db.bookmarks.update('1790000000000000001', { category: 'humor', categorySource: 'user' });
    await db.bookmarks.update('1790000000000000004', { category: 'news', categorySource: 'rule' });
    await recategorizeAll(true);
    expect((await db.bookmarks.get('1790000000000000001'))!.category).toBe('humor');
    expect((await db.bookmarks.get('1790000000000000004'))!.category).toBe('design');
  });
});
