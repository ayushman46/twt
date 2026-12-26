/** The popup's numbers: the same as the sidebar's, and it knows when they are sample posts. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { excerpt, highlightRegex } from '@/components/TweetText';
import { cachedStats, countStats, POPUP_STATS_KEY, recentHash } from '@/entrypoints/popup/stats';
import { db, ensureCategories } from '../db';
import { loadDemoLibrary, SAMPLE_TILES } from '../demo';
import { getRecallSummary } from '../recall';
import { wipeEverything } from '../wipe';

beforeEach(async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  await db.bookmarks.clear();
});

describe('popup numbers', () => {
  it('leave archived posts out of Unread and Starred, as the sidebar does', async () => {
    await loadDemoLibrary();
    const rows = await db.bookmarks.toArray();
    const unread = rows.find((b) => !b.read && !b.starred)!;
    const starred = rows.find((b) => b.starred && b.id !== unread.id)!;
    await db.bookmarks.bulkUpdate([unread, starred].map((b) => ({ key: b.id, changes: { archived: 1 as const } })));
    const stats = await countStats(null, () => {});
    const live = (await db.bookmarks.toArray()).filter((b) => !b.archived);
    expect(stats.library).toBe(rows.length - 2);
    expect(stats.unread).toBe(live.filter((b) => !b.read).length);
    expect(stats.starred).toBe(live.filter((b) => b.starred).length);
  });

  it('count sample posts apart, also from the cache', async () => {
    await loadDemoLibrary();
    const all = await countStats(null, () => {});
    expect(all.samples).toBe(all.total);
    expect(cachedStats()?.samples).toBe(all.total);
    const own = (await db.bookmarks.toArray())[0]!;
    await db.bookmarks.clear();
    await db.bookmarks.put({ ...own, id: '1234567890' });
    expect((await countStats(null, () => {})).samples).toBe(0);
    // Written by a version that did not count them.
    localStorage.setItem(POPUP_STATS_KEY, JSON.stringify({ total: 5, library: 5, unread: 1, starred: 1, top: [] }));
    expect(cachedStats()).toMatchObject({ total: 5, samples: 0 });
  });
});

describe('the posts saved last', () => {
  it('are three, newest first, without archived ones, and short', async () => {
    await loadDemoLibrary();
    const newest = (await db.bookmarks.orderBy('savedAt').reverse().toArray())[0]!;
    await db.bookmarks.update(newest.id, { archived: 1 });
    const long = (await db.bookmarks.orderBy('savedAt').reverse().toArray())[1]!;
    await db.bookmarks.update(long.id, { text: `First line\n\n${'word '.repeat(80)}` });
    const { recent } = await countStats(null, () => {});
    const expected = (await db.bookmarks.orderBy('savedAt').reverse().toArray()).filter((b) => !b.archived).slice(0, 3);
    expect(recent.map((p) => p.id)).toEqual(expected.map((b) => b.id));
    expect(recent.map((p) => p.savedAt)).toEqual(expected.map((b) => b.savedAt));
    expect(recent[0]).toMatchObject({ name: expected[0]!.author.name, lang: expected[0]!.lang });
    expect(recent[0]!.text).toMatch(/^First line word/);
    expect(recent[0]!.text.length).toBeLessThanOrEqual(160);
    expect(cachedStats()?.recent).toEqual(recent);
  });

  it('come back from the cache only when they look like posts; a cache without them still works', () => {
    const base = { total: 5, library: 5, samples: 0, unread: 1, starred: 1, top: [] };
    const good = { id: '1', text: 'hello', name: 'A', lang: 'en', savedAt: 5 };
    const kept = (recent: unknown) => {
      localStorage.setItem(POPUP_STATS_KEY, JSON.stringify({ ...base, recent }));
      return cachedStats()?.recent;
    };
    expect(kept(undefined)).toEqual([]);
    expect(kept('nope')).toEqual([]);
    expect(kept([null, 3, {}, { ...good, id: 7 }, { ...good, text: null }, { ...good, savedAt: 'x' }, { ...good, name: undefined }, { ...good, extra: '<b>' }])).toEqual([good]);
    expect(kept([good, good, good, good])).toHaveLength(3);
    expect(kept([{ ...good, text: 'x'.repeat(5000) }])![0]!.text).toHaveLength(160);
  });

  it('go with "Delete everything", settings kept or not', async () => {
    await ensureCategories();
    await loadDemoLibrary();
    await countStats(null, () => {});
    expect(cachedStats()!.recent).toHaveLength(3);
    await wipeEverything();
    expect(localStorage.getItem(POPUP_STATS_KEY)).toBeNull();
    expect(cachedStats()).toBeNull();
    expect((await countStats(null, () => {})).recent).toEqual([]);
  });

  it('open the library with that very post, whatever its id looks like', () => {
    expect(recentHash({ id: '1872001' })).toBe('#/library/all?post=1872001');
    expect(new URLSearchParams(recentHash({ id: 'a&b=c #1' }).split('?')[1]).get('post')).toBe('a&b=c #1');
  });
});

describe('today’s Recall', () => {
  const kept = (recall: unknown) => {
    localStorage.setItem(POPUP_STATS_KEY, JSON.stringify({ total: 5, library: 5, unread: 1, starred: 1, top: [], recall }));
    return cachedStats()!.recall;
  };

  it('has the number Recall itself gives, after the other numbers, and is kept', async () => {
    await loadDemoLibrary();
    const seen: Array<number | undefined> = [];
    const stats = await countStats(null, (s) => void seen.push(s.recall?.left));
    const { dueToday } = await getRecallSummary();
    expect(dueToday).toBeGreaterThan(0);
    expect(seen).toEqual([undefined, undefined, dueToday]);
    expect(cachedStats()!.recall).toEqual(stats.recall);
  });

  it('is not counted during a sync, and is missing when there is nothing to go over', async () => {
    expect((await countStats(null, () => {})).recall).toBeUndefined();
    await loadDemoLibrary();
    expect((await countStats(null, () => {}, false)).recall).toBeUndefined();
    await db.bookmarks.toCollection().modify({ archived: 1 });
    expect((await countStats(null, () => {})).recall).toBeUndefined();
  });

  it('keeps its row but not its number from another day', () => {
    const day = new Date().toDateString();
    expect(kept({ day, left: 0 })).toEqual({ day, left: 0 });
    expect(kept({ day: 'Thu Jan 01 1970', left: 3 })).toEqual({ day });
    expect(kept({ day, left: 'x' })).toEqual({ day });
    expect(kept(undefined)).toBeUndefined();
    expect(kept({ left: 3 })).toBeUndefined();
  });
});

describe('the picture on the welcome screen', () => {
  it('shows real sample posts: their words, author, language and category', async () => {
    await ensureCategories();
    await loadDemoLibrary();
    const rows = await db.bookmarks.toArray();
    for (const tile of SAMPLE_TILES) {
      const post = rows.find((b) => b.text.startsWith(tile.text));
      expect(post, tile.text).toBeTruthy();
      expect({ author: post!.author.name, lang: post!.lang, category: post!.category }).toEqual({ author: tile.author, lang: tile.lang, category: tile.category });
    }
  });
});

describe('the words around a match', () => {
  const long = `${'lorem ipsum '.repeat(20)}the design of everyday things${' dolor sit'.repeat(20)}`;
  it('begin shortly before it, with a whole word', () => {
    const out = excerpt(long, highlightRegex(['design']));
    expect(out).toMatch(/^… (lorem|ipsum) /);
    expect(out.indexOf('design')).toBeGreaterThan(40);
    expect(out.indexOf('design')).toBeLessThanOrEqual(63);
  });
  it('begin at the start when the match is near it, or there is none', () => {
    expect(excerpt('Design\nsystems', highlightRegex(['design']))).toBe('Design systems');
    expect(excerpt(long, highlightRegex(['zebra']))).toBe(long.slice(0, 280));
    expect(excerpt(long, null).startsWith('lorem')).toBe(true);
  });
  it('never begin inside a character of a script without spaces', () => {
    const out = excerpt(`${'😀'.repeat(40)}x${'字'.repeat(40)}設計`, highlightRegex(['設計']));
    expect(out.slice(2).codePointAt(0)! >= 0xdc00 && out.slice(2).codePointAt(0)! <= 0xdfff).toBe(false);
    expect(out).toContain('設計');
  });
});
