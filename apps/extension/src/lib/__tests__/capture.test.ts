/**
 * What may come in from the x.com page, and what "Delete everything", a second X account, overlapping
 * edits and a clock set back must not break.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { toast } from 'sonner';
import { runExport } from '@/components/run-export';
import { deleteBookmarks, deleteCollection, restoreBookmarks, setNote, setStarred } from '../actions';
import { consentEnvelope, MAIN_SOURCE, readMainEnvelope } from '../bridge-protocol';
import { consentItem } from '../consent';
import { readTimelineTweets, readTweet } from '../captured';
import { db, ensureCategories } from '../db';
import { ingestTweets, invalidateCategories, resetOrderCursor } from '../ingest';
import { normalizeTweet, parseTimeline } from '../parse';
import { DEFAULT_SETTINGS, getSettings, IDLE_SYNC, syncStateItem, updateSettings, viewerItem } from '../storage';
import type { Bookmark } from '../types';
import { wipeEverything } from '../wipe';
import { wipedAtItem } from '../wiped-at';
import { aiTweet, bookmarksPage, cardTweet, devTweetWrapped, noteTweet, retweetOfAi } from './fixtures';
import { idOf, item, range, runSync, startBackground, tweet } from './sync-sim';

type Background = Awaited<ReturnType<typeof startBackground>>;
const page = (tweets: unknown[], extra: object = {}) => ({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets, entryCount: tweets.length + 2, ...extra });
const row = async (i: number) => (await db.bookmarks.get(idOf(i))) as Bookmark;
const connect = (bg: Background) => Object.assign(fakeBrowser.runtime, { sendMessage: (m: Record<string, unknown>) => bg.callOwn(m) });

beforeEach(async () => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  vi.resetModules();
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureCategories();
  invalidateCategories();
  resetOrderCursor('bookmark');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the script in the X page', () => {
  /** Load it into a stand-in page whose requests are answered with `answer`. */
  async function xPage(answer: { json: unknown; delay?: number }, cookie = 'twid=u%3D900') {
    const posted: Array<{ at: number; account?: string; msg: { kind: string } }> = [];
    const win: Record<string, unknown> = {
      // The user has agreed (see consent.test.ts for what happens before that).
      addEventListener: (_: string, f: (e: unknown) => void) => f({ source: win, data: consentEnvelope(true) }),
      postMessage: (m: { hello?: boolean }) => m.hello || posted.push(m as never),
      fetch: async () => {
        await new Promise((r) => setTimeout(r, answer.delay ?? 0));
        return Response.json(answer.json);
      },
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('location', { origin: 'https://x.com' });
    vi.stubGlobal('document', { cookie });
    vi.stubGlobal('XMLHttpRequest', class { open() {} send() {} });
    const script = (await import('@/entrypoints/x-main.content')).default as unknown as { main(): void };
    script.main();
    const ask = async (op: string, variables: object) => {
      await (win.fetch as typeof fetch)(`https://x.com/i/api/graphql/q/${op}`, { method: 'POST', body: JSON.stringify({ variables }) });
      await new Promise((r) => setTimeout(r, 20));
      return posted;
    };
    return { ask };
  }

  const REFUSED = { errors: [{ code: 37 }], data: {} };
  it.each(['DeleteBookmark', 'CreateBookmark', 'FavoriteTweet', 'UnfavoriteTweet', 'bookmarkTweetToFolder'])('a refused %s is not taken as done (messaging-3)', async (op) => {
    const { ask } = await xPage({ json: REFUSED });
    expect(await ask(op, { tweet_id: '1' })).toEqual([]);
  });

  it('an accepted one is, with the time it was asked and the account', async () => {
    const before = Date.now();
    const { ask } = await xPage({ json: { data: { whatever_x_calls_it: 'Done' } }, delay: 60 });
    const [m] = await ask('DeleteBookmark', { tweet_id: '1' });
    expect(m).toMatchObject({ account: '900', msg: { kind: 'removed', tweetId: '1' } });
    expect(m!.at).toBeLessThan(before + 50);
  });

  it.each([
    ['twid=u%3D900', '900'],
    ['a=1; twid="u=900"', '900'],
    ['twid=%E0%A4%A', undefined],
    ['', undefined],
  ])('a cookie it cannot read never stops X from sending its request: %s', async (cookie, account) => {
    const { ask } = await xPage({ json: { data: { x: 'Done' } } }, cookie);
    expect((await ask('DeleteBookmark', { tweet_id: '1' }))[0]).toMatchObject({ account, msg: { kind: 'removed' } });
  });

  it('errors instead of a timeline are a failed page; errors next to one are not', async () => {
    const bad = await xPage({ json: { errors: [{ code: 1 }], data: { bookmark_timeline_v2: {} } } });
    expect((await bad.ask('Bookmarks', {})).map((m) => m.msg.kind)).toEqual(['asked', 'failed']);
    vi.resetModules();
    const ok = await xPage({ json: { errors: [{ code: 1 }], data: { t: { instructions: [{ type: 'TimelineClearCache' }] } } } });
    expect((await ok.ask('Bookmarks', {})).map((m) => m.msg.kind)).toEqual(['asked', 'timeline']);
  });
});

describe('messages another script in the page could forge (messaging-1)', () => {
  const read = (msg: unknown) => readMainEnvelope({ source: MAIN_SOURCE, msg })?.msg;

  it('drops unknown shapes, and a bad post alone, counted as unreadable', () => {
    for (const msg of [null, 1, {}, { kind: 'x', source: 'bookmark' }, { kind: 'removed', source: 'bookmark', tweetId: 'abc' }, { kind: 'removed', source: 'other', tweetId: '1' }, { kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: {} }])
      expect(read(msg)).toBeFalsy();
    const broken = { tweet: { ...tweet(2), author: { ...tweet(2).author, name: {} }, metrics: null } };
    const msg = read({ kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: [item(1), broken, null], entryCount: 5 });
    expect(msg).toMatchObject({ unreadable: 2, tweets: [{ tweet: { id: idOf(1) } }] });
  });

  it('a request whose cursor cannot be read is not taken for the top of the list', () => {
    const cursorOf = (cursor?: unknown) => (read({ kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: [], entryCount: 2, cursor }) as { cursor?: string }).cursor;
    expect([cursorOf(), cursorOf(''), cursorOf('abc'), cursorOf('x'.repeat(6_000)), cursorOf({})]).toEqual([undefined, '', 'abc', '', '']);
  });

  it('a position in the future is not used', () => {
    const msg = read({ kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: [{ ...item(1), sortIndex: '9000000000000000000' }], entryCount: 3 });
    expect((msg as { tweets: Array<{ sortIndex?: string }> }).tweets[0]!.sortIndex).toBeUndefined();
  });

  it('what is stored leads to X and loads from X only', async () => {
    const bg = await startBackground();
    const evil = {
      ...tweet(1),
      url: 'https://evil.test/p',
      extra: 'x',
      author: { ...tweet(1).author, avatar: 'https://evil.test/a.png' },
      media: [{ type: 'photo', url: 'https://twimg.com.evil.test/b.png' }, { type: 'photo', url: 'https://pbs.twimg.com/media/ok.jpg' }],
      links: [{ url: 'javascript:alert(1)', display: 'x', domain: 'x' }, { url: 'https://example.com/a', display: 'x', domain: 'bank.test' }],
      card: { url: 'javascript:alert(1)', title: 'x' },
      quoted: { ...tweet(2), url: 'https://evil.test/q' },
    };
    await bg.call(page([{ tweet: evil }, { tweet: { ...tweet(3), metrics: null } }]));
    expect(await db.bookmarks.count()).toBe(1);
    const b = await row(1);
    expect(b).toMatchObject({ url: `https://x.com/h1/status/${idOf(1)}`, author: { avatar: '' }, quoted: { url: `https://x.com/h2/status/${idOf(2)}` } });
    expect(b.media.map((m) => m.url)).toEqual(['https://pbs.twimg.com/media/ok.jpg']);
    expect(b.links).toEqual([{ url: 'https://example.com/a', display: 'x', domain: 'example.com' }]);
    expect(b.card).toBeUndefined();
    expect(b).not.toHaveProperty('extra');
  });

  it('a genuine post passes unchanged', () => {
    const real = { ...tweet(1), url: `https://x.com/h1/status/${idOf(1)}`, text: 'क'.repeat(25_000), author: { ...tweet(1).author, avatar: 'https://abs.twimg.com/sticky/default.png' }, card: { url: 'http://a.test/', image: 'https://pbs.twimg.com/card_img/1' }, poll: { options: [{ label: 'a', votes: 1 }], endsAt: 5 } };
    expect((read({ kind: 'saved', source: 'bookmark', tweetId: real.id, tweet: real }) as { tweet: unknown }).tweet).toEqual(real);
  });

  it('so does everything the parser makes of X’s own answers', () => {
    for (const x of [aiTweet, cardTweet, devTweetWrapped, noteTweet, retweetOfAi]) {
      const parsed = normalizeTweet(x)!;
      expect(readTweet(parsed)).toEqual(parsed);
    }
    const { tweets } = parseTimeline(bookmarksPage);
    expect(tweets.length).toBeGreaterThan(0);
    expect(readTimelineTweets(tweets)).toEqual(tweets);
  });

  it('a broken row stored earlier is shown with empty parts instead of breaking a screen', async () => {
    await ingestTweets([item(1), item(2)], { source: 'bookmark', account: '900' });
    expect((await row(2)).savedBy).toEqual({ bookmark: ['900'] });
    await db.bookmarks.update(idOf(1), { note: 'mine', metrics: null, author: { name: {}, handle: 'h1' } } as never);
    const { bookmarkStore } = await import('../library-store');
    const stop = bookmarkStore.subscribe(() => {});
    await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(2));
    const b = bookmarkStore.get().list.find((x) => x.id === idOf(1))!;
    expect(b).toMatchObject({ note: 'mine', author: { name: '', handle: 'h1', avatar: '' }, metrics: { likes: 0 } });
    // A selection is exported from here, perhaps for someone else.
    expect(JSON.stringify(bookmarkStore.get().list)).not.toContain('savedBy');
    stop();
  });
});

describe('"Delete everything" while X is still loading (messaging-2, manifest-wipe-inflight-sync, data-wipe-late-writers)', () => {
  it('nothing asked for before it is stored after it; what is saved later is', async () => {
    const bg = await startBackground();
    connect(bg);
    const asked = Date.now();
    await bg.call(page([item(1)], { at: asked }));
    await wipeEverything();
    // Asked again, and agreed to: only what is from before the wipe still has to stay out.
    await consentItem.setValue(1);
    expect(await bg.call(page([item(2)], { at: asked }))).toMatchObject({ added: 0 });
    // A stopped sync's last scroll makes X ask once more, just after the mark.
    expect(await bg.call(page([item(3)], { at: Date.now() + 1 }))).toMatchObject({ added: 0 });
    await bg.call({ type: 'capture/saved', source: 'bookmark', tweetId: idOf(4), tweet: tweet(4), at: asked });
    await bg.call({ type: 'capture/folders', folders: [{ id: '77', name: 'Recipes' }], at: asked });
    await bg.call({ type: 'capture/viewer', handle: 'me', at: asked });
    expect([await db.bookmarks.count(), await db.collections.count(), await viewerItem.getValue()]).toEqual([0, 0, null]);

    // Bookmarked afterwards, from a tab that was open all along.
    await bg.call({ type: 'capture/saved', source: 'bookmark', tweetId: idOf(5), tweet: tweet(5), at: Date.now() + 1 });
    expect(await db.bookmarks.toCollection().primaryKeys()).toEqual([idOf(5)]);
    // And a sync started right away.
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', runId: 'r', tabId: 7 });
    expect(await bg.call(page([item(6)], { at: Date.now() + 1 }))).toMatchObject({ added: 1 });
  });

  it('waits for a page that is being stored at that moment', async () => {
    const bg = await startBackground();
    connect(bg);
    const storing = bg.call(page(range(0, 20).map(item), { at: Date.now() }));
    await wipeEverything();
    await storing;
    expect(await db.bookmarks.count()).toBe(0);
  });

  it('does not wait for a sync tab that the browser has frozen, or need session storage', async () => {
    const bg = await startBackground();
    connect(bg);
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', runId: 'r', tabId: 7 });
    fakeBrowser.tabs.sendMessage = () => new Promise(() => {});
    vi.spyOn(fakeBrowser.storage.session, 'set').mockRejectedValue(new Error('full'));
    const asked = Date.now();
    await wipeEverything();
    await consentItem.setValue(1);
    expect(await bg.call(page([item(1)], { at: asked }))).toMatchObject({ added: 0 });
    expect((await syncStateItem.getValue()).status).toBe('idle');
  });

  it('a post being removed at that moment cannot be brought back with Undo', async () => {
    const bg = await startBackground();
    connect(bg);
    await bg.call(page([item(1)]));
    const removing = bg.call({ type: 'capture/removed', source: 'bookmark', tweetId: idOf(1), at: Date.now() });
    await wipeEverything();
    await removing;
    expect(await bg.call({ type: 'capture/restore', source: 'bookmark', tweetId: idOf(1) })).toEqual({ ok: false });
    expect(await db.bookmarks.count()).toBe(0);
  });

  it('a page that has to be stored again keeps the time it was asked for', async () => {
    const bg = await startBackground();
    const sent: Array<{ at: number; first: string }> = [];
    await runSync(bg, range(0, 20), {
      intercept: (msg) => {
        if (msg.type !== 'capture/timeline') return;
        sent.push({ at: msg.at as number, first: (msg.tweets as Array<{ tweet: { id: string } }>)[0]?.tweet.id ?? '' });
        if (sent.length === 1) throw new Error('busy');
      },
    });
    const tries = sent.filter((s) => s.first === idOf(0));
    expect(tries).toHaveLength(2);
    expect(tries[0]!.at).toBeGreaterThan(0);
    expect(tries[1]!.at).toBe(tries[0]!.at);
  });

  it('works without the background, and a clock set back does not block saving', async () => {
    Object.assign(fakeBrowser.runtime, { sendMessage: () => Promise.reject(new Error('gone')) });
    await wipeEverything();
    expect(await wipedAtItem.getValue()).toBeGreaterThan(0);
    await wipedAtItem.setValue(Date.now() + 3_600_000);
    const bg = await startBackground();
    expect(await bg.call(page([item(1)], { at: Date.now() }))).toMatchObject({ added: 1 });
  });
});

describe('un-bookmarking on X', () => {
  const removed = (i: number, account?: string) => ({ type: 'capture/removed', source: 'bookmark', tweetId: idOf(i), account });

  it('with a second account leaves the post saved with the first (data-unbookmark-other-account)', async () => {
    const bg = await startBackground();
    await bg.call(page([item(1), item(2)], { account: '100' }));
    await bg.call(page([item(2)], { account: '200' }));
    expect(await bg.call(removed(1, '200'))).toMatchObject({ result: 'unchanged' });
    expect((await row(1)).sources).toEqual(['bookmark']);
    // Saved with both: it goes with the last one.
    expect(await bg.call(removed(2, '100'))).toMatchObject({ result: 'unchanged' });
    expect(await bg.call(removed(2, '200'))).toMatchObject({ result: 'removed' });
    expect(await bg.call(removed(1, '100'))).toMatchObject({ result: 'removed' });
  });

  it('posts from before accounts were kept, and an unknown account, work as before', async () => {
    const bg = await startBackground();
    await bg.call(page([item(1)]));
    await bg.call(page([item(2)], { account: '100' }));
    expect(await bg.call(removed(1, '200'))).toMatchObject({ result: 'removed' });
    expect(await bg.call(removed(2))).toMatchObject({ result: 'removed' });
  });

  it('keeps a post whose category was picked by hand', async () => {
    const bg = await startBackground();
    await bg.call(page([item(1)]));
    await db.bookmarks.update(idOf(1), { category: 'finance', categorySource: 'user' });
    expect(await bg.call(removed(1))).toMatchObject({ result: 'kept' });
    expect((await row(1)).category).toBe('finance');
  });

  it('Undo keeps the post here, marked as removed from X; not after "Delete everything"', async () => {
    const bg = await startBackground();
    connect(bg);
    await bg.call(page([item(1), item(2)]));
    await bg.call(removed(1));
    expect(await row(1)).toBeUndefined();
    const restore = (i: number) => bg.call({ type: 'capture/restore', source: 'bookmark', tweetId: idOf(i) });
    expect(await restore(1)).toEqual({ ok: true });
    expect(await row(1)).toMatchObject({ sources: [], removedFromX: expect.any(Number) });
    await bg.call(removed(2));
    await wipeEverything();
    expect(await restore(2)).toEqual({ ok: false });
    expect(await db.bookmarks.count()).toBe(0);
  });
});

describe('Full resync', () => {
  it('brings back what was removed before it, not what is removed while it runs', async () => {
    await ingestTweets([item(1), item(2)], { source: 'bookmark' });
    await deleteBookmarks([idOf(1)]);
    await new Promise((r) => setTimeout(r, 5));
    const startedAt = Date.now();
    await new Promise((r) => setTimeout(r, 5));
    await deleteBookmarks([idOf(2)]);
    const res = await ingestTweets([item(1), item(2), item(3)], { source: 'bookmark', restoreRemoved: true, startedAt });
    expect(res).toMatchObject({ added: 2, skipped: 1 });
    expect(await row(1)).toBeDefined();
    expect(await row(2)).toBeUndefined();
    // The next one brings it back.
    await ingestTweets([item(2)], { source: 'bookmark', restoreRemoved: true, startedAt: Date.now() + 1 });
    expect(await row(2)).toBeDefined();
  });

  it('also brings back what was removed while the clock was ahead', async () => {
    await ingestTweets([item(1)], { source: 'bookmark' });
    await deleteBookmarks([idOf(1)]);
    await db.dismissed.update(idOf(1), { at: Date.now() + 30 * 86_400_000 });
    await ingestTweets([item(1)], { source: 'bookmark', restoreRemoved: true, startedAt: Date.now() });
    expect(await row(1)).toBeDefined();
  });
});

describe('the order of a list without positions', () => {
  it('goes on where it was when the browser restarts the background in the middle', async () => {
    const bare = (i: number) => ({ ...item(i), sortIndex: undefined });
    let bg = await startBackground();
    await bg.call(page([bare(1), bare(2)]));
    await new Promise((r) => setTimeout(r, 20));
    vi.resetModules();
    bg = await startBackground();
    await bg.call(page([bare(3), bare(4)]));
    const order = (await db.bookmarks.orderBy('savedAt').reverse().toArray()).map((b) => b.id);
    expect(order).toEqual([1, 2, 3, 4].map(idOf));
  });
});

describe('Undo of a removal', () => {
  it('adds the old work to a post that came back, and never replaces newer work (data-undo-removal-overwrites-newer-note)', async () => {
    await ingestTweets([item(1), item(2)], { source: 'bookmark' });
    await db.collections.add({ id: 'c1', name: 'Reading', emoji: '', color: '#000', createdAt: 1, order: 0 });
    await db.bookmarks.update(idOf(1), { note: 'old', tags: ['a'], collections: ['c1'], category: 'finance', categorySource: 'user', archived: 1 });
    await db.bookmarks.update(idOf(2), { collections: ['c1'] });
    const gone = await deleteBookmarks([idOf(1), idOf(2)]);
    await ingestTweets([item(1)], { source: 'bookmark', restoreRemoved: true });
    await setNote(idOf(1), 'NEW');
    await setStarred([idOf(1)], true);
    await deleteCollection('c1');
    await restoreBookmarks(gone);
    expect(await row(1)).toMatchObject({ note: 'NEW\n\nold', tags: ['a'], starred: 1, archived: 1, collections: [], category: 'finance', categorySource: 'user' });
    expect((await row(2)).collections).toEqual([]);
    // Once more changes nothing.
    await restoreBookmarks(gone);
    expect((await row(1)).note).toBe('NEW\n\nold');
  });
});

describe('overlapping and misdated changes', () => {
  it('settings changed at the same moment are all kept (data-settings-lost-update)', async () => {
    await Promise.all([updateSettings((s) => ({ ai: { ...s.ai, apiKey: 'nvapi-test' } })), updateSettings({ density: 'compact' }), updateSettings({ theme: 'dark' })]);
    expect(await getSettings()).toMatchObject({ density: 'compact', theme: 'dark', ai: { apiKey: 'nvapi-test' } });
    // One that fails does not block the next.
    await expect(updateSettings(() => { throw new Error('x'); })).rejects.toThrow();
    expect((await updateSettings({ theme: 'light' })).theme).toBe('light');
    expect(DEFAULT_SETTINGS.theme).toBe('system');
  });

  it('an open dashboard still shows changes after the clock is set back (data-clock-back-stale-view)', async () => {
    await ingestTweets([item(1), item(2)], { source: 'bookmark' });
    await db.bookmarks.update(idOf(1), { updatedAt: Date.now() - 5_000_000 });
    const { bookmarkStore } = await import('../library-store');
    const actions = await import('../actions');
    const stop = bookmarkStore.subscribe(() => {});
    await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 100));
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000);
    await actions.setStarred([idOf(1)], true);
    await vi.waitFor(() => expect(bookmarkStore.get().list.find((b) => b.id === idOf(1))!.starred).toBe(1), { timeout: 1500 });
    stop();
  });

  it('an export that fails says so (data-backup-before-delete-silent-failure)', async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue('');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await runExport(() => Promise.reject(new Error('disk')));
    expect(error).toHaveBeenCalledWith('Export didn’t work. Try again.');
  });
});

describe('very long posts (xss-1)', () => {
  it('are read quickly, whatever they are made of', () => {
    for (const run of ['1', 'A', ' ', '\n', ' \n', '\t']) {
      const full_text = `a${run.repeat(25_000 / run.length)}b`;
      const t0 = performance.now();
      const t = normalizeTweet({ __typename: 'Tweet', rest_id: '1', legacy: { full_text } });
      expect(performance.now() - t0).toBeLessThan(500);
      expect(t!.text.startsWith('a')).toBe(true);
    }
    expect(normalizeTweet({ __typename: 'Tweet', rest_id: '1', legacy: { full_text: 'a \t \nb  c ' } })!.text).toBe('a\nb  c');
  });
});
