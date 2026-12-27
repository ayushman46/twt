/** What a sync does around the first import: it goes on after a login, and the sample posts make way for the user's own. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { deleteBookmarks } from '../actions';
import { db, ensureCategories } from '../db';
import { clearUntouchedDemo, loadDemoLibrary } from '../demo';
import { buildIndiaDemoPosts } from './eval/demo-india';
import { loggedOutOfX } from '../sync-status';
import { IDLE_SYNC, LOGIN_WAIT_MS, MAX_RESUMES, syncStateItem, viewerItem, waitsForLogin, type SyncState } from '../storage';
import { idOf, item, range, runSync, startBackground, tweet, type FakeX } from './sync-sim';

vi.setConfig({ testTimeout: 30_000 });
const TAB = 7;
let bg: Awaited<ReturnType<typeof startBackground>>;

beforeEach(async () => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureCategories();
  bg = await startBackground();
});

describe('logged out of X', () => {
  /** A run in tab 7 that just found nobody logged in. */
  async function loggedOut(patch: Partial<SyncState> = {}) {
    const tabs = fakeBrowser.tabs as unknown as Record<string, unknown>;
    tabs.update = async () => ({ id: TAB });
    tabs.get = async () => ({ id: TAB, url: 'https://x.com/home' });
    tabs.sendMessage = async () => undefined;
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', runId: 'run_1', mode: 'full', tabId: TAB, startedAt: Date.now(), ...patch });
    await bg.call({ type: 'sync/finish', runId: 'run_1', status: 'error', reason: 'loggedOut' });
    return syncStateItem.getValue();
  }
  const logIn = (tab = TAB) => bg.call({ type: 'capture/viewer', handle: 'me', at: Date.now() }, tab);

  it('goes on by itself after a login in its tab, and after another one if X logged out again, but not for ever', async () => {
    expect(await loggedOut()).toMatchObject({ status: 'error', awaitingLogin: true });
    await logIn();
    const s = await syncStateItem.getValue();
    expect(s).toMatchObject({ status: 'starting', source: 'bookmark', mode: 'full', resumed: true });
    expect(s.runId).not.toBe('run_1');
    // The page of the run is told whether a login after this one would still start it.
    const lastTry = async () => (await bg.call({ type: 'sync/claim' })).task.resumed;
    const over = async () => bg.call({ type: 'sync/finish', runId: (await syncStateItem.getValue()).runId, status: 'error', reason: 'loggedOut' });
    for (let i = 1; i < MAX_RESUMES; i++) {
      expect(await lastTry()).toBe(false);
      await over();
      expect(waitsForLogin(await syncStateItem.getValue())).toBe(true);
      await logIn();
    }
    // Those logins did not help: it does not go round in circles.
    expect(await lastTry()).toBe(true);
    await over();
    const last = await syncStateItem.getValue();
    expect(last.awaitingLogin).toBeUndefined();
    await logIn();
    expect(await syncStateItem.getValue()).toMatchObject({ status: 'error', runId: last.runId });
    // A press starts the count again.
    await bg.callOwn({ type: 'sync/start', source: 'bookmark', mode: 'quick' });
    await over();
    expect(waitsForLogin(await syncStateItem.getValue())).toBe(true);
  });

  it('does not start for a login in another tab, which is only noted', async () => {
    await loggedOut();
    await logIn(8);
    expect(await syncStateItem.getValue()).toMatchObject({ status: 'error', runId: 'run_1' });
    expect((await viewerItem.getValue())?.handle).toBe('me');
  });

  it('does not start after 16 minutes, after Stop, or once the tab was closed', async () => {
    const s = await loggedOut();
    await syncStateItem.setValue({ ...s, finishedAt: Date.now() - LOGIN_WAIT_MS - 60_000 });
    await logIn();
    expect((await syncStateItem.getValue()).runId).toBe('run_1');

    await loggedOut();
    await bg.call({ type: 'sync/stop' });
    await logIn();
    expect(await syncStateItem.getValue()).toMatchObject({ status: 'error', runId: 'run_1' });

    await loggedOut();
    await bg.events.removed!(TAB);
    await logIn();
    expect((await syncStateItem.getValue()).runId).toBe('run_1');
  });

  it('the card on X stops promising a sync that starts by itself when nobody waits any more', async () => {
    const atLogin = (x: { path: string }) => void (x.path = '/i/flow/login');
    const early = await runSync(bg, range(0, 20), { mode: 'full', setup: atLogin, stayMinutes: 10 });
    expect(early.state).toMatchObject({ status: 'error', reason: 'loggedOut', awaitingLogin: true });
    expect(early.card.subtitle).toBe('overlay.logInImport');
    const late = await runSync(bg, range(0, 20), { mode: 'full', setup: atLogin, stayMinutes: 16 });
    expect(late.card.subtitle).toBe('overlay.loggedOut');
  });

  // 'noProfile' looks like a plain failure everywhere: nothing says that it would go on by itself, or offers to cancel that.
  it.each(['rateLimited', 'noProfile'])('other failures do not wait for a login: %s', async (reason) => {
    await loggedOut();
    await syncStateItem.setValue({ ...IDLE_SYNC, source: 'like', status: 'running', runId: 'run_2', tabId: TAB });
    await bg.call({ type: 'sync/finish', runId: 'run_2', status: 'error', reason });
    expect((await syncStateItem.getValue()).awaitingLogin).toBeUndefined();
    await logIn();
    expect((await syncStateItem.getValue()).runId).toBe('run_2');
  });

  it('goes on after X logged out and in again within one page, which had shown the account before', async () => {
    let first: string | undefined;
    await runSync(bg, range(0, 60), {
      mode: 'full',
      setup: (x) => (x.onPage = (n) => void (n === 0 && (x.path = '/i/flow/login'))),
      after: async (page) => {
        const s = await syncStateItem.getValue();
        expect(s).toMatchObject({ status: 'error', reason: 'loggedOut', awaitingLogin: true });
        first = s.runId;
        // The navigation bar of the old account is still in the page: that is not a login.
        await page.goTo('/i/flow/login');
        expect(await syncStateItem.getValue()).toMatchObject({ status: 'error', runId: first });
        await page.goTo('/i/bookmarks');
      },
    });
    const s = await syncStateItem.getValue();
    expect(s).toMatchObject({ status: 'starting', resumed: true });
    expect(s.runId).not.toBe(first);
  });

  it('goes on after a login on the rebuilt site, where no page says who that is; the login page itself is none', async () => {
    let first: string | undefined;
    let x: FakeX | undefined;
    await runSync(bg, range(0, 60), {
      mode: 'full',
      setup: (page) => (x = Object.assign(page, { site: 'rebuilt' as const, path: '/i/jf/onboarding/web' })),
      after: async (page) => {
        first = (await syncStateItem.getValue()).runId;
        await page.goTo('/i/flow/login');
        expect(await syncStateItem.getValue()).toMatchObject({ status: 'error', reason: 'loggedOut', runId: first });
        expect(loggedOutOfX(await syncStateItem.getValue(), await viewerItem.getValue())).toBe(true);
        x!.posts = true;
        await page.goTo('/home');
        await page.wait();
      },
    });
    const s = await syncStateItem.getValue();
    expect(s).toMatchObject({ status: 'starting', resumed: true });
    expect(s.runId).not.toBe(first);
  });

  it.each([1000, 2500, 8000])('an old cookie, and X takes %d ms to send /home on to its login page: that is no login, and the real one still counts', async (ms) => {
    let first: string | undefined;
    let x: FakeX | undefined;
    await runSync(bg, range(0, 60), {
      mode: 'full',
      setup: (page) => (x = Object.assign(page, { site: 'rebuilt' as const, path: '/i/flow/login' })),
      after: async (page) => {
        first = (await syncStateItem.getValue()).runId;
        setTimeout(() => (x!.path = '/i/flow/login'), ms);
        await page.goTo('/home');
        for (let i = 0; i < 4; i++) await page.wait();
        const s = await syncStateItem.getValue();
        expect(s.runId).toBe(first);
        expect(waitsForLogin(s)).toBe(true);
        x!.posts = true;
        await page.goTo('/home');
        await page.wait();
      },
    });
    const s = await syncStateItem.getValue();
    expect(s).toMatchObject({ status: 'starting', resumed: true });
    expect(s.runId).not.toBe(first);
  });

  it('on the rebuilt site a list that X has answered is a login at once; one asked for before X logged out is not', async () => {
    let first: string | undefined;
    let x: FakeX | undefined;
    const page = (n: number) => ({ kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: [item(n)], entryCount: 3, bottom: `b${n}` });
    await runSync(bg, range(0, 60), {
      mode: 'full',
      setup: (p) => (x = Object.assign(p, { site: 'rebuilt' as const, path: '/i/flow/login' })),
      after: async ({ goTo, wait }) => {
        first = (await syncStateItem.getValue()).runId;
        const before = Date.now() - 60_000;
        await goTo('/i/history');
        x!.post(page(1), before, '900');
        x!.post(page(2), Date.now());
        await new Promise((r) => setImmediate(r));
        expect((await syncStateItem.getValue()).runId).toBe(first);
        x!.post(page(3), Date.now(), '900');
        await new Promise((r) => setImmediate(r));
        // Two seconds are not enough to be taken for logged in by the look of the page.
        expect((await viewerItem.getValue())?.seenAt).toBe(Date.now());
        await wait();
      },
    });
    const s = await syncStateItem.getValue();
    expect(s).toMatchObject({ status: 'starting', resumed: true });
    expect(s.runId).not.toBe(first);
    expect(await viewerItem.getValue()).toMatchObject({ account: '900' });
  });

  it('another account on the rebuilt site: the name of the one before is not taken for it', async () => {
    const seen = (handle: string | null, account?: string) => bg.call({ type: 'capture/viewer', handle, account, at: Date.now() }, 8).then(() => viewerItem.getValue());
    // Known from a version that kept no number: it is noted with the first one.
    await viewerItem.setValue({ handle: 'first', seenAt: 1 });
    expect(await seen(null, '800')).toMatchObject({ handle: 'first', account: '800' });
    expect(await seen(null)).toMatchObject({ handle: 'first', account: '800' });
    expect(await seen('first')).toMatchObject({ handle: 'first', account: '800' });
    expect(await seen(null, '900')).toEqual({ account: '900', seenAt: expect.any(Number) });
    expect(await seen('second')).toEqual({ handle: 'second', seenAt: expect.any(Number) });
    expect(await seen('second', '900')).toMatchObject({ handle: 'second', account: '900' });
    await seen('first', '800');
    // The same from X's own page, whose cookie holds 900.
    await runSync(bg, range(0, 20), { mode: 'full', setup: (x) => Object.assign(x, { site: 'rebuilt', posts: true }), minutes: 1, after: (page) => page.wait() });
    expect(await viewerItem.getValue()).toEqual({ account: '900', seenAt: expect.any(Number) });
  });

  it('a login without a name keeps the name known before', async () => {
    await viewerItem.setValue({ handle: 'me', seenAt: 1 });
    const s = await loggedOut();
    await bg.call({ type: 'capture/viewer', handle: null, at: Date.now() }, 8);
    const viewer = await viewerItem.getValue();
    expect(viewer?.handle).toBe('me');
    expect(viewer!.seenAt).toBeGreaterThan(1);
    expect(s.runId).toBe('run_1');
  });

  it('cancelled in the dashboard: the card on X goes away, and does not come back', async () => {
    const seen: boolean[] = [];
    await runSync(bg, range(0, 20), {
      mode: 'full',
      setup: (x) => (x.path = '/i/flow/login'),
      after: async (page) => {
        expect(page.card()).toEqual({ subtitle: 'overlay.logInImport', open: true });
        await bg.call({ type: 'sync/stop' });
        await page.wait();
        seen.push(page.card().open);
        for (let i = 0; i < 4 * 60; i++) await page.wait();
        seen.push(page.card().open);
      },
    });
    expect(seen).toEqual([false, false]);
  });

  it('Stop on an old card on X leaves a sync alone that runs in another tab; in its own tab it stops', async () => {
    await loggedOut();
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', runId: 'run_2', mode: 'full', tabId: 20, startedAt: Date.now() });
    expect(await bg.call({ type: 'sync/stop' }, TAB)).toEqual({ ok: false });
    expect(await syncStateItem.getValue()).toMatchObject({ status: 'running', runId: 'run_2' });
    expect(await bg.call({ type: 'sync/stop' }, 20)).toEqual({ ok: true });
    expect((await syncStateItem.getValue()).status).not.toBe('running');
  });

  it('"Log in to X" never replaces another site that was opened in the tab', async () => {
    await loggedOut();
    const tabs = fakeBrowser.tabs as unknown as Record<string, unknown>;
    const updates: unknown[] = [];
    tabs.update = async (_id: number, u: unknown) => (updates.push(u), { id: TAB });
    // Another site: its address is not told to an extension without the tabs permission.
    for (const url of [undefined, 'https://example.com/form']) {
      tabs.get = async () => ({ id: TAB, url });
      expect(await bg.call({ type: 'sync/focus' })).toEqual({ ok: false });
    }
    expect(updates).toEqual([]);
    tabs.get = async () => ({ id: TAB, url: 'https://x.com/home' });
    expect(await bg.call({ type: 'sync/focus' })).toEqual({ ok: true });
    expect(updates[0]).toMatchObject({ url: expect.stringContaining('https://x.com/i/flow/login') });
  });
});

describe('sample posts', () => {
  const samples = async () => (await db.bookmarks.where('id').startsWith('demo-').primaryKeys()).sort();

  it('make way for the first posts of the user, and stay away', async () => {
    await loadDemoLibrary();
    const r = await runSync(bg, range(0, 60), { mode: 'full' });
    expect(r.state).toMatchObject({ status: 'done', added: 60, samplesGone: true });
    expect(await samples()).toEqual([]);
    expect(await db.bookmarks.count()).toBe(60);
    await runSync(bg, range(0, 60));
    expect(await samples()).toEqual([]);
  });

  it('stay when the user has worked on them: a note, a tag, a star, a category or a collection', async () => {
    await loadDemoLibrary();
    const plain = await db.bookmarks.filter((b) => !b.starred && !b.note && !b.tags.length).limit(5).toArray();
    expect(plain).toHaveLength(5);
    const changes = [{ note: 'mine' }, { tags: ['mine'] }, { starred: 1 as const }, { categorySource: 'user' as const }, { collections: ['c1'] }];
    await db.bookmarks.bulkUpdate(plain.map((b, i) => ({ key: b.id, changes: changes[i]! })));
    const r = await runSync(bg, range(0, 60), { mode: 'full' });
    expect(await samples()).toEqual(plain.map((b) => b.id).sort());
    // Some are left, so nothing says that they were removed.
    expect(r.state.samplesGone).toBeFalsy();
  });

  it('of an earlier version make way as well, though the sample posts have changed since; one with a note stays', async () => {
    // A library from before December 2026: the retired posts, and the tags three others had then.
    const earlier = async () => {
      await loadDemoLibrary();
      await db.bookmarks.where('id').startsWith('demo-en-').delete();
      await db.bookmarks.bulkPut(buildIndiaDemoPosts());
      for (const [id, tags] of Object.entries({ 'demo-022': ['stablecoins'], 'demo-034': ['roadmap'], 'demo-048': ['dsa', 'free courses'] })) expect(await db.bookmarks.update(id, { tags })).toBe(1);
      expect(await samples()).toHaveLength(64);
    };
    await earlier();
    expect(await clearUntouchedDemo()).toEqual({ removed: 64, kept: 0 });
    await earlier();
    await db.bookmarks.update('demo-in-04', { note: 'mine' });
    await db.bookmarks.update('demo-in-05', { starred: 1 });
    await db.bookmarks.update('demo-048', { tags: ['dsa', 'mine'] });
    expect(await clearUntouchedDemo()).toEqual({ removed: 61, kept: 3 });
    expect(await samples()).toEqual(['demo-048', 'demo-in-04', 'demo-in-05']);
  });

  it('make way for a single post saved on X too, but not for a sync that brings nothing', async () => {
    await loadDemoLibrary();
    const all = await samples();
    await bg.call({ type: 'capture/timeline', source: 'bookmark', tweets: [], at: Date.now() });
    expect(await samples()).toEqual(all);
    await bg.call({ type: 'capture/saved', source: 'bookmark', tweet: tweet(1), at: Date.now() });
    expect(await samples()).toEqual([]);
    expect(await db.bookmarks.count()).toBe(1);
  });
});

describe('a page X was asked for before the run started', () => {
  it('is stored, but not counted: the run asks for it again', async () => {
    const startedAt = Date.now();
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', runId: 'run_1', tabId: TAB, startedAt });
    await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: [item(1)], at: startedAt - 50 });
    expect(await syncStateItem.getValue()).toMatchObject({ found: 0, added: 0 });
    expect(await db.bookmarks.count()).toBe(1);
    await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: [item(1)], at: startedAt + 50 });
    expect(await syncStateItem.getValue()).toMatchObject({ found: 1, added: 0 });
  });
});

describe('posts the user had removed', () => {
  it('are counted when a sync leaves them out, in the state and in the history', async () => {
    await runSync(bg, range(0, 60), { mode: 'full' });
    await deleteBookmarks([idOf(3), idOf(5)]);
    expect(await bg.call({ type: 'capture/timeline', source: 'bookmark', tweets: [item(3), item(4)], at: Date.now() })).toMatchObject({ count: 2, added: 0, skipped: 1 });
    const r = await runSync(bg, range(0, 60));
    expect(r.state).toMatchObject({ status: 'done', skipped: 2 });
    expect(await db.syncRuns.get(r.state.runId!)).toMatchObject({ skipped: 2 });
  });
});
