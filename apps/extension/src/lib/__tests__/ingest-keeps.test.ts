/** A post read again never loses what the library holds of it; and where new posts go. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { db, ensureCategories } from '../db';
import { ingestTweets, recategorizeAll, resetOrderCursor } from '../ingest';
import { parseTimeline } from '../parse';
import { postDate } from '../post-date';
import { savedTimeKnown } from '../saved-time';
import type { Bookmark, TweetData } from '../types';
import { entry, newBookmarks, newId, newPage1, newPage2, newPost } from './fixtures-new-x';
import { idOf, position, savedAt, tweet } from './sync-sim';

beforeEach(async () => {
  fakeBrowser.reset();
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureCategories();
  resetOrderCursor('bookmark');
  resetOrderCursor('like');
});
const get = async (id: string) => (await db.bookmarks.get(id)) as Bookmark;
const read = (t: TweetData, sortIndex?: string) => ingestTweets([{ tweet: t, sortIndex }], { source: 'bookmark' });

const FULL = tweet(1, {
  text: 'A long text about gardens https://t.co/a',
  author: { id: '5', name: 'Ana', handle: 'ana', avatar: 'https://pbs.twimg.com/a.jpg', verified: true, followers: 9 },
  media: [{ type: 'video', url: 'https://pbs.twimg.com/v.jpg', width: 10, height: 20, alt: 'A garden', videoUrl: 'https://video.twimg.com/v.mp4', durationMs: 5 }],
  links: [{ url: 'https://example.com/a', display: 'example.com/a', domain: 'example.com' }],
  hashtags: ['garden'],
  mentions: ['ben'],
  metrics: { likes: 10, retweets: 2, replies: 3, quotes: 4, views: 500, bookmarks: 6 },
  quoted: { id: '77', url: 'https://x.com/ben/status/77', text: 'The quoted words', createdAt: 5, author: { id: '6', name: 'Ben', handle: 'ben', avatar: '', verified: false, followers: 3 }, media: [{ type: 'photo', url: 'https://pbs.twimg.com/q.jpg' }] },
  card: { url: 'https://example.com/a', title: 'A card' },
  poll: { options: [{ label: 'Yes', votes: 3 }] },
  article: { title: 'An article', preview: 'Its start' },
  isReply: true,
  replyTo: 'ben',
  conversationId: '70',
});

describe('read again with less in it', () => {
  it.each([
    ['quoted post (its author deleted it)', { quoted: undefined }],
    ['card', { card: undefined }],
    ['poll', { poll: undefined }],
    ['parts of the quoted post', { quoted: { ...FULL.quoted!, text: '', author: { ...FULL.quoted!.author, name: '', id: '', followers: undefined }, media: [] } }],
    ['parts of the card and the article', { card: { url: 'https://example.com/a' }, article: { title: 'An article' } }],
    ['article', { article: undefined }],
    ['pictures', { media: [] }],
    ['what a picture has besides its address', { media: [{ type: 'video' as const, url: 'https://pbs.twimg.com/v.jpg' }] }],
    ['counts', { metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 } }],
    ['text and everything in it', { text: '', links: [], hashtags: [], mentions: [], lang: 'und' }],
    ['links alone', { links: [], hashtags: [], mentions: [] }],
    ['author', { author: { id: '', name: '', handle: '', avatar: '', verified: false }, url: 'https://x.com/i/status/1' }],
    ['parts of the author', { author: { id: '', name: '', handle: 'ana', avatar: '', verified: true } }],
    ['whom it answers', { isReply: false, replyTo: undefined, conversationId: undefined }],
    ['all of it at once', { quoted: undefined, card: undefined, poll: undefined, article: undefined, media: [], text: '' }],
  ])('keeps the %s, and writes nothing', async (_, less) => {
    await read(FULL, position(savedAt(1)));
    const before = await get(FULL.id);
    expect(before.facets).toEqual(expect.arrayContaining(['quote']));
    await read({ ...FULL, ...less }, position(savedAt(1)));
    expect(await get(FULL.id)).toEqual(before);
  });

  it('a long post that comes back cut short keeps its whole text', async () => {
    const long = { ...FULL, isNote: true, text: 'w'.repeat(400) };
    await read(long);
    await read({ ...long, isNote: false, text: `${'w'.repeat(270)}…` });
    expect(await get(FULL.id)).toMatchObject({ isNote: true, text: long.text });
  });

  it('what X does say still wins', async () => {
    await read(FULL);
    await read({ ...FULL, text: 'Edited, without any link', links: [], hashtags: [], mentions: [], metrics: { ...FULL.metrics, likes: 11 }, author: { ...FULL.author, name: 'Ana E.' } });
    expect(await get(FULL.id)).toMatchObject({ text: 'Edited, without any link', links: [], hashtags: [], metrics: { likes: 11 }, author: { name: 'Ana E.' } });
  });

  it('the same posts from the old site, then from the rebuilt one, then from one we cannot read: nothing is lost', async () => {
    const page = parseTimeline(newPage1).tweets;
    // As a sync on the old site stored it, with more than the new one tells.
    const rich = page.map(({ tweet: t, sortIndex }) => ({ sortIndex, tweet: { ...t, card: { url: 'https://example.com/c', title: 'Card' }, author: { ...t.author, followers: 12 } } }));
    await ingestTweets(rich, { source: 'bookmark' });
    const before = await db.bookmarks.toArray();
    await ingestTweets(page, { source: 'bookmark' });
    expect(await db.bookmarks.toArray()).toEqual(before);
    for (const [from, to] of [['"full_text"', '"body_text"'], ['"core"', '"writer"'], ['"details"', '"parts"'], ['"tweet_results"', '"entry_results"']] as const) {
      const changed = parseTimeline(JSON.parse(JSON.stringify(newPage1).replaceAll(from, to)));
      expect(changed.unreadable, from).toBeGreaterThan(0);
      await ingestTweets(changed.tweets, { source: 'bookmark' });
      expect(await db.bookmarks.toArray(), from).toEqual(before);
    }
  });

  it('a layout we do not know adds no blank posts', async () => {
    const stubs = newBookmarks([1, 2, 3].map((n) => entry({ ...newPost(n, {}, ''), details: {} }, n)));
    const r = parseTimeline(stubs);
    expect(r.unreadable).toBe(3);
    await ingestTweets([...r.tweets, { tweet: tweet(9, { text: ' ', author: { id: '', name: '', handle: '', avatar: '', verified: false } }) }], { source: 'bookmark' });
    expect(await db.bookmarks.count()).toBe(0);
  });

  it('the rebuilt site’s posts are stored in X’s order, with the day they were saved', async () => {
    const all = [...parseTimeline(newPage1).tweets, ...parseTimeline(newPage2).tweets];
    // The samples are saved in December 2026; the clock of this computer may be anywhere.
    await ingestTweets(all.map((t, i) => ({ ...t, sortIndex: position(savedAt(i + 1)) })), { source: 'bookmark' });
    const rows = await db.bookmarks.orderBy('savedAt').reverse().toArray();
    expect(rows.map((b) => b.id)).toEqual([1, 2, 3, 4, 6, 7, 8, 9].map(newId));
  });
});

describe('a save time that is only a placeholder', () => {
  const DAYS = 86_400_000;
  it('is known as one, also when the post was in the library long before', async () => {
    await ingestTweets([{ tweet: tweet(1), sortIndex: position(savedAt(1)) }], { source: 'like' });
    // Liked and read here days ago.
    await db.bookmarks.update(idOf(1), { capturedAt: Date.now() - 5 * DAYS });
    expect(savedTimeKnown(await get(idOf(1)))).toBe(true);
    await ingestTweets([{ tweet: tweet(1) }], { source: 'bookmark' });
    let b = await get(idOf(1));
    expect(b.savedAt).toBeGreaterThan(b.capturedAt);
    expect([b.savedAtGuess, savedTimeKnown(b), postDate(b).basis]).toEqual([1, false, 'posted']);
    // Read again without a time: still not known. With one: known.
    await ingestTweets([{ tweet: tweet(1) }], { source: 'bookmark' });
    expect(savedTimeKnown(await get(idOf(1)))).toBe(false);
    await ingestTweets([{ tweet: tweet(1), sortIndex: position(savedAt(3)) }], { source: 'bookmark' });
    b = await get(idOf(1));
    expect([b.savedAt, b.savedAtGuess, savedTimeKnown(b)]).toEqual([savedAt(3), undefined, true]);
  });

  it('new posts: not known when X tells no time, known when it does or when they are saved just now', async () => {
    await read(tweet(1));
    await read(tweet(2), position(savedAt(2)));
    await ingestTweets([{ tweet: tweet(3) }], { source: 'bookmark', savedNow: true });
    expect(await Promise.all([1, 2, 3].map(async (i) => savedTimeKnown(await get(idOf(i)))))).toEqual([false, true, true]);
    // Saved again, now with the button: that moment is known.
    await ingestTweets([{ tweet: tweet(1) }], { source: 'like', savedNow: true });
    expect(savedTimeKnown(await get(idOf(1)))).toBe(false); // it is a bookmark first: when that was is still not known
  });
});

describe('a category deleted meanwhile', () => {
  const custom = { id: 'cat_x', name: 'Zebras', emoji: '', color: '', description: '', keywords: 'zebrafish', builtin: false, enabled: true, order: 0 };
  const about = (i: number, author = `z${i}`) => tweet(i, { text: 'zebrafish zebrafish zebrafish', author: { id: author, name: author, handle: author, avatar: '', verified: false } });

  it('gets no new posts, and none that are read again', async () => {
    await db.categories.add(custom);
    await read(about(1));
    expect((await get(idOf(1))).category).toBe('cat_x');
    // In the dashboard, which has its own copy of this code: nothing tells this one.
    await db.categories.delete('cat_x');
    await db.bookmarks.update(idOf(1), { category: 'other' });
    await ingestTweets([{ tweet: about(1) }, { tweet: about(2) }], { source: 'bookmark' });
    expect([(await get(idOf(1))).category, (await get(idOf(2))).category]).toEqual(['other', 'other']);
  });

  it('sorting everything again writes only the posts that change', async () => {
    const row = (i: number, more: object) => ({ ...about(i), sources: ['bookmark'], category: 'other', categorySource: 'rule', savedAt: 1, capturedAt: 1, updatedAt: 1, tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...more }) as never;
    const ben = { id: '9', name: 'Ben', handle: 'ben', avatar: '', verified: false };
    await db.categories.add(custom);
    await db.bookmarks.bulkAdd([
      row(1, {}), // to be sorted into cat_x
      row(2, { category: 'cat_x' }), // right already
      row(3, { categorySource: 'user' }),
      // Sorted by its author, and so again: a rule on its own would say Other.
      ...[4, 5, 6, 7, 8].map((i) => row(i, { author: ben, category: 'cat_x' })),
      row(9, { author: ben, text: 'nothing to go by', category: 'cat_x', categorySource: 'author' }),
    ]);
    const before = await db.bookmarks.toArray();
    expect(await recategorizeAll(false)).toBe(1);
    const after = await db.bookmarks.toArray();
    expect(after.filter((b, i) => JSON.stringify(b) !== JSON.stringify(before[i])).map((b) => b.id)).toEqual([idOf(1)]);
    expect((await get(idOf(1))).category).toBe('cat_x');
    expect((await get(idOf(9))).categorySource).toBe('author');
    expect(await recategorizeAll(false)).toBe(0);
  });

  it('while everything is sorted again: posts that were moved to Other stay there', async () => {
    await db.categories.add(custom);
    await db.bookmarks.bulkAdd(Array.from({ length: 510 }, (_, i) => ({ ...about(i), sources: ['bookmark'], category: 'other', categorySource: 'rule', savedAt: 1, capturedAt: 1, updatedAt: 1, tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [] }) as never));
    const real = db.transaction.bind(db) as (...a: unknown[]) => Promise<unknown>;
    let stretches = 0;
    const spy = vi.spyOn(db, 'transaction').mockImplementation(((...a: unknown[]) => {
      const done = real(...a);
      if (++stretches > 1) return done;
      // Between the first stretch and the second.
      return done.then(() =>
        real('rw', db.categories, db.bookmarks, async () => {
          await db.categories.delete('cat_x');
          await db.bookmarks.where('category').equals('cat_x').modify({ category: 'other' });
        }),
      );
    }) as never);
    await recategorizeAll(false);
    spy.mockRestore();
    expect(stretches).toBe(2);
    expect(await db.bookmarks.where('category').equals('cat_x').count()).toBe(0);
  }, 60_000);
});
