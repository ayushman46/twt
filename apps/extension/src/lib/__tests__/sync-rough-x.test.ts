/** An X that misbehaves: nothing saved is lost, nothing unfinished is called finished, and X is not pestered. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { consentEnvelope, readMainEnvelope, type MainMessage } from '../bridge-protocol';
import { db, ensureCategories } from '../db';
import { backfillItem, IDLE_SYNC, lastSyncItem, syncStateItem, wantedSyncItem } from '../storage';
import { readReport, syncReport } from '../sync-report';
import { requestXAccess } from '../x-access';
import { FakeX, idOf, item, range, runSync, startBackground } from './sync-sim';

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
const completed = async () => !!(await backfillItem.getValue()).bookmark?.completedAt || !!(await lastSyncItem.getValue()).bookmark;

describe('answers that come twice, late, or with nothing in them', () => {
  it('a page that comes twice is counted once', async () => {
    const r = await full(range(0, 90), (x) => (x.twice = () => true));
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 90, added: 90 });
    expect((await db.syncRuns.toArray())[0]).toMatchObject({ found: 90, added: 90 });
  });

  it('a tab loaded again halfway reads from the top, and does not count the same posts again', async () => {
    const send = (from: number, before: number) => bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: range(from, from + 20).map(item), entryCount: 22, before, repeated: 0 });
    Object.assign(fakeBrowser.tabs, { update: async () => ({ id: 7 }), reload: async () => undefined, get: async () => ({ id: 7, url: 'https://x.com/i/bookmarks' }) });
    await bg.call({ type: 'sync/start', source: 'bookmark', mode: 'full' });
    await send(0, 0);
    await send(20, 20);
    await send(0, 0);
    expect((await syncStateItem.getValue()).found).toBe(40);
    await send(20, 20);
    await send(40, 40);
    expect(await syncStateItem.getValue()).toMatchObject({ found: 60, added: 60 });
  });

  it('an empty page in the middle is not the end', async () => {
    const r = await full(range(0, 90), (x) => (x.emptyBefore = 2));
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 90 });
    expect(await missing(range(0, 90))).toEqual([]);
  });

  it('a page that takes 40 seconds is waited for, without scrolling on', async () => {
    const r = await full(range(0, 90), (x) => (x.delay = (n) => (n === 2 ? 40_000 : 200)));
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 90 });
  });

  it('a page X asked for and never got leaves the sync unfinished, also after a page that was not full', async () => {
    const r = await full(range(0, 90), (x) => Object.assign(x, { site: 'rebuilt', hidden: (i: number) => i === 3, delay: (n: number) => (n === 1 ? 1e9 : 200) }));
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'loadFailed', found: 19 });
    expect(await completed()).toBe(false);
  });
});

it('X sends the same page for ever: stops after a few, and does not call it the whole list', async () => {
  const r = await full(range(0, 90), (x) => {
    x.onPage = (n) => {
      if (n !== 1) return;
      // From here on X only repeats itself, and its page grows all the same.
      x.silentAfter = 0;
      const again = () => {
        x.height += 2000;
        x.send({ kind: 'timeline', source: 'bookmark', op: 'Bookmarks', tweets: range(0, 20).map(item), entryCount: 22, cursor: '', bottom: 'c20' });
        setTimeout(again, 1000);
      };
      again();
    };
  }, { minutes: 10 });
  expect(r.state).toMatchObject({ status: 'stopped', reason: 'loadFailed', found: 40 });
  expect(r.seconds).toBeLessThan(60);
});

describe('a list that stops although there is more', () => {
  it('the old site always asks for one page more: silence is no end there, however short the last page', async () => {
    const r = await full(range(0, 90), (x) => Object.assign(x, { silentAfter: 2, hidden: (i: number) => i === 25 }));
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'loadFailed' });
    expect(await completed()).toBe(false);
    // Sync again carries on.
    expect((await full(range(0, 90))).state).toMatchObject({ status: 'done', ended: true });
    expect(await missing(range(0, 90))).toEqual([]);
  });

  it('on the old site too, a list that fits on one page can end in silence: nothing is left to scroll', async () => {
    const r = await full(range(0, 7), (x) => (x.silentAfter = 1));
    // The old site always asks for one more page: that it did not is a sign.
    expect(r.state).toMatchObject({ status: 'done', ended: true, quiet: true, doubt: true, found: 7 });
  });

  it('where shorter pages have come in between, a short one says nothing about the end', async () => {
    const r = await full(range(0, 200), (x) => Object.assign(x, { site: 'rebuilt', silentAfter: 4, hidden: (i: number) => i === 25 || i === 65 }));
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'loadFailed' });
    expect(await completed()).toBe(false);
  });

  it('the rebuilt site, silent after a page that was not full: the last page as far as X says, and the words claim no more', async () => {
    const r = await full(range(0, 50), (x) => Object.assign(x, { site: 'rebuilt', endsQuietly: true }));
    expect(r.state).toMatchObject({ status: 'done', ended: true, found: 50, quiet: true });
    expect(r.card.title).toBe('overlay.syncedShown');
    // This is how that site ends every list: no reason to send anybody through a Full resync.
    expect(r.card.hint).toBe('overlay.noMore');
    expect(r.state.doubt).toBeUndefined();
    const [run] = await db.syncRuns.toArray();
    expect(run).toMatchObject({ quiet: true });
    expect(run).not.toHaveProperty('doubt');
  });

  it('a first import cut at 80 does not become complete because X then ends its list at 20', async () => {
    await full(range(0, 200), (x) => (x.silentAfter = 4));
    const r = await full(range(0, 20));
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'loadFailed', ended: false });
    expect(r.card.title).toBe('overlay.finishedEarly');
    expect(await completed()).toBe(false);
    // The same again: then it is what is there (they were removed on X meanwhile).
    expect((await full(range(0, 20))).state).toMatchObject({ status: 'done', ended: true });
    expect(await db.bookmarks.count()).toBe(80);
  });

  it('the same short end twice is believed, but never as "X showed no more": posts are known to be missing', async () => {
    const short = (x: Parameters<NonNullable<NonNullable<Parameters<typeof runSync>[2]>['setup']>>[0]) => void Object.assign(x, { site: 'rebuilt', endsQuietly: true });
    await runSync(bg, range(0, 95), { mode: 'full', setup: short });
    expect((await runSync(bg, range(-15, 0), { mode: 'full', setup: short })).state).toMatchObject({ status: 'stopped' });
    const { state, card } = await runSync(bg, range(-15, 0), { mode: 'full', setup: short });
    expect(state).toMatchObject({ status: 'done', ended: true, quiet: true, doubt: true });
    expect(card.hint).toMatch(/^overlay\.quietEnd/);
    expect((await db.syncRuns.toArray()).at(-1)).toMatchObject({ doubt: true });
  });

  it('nor because X shows an empty list', async () => {
    await full(range(0, 200), (x) => (x.silentAfter = 4));
    expect((await full([])).state).toMatchObject({ status: 'stopped', reason: 'loadFailed' });
    expect(await completed()).toBe(false);
  });
});

describe('X refuses', () => {
  it('X trying again by itself during the wait does not make twtdash press the button at once', async () => {
    // Each time the button would be allowed, X has just refused once more.
    const r = await full(range(0, 90), (x) => {
      x.fail = (n) => (n === 1 ? { status: 429, retryAfterMs: 5 * 60_000 } : null);
      let sent = 0;
      const again = () => sent++ < 5 && (x.send({ kind: 'failed', source: 'bookmark', op: 'Bookmarks', status: 429, retryAfterMs: 5 * 60_000 }), setTimeout(again, 10_000));
      x.onPage = (n) => n === 0 && setTimeout(again, 20_000);
    }, { minutes: 4 });
    expect(r.state.status).toBe('running');
    expect(r.x.clicks).toBe(0);
  });

  it('a limit after every page: gives up after a handful, and Sync again carries on', async () => {
    const r = await full(range(0, 600), (x) => (x.fail = (n, a) => (n && a === 0 ? { status: 429 } : null)), { minutes: 240 });
    expect(r.state).toMatchObject({ status: 'error', reason: 'rateLimited' });
    expect(r.x.clicks).toBeLessThanOrEqual(5);
    expect(await completed()).toBe(false);
    expect((await full(range(0, 600))).state).toMatchObject({ status: 'done', ended: true });
    expect(await missing(range(0, 600))).toEqual([]);
  });

  it.each([401, 403, 404])('a plain no (%i) is asked about once more, not six times', async (status) => {
    const r = await full(range(0, 90), (x) => (x.fail = (n) => (n === 1 ? { status } : null)));
    expect(r.state).toMatchObject({ status: 'error', reason: 'loadFailed' });
    expect(r.x.clicks).toBe(1);
  });

  it('a server fault is not called a limit', async () => {
    const r = await full(range(0, 90), (x) => (x.fail = (n, a) => (n === 1 && a < 2 ? { status: 503 } : null)));
    expect(r.state.status).toBe('done');
    expect(r.hints.has('overlay.retrying')).toBe(true);
    expect(r.hints.has('overlay.slowDown')).toBe(false);
  });

  it('one answer that makes no sense, after pages that did, is tried again', async () => {
    const odd = { status: 200, changed: true } as never;
    const r = await full(range(0, 90), (x) => (x.fail = (n, a) => (n === 2 && a === 0 ? odd : null)));
    expect(r.state).toMatchObject({ status: 'done', found: 90 });
    const never = await full(range(0, 90), (x) => (x.fail = (n) => (n === 2 ? odd : null)));
    expect(never.state).toMatchObject({ status: 'error', reason: 'xChanged' });
  });

  it('no network: waits for it, says so, and goes on', async () => {
    let online = true;
    vi.stubGlobal('navigator', { userAgent: 'Chrome/142.0', get onLine() { return online; } });
    const r = await full(range(0, 90), (x) => {
      x.fail = () => (online ? null : { status: 0 });
      x.onPage = (n) => n === 1 && ((online = false), setTimeout(() => (online = true), 5 * 60_000));
    });
    expect(r.state).toMatchObject({ status: 'done', found: 90 });
    expect(r.hints.has('overlay.offline')).toBe(true);
    expect(r.x.clicks).toBe(1);
  });

  it('no network for good: ends with that reason', async () => {
    let online = true;
    vi.stubGlobal('navigator', { userAgent: 'Chrome/142.0', get onLine() { return online; } });
    const r = await full(range(0, 90), (x) => {
      x.fail = () => (online ? null : { status: 0 });
      x.onPage = (n) => n === 1 && (online = false);
    });
    expect(r.state).toMatchObject({ status: 'error', reason: 'offline', found: 40 });
  });
});

describe('something of X lies over the list', () => {
  it('says so, touches nothing, and goes on once it is closed', async () => {
    const r = await full(range(0, 90), (x) => {
      x.onPage = (n) => n === 1 && ((x.covered = true), setTimeout(() => (x.covered = false), 60_000));
    });
    expect(r.state).toMatchObject({ status: 'done', found: 90 });
    expect(r.hints.has('overlay.covered')).toBe(true);
  });
  it('ends with that reason when it stays', async () => {
    const r = await full(range(0, 90), (x) => (x.onPage = (n) => n === 1 && (x.covered = true)));
    expect(r.state).toMatchObject({ status: 'stopped', reason: 'covered', found: 40 });
    expect(r.x.clicks).toBe(0);
  });
});

it.each([['with a page on its way', 1e9], ['between two pages', 200]])('the laptop sleeps for eight hours %s: goes on or says that it is unfinished, never "synced"', async (_, ms) => {
  const r = await full(range(0, 90), (x) => {
    x.delay = (n) => (n === 2 ? ms : 200);
    x.onPage = (n) => n === 1 && setTimeout(() => vi.setSystemTime(Date.now() + 8 * 3_600_000), 1000);
  }, { minutes: 9 * 60 });
  if (ms === 200) expect(r.state).toMatchObject({ status: 'done', ended: true, found: 90 });
  else expect(r.state).toMatchObject({ status: 'stopped', reason: 'loadFailed', found: 40 });
  expect(await completed()).toBe(ms === 200);
});

describe('X never opens', () => {
  const start = async (over: object = {}) => {
    Object.assign(fakeBrowser.tabs, { create: async () => ({ id: 7 }), update: async () => ({ id: 7 }), get: async () => ({ id: 7 }), sendMessage: async () => Promise.reject(new Error('Receiving end does not exist.')), ...over });
    await bg.callOwn({ type: 'sync/start', source: 'bookmark', mode: 'full' });
  };
  it.each([[false, 'offline'], [true, 'couldNotOpen']] as const)('online %s: the sync ends instead of "syncing" for ever', async (onLine, reason) => {
    vi.stubGlobal('navigator', { onLine });
    await start();
    // What Chrome says once its own error page is there.
    await bg.events.updated!(7, { status: 'complete' });
    expect(await syncStateItem.getValue()).toMatchObject({ status: 'error', reason });
  });
  it('a page of X that is only slow to answer is left alone', async () => {
    await start({ sendMessage: async () => ({ loading: true }) });
    await bg.events.updated!(7, { status: 'complete' });
    expect((await syncStateItem.getValue()).status).toBe('starting');
  });
});

it('with x.com withheld by the browser no tab is opened, and the answer says why', async () => {
  const create = vi.fn(async () => ({ id: 7 }));
  Object.assign(fakeBrowser.tabs, { create, update: async () => ({ id: 7 }), get: async () => ({ id: 7 }) });
  const contains = vi.fn(async () => false);
  Object.assign(fakeBrowser, { permissions: { contains } });
  try {
    expect(await bg.callOwn({ type: 'sync/start', source: 'bookmark', mode: 'full' })).toEqual({ ok: false, noAccess: true });
    expect(contains).toHaveBeenCalledWith({ origins: ['https://x.com/*'] });
    expect(create).not.toHaveBeenCalled();
    contains.mockResolvedValue(true);
    expect(await bg.callOwn({ type: 'sync/start', source: 'bookmark', mode: 'full' })).toMatchObject({ ok: true });
  } finally {
    Object.assign(fakeBrowser, { permissions: undefined });
  }
});

it('a page X had sent before Stop still counts for that sync, in its history too; one asked for later does not', async () => {
  const at = Date.now();
  await syncStateItem.setValue({ ...(await syncStateItem.getValue()), source: 'bookmark', mode: 'full', status: 'running', runId: 'r', tabId: 7, startedAt: at - 9000, found: 40, added: 40 });
  await bg.callOwn({ type: 'sync/stop' });
  const page = (from: number, asked: number) => bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: range(from, from + 5).map(item), entryCount: 5, at: asked }, 7);
  await page(0, at - 500);
  expect(await syncStateItem.getValue()).toMatchObject({ status: 'stopped', reason: 'userStopped', found: 45, added: 45 });
  expect(await db.syncRuns.get('r')).toMatchObject({ found: 45, added: 45 });
  await page(5, Date.now() + 1000);
  expect(await syncStateItem.getValue()).toMatchObject({ found: 45 });
});

it('likes X had sent before Stop count too, when saving likes is off', async () => {
  const at = Date.now();
  await syncStateItem.setValue({ ...(await syncStateItem.getValue()), source: 'like', mode: 'full', status: 'running', runId: 'r', tabId: 7, startedAt: at - 9000, found: 40, added: 40 });
  await bg.callOwn({ type: 'sync/stop' });
  const page = (from: number, asked: number, tab = 7) => bg.call({ type: 'capture/timeline', source: 'like', op: 'Likes', tweets: range(from, from + 5).map(item), entryCount: 5, at: asked }, tab);
  await page(0, at - 500);
  expect(await syncStateItem.getValue()).toMatchObject({ found: 45, added: 45 });
  // Asked for after Stop, or in another tab: only looked at.
  await page(5, Date.now() + 1000);
  await page(10, at - 500, 8);
  expect(await db.bookmarks.count()).toBe(5);
});

it('refused in the popup, then likes asked for and allowed in the dashboard: the likes are synced', async () => {
  Object.assign(fakeBrowser.tabs, { create: async () => ({ id: 7 }), update: async () => ({ id: 7 }), get: async () => ({ id: 7 }), sendMessage: async () => undefined });
  // The question closed the popup, and the answer was no.
  await wantedSyncItem.setValue({ source: 'bookmark', mode: 'quick', at: Date.now() - 20_000 });
  let wish: unknown = 'not asked';
  (fakeBrowser as unknown as { permissions: Record<string, unknown> }).permissions.request = async () => {
    // Asked before anything else is done: Firefox forgets the click then.
    wish = (await wantedSyncItem.getValue())?.source;
    await new Promise((r) => setTimeout(r, 20));
    await bg.events.allowed!({ origins: ['https://x.com/*'] });
    return true;
  };
  await requestXAccess();
  expect(wish).toBe('bookmark');
  await bg.callOwn({ type: 'sync/start', source: 'like', mode: 'full' });
  expect(await syncStateItem.getValue()).toMatchObject({ status: 'starting', source: 'like' });
});

it('allowed on x.com after the popup asked and was closed by the question: the sync it wanted starts, once', async () => {
  const create = vi.fn(async () => ({ id: 7 }));
  Object.assign(fakeBrowser.tabs, { create, update: async () => ({ id: 7 }), get: async () => ({ id: 7 }) });
  const allow = () => bg.events.allowed!({ origins: ['https://x.com/*'] });
  await allow();
  expect(create).not.toHaveBeenCalled();
  await wantedSyncItem.setValue({ source: 'bookmark', mode: 'full', at: Date.now() });
  await bg.events.allowed!({ origins: ['https://api.openai.com/*'] });
  expect(create).not.toHaveBeenCalled();
  await allow();
  expect(create).toHaveBeenCalledTimes(1);
  expect(await syncStateItem.getValue()).toMatchObject({ status: 'starting', source: 'bookmark' });
  await allow();
  expect(create).toHaveBeenCalledTimes(1);
  // Asked long ago, and allowed now for another reason.
  await syncStateItem.setValue(IDLE_SYNC);
  await wantedSyncItem.setValue({ source: 'bookmark', mode: 'full', at: Date.now() - 10 * 60_000 });
  await allow();
  expect(create).toHaveBeenCalledTimes(1);
});

it('an update of twtdash during a sync is named as the reason', async () => {
  await syncStateItem.setValue({ ...(await syncStateItem.getValue()), status: 'running', runId: 'old', tabId: 7, startedAt: 1, found: 40 });
  await bg.events.installed!({ reason: 'update' });
  expect(await syncStateItem.getValue()).toMatchObject({ status: 'stopped', reason: 'updated' });
});

it('2,400 bookmarks (12,000 are read in bench/x-sim/run-rough.mjs), with pages that are not full and a limit on the way: every one is stored', async () => {
  const posts = range(0, 2400);
  const hidden = (i: number) => i % 97 === 0;
  const r = await full(posts, (x) => Object.assign(x, { hidden, fail: (n: number, a: number) => (n === 80 && a === 0 ? { status: 429, retryAfterMs: 9 * 60_000 } : null) }), { minutes: 240 });
  expect(r.state).toMatchObject({ status: 'done', ended: true, found: posts.filter((i) => !hidden(i)).length });
  expect(await missing(posts.filter((i) => !hidden(i)))).toEqual([]);
  const report = (await db.syncRuns.toArray())[0]!.report;
  expect(report!.includes('posts read: 2,375')).toBe(true);
}, 120_000);

describe('the script in X’s page', () => {
  /** Runs it in a stand-in page; `answer` is what X says to the next request. */
  async function open() {
    vi.resetModules();
    const heard: MainMessage[] = [];
    let answer: () => Response | Promise<Response> = () => Response.json({});
    const w = {
      addEventListener: (_: string, f: (e: unknown) => void) => f({ source: w, data: consentEnvelope(true) }),
      postMessage: (m: unknown) => {
        const read = readMainEnvelope(structuredClone(m));
        if (read) heard.push(read.msg);
      },
      fetch: async () => answer(),
    } as Record<string, unknown>;
    vi.stubGlobal('window', w);
    vi.stubGlobal('document', { cookie: 'twid=u%3D900' });
    vi.stubGlobal('location', { origin: 'https://x.com', href: 'https://x.com/i/bookmarks', pathname: '/i/bookmarks' });
    vi.stubGlobal('XMLHttpRequest', class { open() {} send() {} });
    ((await import('@/entrypoints/x-main.content')).default as unknown as { main(): void }).main();
    const ask = async (a: typeof answer, variables: object, url = 'https://x.com/i/api/graphql/h/Bookmarks') => {
      answer = a;
      await (w.fetch as typeof fetch)(url, { method: 'POST', body: JSON.stringify({ variables }) }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 10));
    };
    return { heard, ask, kinds: () => heard.map((m) => m.kind) };
  }
  const page = (bottom: string) => ({ data: { bookmark_timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries: [
    { entryId: 'tweet-1', content: { itemContent: { tweet_results: { result: { __typename: 'TweetTombstone' } } } } },
    { entryId: 'cursor-bottom', content: { cursorType: 'Bottom', value: bottom } },
  ] }] } } } });

  it('tells of a request at once, and when X no longer wants the answer', async () => {
    const x = await open();
    await x.ask(() => Response.json(page('B1')), {});
    expect(x.kinds()).toEqual(['asked', 'timeline']);
    expect(x.heard[1]).toMatchObject({ gone: 1, unreadable: 0 });
    await x.ask(() => Promise.reject(new DOMException('gone', 'AbortError')), { cursor: 'B1' });
    expect(x.heard.slice(2)).toMatchObject([{ kind: 'asked' }, { kind: 'asked', cancelled: true }]);
  });

  it('knows the cursor of a request also when X gives it another name', async () => {
    const x = await open();
    await x.ask(() => Response.json(page('B1')), {});
    await x.ask(() => Response.json(page('B2')), { after: 'B1' });
    expect(x.heard.filter((m) => m.kind === 'timeline').map((m) => m.kind === 'timeline' && m.cursor)).toEqual(['', 'B1']);
  });

  it('a limit inside an answer with status 200 is a limit', async () => {
    const x = await open();
    await x.ask(() => Response.json({ errors: [{ code: 88 }] }), {});
    expect(x.heard.at(-1)).toMatchObject({ kind: 'failed', status: 429 });
  });

  it('a list at another kind of address is only named, without anybody’s name in it', async () => {
    const x = await open();
    await x.ask(() => Response.json({}), {}, 'https://api.x.com/2/timeline/bookmarks/some_person.json');
    const told = JSON.stringify(x.heard);
    expect(told.includes('path_x_timeline_bookmarks_x_json')).toBe(true);
    expect(told.includes('some_person')).toBe(false);
  });
});

describe('the report', () => {
  const facts = { version: '1.4.0', browser: 'Chrome 142', site: 'classic', place: '/i/bookmarks', source: 'bookmark', mode: 'full', status: 'done', firstPage: 'read', pages: 600, entries: 13_200, read: 12_000, unread: 0, failedPages: 0, requests: [], shape: [] } as const;
  const report = (more: object = {}) => syncReport({ ...facts, ...more } as never);
  it('of a very large library is kept', () => {
    const r = report({ sizes: [...Array<number>(599).fill(20), 17], seconds: 12_345, language: 'ar' });
    expect(readReport(r)).toBe(r);
    expect(r.includes('posts read: 12,000')).toBe(true);
    expect(r.includes('599x20, 17')).toBe(true);
  });
  it('is never longer than what is kept', () => {
    const r = report({ shape: Array.from({ length: 5000 }, (_, i) => `field_${i % 1000}: string`) });
    expect(readReport(r)).toBe(r);
  });
  it('takes no language that is not one', () => {
    expect(report({ language: 'some person' }).includes('person')).toBe(false);
  });
});

it('a notice of X that a post is withheld does not take the place of its words', async () => {
  const [good] = [item(1)];
  await full([1]);
  await bg.call({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', entryCount: 3, tweets: [{ ...good, tweet: { ...good.tweet, text: '@someone’s account has been withheld in India in response to a legal demand.' } }] });
  expect((await db.bookmarks.get(idOf(1)))!.text).toBe(good.tweet.text);
});
