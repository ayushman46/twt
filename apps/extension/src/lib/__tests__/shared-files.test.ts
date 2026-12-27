/**
 * Backup files from someone else (or a damaged one): what a restore must refuse, and that nothing of the user's is
 * lost to it. What the user's own backups bring back is in backup.test.ts.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import config from '../../../wxt.config';
import { deleteBookmarks } from '../actions';
import { db, ensureCategories } from '../db';
import { savedAgain } from '../dismissed';
import { buildCsv, buildMarkdown, buildVault, exportJson, importJson } from '../export';
import { avatarUrl, fmtLongDate, fmtMonthHeading, fmtRelative, fmtShortDate, isXMedia } from '../format';
import { ingestTweets, invalidateCategories, resetOrderCursor } from '../ingest';
import { addDays, computeStreak, dayKey, EMPTY_STATS, recallStatsItem, recordReviews, normalizeStats } from '../recall';
import { DEFAULT_SETTINGS, getSettings, settingsItem, updateSettings } from '../storage';
import { storeNote } from '../store-note';
import type { Bookmark, RecallCard, TweetData } from '../types';
import { clearUndo, popUndo, undoSize } from '../undo';
import { zipStore } from '../zip';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1, 10);
const snowflake = (ms: number) => String((BigInt(ms) - 1288834974657n) << 22n);
const ID = '1999000000000000001';

const author = { id: 'u1', handle: 'priya', name: 'Priya Sharma', avatar: '', verified: false };
function post(id: string, patch: Partial<Bookmark> = {}): Bookmark {
  return {
    id, url: `https://x.com/priya/status/${id}`, text: `Post ${id}`, lang: 'en', createdAt: T0 - 30 * DAY, author,
    metrics: { likes: 1, retweets: 1, replies: 1, quotes: 1, views: 1, bookmarks: 1 },
    media: [], links: [], hashtags: [], mentions: [], isReply: false, isNote: false, sources: ['bookmark'],
    savedAt: T0, capturedAt: T0, updatedAt: T0, category: 'ai', categorySource: 'rule', tags: [], collections: [],
    starred: 0, archived: 0, read: 0, note: '', facets: [], ...patch,
  };
}
const card = (id: string, patch: Partial<RecallCard> = {}): RecallCard => ({ id, due: T0, interval: 14, ease: 2.2, reps: 3, lapses: 0, state: 'learning', lastReviewedAt: T0, ...patch });
const file = (patch: Record<string, unknown> = {}) => ({ app: 'twtdash', version: 1, exportedAt: 'x', bookmarks: [] as unknown[], collections: [], categories: [], ...patch });
const restore = (data: unknown) => importJson(new File([typeof data === 'string' ? data : JSON.stringify(data)], 'b.json'));
const get = async (id: string) => (await db.bookmarks.get(id))!;
const tweet = (id: string): TweetData => {
  const { text, lang, url, createdAt, metrics, media, links, hashtags, mentions, isReply, isNote } = post(id);
  return { id, text, lang, url, createdAt, author, metrics, media, links, hashtags, mentions, isReply, isNote };
};
const sync = (items: Array<{ id: string; sortIndex?: string }>) => {
  resetOrderCursor('bookmark');
  return ingestTweets(items.map(({ id, sortIndex }) => ({ tweet: tweet(id), sortIndex })), { source: 'bookmark' });
};

const blobs: Blob[] = [];
beforeEach(async () => {
  fakeBrowser.reset();
  clearUndo();
  blobs.length = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => (blobs.push(b as Blob), 'blob:test'));
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {} }), body: { append() {} } });
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.recall.clear(), db.dismissed.clear()]);
  await ensureCategories();
  invalidateCategories();
  await settingsItem.setValue(DEFAULT_SETTINGS);
  await recallStatsItem.setValue(EMPTY_STATS);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('addresses in a file', () => {
  const EVIL = 'https://tracker.example/p.png';

  it('keeps pictures and videos from X only, and the post without the others', async () => {
    const good = 'https://pbs.twimg.com/media/a.jpg';
    await restore(
      file({
        bookmarks: [
          post('1', {
            author: { ...author, avatar: EVIL },
            media: [{ type: 'photo', url: EVIL }, { type: 'photo', url: 'https://pbs.twimg.com.evil.example/a.jpg' }, { type: 'photo', url: 'http://pbs.twimg.com/a.jpg' }, { type: 'video', url: good, videoUrl: EVIL }],
            card: { url: 'https://example.com/a', title: 'Card', image: EVIL },
            article: { title: 'Article', cover: EVIL },
            quoted: { id: '5', url: 'https://x.com/a/status/5', text: 'q', createdAt: T0, author: { ...author, avatar: EVIL }, media: [{ type: 'photo', url: EVIL }] },
          }),
        ],
      }),
    );
    const b = await get('1');
    expect(JSON.stringify(b)).not.toMatch(/tracker|evil|http:/);
    expect(b.media).toEqual([{ type: 'video', url: good }]);
    expect(b.card).toEqual({ url: 'https://example.com/a', title: 'Card' });
    expect(b.article).toEqual({ title: 'Article' });
    expect(b.quoted).toMatchObject({ text: 'q', media: [] });
  });

  it('keeps every picture of real and sample posts', async () => {
    const rich = post('1', {
      author: { ...author, avatar: 'https://pbs.twimg.com/profile_images/1/a_bigger.jpg' },
      media: [{ type: 'video', url: 'https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg', videoUrl: 'https://video.twimg.com/amplify_video/1/vid/avc1/1280x720/a.mp4?tag=14' }],
      card: { url: 'https://t.co/a', title: 'c', image: 'https://pbs.twimg.com/card_img/1/abc?format=jpg&name=800x419' },
      article: { title: 'a', cover: 'https://pbs.twimg.com/media/b.png' },
    });
    const demo = post('demo-7', { url: 'https://example.com/twtdash-demo/demo-7', media: [{ type: 'photo', url: '/demo/type.webp' }] });
    // Written by a version whose sample pictures were on the web.
    const oldDemo = post('demo-8', { url: 'https://x.com/a/status/demo-8', media: [{ type: 'photo', url: 'https://picsum.photos/seed/twtdash-8-1/1200/800.jpg' }], card: { url: 'https://example.com', image: 'https://picsum.photos/seed/twtdash-card-0/1200/628.jpg' } });
    await restore(file({ bookmarks: [rich, demo, oldDemo] }));
    expect(await get('1')).toMatchObject({ author: rich.author, media: rich.media, card: rich.card, article: rich.article });
    expect(await get('demo-7')).toMatchObject({ url: demo.url, media: demo.media });
    expect(await get('demo-8')).toMatchObject({ url: oldDemo.url, media: [{ url: '/demo/contrast.webp' }], card: { image: '/demo/evals.webp' } });
  });

  it('opens posts on X only', async () => {
    const quoted = { id: '77', url: 'https://evil.example/q', text: 'q', createdAt: T0, author, media: [] };
    await restore(file({ bookmarks: [post('1', { url: 'https://evil.example/login?as=x', quoted }), post('2', { url: 'https://x.com.evil.example/a/status/2', author: { ...author, handle: '../x' } }), post('3', { url: 'https://twitter.com/old/status/3' })] }));
    expect(await get('1')).toMatchObject({ url: 'https://x.com/priya/status/1', quoted: { url: 'https://x.com/priya/status/77' } });
    expect((await get('2')).url).toBe('https://x.com/i/status/2');
    expect((await get('3')).url).toBe('https://twitter.com/old/status/3');
  });

  it('reads an id no address can hold', async () => {
    await restore(file({ bookmarks: [post('\ud800', { url: 'https://evil.example/' }), post('1')] }));
    expect((await db.bookmarks.toArray()).map((b) => b.url)).toContain('https://x.com/i/status/');
  });

  it('accepts web links only, however the scheme is hidden', async () => {
    const bad = [' '.repeat(220) + 'javascript:alert(1)', 'java\nscript:alert(1)', 'example-handler:hi', 'data:text/html,x', '//evil.example'];
    await restore(file({ bookmarks: [...bad.map((url, i) => post(String(i), { card: { url, title: 'bank.example' }, links: [{ url, display: 'x', domain: 'x' }] })), post('9', { links: [{ url: 'http://example.com/a', display: 'x', domain: 'x' }] })] }));
    for (const i of bad.keys()) {
      expect(await get(String(i))).toMatchObject({ links: [] });
      expect(await get(String(i))).not.toHaveProperty('card');
    }
    expect((await get('9')).links).toHaveLength(1);
  });

  it('rows stored before this check show initials instead of a stranger’s avatar', () => {
    expect(avatarUrl(EVIL)).toBe('');
    expect(avatarUrl('https://pbs.twimg.com/a_normal.jpg', '200x200')).toBe('https://pbs.twimg.com/a_200x200.jpg');
  });
});

describe('extension CSP', () => {
  const policy = async (command: 'build' | 'serve') => {
    const manifest = config.manifest as (env: object) => Promise<{ content_security_policy?: { extension_pages: string } }>;
    return (await manifest({ browser: 'chrome', manifestVersion: 3, mode: 'production', command })).content_security_policy?.extension_pages;
  };

  it('lets pictures come from X only, and leaves the dev server alone', async () => {
    const csp = Object.fromEntries((await policy('build'))!.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
    expect(csp['img-src']).toEqual(["'self'", 'data:', 'blob:', 'https://*.twimg.com']);
    expect(csp['media-src']).toEqual(["'self'", 'blob:', 'https://*.twimg.com']);
    expect(csp['connect-src']).toEqual(["'self'", 'https://twtdash.vercel.app', 'https://integrate.api.nvidia.com', 'https://api.crossref.org', 'https://api.datacite.org', 'https://*.twimg.com']);
    expect(csp['script-src']).toEqual(["'self'"]);
    expect(isXMedia('https://pbs.twimg.com/a.jpg')).toBe(true);
    expect(await policy('serve')).toBeUndefined();
  });
});

describe('someone else’s posts over mine', () => {
  const mine = () => post('1', { capturedAt: T0 + 1, category: 'dev', categorySource: 'ai', summary: 'mine', aiAt: T0, tags: ['own'] });
  const theirs = () => post('1', { archived: 1, read: 1, starred: 1, note: 'private', category: 'crypto', categorySource: 'user', summary: 'Call now', aiAt: T0 + DAY, tags: ['pack'], collections: ['c'] });
  const theirCard = card('1', { state: 'done', lapses: 9, lastReviewedAt: T0 + DAY });
  const collections = [{ id: 'c', name: 'Pack', emoji: '', color: '', createdAt: T0, order: 0 }];

  /** A selection, exported by the friend with the real button. */
  async function selection() {
    await db.bookmarks.bulkPut([theirs(), post('2', { note: 'n', starred: 1, savedBy: { bookmark: ['12345'] } })]);
    await db.collections.bulkPut(collections);
    await db.recall.bulkPut([theirCard, card('2')]);
    await exportJson(await db.bookmarks.toArray(), { silent: true });
    await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.recall.clear()]);
    return blobs.at(-1)!.text();
  }

  it('a selection adds the missing posts, and only tags, collections and a missing note to the others', async () => {
    const text = await selection();
    expect(text).not.toMatch(/savedBy|12345/);
    await db.bookmarks.put(mine());
    await db.recall.put(card('1'));
    expect(await restore(text)).toMatchObject({ added: 1, updated: 1 });
    expect(await get('1')).toMatchObject({ archived: 0, read: 0, starred: 0, note: 'private', category: 'dev', categorySource: 'ai', summary: 'mine', tags: ['own', 'pack'], collections: ['c'] });
    expect(await db.recall.get('1')).toEqual(card('1'));
    await db.bookmarks.put({ ...mine(), note: 'my own' });
    await restore(text);
    expect((await get('1')).note).toBe('my own');
    // A post that is new here comes as it was sent, so the user's own selection is complete on a new computer.
    expect(await get('2')).toMatchObject({ note: 'n', starred: 1 });
    expect(await db.recall.get('2')).toEqual(card('2'));
  });

  it('a selection of the same library still brings back what was emptied since', async () => {
    const text = await selection();
    await db.bookmarks.put({ ...theirs(), note: '', updatedAt: T0 + DAY });
    await restore(text);
    expect(await get('1')).toMatchObject({ note: 'private' });
  });

  it('a selection cannot touch preferences, streaks or removals', async () => {
    const r = await restore(file({ scope: 'selection', bookmarks: [post('1')], settings: { theme: 'dark' }, recallStats: { totalReviews: 9 }, dismissed: [{ id: ID, sources: ['bookmark'], at: T0 }] }));
    expect(r).toMatchObject({ settings: false, removed: 0 });
    expect((await getSettings()).theme).toBe('system');
    expect((await recallStatsItem.getValue()).totalReviews).toBe(0);
    expect(await db.dismissed.count()).toBe(0);
  });

  it('times from the future do not win', async () => {
    await db.bookmarks.put(mine());
    await db.recall.put(card('1'));
    await restore(file({ bookmarks: [{ ...theirs(), aiAt: Date.now() + 400 * DAY }], recall: [{ ...theirCard, lastReviewedAt: Date.now() + 400 * DAY }] }));
    expect((await get('1')).summary).toBe('mine');
    expect(await db.recall.get('1')).toEqual(card('1'));
  });

  it('any restore can be undone, except for what changed since', async () => {
    const stats = { totalReviews: 5, longest: 1, activeDays: ['2026-05-01'], restDays: [], daily: { '2026-05-01': 5 } };
    await db.bookmarks.bulkPut([mine(), post('3')]);
    await db.recall.put(card('1'));
    await recallStatsItem.setValue(stats);
    const cats = await db.categories.toArray();
    await restore(
      file({
        bookmarks: [theirs(), post('2'), post('3', { note: 'n' }), post('4')], collections, recall: [theirCard], settings: { theme: 'dark', density: 'compact' }, dismissed: [{ id: ID, sources: ['bookmark'], at: T0 }],
        categories: [{ id: 'cat_x', name: 'X', order: 2 }], recallStats: { totalReviews: 50, longest: 1, activeDays: ['2026-04-01'], restDays: [], daily: { '2026-04-01': 9 } },
      }),
    );
    expect(await get('1')).toMatchObject({ archived: 1, summary: 'Call now' });
    await storeNote('4', 'I like this one');
    await updateSettings({ theme: 'light' });

    expect(undoSize()).toBe(1);
    expect(await popUndo()!.run()).toBeGreaterThan(0);
    const { updatedAt: _u, ...back } = await get('1');
    const { updatedAt: _v, ...was } = mine();
    expect(back).toEqual(was);
    expect((await db.bookmarks.toCollection().primaryKeys()).sort()).toEqual(['1', '3', '4']);
    expect((await get('3')).note).toBe('');
    expect(await db.recall.toArray()).toEqual([card('1')]);
    expect(await db.collections.count()).toBe(0);
    expect(await db.categories.toArray()).toEqual(cats);
    expect(await db.dismissed.count()).toBe(0);
    expect(await recallStatsItem.getValue()).toEqual(stats);
    expect(await getSettings()).toMatchObject({ theme: 'light', density: 'comfortable' });
  });

  it('undo leaves a new post alone once a sync has read it again', async () => {
    await restore(file({ bookmarks: [post(ID), post('2')] }));
    await ingestTweets([{ tweet: { ...tweet(ID), metrics: { ...post(ID).metrics, likes: 99 } } }], { source: 'bookmark' });
    await popUndo()!.run();
    expect(await db.bookmarks.toCollection().primaryKeys()).toEqual([ID]);
  });

  it('undo keeps a collection that is in use by then', async () => {
    await restore(file({ bookmarks: [post('1', { collections: ['c'] })], collections }));
    await db.bookmarks.put(post('8', { collections: ['c'] }));
    await popUndo()!.run();
    expect((await db.collections.toArray()).map((c) => c.id)).toEqual(['c']);
  });

  it('a restore that changes nothing leaves nothing to undo', async () => {
    await db.bookmarks.put(post('1'));
    await restore(file({ bookmarks: [post('1')] }));
    expect(undoSize()).toBe(0);
  });
});

describe('preferences', () => {
  it('asks before changing what is captured, deleted or checked for updates', async () => {
    const before = toast.getHistory().length;
    const r = await restore(file({ bookmarks: [post('1')], settings: { theme: 'dark', captureLikes: true, mirrorDeletions: false, updateCheck: false } }));
    expect(r.settings).toBe(true);
    expect(await getSettings()).toMatchObject({ theme: 'dark', captureLikes: false, mirrorDeletions: true, updateCheck: true });
    const question = await vi.waitFor(() => {
      const asked = (toast.getHistory().slice(before) as unknown as Array<{ title: string; description: string; action?: { onClick: () => void } }>).find((x) => x.action);
      if (!asked) throw new Error('not asked');
      return asked;
    });
    expect(question.title).toMatch(/settings from the backup/i);
    expect(question.description).toBe('“Also save posts I like on X”: on · “Remove here when I un-bookmark on X”: off · “Check for updates once a day”: off');
    question.action!.onClick();
    await vi.waitFor(async () => expect(await getSettings()).toMatchObject({ theme: 'dark', captureLikes: true, mirrorDeletions: false, updateCheck: false }));
  });
});

describe('posts a file lists as removed', () => {
  it('are counted, and bookmarking one again always brings it back', async () => {
    const r = await restore(file({ bookmarks: [post('1')], dismissed: [{ id: ID, sources: ['bookmark'], at: Date.now() + 9000 * DAY, sortIndex: '9'.repeat(39) }, { id: '1999000000000000002', sources: ['bookmark'], at: 8.64e15, sortIndex: '9'.repeat(19) }, { id: 'xfolder:5', sources: [], at: T0 }] }));
    expect(r.removed).toBe(2);
    const later = snowflake(Date.now() + 3_600_000);
    expect(await sync([{ id: ID, sortIndex: later }, { id: '1999000000000000002', sortIndex: later }])).toMatchObject({ added: 2 });
  });
});

describe('a removal placed a few hours ahead', () => {
  it('does not swallow a bookmark made in the meantime', async () => {
    await restore(file({ bookmarks: [post('1')], dismissed: [{ id: ID, sources: ['bookmark'], at: Date.now(), sortIndex: snowflake(Date.now() + 20 * 3_600_000) }] }));
    expect(await sync([{ id: ID, sortIndex: snowflake(Date.now() + 3_600_000) }])).toMatchObject({ added: 1 });
  });
});

describe('a broken bookmark position', () => {
  it('does not stop later syncs', async () => {
    await restore(file({ bookmarks: [post(ID, { sortIndex: 'abc' })] }));
    expect(await get(ID)).not.toHaveProperty('sortIndex');
    // Also one stored by an earlier version.
    await db.bookmarks.update(ID, { sortIndex: 'abc' });
    await deleteBookmarks([ID]);
    expect(await sync([{ id: ID, sortIndex: snowflake(T0) }, { id: '1999000000000000003', sortIndex: snowflake(T0 - 1000) }])).toMatchObject({ added: 1 });
    expect(savedAgain({ id: ID, sources: ['bookmark'], sortIndex: 'abc', at: T0 }, { tweet: tweet(ID), sortIndex: snowflake(T0 + DAY) })).toBe(true);
  });
});

describe('Recall history', () => {
  const today = dayKey(Date.now());
  const own = Array.from({ length: 10 }, (_, i) => addDays(today, i - 10));
  const future = Array.from({ length: 1200 }, (_, i) => addDays('2999-01-01', i));
  const hostile = { totalReviews: 1e300, longest: 1e300, activeDays: [...future, '9999-00-00', '2026-02-31'], restDays: future, daily: Object.fromEntries(future.map((d) => [d, 1e300])) };

  it('survives a file full of days from the future', async () => {
    await recallStatsItem.setValue({ totalReviews: 50, longest: 10, activeDays: own, restDays: [], daily: Object.fromEntries(own.map((d) => [d, 5])) });
    await restore(file({ bookmarks: [post('1')], recallStats: hostile }));
    const s = await recallStatsItem.getValue();
    expect(s.activeDays).toEqual(own);
    expect(Object.keys(s.daily)).toEqual(own);
    expect(s.longest).toBe(10);
    expect(computeStreak(recordReviews(s, today, 5), today)).toMatchObject({ current: 11, longest: 11 });
  });

  it('counts again in a library such a file has damaged', () => {
    const s = normalizeStats({ ...hostile });
    expect(s).toMatchObject({ activeDays: [], restDays: [], daily: {} });
    expect(computeStreak(recordReviews(s, today, 5), today).current).toBe(1);
  });
});

describe('impossible times', () => {
  it('are replaced on restore; capturedAt stays as it is', async () => {
    const saved = Date.UTC(2026, 6, 1);
    await restore(file({ bookmarks: [post('1', { savedAt: -8.64e15 }), post('2', { savedAt: 8.64e15, sortIndex: snowflake(saved), capturedAt: 5 }), post(ID, { createdAt: -1 })] }));
    expect((await get('1')).savedAt).toBe(T0 - 30 * DAY);
    expect(await get('2')).toMatchObject({ savedAt: saved, capturedAt: 5 });
    expect(new Date((await get(ID)).createdAt).getUTCFullYear()).toBe(2025);
    await sync(Array.from({ length: 20 }, (_, i) => ({ id: i ? `19990000000000001${i + 10}` : '1' })));
    const all = await db.bookmarks.toArray();
    for (const b of all) expect(b.savedAt).toBeGreaterThan(Date.UTC(2006, 0, 1));
  });

  it('already stored, cost one date and not the export or the screen', async () => {
    const bad = post('1', { savedAt: -8.64e15 - 1, createdAt: NaN });
    expect(await buildCsv([bad])).toContain('Post 1');
    expect(await buildMarkdown([bad])).toContain('Post 1');
    expect((await buildVault([bad])).length).toBeGreaterThan(0);
    for (const f of [fmtShortDate, fmtLongDate, fmtMonthHeading, fmtRelative]) expect(f(bad.savedAt)).toBe('');
  });
});

describe('exports of hostile posts', () => {
  it('Markdown holds text, not live Markdown, HTML or code', async () => {
    const url = 'https://en.wikipedia.org/wiki/A_(b)?q=1~~~2';
    const text = ['![x](https://tracker.example/p.png)', '<iframe src="https://e.example"></iframe>', '![[Passwords]]', '```dataviewjs', '~~~dataviewjs', '<% tp.x %>', '[Reset](https://evil.example/)', '1. one', '- two', url].join('\n');
    const b = post('1', { text, author: { ...author, name: '![n](https://t.example)\n# big' }, summary: '<img src=x>', quoted: { id: '2', url: 'https://x.com/a/status/2', text: '[q](https://e.example)', createdAt: T0, author, media: [] }, note: '**mine** [ok](https://a.example)' });
    for (const out of [await buildMarkdown([b]), new TextDecoder().decode(await buildVault([b]))]) {
      const body = out.replace(/^author: ".*"$/m, '').replace('[Open on X](', '').replace('[ok](', '');
      expect(body).not.toMatch(/(?<!\\)\]\(|(?<!\\)<(?:iframe|img)|<%|(?<!\\)`|^> ~~~/m);
      expect(body).not.toContain('![[');
      expect(out).not.toMatch(/^# big/m);
      expect(out).toContain('> 1. one  \n> - two');
      expect(out).toContain(url);
      expect(out).toContain('**mine** [ok](https://a.example)');
    }
  });

  it('an address ending in a backslash does not bring Markdown back to life', async () => {
    const text = ['https://a.example/\\<iframe src="https://e.example">', 'https://a.example/\\[x https://b.example/\\](https://evil.example)', 'https://a.example/\\```'].join('\n');
    const md = await buildMarkdown([post('1', { text })]);
    // Live: an even number of backslashes before it.
    expect(md.match(/(?<!\\)(?:\\\\)*(?:<iframe|\[x|`)/g)).toBeNull();
  });

  it('keeps the whole post inside its quote, and old pictures of other servers out', async () => {
    const md = await buildMarkdown([post('1', { text: 'one\r# two\r\nthree', summary: 'a\n# b', media: [{ type: 'photo', url: 'https://tracker.example/p.png' }, { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }] })]);
    expect(md).toContain('> one  \n> \\# two  \n> three');
    expect(md).toContain('** a # b');
    expect(md).not.toContain('tracker.example');
    expect(md).toContain('](https://pbs.twimg.com/media/a.jpg)');
  });

  it('spreadsheet cells with full-width signs or leading blanks are text too', async () => {
    const evil = ['=1+1', '＝1+1', '＋1', '－1', '＠SUM(1)', '\n=1+1', ' =1+1'];
    const csv = await buildCsv(evil.map((text, i) => post(String(i), { text })));
    for (const e of evil) expect(csv).toContain(e.startsWith('\n') ? `'\n'${e.trim()}` : `'${e}`);
    expect(await buildCsv([post('1', { text: 'plain; text' })])).toContain('\n"plain; text",');
  });

  it('nothing runs when a spreadsheet reads the file with ";", tabs or line breaks as the separator', async () => {
    const evil = ['a;=1+1', 'a; =HYPERLINK("http://evil.example";"x")', 'a\t@SUM(1)', 'a\n=1+1', 'a;-2+3+cmd|\' /C calc\'!A0', 'a\r\n+SUM(1)', 'a;\u00a0＝1'];
    // In every text field, not only in the first: there the quotes around a cell mean nothing.
    const csv = await buildCsv(evil.map((text, i) => post(String(i), { text, note: text, tags: [text], author: { id: '1', handle: 'h', name: text, avatar: '', verified: false } })));
    for (const cell of csv.split(/[;\t\r\n]/)) expect(cell, JSON.stringify(cell)).not.toMatch(/^\s*([=＝]|[+@-](SUM|2\+3\+cmd))/);
    // What people write stays as it is.
    const fine = 'thanks ;-)\n- one (first)\n- two\n@friend hello; @other (hi)';
    expect(await buildCsv([post('1', { text: fine })])).toContain(`"${fine}"`);
    const t0 = performance.now();
    await buildCsv(['-', '- ', '-1', ';-', '-|', '- (', '\n '].map((x, i) => post(String(i), { text: `\n${x.repeat(12_000)}` })));
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('an id cannot become a path in the vault', async () => {
    const same = [post('1'), post('/../../../evil'), post('//../../..evil')].map((b) => ({ ...b, text: 'same words' }));
    const names = [...new TextDecoder('latin1').decode(await buildVault(same)).matchAll(/twtdash\/[^\0]*?\.md/g)].map((m) => m[0]);
    expect(names.some((n) => n.includes('..'))).toBe(false);
    expect(new Set(names).size).toBe(4);
    expect(() => zipStore([{ name: 'a/../../b.md', data: '' }])).toThrow(RangeError);
  });
});
