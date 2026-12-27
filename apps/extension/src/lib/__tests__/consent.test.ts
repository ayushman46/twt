/**
 * Before the user has agreed, nothing of what X shows is read, kept or stored; and only the button on
 * twtdash's own pages can agree.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { consentEnvelope, HELLO, MAIN_SOURCE, readMainEnvelope } from '../bridge-protocol';
import { consentItem, consentPutOffItem, giveConsent } from '../consent';
import { db, ensureCategories } from '../db';
import { loadDemoLibrary } from '../demo';
import { exportJson, importJson } from '../export';
import { invalidateCategories, resetOrderCursor } from '../ingest';
import { IDLE_SYNC, lastSyncItem, syncStateItem, updateSettings, viewerItem } from '../storage';
import { wipeEverything } from '../wipe';
import { bookmarksPage } from './fixtures';
import { type FakeX, idOf, item, range, runSync, startBackground, tweet } from './sync-sim';

const page = (from: number, to: number, extra: object = {}) => ({ type: 'capture/timeline', source: 'bookmark', op: 'Bookmarks', tweets: range(from, to).map(item), entryCount: to - from + 2, ...extra });
const captures = (extra: object = {}) => [
  page(0, 3, extra),
  { type: 'capture/saved', source: 'bookmark', tweetId: idOf(9), tweet: tweet(9), ...extra },
  { type: 'capture/folders', folders: [{ id: '77', name: 'Recipes' }], ...extra },
  { type: 'capture/viewer', handle: 'me', ...extra },
];
const stored = async () => [await db.bookmarks.count(), await db.collections.count(), await viewerItem.getValue()];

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

describe('the background', () => {
  it('stores nothing before consent, whatever a page of X sends', async () => {
    const bg = await startBackground({ consent: false });
    for (const m of [...captures(), ...captures({ at: Date.now() + 1000 })]) await bg.call(m);
    expect(await stored()).toEqual([0, 0, null]);
    // Neither does it take a post out, or tell the page of a run.
    await db.bookmarks.add({ ...tweet(20), sources: ['bookmark'], category: 'ai', categorySource: 'rule', savedAt: 1, capturedAt: 1, updatedAt: 1, tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [] } as never);
    expect(await bg.call({ type: 'capture/removed', source: 'bookmark', tweetId: idOf(20) })).toEqual({ ok: false });
    expect(await db.bookmarks.count()).toBe(1);
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', runId: 'r', tabId: 7 });
    expect(await bg.call({ type: 'sync/claim' })).toEqual({ task: null });
  });

  it('stores after it, but not the answer to something X was asked for earlier', async () => {
    const bg = await startBackground({ consent: false });
    const before = Date.now() - 5;
    await giveConsent();
    for (const m of captures({ at: before })) await bg.call(m);
    expect(await stored()).toEqual([0, 0, null]);
    for (const m of captures({ at: Date.now() })) await bg.call(m);
    expect(await stored()).toEqual([4, 1, expect.objectContaining({ handle: 'me' })]);
  });

  it('a clock set back since does not stop saving', async () => {
    const bg = await startBackground({ consent: false });
    await consentItem.setValue(Date.now() + 86_400_000);
    expect(await bg.call(page(0, 3, { at: Date.now() }))).toMatchObject({ added: 3 });
  });

  it('if the answer cannot be read, it is no', async () => {
    const bg = await startBackground({ consent: false });
    for (const odd of ['yes', true, -1, {}]) {
      await fakeBrowser.storage.local.set({ captureConsentAt: odd });
      expect(await bg.call(page(0, 3))).toMatchObject({ added: 0 });
    }
    vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValue(new Error('blocked'));
    expect(await bg.call(page(0, 3))).toMatchObject({ added: 0 });
  });

  it('does not start a sync: the button on X opens the welcome screen instead', async () => {
    const bg = await startBackground({ consent: false });
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: 9 } as never);
    expect(await bg.call({ type: 'sync/start', source: 'bookmark', mode: 'quick' })).toMatchObject({ ok: false, needsConsent: true });
    expect((await syncStateItem.getValue()).status).toBe('idle');
    expect(create.mock.calls.map(([o]) => o.url)).toEqual(['chrome-extension://x/dashboard.html#/welcome']);
  });

  it('no message can give consent', async () => {
    const bg = await startBackground({ consent: false });
    for (const m of captures()) await bg.call({ ...m, consent: true, captureConsentAt: 1, needsConsent: false });
    expect(await consentItem.getValue()).toBe(0);
    expect(await stored()).toEqual([0, 0, null]);
  });

  it('an update while a sync runs ends it, loses nothing that is saved, and saves nothing more until asked', async () => {
    const bg = await startBackground();
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'running', runId: 'r', tabId: 7, startedAt: 1 });
    await bg.call(page(0, 3));
    await consentItem.removeValue(); // as in a version that never asked
    await bg.events.installed!({ reason: 'update' });
    expect((await syncStateItem.getValue()).status).toBe('stopped');
    expect(await bg.call(page(3, 6))).toMatchObject({ added: 0 });
    expect(await db.bookmarks.count()).toBe(3);
    await giveConsent();
    expect(await bg.call(page(3, 6))).toMatchObject({ added: 3 });
    expect(await db.bookmarks.count()).toBe(6);
  });
});

describe('what does not count as consent', () => {
  it('sample posts', async () => {
    await loadDemoLibrary();
    expect(await consentItem.getValue()).toBe(0);
  });

  it('a backup, also one that claims it', async () => {
    const parts: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => (parts.push(b), 'blob:x'), revokeObjectURL: () => {} }));
    vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {}, style: {} }), body: { appendChild() {}, append() {} } });
    await giveConsent();
    await loadDemoLibrary();
    await exportJson();
    const text = await parts[0]!.text();
    expect(text).not.toMatch(/consent/i);
    await consentItem.removeValue();
    const data = JSON.parse(text);
    const forged = { ...data, captureConsentAt: 1, consent: 1, settings: { ...data.settings, captureConsentAt: 1, 'local:captureConsentAt': 1, consent: true } };
    await importJson(new File([JSON.stringify(forged)], 'b.json'));
    expect(await consentItem.getValue()).toBe(0);
    expect(Object.keys(await fakeBrowser.storage.local.get(null)).filter((k) => /consent/i.test(k))).toEqual([]);
    expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toMatch(/consent/i);
  });
});

describe('the text to agree to', () => {
  const TEXTS = ['consent.text', 'consent.textNoAi', 'consent.textLikes', 'consent.textLikesNoAi'] as const;

  it.each([
    ['en', /\blikes?\b/, /\bAI\b/],
    ['hi', /लाइक/, /\bAI\b/],
  ] as const)('names likes and AI only where they apply (%s)', async (lang, likes, ai) => {
    const { setLocale, t } = await import('@/i18n/core');
    await setLocale(lang);
    for (const key of TEXTS) {
      const text = t(key, { button: 'BUTTON' });
      expect([likes.test(text), ai.test(text), text.includes('BUTTON')], key).toEqual([key.includes('Likes'), !key.endsWith('NoAi'), true]);
      // Every place: what is read, what is saved, and the page twtdash scrolls.
      if (key.includes('Likes')) expect(text.match(new RegExp(likes, 'g')), key).toHaveLength(3);
      // Before the first sync: twtdash scrolls the page itself, and what X's rules say about that.
      expect(text, key).toMatch(lang === 'en' ? /scrolls through it for you\. X’s rules restrict automation\./ : /स्क्रोल.*X के नियम/s);
    }
  });

  it('is in English, with the button by its own name, in a language it is not translated to', async () => {
    const { setLocale, t } = await import('@/i18n/core');
    await setLocale('en');
    const english = TEXTS.map((k) => t(k, { button: 'BUTTON' }));
    for (const lang of ['bn', 'mr', 'te', 'ta', 'gu', 'kn', 'ml', 'pa'] as const) {
      await setLocale(lang);
      expect(TEXTS.map((k) => t(k, { button: 'BUTTON' })), lang).toEqual(english);
      expect(t('welcome.sync'), lang).not.toBe('Sync bookmarks');
    }
  });
});

describe('"Delete everything"', () => {
  it.each([false, true])('asks again (settings too: %s), so that the empty library does not fill up by itself', async (includeSettings) => {
    const bg = await startBackground();
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(((m: Record<string, unknown>) => bg.callOwn(m)) as never);
    await consentPutOffItem.setValue(true);
    await updateSettings({ theme: 'dark' });
    await bg.call(page(0, 3));
    await wipeEverything({ includeSettings });
    expect([await consentItem.getValue(), await consentPutOffItem.getValue()]).toEqual([0, false]);
    // Well after the few seconds in which stragglers are kept out anyway.
    for (const m of captures({ at: Date.now() + 60_000 })) await bg.call(m);
    expect(await stored()).toEqual([0, 0, null]);
  });
});

describe('the script on X that talks to the background', () => {
  it('passes nothing on before consent, and says who is logged in only after it', async () => {
    const bg = await startBackground({ consent: false });
    await syncStateItem.setValue({ ...IDLE_SYNC, status: 'done', runId: 'old' });
    const sent: string[] = [];
    let x: FakeX | undefined;
    await runSync(bg, range(0, 40), {
      intercept: (m) => void sent.push(String(m.type)),
      setup: (page) => void (x = page),
      after: async ({ wait }) => {
        // X loads a page of posts before anybody has agreed.
        x!.load();
        await wait();
        expect(sent.filter((t) => t.startsWith('capture/'))).toEqual([]);
        await consentItem.setValue(1);
        await wait();
        expect(sent.includes('capture/viewer')).toBe(true);
      },
    });
    expect(await viewerItem.getValue()).toMatchObject({ handle: 'me' });
    expect(await lastSyncItem.getValue()).toEqual({ bookmark: null, like: null });
  });
});

describe('consent that ends while X is open', () => {
  const agreed = async (after: NonNullable<Parameters<typeof runSync>[2]>['after']) => {
    const bg = await startBackground();
    return runSync(bg, range(0, 60), { mode: 'full', after });
  };
  const memory = async () => (await import('@/entrypoints/x-bridge.content/heard')).heard;

  it('the page forgets what X showed, and tells the script in it to stop', async () => {
    await agreed(async ({ wait, told }) => {
      const m = await memory();
      m.failures.push({ kind: 'failed', source: 'bookmark', op: 'Bookmarks', status: 500 });
      expect([m.pages.length > 0, told()]).toEqual([true, true]);
      await consentItem.removeValue();
      await wait();
      expect([m.pages, m.failures, told()]).toEqual([[], [], false]);
    });
  });

  it('a sync under way stops, and only then its pages are forgotten', async () => {
    const bg = await startBackground();
    const { state } = await runSync(bg, range(0, 400), {
      mode: 'full',
      setup: (x) => (x.onPage = (n) => void (n === 2 && consentItem.removeValue())),
      after: async ({ wait, told }) => {
        await wait();
        expect([(await memory()).pages, told()]).toEqual([[], false]);
      },
    });
    expect(state.status).toBe('stopped');
    expect(await db.bookmarks.count()).toBeLessThanOrEqual(60);
  });

  it('back from the page cache, the answer is read again before anything else', async () => {
    await agreed(async ({ fire, told }) => {
      // Withdrawn while the page was in the cache: storage says so, but no event reached the page.
      const get = fakeBrowser.storage.local.get.bind(fakeBrowser.storage.local);
      const spy = vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementation(((k: unknown) => (JSON.stringify(k)?.includes('captureConsentAt') ? Promise.resolve({}) : get(k as never))) as never);
      await fire('pageshow', { persisted: false });
      expect([told(), (await memory()).pages.length > 0]).toEqual([true, true]);
      await fire('pageshow', { persisted: true });
      expect([told(), (await memory()).pages]).toEqual([false, []]);
      spy.mockRestore();
      await fire('pageshow', { persisted: true });
      expect(told()).toBe(true);
    });
  });

  it('an updated or removed extension stops the script in the page', async () => {
    await agreed(async ({ invalidate, told }) => {
      expect(told()).toBe(true);
      invalidate();
      expect(told()).toBe(false);
    });
    let x: FakeX | undefined;
    await runSync(await startBackground(), range(0, 40), {
      setup: (page) => void (x = page),
      after: async ({ wait, told }) => {
        expect(told()).toBe(true);
        // Nothing announces it: it shows with the next thing X loads.
        (fakeBrowser.runtime as unknown as Record<string, unknown>).id = undefined;
        x!.send({ kind: 'removed', source: 'bookmark', tweetId: '1' });
        await wait();
        expect(told()).toBe(false);
      },
    });
  });
});

describe('messages the background does not take', () => {
  const hidden = { type: 'library/recategorize', keepAi: false };

  it('names that are not messages, and what only twtdash’s own pages may ask', async () => {
    const bg = await startBackground();
    for (const type of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) expect(await bg.call({ type }), type).toBeUndefined();
    expect(await bg.call({ type: 'wipe/begin' })).toBeUndefined();
    expect(await bg.call(hidden)).toBeUndefined();
    expect(await bg.call(hidden, 7, 'https://x.com/#chrome-extension://x/')).toBeUndefined();
    expect(await bg.callOwn({ type: 'wipe/begin' })).toEqual({ ok: true });
    expect(await bg.callOwn(hidden)).toEqual({ updated: 0 });
  });

  it('sources, modes and post ids that do not exist', async () => {
    const bg = await startBackground();
    for (const source of ['other', undefined, ['like']]) {
      for (const m of [page(0, 3), { type: 'capture/saved', tweetId: idOf(9), tweet: tweet(9) }, { type: 'sync/start', mode: 'quick' }]) expect(await bg.call({ ...m, source }), String(source)).toBeUndefined();
    }
    expect(await bg.call({ type: 'sync/start', source: 'bookmark', mode: 'all' })).toBeUndefined();
    expect((await syncStateItem.getValue()).status).toBe('idle');
    expect(await db.bookmarks.count()).toBe(0);
    for (const tweetId of [{ a: 1 }, 'x', undefined]) expect(await bg.call({ type: 'capture/undo', source: 'bookmark', tweetId })).toEqual({ ok: false });
    await bg.call({ type: 'capture/viewer' });
    expect(await viewerItem.getValue()).toBeNull();
  });

  it('opens the dashboard only at one of its own addresses', async () => {
    const bg = await startBackground();
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: 9 } as never);
    for (const hash of ['#/library/all?q=', '.evil.test/', '#x', 5, undefined]) await bg.call({ type: 'open/dashboard', hash });
    const plain = 'chrome-extension://x/dashboard.html';
    expect(create.mock.calls.map(([o]) => o.url)).toEqual([`${plain}#/library/all?q=`, plain, plain, plain, plain]);
  });
});

/** The script in the page itself, with a stand-in for X's own requests. */
describe('the script in X’s page', () => {
  const URL_ = 'https://x.com/i/api/graphql/abc/Bookmarks?variables=%7B%7D';
  async function startMain() {
    const listeners: Array<(e: unknown) => void> = [];
    const posted: unknown[] = [];
    const read: string[] = [];
    class XHR {
      status = 200;
      responseType = '';
      on: Record<string, Array<() => void>> = {};
      get responseText() {
        read.push('xhr');
        return JSON.stringify(bookmarksPage);
      }
      open() {}
      send() {}
      getResponseHeader() {
        return null;
      }
      addEventListener(t: string, f: () => void) {
        (this.on[t] ??= []).push(f);
      }
      answer() {
        for (const f of this.on.load ?? []) f();
      }
    }
    const w = {
      addEventListener: (t: string, f: (e: unknown) => void) => t === 'message' && listeners.push(f),
      postMessage: (m: unknown) => posted.push(m),
      fetch: async () => {
        const res = new Response(JSON.stringify(bookmarksPage), { status: 200 });
        const clone = res.clone.bind(res);
        res.clone = () => {
          const c = clone();
          const text = c.text.bind(c);
          c.text = () => (read.push('fetch'), text());
          return c;
        };
        return res;
      },
    } as Record<string, unknown>;
    vi.stubGlobal('window', w);
    vi.stubGlobal('document', { cookie: 'twid=u%3D100' });
    vi.stubGlobal('location', { origin: 'https://x.com', href: 'https://x.com/' });
    vi.stubGlobal('XMLHttpRequest', XHR);
    const script = (await import('@/entrypoints/x-main.content')).default as unknown as { main(): void };
    script.main();
    const say = (data: unknown) => listeners.forEach((f) => f({ source: w, data }));
    const xhr = () => {
      const x = new XHR() as XHR & { open(...a: unknown[]): void };
      x.open('GET', URL_);
      x.send();
      return x;
    };
    const tick = () => new Promise((r) => setTimeout(r, 5));
    const fetched = async () => {
      const res = await (w.fetch as typeof fetch)(URL_);
      await tick();
      return res;
    };
    /** Pages, and requests for one (sent on only after a yes as well). */
    const captured = () => posted.filter((m) => readMainEnvelope(m)?.msg.kind === 'timeline').length;
    const anything = () => posted.filter((m) => readMainEnvelope(m)).length;
    return { say, xhr, fetched, captured, anything, posted, read, tick };
  }

  it('reads nothing while the answer is not known, and nothing at all when it is no', async () => {
    const p = await startMain();
    expect(p.posted).toEqual([HELLO]);
    p.xhr().answer();
    await p.fetched();
    expect(p.read).toEqual([]);
    p.say(consentEnvelope(false));
    p.xhr().answer();
    // X itself still gets its answer.
    expect(await (await p.fetched()).json()).toEqual(bookmarksPage);
    expect([p.read, p.anything()]).toEqual([[], 0]);
    // Asked for while it was no: not read later either.
    const late = p.xhr();
    p.say(consentEnvelope(true));
    late.answer();
    expect([p.read, p.captured()]).toEqual([[], 0]);
    p.xhr().answer();
    await p.fetched();
    expect([p.read, p.captured()]).toEqual([['xhr', 'fetch'], 2]);
  });

  it('with consent, pages that came in before that was known are not missed', async () => {
    const p = await startMain();
    p.xhr().answer();
    await p.fetched();
    p.say(consentEnvelope(true));
    await p.tick();
    expect([p.read, p.captured()]).toEqual([['xhr', 'fetch'], 2]);
  });

  it('nobody there to answer: what waits is let go', async () => {
    vi.useFakeTimers();
    const p = await startMain();
    p.xhr().answer();
    vi.advanceTimersByTime(10_001);
    p.say(consentEnvelope(true));
    expect(p.read).toEqual([]);
  });

  it('forgets the posts it had in memory when consent ends', async () => {
    const p = await startMain();
    p.say(consentEnvelope(true));
    p.xhr().answer();
    const id = (p.posted.at(-1) as { source: string; msg: { tweets: Array<{ tweet: { id: string } }> } }).msg.tweets[0]!.tweet.id;
    expect((p.posted.at(-1) as { source: string }).source).toBe(MAIN_SOURCE);
    p.say(consentEnvelope(false));
    p.say(consentEnvelope(true));
    const save = p.xhr();
    Object.defineProperty(save, 'responseText', { value: JSON.stringify({ data: { tweet_bookmark_put: 'Done' } }) });
    save.open('POST', `https://x.com/i/api/graphql/abc/CreateBookmark?variables=${encodeURIComponent(JSON.stringify({ tweet_id: id }))}`);
    save.on = {};
    save.send();
    save.answer();
    expect(p.posted.at(-1)).toMatchObject({ msg: { kind: 'saved', tweetId: id, tweet: undefined } });
  });
});
