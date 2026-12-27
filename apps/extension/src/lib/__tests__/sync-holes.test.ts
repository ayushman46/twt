/** Holes that a later sync would never look into, answers out of order, and pages that send twtdash round in circles. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { consentEnvelope, readMainEnvelope, type MainMessage } from '../bridge-protocol';
import { db, ensureCategories } from '../db';
import { parseTimeline } from '../parse';
import { backfillItem, lastSyncItem, syncStateItem } from '../storage';
import { readReport, syncReport } from '../sync-report';
import { routePattern } from '../x-route';
import { readAnswer, shapeOf } from '../x-shape';
import { FakeX, idOf, range, runSync, savedAt, startBackground, tweet } from './sync-sim';

vi.setConfig({ testTimeout: 60_000 });
let bg: Awaited<ReturnType<typeof startBackground>>;
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureCategories();
  bg = await startBackground();
});
const missing = async (posts: number[]) => {
  const have = new Set(await db.bookmarks.toCollection().primaryKeys());
  return posts.filter((i) => !have.has(idOf(i)));
};
const full = (posts: number[], setup?: (x: FakeX) => void, more = {}) => runSync(bg, posts, { mode: 'full', setup, ...more });
const quick = (posts: number[], setup?: (x: FakeX) => void, more = {}) => runSync(bg, posts, { mode: 'quick', setup, ...more });
const cut = { status: 'stopped', reason: 'loadFailed', ended: false };

describe('a wrong end of the list does not hide a hole for ever', () => {
  for (const [name, run] of [['quick', quick], ['full', full]] as const)
    it(`a ${name} sync that ends above everything the last one covered`, async () => {
      await full(range(140, 300));
      const before = await lastSyncItem.getValue();
      const r = await run(range(0, 20));
      expect(r.state).toMatchObject(cut);
      expect(r.card.title).toBe('overlay.finishedEarly');
      expect(await lastSyncItem.getValue()).toEqual(before);
      // The same once more: believed, and still not taken for proof that nothing is in between.
      expect((await run(range(0, 20))).state).toMatchObject({ status: 'done', ended: true });
      expect((await quick(range(0, 300))).state).toMatchObject({ status: 'done', mode: 'quick' });
      expect(await missing(range(0, 300))).toEqual([]);
      expect((await quick(range(0, 300))).x.requests).toBeLessThanOrEqual(3);
    });

  it.each([[[] as number[]], [range(0, 20)]])('a first import cut at 80, then the same wrong end twice (%#)', async (short) => {
    await full(range(0, 200), (x) => (x.silentAfter = 4));
    expect((await full(short)).state).toMatchObject(cut);
    await full(short);
    await quick(range(0, 200));
    expect(await missing(range(0, 200))).toEqual([]);
  });

  it('the rebuilt site goes silent after a first page that was not full: the next sync looks again, once', async () => {
    const rebuilt = { site: 'rebuilt', hidden: (i: number) => i === 3 } as const;
    expect((await full(range(0, 200), (x) => Object.assign(x, rebuilt, { silentAfter: 1 }))).state).toMatchObject({ quiet: true });
    const next = await quick(range(0, 200), (x) => Object.assign(x, rebuilt));
    expect(next.state.status).toBe('done');
    expect(await missing(range(0, 200))).toEqual([3]);
    expect((await quick(range(0, 200), (x) => Object.assign(x, rebuilt))).x.requests).toBeLessThanOrEqual(3);
  });

  it('an answer with nothing in it, not even a way on, in place of page 3', async () => {
    const r = await full(range(0, 200), (x) => {
      x.silentAfter = 2;
      x.onPage = (n) => n === 1 && x.send({ kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: [], entryCount: 0, empty: true, cursor: 'c40' });
    });
    expect(r.state).toMatchObject({ quiet: true, doubt: true });
    await quick(range(0, 200));
    expect(await missing(range(0, 200))).toEqual([]);
  });

  it('a list emptied on X is believed the second time', async () => {
    await full(range(0, 30));
    expect((await quick([])).state).toMatchObject(cut);
    expect((await quick([])).state).toMatchObject({ status: 'done', ended: true, found: 0 });
    expect(await db.bookmarks.count()).toBe(30);
  });

  it('the background is ended while it writes that a run came to a wrong end: asked again, it says the same', async () => {
    await full(range(0, 200), (x) => (x.silentAfter = 4));
    const own = { source: 'bookmark' as const, mode: 'full' as const, startedAt: Date.now(), found: 20, added: 0 };
    await db.syncRuns.put({ id: 'now', ...own, status: 'stopped', reason: 'loadFailed' });
    await syncStateItem.setValue({ ...own, status: 'running', runId: 'now', tabId: 7 });
    expect(await bg.call({ type: 'sync/finish', runId: 'now', status: 'done', ended: true })).toMatchObject({ early: true });
  });
});

describe('posts that could not be read', () => {
  const running = { source: 'bookmark' as const, mode: 'full' as const, status: 'running' as const, runId: 'r', tabId: 7, startedAt: 5, found: 9000, added: 0 };
  it('are counted beyond a thousand', async () => {
    await syncStateItem.setValue(running);
    await bg.call({ type: 'sync/finish', runId: 'r', status: 'done', ended: true, unread: 1500 });
    expect(await syncStateItem.getValue()).toMatchObject({ unread: 1500 });
    expect(await db.syncRuns.get('r')).toMatchObject({ unread: 1500 });
  });

  it('are looked for again by the next version of twtdash, not before', async () => {
    await syncStateItem.setValue(running);
    const frontier = { ids: ['1'], sortIndex: '1900000000000000000' };
    await bg.call({ type: 'sync/finish', runId: 'r', status: 'done', ended: true, unread: 3, frontier });
    const claim = async () => {
      await syncStateItem.setValue({ ...running, runId: 'next' });
      return (await bg.call({ type: 'sync/claim' })).task.frontier;
    };
    expect(await claim()).toEqual(frontier);
    fakeBrowser.runtime.getManifest = (() => ({ version: '9.9.9' })) as never;
    expect(await claim()).toEqual({ ids: [] });
    // Read whole by that version: it is short again.
    await bg.call({ type: 'sync/finish', runId: 'next', status: 'done', ended: true, unread: 0, frontier });
    expect(await claim()).toEqual(frontier);
  });

  it('entries with a name and a layout nobody knows count as posts not read, not as an empty list', () => {
    const page = (entries: object[]) => parseTimeline({ data: { bookmark_timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } } } });
    const odd = Array.from({ length: 20 }, (_, i) => ({ entryId: `post-${i}`, content: { itemContent: { itemType: 'TimelinePost', post: { id: i } } } }));
    expect(page(odd).unreadable).toBe(20);
    expect(page([{ entryId: 'post-1', content: { thing: {} } }]).unreadable).toBe(1);
    const others = ['messageprompt-1', 'who-to-follow-2', 'label-3', 'cursor-top-1', 'promoted-tweet-4'].map((entryId) => ({ entryId, content: { itemContent: {} } }));
    expect(page(others).unreadable).toBe(0);
  });
});

describe('answers out of order', () => {
  it.each([['the first', 0], ['one in the middle', 2], ['the last with posts', 4]])('%s comes after the one that follows it', async (_, n) => {
    const r = await full(range(0, 95), (x) => (x.swapped = (p) => p === n));
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 95, added: 95 });
    expect(await missing(range(0, 95))).toEqual([]);
    expect(await quick(range(0, 95))).toMatchObject({ state: { status: 'done', added: 0 } });
  });

  it('every other one, in a quick sync', async () => {
    await full(range(140, 300));
    const r = await quick(range(0, 300), (x) => (x.swapped = (p) => p % 2 === 0));
    expect(r.state.status).toBe('done');
    expect(await missing(range(0, 300))).toEqual([]);
  });

  it('a page that never comes, after a later one did: not complete', async () => {
    const r = await full(range(0, 95), (x) => {
      const send = x.send.bind(x);
      x.send = (m, at) => (m.kind === 'timeline' && m.cursor === 'c40' ? undefined : send({ ...m, top: 'T' }, at));
    });
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'pageMissing' });
    expect((await backfillItem.getValue()).bookmark?.completedAt).toBeUndefined();
  });

  it('X answers "bookmark removed" after the later "saved": the post stays', async () => {
    await full(range(0, 5), undefined, {
      setup: (x: FakeX) =>
        (x.onPage = (n) => {
          if (n) return;
          const now = Date.now();
          x.send({ kind: 'saved', source: 'bookmark', tweetId: idOf(1), tweet: tweet(1) }, now);
          x.send({ kind: 'removed', source: 'bookmark', tweetId: idOf(1) }, now - 900);
          x.send({ kind: 'removed', source: 'bookmark', tweetId: idOf(2) }, now);
        }),
    });
    expect(await missing(range(0, 5))).toEqual([2]);
  });
});

describe('no circles, and Stop means stop', () => {
  it('X sends the tab back each time: it is not opened again and again', async () => {
    const r = await runSync(bg, range(0, 30), { source: 'like', mode: 'full', minutes: 5, setup: (x) => Object.assign(x, { site: 'rebuilt', path: '/i/history', source: 'bookmark', opens: () => '/i/history' }) });
    expect(r.x.went.length).toBeLessThanOrEqual(3);
    expect(r.state).toMatchObject({ status: 'error', reason: 'noList' });
  });

  it('Stop while the profile is looked for: the tab goes nowhere', async () => {
    const r = await runSync(bg, range(0, 30), {
      source: 'like',
      mode: 'full',
      minutes: 1,
      setup: (x) => (x.path = '/home'),
      intercept: (m) => m.type === 'sync/claim' && void setTimeout(() => void bg.callOwn({ type: 'sync/stop' }), 300),
      after: (p) => p.wait(),
    });
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'userStopped' });
    expect(r.x.went).toEqual([]);
  });

  it('the background never wrote down the end: the card does not say "synced"', async () => {
    const r = await full(range(0, 30), undefined, {
      minutes: 2,
      intercept: (m: Record<string, unknown>) => {
        if (m.type === 'sync/finish') throw new Error('gone');
      },
    });
    expect(r.card.title).not.toBe('overlay.allBookmarksSynced');
  });
});

describe('the report', () => {
  const facts = { version: '1.4.0', browser: 'Chrome 142', site: 'classic', place: '/i/bookmarks', source: 'bookmark', mode: 'full', status: 'done', firstPage: 'read', pages: 1, read: 1, unread: 0 } as const;

  it('a name used as a key is not in it', () => {
    const shape = shapeOf({ data: { users: { some_person: { screen_name: 'some_person', bio: 'x' } }, byName: { Jo: { n: 1 } }, who: ['Jo'] } });
    // Plain booleans: vitest's own text matchers trip over the stand-in window.
    expect(/some_person|Jo\b/.test(shape.join('\n'))).toBe(false);
    expect(shape.includes('data.users.*.screen_name: string')).toBe(true);
  });

  it.each(['/login/some_person', '/account/access/some_person', '/i/flow/login/some_person', '/i/jf/onboarding/some_person', '/logout/some_person'])('the address %s is told without its end', (path) => {
    expect(routePattern(path).includes('some_person')).toBe(false);
  });

  it('numbers from a page of X are never longer than counts and statuses are', () => {
    const read = (msg: object) => readMainEnvelope({ source: 'twtdash:main', msg })!.msg as never as { status: number; entryCount: number; unreadable: number; gone: number };
    expect(read({ kind: 'heard', op: 'Home', status: 900_123_456 }).status).toBeLessThan(1000);
    const page = read({ kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: [], entryCount: 900_123_456, unreadable: 900_123_456, gone: 900_123_456 });
    for (const k of ['entryCount', 'unreadable', 'gone'] as const) expect(page[k]).toBeLessThanOrEqual(1000);
    const r = syncReport({ ...facts, requests: [{ op: 'Home', status: read({ kind: 'heard', op: 'Home', status: 900_123_456 }).status }] });
    expect(readReport(r)).toBe(r);
  });
});

describe('hostile answers', () => {
  it('a later part cannot reach the prototype of every object', () => {
    try {
      readAnswer('{"data":{"a":{}}}\n{"path":["__proto__"],"data":{"hacked":1}}\n{"path":["a","constructor","prototype"],"data":{"hacked":1}}');
      expect(({} as { hacked?: number }).hacked).toBeUndefined();
    } finally {
      delete (Object.prototype as { hacked?: number }).hacked;
    }
  });

  it('an answer nested 100,000 deep is passed over', async () => {
    const deep = JSON.parse('{"a":'.repeat(100_000) + '1' + '}'.repeat(100_000));
    expect(shapeOf(deep).length).toBeLessThan(5);
    expect(parseTimeline({ data: deep, instructions: [deep] }).tweets).toEqual([]);
  });

  it('one request object used twice: each answer belongs to its own request', async () => {
    vi.resetModules();
    const heard: MainMessage[] = [];
    const w = {
      addEventListener: (_: string, f: (e: unknown) => void) => f({ source: w, data: consentEnvelope(true) }),
      postMessage: (m: unknown) => {
        const read = readMainEnvelope(structuredClone(m));
        if (read) heard.push(read.msg);
      },
      fetch: async () => Response.json({}),
    } as Record<string, unknown>;
    vi.stubGlobal('window', w);
    vi.stubGlobal('document', { cookie: 'twid=u%3D900' });
    vi.stubGlobal('location', { origin: 'https://x.com', href: 'https://x.com/home', pathname: '/home' });
    class XHR extends EventTarget {
      status = 200;
      responseType = '';
      responseText = '{"data":{"done":"Done"}}';
      open(..._: unknown[]) {}
      send(_?: unknown) {
        this.dispatchEvent(new Event('load'));
        this.dispatchEvent(new Event('loadend'));
      }
    }
    vi.stubGlobal('XMLHttpRequest', XHR);
    ((await import('@/entrypoints/x-main.content')).default as unknown as { main(): void }).main();
    const xhr = new XHR();
    for (const [op, id] of [['DeleteBookmark', '1'], ['CreateBookmark', '2']] as const) {
      xhr.open('POST', `https://x.com/i/api/graphql/h/${op}`);
      xhr.send(JSON.stringify({ variables: { tweet_id: id } }));
    }
    expect(heard.map((m) => m.kind)).toEqual(['removed', 'saved']);
  });
});

it('the X tab crashes: the sync ends by itself', async () => {
  Object.assign(fakeBrowser.tabs, { get: async () => ({ id: 7 }), sendMessage: async () => Promise.reject(new Error('Receiving end does not exist.')) });
  await syncStateItem.setValue({ source: 'bookmark', mode: 'full', status: 'running', runId: 'r', tabId: 7, startedAt: savedAt(0), found: 20, added: 20 });
  await bg.crash('r');
  expect(await syncStateItem.getValue()).toMatchObject({ status: 'stopped', found: 20 });
});

it('another account in the same page halfway: its end is not the end of the first one’s list', async () => {
  const r = await full(range(0, 95), (x) => {
    const send = x.post.bind(x);
    let n = 0;
    x.post = (m, at, account) => send(m, at, (m as { kind: string }).kind === 'timeline' && n++ > 2 ? '901' : (account ?? '900'));
  });
  expect(r.state).toMatchObject({ status: 'stopped', ended: false });
  expect((await backfillItem.getValue()).bookmark?.completedAt).toBeUndefined();
});

it('reports are kept for the last syncs only; the history itself stays', async () => {
  await db.syncRuns.bulkPut(range(0, 60).map((i) => ({ id: `old${i}`, source: 'bookmark' as const, mode: 'quick' as const, startedAt: i + 1, found: 1, added: 0, status: 'done' as const, report: 'x' })));
  await full(range(0, 5));
  const runs = await db.syncRuns.orderBy('startedAt').toArray();
  expect(runs.length).toBe(61);
  expect(runs.filter((r) => r.report).length).toBe(20);
  expect(runs.at(-1)!.report!.startsWith('twtdash sync report')).toBe(true);
});
