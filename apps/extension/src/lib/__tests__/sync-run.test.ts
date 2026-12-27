/** Whole syncs, from the Sync button to the library: no gap may be left behind and called "synced". */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { deleteBookmarks, restoreBookmarks } from '../actions';
import { db, ensureCategories } from '../db';
import { backfillItem, lastSyncItem, syncStateItem, IDLE_SYNC, viewerItem } from '../storage';
import { idOf, item, range, runSync, savedAt, startBackground } from './sync-sim';

vi.setConfig({ testTimeout: 30_000 });
let bg: Awaited<ReturnType<typeof startBackground>>;

beforeEach(async () => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureCategories();
  bg = await startBackground();
});

const stored = async () => new Set(await db.bookmarks.toCollection().primaryKeys());
const missing = async (posts: number[]) => {
  const have = await stored();
  return posts.filter((i) => !have.has(idOf(i)));
};
/** A finished first import of posts `from`…299. */
async function imported(from = 140) {
  const r = await runSync(bg, range(from, 300), { mode: 'full' });
  expect(r.state).toMatchObject({ status: 'done', ended: true });
  expect(await missing(range(from, 300))).toEqual([]);
}

describe('a quick sync', () => {
  it('reads only the new posts and stops at what the last sync covered', async () => {
    await imported();
    const r = await runSync(bg, range(135, 300));
    expect(r.state).toMatchObject({ status: 'done', mode: 'quick', added: 5 });
    expect(r.x.requests).toBeLessThanOrEqual(3);
    expect(r.card.title).toBe('overlay.allBookmarksSynced');
  });

  it('closes the gap an interrupted one left (sync-quick-gap)', async () => {
    await imported();
    const cut = await runSync(bg, range(0, 300), { setup: (x) => (x.onPage = (n) => n === 1 && void bg.events.removed!(7)) });
    expect(cut.state).toMatchObject({ status: 'stopped', reason: 'tabClosed' });
    expect((await missing(range(0, 140))).length).toBeGreaterThan(50);
    const r = await runSync(bg, range(0, 300));
    expect(r.state).toMatchObject({ status: 'done', mode: 'quick' });
    expect(await missing(range(0, 300))).toEqual([]);
    // Having joined up, the next one is short again.
    expect((await runSync(bg, range(0, 300))).x.requests).toBeLessThanOrEqual(3);
  });

  it('closes a gap below posts captured live or by scrolling (sync-quick-gap)', async () => {
    await imported();
    for (const from of [0, 20]) await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: range(from, from + 20).map(item), entryCount: 22 }, 99);
    const r = await runSync(bg, range(0, 300));
    expect(r.state.status).toBe('done');
    expect(await missing(range(0, 300))).toEqual([]);
  });

  it('after an upgrade closes a gap from an older version without reading everything', async () => {
    // 600 posts imported; then a quick sync was cut after 40 of 100 new ones, and the next one "finished".
    const day = 86_400_000;
    const start = savedAt(120);
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    for (let i = 100; i < 700; i += 100) await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: range(Math.max(i, 120), i + 100).map(item), entryCount: 102 });
    vi.useRealTimers();
    await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: range(0, 40).map(item), entryCount: 42 });
    await db.syncRuns.bulkAdd([
      { id: 'a', source: 'bookmark', mode: 'full', startedAt: start, finishedAt: start + 1, found: 580, added: 580, status: 'done', ended: true },
      { id: 'b', source: 'bookmark', mode: 'quick', startedAt: Date.now() - day, found: 40, added: 40, status: 'stopped', reason: 'tabClosed' },
      { id: 'c', source: 'bookmark', mode: 'quick', startedAt: Date.now() + 1, found: 40, added: 0, status: 'done', ended: false },
    ]);
    await backfillItem.setValue({ bookmark: { startedAt: start, completedAt: start + 1 } });
    const r = await runSync(bg, range(0, 700));
    expect(r.state).toMatchObject({ status: 'done', mode: 'quick' });
    expect(await missing(range(0, 700))).toEqual([]);
    expect(r.x.requests).toBeLessThan(15); // of 36
  });
});

describe('only an earned success is one', () => {
  it('X stops answering before known posts: finished early, last sync unchanged (sync-false-up-to-date)', async () => {
    await imported();
    const before = await lastSyncItem.getValue();
    const r = await runSync(bg, range(0, 300), { setup: (x) => (x.silentAfter = 1) });
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'loadFailed' });
    expect(r.card.title).toBe('overlay.finishedEarly');
    expect(await lastSyncItem.getValue()).toEqual(before);
  });

  it('posts in a format we cannot read are a failure (sync-false-up-to-date)', async () => {
    await imported();
    const before = await lastSyncItem.getValue();
    const r = await runSync(bg, range(0, 300), { setup: (x) => (x.unreadable = true) });
    expect(r.state).toMatchObject({ status: 'error', reason: 'xChanged' });
    expect(await lastSyncItem.getValue()).toEqual(before);
  });

  it('a page that could not be stored is tried again; if it is lost, the import is not complete (sync-dropped-batch-certified, data-failed-batch-marked-complete)', async () => {
    let fails = 2;
    const third = (msg: Record<string, unknown>) => msg.type === 'capture/timeline' && (msg.tweets as Array<{ tweet: { id: string } }>)[0]?.tweet.id === idOf(40);
    const ok = await runSync(bg, range(0, 100), {
      mode: 'full',
      intercept: (msg) => {
        if (third(msg) && fails-- > 0) throw new Error('QuotaExceededError');
      },
    });
    expect(ok.state).toMatchObject({ status: 'done', ended: true });
    expect(await missing(range(0, 100))).toEqual([]);

    await Promise.all([db.bookmarks.clear(), backfillItem.removeValue(), lastSyncItem.removeValue()]);
    const lost = await runSync(bg, range(0, 100), {
      mode: 'full',
      intercept: (msg) => {
        if (third(msg)) throw new Error('QuotaExceededError');
      },
    });
    expect(lost.state).toMatchObject({ status: 'error', ended: false });
    expect((await backfillItem.getValue()).bookmark?.completedAt).toBeUndefined();
    expect((await lastSyncItem.getValue()).bookmark).toBeNull();
    expect(await missing(range(0, 100))).toHaveLength(20); // everything after it was still read
  });

  it('the end of a folder opened in the tab is not the end of the import (sync-wrong-timeline-ended)', async () => {
    const r = await runSync(bg, range(0, 200), {
      mode: 'full',
      setup: (x) => (x.onPage = (n) => n === 2 && x.send({ kind: 'timeline', source: 'bookmark', op: 'BookmarkFolderTimeline', folderId: '5', tweets: [], entryCount: 2 })),
    });
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 200 });
    expect(await missing(range(0, 200))).toEqual([]);
  });

  it('going to another page in the sync tab stops the run (sync-wrong-timeline-ended)', async () => {
    const r = await runSync(bg, range(0, 200), { mode: 'full', setup: (x) => (x.onPage = (n) => n === 2 && (x.path = '/i/bookmarks/123')) });
    expect(r.state).toMatchObject({ status: 'stopped' });
    expect((await backfillItem.getValue()).bookmark?.completedAt).toBeUndefined();
  });

  it('a failing sync history cannot leave the run open', async () => {
    vi.spyOn(db.syncRuns, 'put').mockRejectedValue(new Error('disk'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await runSync(bg, range(0, 30), { mode: 'full' })).state.status).toBe('done');
  });
});

describe('when X limits requests', () => {
  for (const retryLabel of ['Retry', 'फिर से कोशिश करें'])
    it(`waits and goes on, button "${retryLabel}" (sync-retry-english-only, tests-retry-localized)`, async () => {
      await imported();
      const r = await runSync(bg, range(0, 300), { setup: (x) => Object.assign(x, { retryLabel, fail: (n: number, a: number) => (n === 2 && a === 0 ? { status: 429 } : null) }) });
      expect(r.state.status).toBe('done');
      expect(await missing(range(0, 300))).toEqual([]);
    });

  it('waits for the time X gives, then finishes (sync-large-rate-limit)', async () => {
    const r = await runSync(bg, range(0, 100), { mode: 'full', setup: (x) => (x.fail = (n, a) => (n === 2 && a === 0 ? { status: 429, retryAfterMs: 12 * 60_000 } : null)) });
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 100 });
    expect(r.seconds).toBeGreaterThan(12 * 60);
    expect(r.x.requests).toBeLessThan(10);
  });

  it('hiccups that each recover never end a long import (sync-large-rate-limit)', async () => {
    const r = await runSync(bg, range(0, 300), { mode: 'full', setup: (x) => (x.fail = (_n, a) => (a === 0 ? { status: 503 } : null)) });
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 300 });
  });

  it('gives up with the reason when it never recovers', async () => {
    const r = await runSync(bg, range(0, 300), { mode: 'full', setup: (x) => Object.assign(x, { retryLabel: 'पुनः', fail: (n: number) => (n === 1 ? { status: 429 } : null) }) });
    expect(r.state).toMatchObject({ status: 'error', reason: 'rateLimited' });
  });
});

describe('posts removed from twtdash (sync-removed-posts-return)', () => {
  beforeEach(() => imported(0));

  it('stay removed on sync, come back with Undo', async () => {
    const removed = await deleteBookmarks([idOf(3)]);
    expect((await runSync(bg, range(0, 300))).state).toMatchObject({ status: 'done', added: 0 });
    expect(await missing([3])).toEqual([3]);
    await restoreBookmarks(removed);
    expect(await missing([3])).toEqual([]);
    expect(await db.dismissed.count()).toBe(0);
  });

  it('come back with a Full resync the user asks for', async () => {
    await deleteBookmarks([idOf(3), idOf(250)]);
    const r = await runSync(bg, range(0, 300), { mode: 'full' });
    expect(r.state).toMatchObject({ status: 'done', added: 2 });
    expect(await missing([3, 250])).toEqual([]);
    expect(await db.dismissed.count()).toBe(0);
  });
});

describe('a likes import (tests-likes-sync-uncovered)', () => {
  it('opens the likes of the account on the page, not of the one known from before', async () => {
    await viewerItem.setValue({ handle: 'first_account', seenAt: 1 });
    const r = await runSync(bg, range(0, 20), { source: 'like', mode: 'full', setup: (x) => (x.path = '/i/history/likes'), minutes: 2 });
    expect(r.x.went).toEqual(['/me/likes']);
  });

  it('imports likes and keeps bookmark dates', async () => {
    await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: [item(1)], entryCount: 3 });
    const at = (await db.bookmarks.get(idOf(1)))!.savedAt;
    const r = await runSync(bg, range(0, 50), { source: 'like', mode: 'full' });
    expect(r.state).toMatchObject({ status: 'done', ended: true, source: 'like' });
    expect(await missing(range(0, 50))).toEqual([]);
    expect(await db.bookmarks.get(idOf(1))).toMatchObject({ savedAt: at, sources: ['bookmark', 'like'] });
    expect((await backfillItem.getValue()).bookmark).toBeUndefined();
  });
});

describe('a run whose page is gone (sync-stuck-running)', () => {
  const stuck = { ...IDLE_SYNC, status: 'running' as const, runId: 'old', tabId: 7, startedAt: 1 };

  it('does not block the next sync', async () => {
    await syncStateItem.setValue(stuck);
    const r = await runSync(bg, range(0, 30), { mode: 'full' });
    expect(r.state.runId).not.toBe('old');
    expect(r.state.status).toBe('done');
    expect(await db.syncRuns.get('old')).toMatchObject({ status: 'stopped' });
  });

  it('ends with an update of the extension', async () => {
    await syncStateItem.setValue(stuck);
    await bg.events.installed!({ reason: 'update' });
    expect((await syncStateItem.getValue()).status).toBe('stopped');
  });

  it('is found out when it is brought to the front, or its page leaves', async () => {
    Object.assign(fakeBrowser.tabs, { get: async () => ({ id: 7 }), sendMessage: async () => Promise.reject(new Error('Receiving end does not exist.')) });
    await syncStateItem.setValue(stuck);
    expect(await bg.call({ type: 'sync/focus' })).toEqual({ ok: false });
    expect((await syncStateItem.getValue()).status).toBe('stopped');
    await syncStateItem.setValue(stuck);
    await bg.call({ type: 'sync/leaving', runId: 'old' });
    expect((await syncStateItem.getValue()).status).toBe('stopped');
  });

  it('a page that answers, or sleeps, is left alone', async () => {
    Object.assign(fakeBrowser.tabs, { get: async () => ({ id: 7 }), update: async () => ({ id: 7 }), sendMessage: async () => ({ runId: 'old' }) });
    await syncStateItem.setValue(stuck);
    expect(await bg.call({ type: 'sync/start', source: 'bookmark', mode: 'quick' })).toMatchObject({ ok: true });
    expect(await syncStateItem.getValue()).toEqual(stuck);
    Object.assign(fakeBrowser.tabs, { get: async () => ({ id: 7, discarded: true }), sendMessage: async () => Promise.reject(new Error('x')) });
    expect(await bg.call({ type: 'sync/focus' })).toEqual({ ok: true });
  });
});

it('a full resync of a library from before imports were tracked does not make it a new one', async () => {
  const old = Date.now() - 400 * 86_400_000;
  await db.syncRuns.put({ id: 'run_old', source: 'bookmark', mode: 'full', startedAt: old, finishedAt: old, found: 1, added: 1, status: 'done' });
  const r = await runSync(bg, range(0, 60), { mode: 'full' });
  expect(r.state).toMatchObject({ status: 'done', ended: true });
  expect((await backfillItem.getValue()).bookmark!.startedAt).toBe(old);
});
