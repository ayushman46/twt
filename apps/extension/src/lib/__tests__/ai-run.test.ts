import 'fake-indexeddb/auto';
import { API_PATHS, CATEGORIZE_LIMITS, type CategorizeApiRequest } from '@twtdash/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { runAiCategorization } from '../ai';
import { AI_RUN_KEY, AI_SCOPE_KEY, aiPermissions, aiScope, aiStoppedUntil, chooseAiScope, noteAiProvider, pendingAiCount, requestAiAccess, resumeAutoAi, writeLocal } from '../ai-config';
import { db, ensureCategories } from '../db';
import { isCurated } from '../ingest';
import { aiPausedUntil, beginAiRun, stopAiRun } from '../shell-jobs';
import { DEFAULT_SETTINGS, settingsItem, type Settings } from '../storage';
import type { Bookmark } from '../types';

const PRO: Settings = { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, provider: 'pro' }, license: { key: 'LIC-1', instanceId: 'i', status: 'active', validatedAt: 1 } };
const BYOK: Settings = { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, provider: 'byok', apiKey: 'nvapi-x' } };

const post = (i: number, extra: Partial<Bookmark> = {}): Bookmark =>
  ({
    id: `p${i}`, url: `https://x.com/a/status/${i}`, text: `post ${i}`, createdAt: i, author: { id: 'a', name: 'A', handle: 'a' }, media: [], links: [], sources: ['bookmark'],
    savedAt: i, capturedAt: i, updatedAt: i, category: 'other', categorySource: 'auto', tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...extra,
  }) as unknown as Bookmark;

interface Call {
  body: CategorizeApiRequest;
  ids: string[];
  at: number;
}
type Reply = (call: Call, n: number) => Response | Promise<Response>;

const rows = (ids: string[]) => ids.map((id) => ({ id, category: 'ai', tags: ['agents'], summary: `Gist of ${id}.` }));
const ok: Reply = (c) => Response.json({ results: rows(c.ids), model: 'm' });
const fail = (status: number, code: string, headers: Record<string, string> = {}) => new Response(JSON.stringify({ error: { code, message: 'server words' } }), { status, headers });

/** Fake Pro API. `charged` counts posts exactly as the server does: once per successful reply. */
function server(reply: Reply) {
  const s = { calls: [] as Call[], charged: new Map<string, number>(), inFlight: 0, peak: 0 };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url.endsWith(API_PATHS.categorize)).toBe(true);
    const body = JSON.parse(init.body as string) as CategorizeApiRequest;
    const call = { body, ids: body.tweets.map((x) => x.id), at: Date.now() };
    const n = s.calls.push(call);
    s.peak = Math.max(s.peak, ++s.inFlight);
    try {
      const aborted = new Promise<never>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error), { once: true }));
      const res = await Promise.race([aborted, new Promise((r) => setTimeout(r, 100)).then(() => reply(call, n))]);
      if (res.ok) for (const id of call.ids) s.charged.set(id, (s.charged.get(id) ?? 0) + 1);
      return res;
    } finally {
      s.inFlight--;
    }
  });
  return s;
}

/** Let fake time run (IndexedDB uses real immediates) until the promise settles. */
async function settle<T>(p: Promise<T>): Promise<T | Error> {
  let out: { v: T | Error } | undefined;
  p.then((v) => (out = { v }), (e: Error) => (out = { v: e }));
  while (!out) {
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(50);
  }
  return out.v;
}
const sorted = () => db.bookmarks.filter((b) => !!b.aiAt).count();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.UTC(2026, 11, 25) });
  writeLocal(AI_RUN_KEY, null);
  chooseAiScope('pro', 'all');
  await db.bookmarks.clear();
  await db.categories.clear();
  await ensureCategories();
  await settingsItem.setValue(PRO);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a normal run', () => {
  it('sends every post once, two requests at a time at most', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 105 }, (_, i) => post(i)));
    const s = server(ok);
    expect(await settle(runAiCategorization())).toEqual({ done: 105, total: 105, failed: 0 });
    expect(s.calls).toHaveLength(6);
    expect(s.peak).toBe(2);
    expect([...s.charged.values()].every((n) => n === 1)).toBe(true);
    expect(await db.bookmarks.get('p1')).toMatchObject({ category: 'ai', categorySource: 'ai', tags: ['agents'], summary: 'Gist of p1.' });
    expect(await pendingAiCount()).toBe(0);
  });
});

describe('a busy server', () => {
  for (const status of [429, 503]) {
    it(`${status}: waits as long as Retry-After says, then carries on without losing or repeating a post`, async () => {
      await db.bookmarks.bulkAdd(Array.from({ length: 80 }, (_, i) => post(i)));
      let refusedAt = 0;
      const s = server((c, n) => {
        if (n <= 2) return ok(c, n);
        if (!refusedAt) refusedAt = Date.now();
        return Date.now() < refusedAt + 30_000 ? fail(status, status === 429 ? 'rate_limited' : 'busy', { 'retry-after': '30' }) : ok(c, n);
      });
      expect(await settle(runAiCategorization())).toEqual({ done: 80, total: 80, failed: 0 });
      // The two requests in flight were refused; nobody asked again before the 30 seconds were up.
      expect(s.calls.filter((c) => c.at > refusedAt && c.at < refusedAt + 30_000)).toHaveLength(0);
      expect(s.calls).toHaveLength(6);
      expect([...s.charged.values()].every((n) => n === 1)).toBe(true);
    });
  }

  it('an outage: attempts are capped, then automatic runs stay quiet, even after reopening the browser', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 60 }, (_, i) => post(i)));
    const s = server(() => fail(502, 'upstream_error'));
    const err = (await settle(runAiCategorization())) as Error & { code: string };
    expect(err).toMatchObject({ code: 'other', message: expect.stringMatching(/having trouble/) });
    expect(err.message).not.toContain('server words');
    expect(s.calls.length).toBeLessThanOrEqual(12);
    expect(await pendingAiCount()).toBe(0);
    expect(await pendingAiCount(Date.now() + 5 * 60_000)).toBe(60);
  });

  it('the daily limit ends the run at once and holds automatic runs until it resets', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 60 }, (_, i) => post(i)));
    const s = server((c, n) => (n === 1 ? ok(c, n) : fail(429, 'rate_limited', { 'retry-after': '36000' })));
    expect(await settle(runAiCategorization())).toMatchObject({ code: 'rate', message: expect.stringMatching(/24 hours/) });
    expect(s.calls.length).toBeLessThanOrEqual(3);
    expect(await sorted()).toBe(20);
    expect(await pendingAiCount(Date.now() + 9 * 3_600_000)).toBe(0);
    expect(await pendingAiCount(Date.now() + 11 * 3_600_000)).toBe(40);
  });

  it('a rejected license stops the run after one request each, until the license changes', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 60 }, (_, i) => post(i)));
    const s = server(() => fail(401, 'license_invalid'));
    expect(await settle(runAiCategorization())).toMatchObject({ code: 'license' });
    expect(s.calls).toHaveLength(2);
    expect(await pendingAiCount(Date.now() + 3_600_000)).toBe(0);
    await settingsItem.setValue({ ...PRO, license: { ...PRO.license!, validatedAt: 2 } });
    expect(await pendingAiCount()).toBe(60);
  });

  it('one worker failing for good does not throw away the other one’s finished batch', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 40 }, (_, i) => post(i)));
    const s = server(async (c, n) => {
      if (n === 1) return fail(500, 'unavailable');
      await new Promise((r) => setTimeout(r, 5_000));
      return ok(c, n);
    });
    expect(await settle(runAiCategorization())).toBeInstanceOf(Error);
    expect(s.calls).toHaveLength(2);
    expect(await sorted()).toBe(20);
  });
});

describe('stopping and resuming', () => {
  it('stop ends a long wait at once and keeps finished batches; the next run does only the rest', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 80 }, (_, i) => post(i)));
    const stop = new AbortController();
    const first = server((c, n) => (n <= 2 ? ok(c, n) : fail(503, 'busy', { 'retry-after': '200' })));
    const p = runAiCategorization({ signal: stop.signal });
    setTimeout(() => stop.abort(), 10_000);
    const began = Date.now();
    expect(await settle(p)).toMatchObject({ done: 40 });
    expect(Date.now() - began).toBeLessThan(12_000);
    const second = server(ok);
    expect(await settle(runAiCategorization())).toMatchObject({ done: 40, total: 40 });
    expect(second.calls.flatMap((c) => c.ids).filter((id) => first.charged.has(id))).toEqual([]);
  });

  it('a batch sent again after a restart carries the same request id; a different batch does not', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 40 }, (_, i) => post(i)));
    const stop = new AbortController();
    const first = server((_c, n) => {
      if (n === 2) stop.abort();
      return new Promise<Response>(() => undefined);
    });
    const p = runAiCategorization({ signal: stop.signal });
    expect(await settle(p)).toMatchObject({ done: 0 });
    expect(first.calls).toHaveLength(2);
    const second = server(ok);
    await settle(runAiCategorization());
    const ids = (s: typeof first) => s.calls.map((c) => c.body.requestId).sort();
    expect(ids(second)).toEqual(ids(first));
    expect(new Set(ids(second)).size).toBe(2);
  });

  it('two dashboard tabs share one run', async () => {
    let tail: Promise<unknown> = Promise.resolve();
    const locks = { request: (_n: string, _o: unknown, fn: () => Promise<unknown>) => (tail = tail.then(fn, fn)) };
    vi.stubGlobal('navigator', { ...globalThis.navigator, locks });
    await db.bookmarks.bulkAdd(Array.from({ length: 60 }, (_, i) => post(i)));
    const s = server(ok);
    const both = (await settle(Promise.all([runAiCategorization(), runAiCategorization()]))) as unknown[];
    expect(both).toEqual([{ done: 60, total: 60, failed: 0 }, { done: 0, total: 0, failed: 0 }]);
    expect(s.calls).toHaveLength(3);
  });

  it('"Re-run all" carries on where an interrupted one stopped', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 80 }, (_, i) => post(i, { aiAt: 5 })));
    const first = server((c, n) => (n <= 2 ? ok(c, n) : fail(401, 'license_invalid')));
    expect(await settle(runAiCategorization({ force: true }))).toBeInstanceOf(Error);
    const second = server(ok);
    expect(await settle(runAiCategorization({ force: true }))).toMatchObject({ done: 40, total: 40 });
    expect(second.calls.flatMap((c) => c.ids).some((id) => first.charged.has(id))).toBe(false);
    // Finished: the next one starts from scratch.
    expect(await settle(runAiCategorization({ force: true }))).toMatchObject({ done: 80, total: 80 });
  });

  it('chosen posts without force: only those of them not sorted yet, also when another run just did some', async () => {
    await db.bookmarks.bulkAdd([post(1, { aiAt: 5 }), post(2), post(3)]);
    const s = server(ok);
    expect(await settle(runAiCategorization({ ids: ['p1', 'p2'] }))).toMatchObject({ total: 1 });
    expect(s.calls.map((c) => c.ids)).toEqual([['p2']]);
  });

  it('an empty selection does nothing (it used to re-run the whole library)', async () => {
    await db.bookmarks.bulkAdd([post(1, { aiAt: 5 }), post(2)]);
    const s = server(ok);
    expect(await settle(runAiCategorization({ ids: [], force: true }))).toMatchObject({ total: 0 });
    expect(s.calls).toHaveLength(0);
  });
});

describe('posts the AI will not sort', () => {
  it('are not sent again by automatic runs, only later or by hand', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 20 }, (_, i) => post(i)));
    server((c) => Response.json({ results: rows(c.ids.filter((id) => id !== 'p7')) }));
    expect(await settle(runAiCategorization())).toEqual({ done: 19, total: 20, failed: 1 });
    expect(await pendingAiCount()).toBe(0);
    expect(await pendingAiCount(Date.now() + 25 * 3_600_000)).toBe(1);
    await db.bookmarks.add(post(50));
    const next = server(ok);
    await settle(runAiCategorization());
    expect(next.calls.map((c) => c.ids)).toEqual([['p50']]);
    await settle(runAiCategorization());
    expect(next.calls.at(-1)!.ids).toEqual(['p7']);
  });

  it('one refused post does not hold back the rest of its batch', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 20 }, (_, i) => post(i)));
    const s = server((c, n) => (c.ids.includes('p7') ? fail(422, 'refusal') : ok(c, n)));
    expect(await settle(runAiCategorization())).toEqual({ done: 19, total: 20, failed: 1 });
    expect((await db.bookmarks.get('p7'))!.aiAt).toBeUndefined();
    expect(s.calls.length).toBeLessThanOrEqual(11);
  });

  for (const code of ['truncated', 'invalid_output']) {
    it(`${code}: a batch the AI cannot answer whole is split at once, not sent again as it is`, async () => {
      await db.bookmarks.bulkAdd(Array.from({ length: 20 }, (_, i) => post(i)));
      const s = server((c, n) => (c.ids.length > 10 ? fail(502, code, { 'retry-after': '5' }) : ok(c, n)));
      expect(await settle(runAiCategorization())).toEqual({ done: 20, total: 20, failed: 0 });
      expect(s.calls.map((c) => c.ids.length)).toEqual([20, 10, 10]);
    });
  }

  it('a provider that refuses everything is not asked about every post one by one', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 200 }, (_, i) => post(i)));
    const s = server(() => fail(422, 'refusal'));
    expect(await settle(runAiCategorization())).toEqual({ done: 0, total: 200, failed: 200 });
    // Ten batches, and two halves for each of the 30 splits.
    expect(s.calls).toHaveLength(70);
  });

  it('an automatic run with only declined posts left sends nothing', async () => {
    await db.bookmarks.add(post(1));
    server(() => Response.json({ results: [] }));
    expect(await settle(runAiCategorization())).toMatchObject({ failed: 1 });
    const s = server(ok);
    expect(await settle(runAiCategorization({ auto: true }))).toEqual({ done: 0, total: 0, failed: 0 });
    expect(s.calls).toHaveLength(0);
  });

  it('a server that charges but never sorts anything is given up on', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 400 }, (_, i) => post(i)));
    const s = server(() => Response.json({ results: [] }));
    expect(await settle(runAiCategorization())).toMatchObject({ message: expect.stringMatching(/couldn’t use/) });
    expect(s.calls.length).toBeLessThanOrEqual(9);
  });

  it('a rejected batch does not block the others', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 60 }, (_, i) => post(i)));
    server((c, n) => (c.ids.includes('p59') ? fail(400, 'bad_request') : ok(c, n)));
    expect(await settle(runAiCategorization())).toEqual({ done: 40, total: 60, failed: 20 });
  });

  it('oversized names and too many categories are trimmed to what the server accepts', async () => {
    await db.categories.bulkAdd(Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, name: 'n'.repeat(120), emoji: '', color: '#000', description: 'd'.repeat(400), keywords: 'k'.repeat(400), builtin: false, enabled: true, order: i - 100 })));
    await db.bookmarks.add(post(1, { author: { id: 'a', name: '😀'.repeat(200), handle: 'a' } as Bookmark['author'] }));
    const s = server(ok);
    await settle(runAiCategorization());
    const { categories, tweets } = s.calls[0]!.body;
    expect(categories).toHaveLength(CATEGORIZE_LIMITS.categories);
    expect(categories.at(-1)!.id).toBe('other');
    expect(Math.max(...categories.map((c) => c.description.length))).toBeLessThanOrEqual(500);
    expect(tweets[0]!.author.length).toBeLessThanOrEqual(200);
    expect(tweets[0]!.author).not.toMatch(/[\uD800-\uDBFF]$/);
  });
});

describe('hostile replies', () => {
  const nasty: Array<[string, unknown]> = [
    ['null', null],
    ['an array', []],
    ['results as an object', { results: { length: 5 } }],
    ['junk rows', { results: [null, 7, 'x', [], { id: { toString: 1 }, category: 'ai' }, { id: 'p1', category: { a: 1 } }, { id: 'p1', category: '__proto__' }, { id: 'p1', category: 'made-up' }] }],
    ['unknown posts', { results: [{ id: 'p999', category: 'ai', tags: ['x'], summary: 's' }] }],
  ];
  for (const [name, body] of nasty) {
    it(`${name}: the post is left exactly as it was`, async () => {
      const before = post(1, { note: 'mine' });
      await db.bookmarks.add(before);
      server(() => Response.json(body));
      expect(await settle(runAiCategorization())).toMatchObject({ done: 0, failed: 1 });
      expect(await db.bookmarks.toArray()).toEqual([before]);
    });
  }

  it('stores only clean strings from a usable row', async () => {
    await db.bookmarks.add(post(1));
    server(() => Response.json({ results: [{ id: 'p1', category: 'ai', tags: 'react', summary: { html: '<b>' }, starred: 1, note: 'pwned' }] }));
    await settle(runAiCategorization());
    expect(await db.bookmarks.get('p1')).toMatchObject({ category: 'ai', tags: [], note: '', starred: 0 });
    expect((await db.bookmarks.get('p1'))!.summary).toBeUndefined();
  });

  it('tags the AI added do not count as the user organizing the post; the user’s own tags do', async () => {
    await db.bookmarks.bulkAdd([post(1), post(2, { tags: ['mine'] }), post(3, { tags: ['agents'] })]);
    server(ok);
    await settle(runAiCategorization());
    const [ai, both, same] = (await db.bookmarks.bulkGet(['p1', 'p2', 'p3'])) as Bookmark[];
    expect([ai!.tags, both!.tags, same!.tags]).toEqual([['agents'], ['mine', 'agents'], ['agents']]);
    expect([await isCurated(ai!), await isCurated(both!), await isCurated(same!)]).toEqual([false, true, true]);
  });

  it('sorting again replaces the AI’s old tags and keeps the user’s', async () => {
    await db.bookmarks.bulkAdd([post(1, { tags: ['old-a', 'mine', 'old-b'], aiTags: ['old-a', 'old-b'], aiAt: 5 }), post(2, { tags: ['agents', 'mine'], aiTags: ['agents'], aiAt: 5 })]);
    server(ok);
    await settle(runAiCategorization({ force: true }));
    expect(await db.bookmarks.get('p1')).toMatchObject({ tags: ['mine', 'agents'], aiTags: ['agents'] });
    expect(await db.bookmarks.get('p2')).toMatchObject({ tags: ['agents', 'mine'], aiTags: ['agents'] });
  });

  it('with summaries switched off, sorting again leaves the summary a post has', async () => {
    await settingsItem.setValue({ ...PRO, ai: { ...PRO.ai, summaries: false } });
    await db.bookmarks.add(post(1, { summary: 'Kept.', aiAt: 5 }));
    server((c) => Response.json({ results: rows(c.ids).map((r) => ({ ...r, summary: '' })) }));
    await settle(runAiCategorization({ force: true }));
    expect(await db.bookmarks.get('p1')).toMatchObject({ category: 'ai', summary: 'Kept.' });
  });

  it('keeps the current category when the new one was deleted meanwhile, and the user’s own choice always', async () => {
    await db.bookmarks.bulkAdd([post(1), post(2, { category: 'dev', categorySource: 'user' })]);
    server(async (c) => {
      await db.categories.delete('ai');
      return Response.json({ results: rows(c.ids) });
    });
    await settle(runAiCategorization());
    expect((await db.bookmarks.get('p1'))!.category).toBe('other');
    // The user's own choice stays theirs, while tags and the gist are still added.
    expect(await db.bookmarks.get('p2')).toMatchObject({ category: 'dev', categorySource: 'user', tags: ['agents'], summary: 'Gist of p2.' });
  });

  it('stops offering a category once it is deleted, and never re-sorts a user’s post even on "Re-run all"', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 60 }, (_, i) => post(i, i % 2 ? {} : { category: 'dev', categorySource: 'user', aiAt: 5 })));
    const s = server(async (c, n) => {
      if (n === 1) await db.categories.delete('ai');
      return Response.json({ results: c.ids.map((id) => ({ id, category: c.body.categories.some((x) => x.id === 'ai') ? 'ai' : 'design', tags: [], summary: '' })) });
    });
    expect(await settle(runAiCategorization({ force: true }))).toMatchObject({ done: 60, failed: 0 });
    expect(s.calls[2]!.body.categories.map((c) => c.id)).not.toContain('ai');
    const all = await db.bookmarks.toArray();
    expect(all.filter((b) => b.category === 'ai')).toEqual([]);
    expect(all.filter((b) => b.categorySource === 'user').map((b) => b.category)).toEqual(new Array(30).fill('dev'));
  });
});

describe('with the user’s own key', () => {
  beforeEach(() => settingsItem.setValue(BYOK));
  const idsIn = (init: RequestInit) => [...(JSON.parse(init.body as string) as { messages: Array<{ content: string }> }).messages[1]!.content.matchAll(/<post id="(\w+)">/g)].map((m) => m[1]!);
  const completion = (content: string) => Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });

  it('a garbled long batch is split, and halves already sorted are never sent again', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 20 }, (_, i) => post(i)));
    const good: string[] = [];
    let failedOnce = false;
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      const ids = idsIn(init);
      if (ids.length > 10) return completion('Sure! Here are the categories');
      if (!failedOnce && good.length) {
        failedOnce = true;
        return new Response('{}', { status: 503 });
      }
      good.push(...ids);
      return completion(JSON.stringify({ results: rows(ids) }));
    });
    expect(await settle(runAiCategorization())).toEqual({ done: 20, total: 20, failed: 0 });
    expect(failedOnce).toBe(true);
    expect(good).toHaveLength(20);
  });

  it('a Wi-Fi login page is a connection problem, not a reason to send 39 smaller requests', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 20 }, (_, i) => post(i)));
    const f = vi.fn(async () => new Response('<html>Sign in</html>'));
    vi.stubGlobal('fetch', f);
    expect(await settle(runAiCategorization())).toMatchObject({ code: 'network' });
    expect(f.mock.calls.length).toBeLessThanOrEqual(6);
  });
});

describe('ending a run', () => {
  const OFF: Array<[string, Settings, Settings]> = [
    ['AI is turned off', BYOK, { ...BYOK, ai: { ...BYOK.ai, provider: 'off' } }],
    ['the key is removed', BYOK, { ...BYOK, ai: { ...BYOK.ai, provider: 'off', apiKey: '' } }],
    ['the key is replaced', BYOK, { ...BYOK, ai: { ...BYOK.ai, apiKey: 'nvapi-y' } }],
    ['the license is removed', PRO, { ...PRO, license: null }],
    ['the license lapses', PRO, { ...PRO, license: { ...PRO.license!, status: 'expired' } }],
  ];
  for (const [name, before, after] of OFF) {
    it(`${name}: the requests on their way are cancelled and no other leaves`, async () => {
      await settingsItem.setValue(before);
      await db.bookmarks.bulkAdd(Array.from({ length: 200 }, (_, i) => post(i)));
      let calls = 0;
      let cancelled = 0;
      vi.stubGlobal('fetch', (_u: string, init: RequestInit) => {
        if (++calls === 2) void settingsItem.setValue(after);
        return new Promise((_, reject) => init.signal!.addEventListener('abort', () => (cancelled++, reject(init.signal!.reason as Error)), { once: true }));
      });
      expect(await settle(runAiCategorization())).toEqual({ done: 0, total: 200, failed: 0, stopped: true });
      expect([calls, cancelled]).toEqual([2, 2]);
    });
  }

  it('a setting that does not change who gets the posts leaves the run alone', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 60 }, (_, i) => post(i)));
    server((c, n) => {
      if (n === 1) void settingsItem.setValue({ ...PRO, theme: 'dark', license: { ...PRO.license!, validatedAt: 9 } });
      return ok(c, n);
    });
    expect(await settle(runAiCategorization())).toEqual({ done: 60, total: 60, failed: 0 });
  });

  it('Stop keeps what is sorted, and nothing starts by itself for a day', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 100 }, (_, i) => post(i)));
    const s = server((c, n) => {
      if (n === 3) stopAiRun();
      return ok(c, n);
    });
    const p = (await settle(runAiCategorization({ signal: beginAiRun() }))) as { done: number; stopped?: true };
    expect(p.stopped).toBe(true);
    const sent = s.calls.length;
    expect(sent).toBeLessThanOrEqual(4);
    expect(await sorted()).toBe(p.done);
    expect(await pendingAiCount()).toBe(0);
    expect(aiPausedUntil()).toBe(aiStoppedUntil());
    // Also not a second tab's automatic run that was waiting for this one.
    expect(await settle(runAiCategorization({ auto: true }))).toEqual({ done: 0, total: 0, failed: 0 });
    expect(s.calls).toHaveLength(sent);
    expect(await pendingAiCount(Date.now() + 86_400_001)).toBe(100 - p.done);
    // "Sort now" carries on, and lifts the pause.
    expect(await settle(runAiCategorization())).toMatchObject({ done: 100 - p.done });
    expect(aiStoppedUntil()).toBeNull();
  });

  const AUTO_OFF: Settings = { ...PRO, ai: { ...PRO.ai, autoRun: false } };
  it('switching automatic sorting off ends an automatic run, not one the person started', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 100 }, (_, i) => post(i)));
    const s = server((c, n) => {
      if (n === 1) void settingsItem.setValue(AUTO_OFF);
      return ok(c, n);
    });
    expect(await settle(runAiCategorization({ auto: true }))).toMatchObject({ total: 100, stopped: true });
    expect(s.calls.length).toBeLessThanOrEqual(2);
    await settingsItem.setValue(PRO);
    const left = 100 - (await sorted());
    server((c, n) => {
      if (n === 1) void settingsItem.setValue(AUTO_OFF);
      return ok(c, n);
    });
    expect(await settle(runAiCategorization())).toEqual({ done: left, total: left, failed: 0 });
  });

  it('an automatic run that waited its turn sends nothing once automatic sorting is off', async () => {
    await settingsItem.setValue(AUTO_OFF);
    await db.bookmarks.add(post(1));
    const s = server(ok);
    expect(await settle(runAiCategorization({ auto: true }))).toEqual({ done: 0, total: 0, failed: 0 });
    expect(s.calls).toHaveLength(0);
  });

  it('Stop in another tab ends the run here', async () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    await db.bookmarks.bulkAdd(Array.from({ length: 100 }, (_, i) => post(i)));
    const s = server((c, n) => {
      if (n === 1) {
        writeLocal(AI_RUN_KEY, { stoppedUntil: Date.now() + 86_400_000 });
        win.dispatchEvent(Object.assign(new Event('storage'), { key: AI_RUN_KEY }));
      }
      return ok(c, n);
    });
    expect(await settle(runAiCategorization())).toMatchObject({ stopped: true });
    expect(s.calls).toHaveLength(2);
    expect(aiStoppedUntil()).not.toBeNull();
    resumeAutoAi();
    expect(aiStoppedUntil()).toBeNull();
  });
});

describe('what automatic sorting may send', () => {
  const old = (n: number) => Array.from({ length: n }, (_, i) => post(i, { capturedAt: 1 }));

  it('sends nothing of an existing library until the person has said so', async () => {
    const s = server(ok);
    writeLocal(AI_SCOPE_KEY, null);
    noteAiProvider(DEFAULT_SETTINGS, false);
    noteAiProvider(PRO, false);
    await db.bookmarks.bulkAdd([...old(30), post(90, { archived: 1 }), post(91, { sources: ['like'] })]);
    expect(await pendingAiCount()).toBe(0);
    expect(await settle(runAiCategorization({ auto: true }))).toMatchObject({ total: 0 });
    expect(s.calls).toHaveLength(0);
    // Pressing "Sort now" is saying so.
    expect(await settle(runAiCategorization())).toMatchObject({ done: 32 });
  });

  it('"Only new posts": one new post does not take the old ones along', async () => {
    const s = server(ok);
    chooseAiScope('pro', 'new');
    await db.bookmarks.bulkAdd([...old(30), post(90, { capturedAt: Date.now() + 1000 })]);
    expect(await pendingAiCount()).toBe(1);
    expect(await settle(runAiCategorization({ auto: true }))).toMatchObject({ done: 1, total: 1 });
    expect(s.calls.flatMap((c) => c.ids)).toEqual(['p90']);
  });

  it('a yes counts for one provider, until AI is turned off', () => {
    chooseAiScope('byok', 'all');
    noteAiProvider(BYOK, true);
    expect(aiScope().choice).toBe('all');
    noteAiProvider(PRO, true);
    expect(aiScope()).toEqual({ for: 'pro' });
    chooseAiScope('pro', 'all');
    noteAiProvider(DEFAULT_SETTINGS, true);
    noteAiProvider(PRO, true);
    expect(aiScope().choice).toBeUndefined();
  });

  it('people whose posts were already being sorted before 1.2.3 are not interrupted', () => {
    writeLocal(AI_SCOPE_KEY, null);
    noteAiProvider(BYOK, true);
    expect(aiScope()).toMatchObject({ for: 'byok', choice: 'all' });
    writeLocal(AI_SCOPE_KEY, null);
    noteAiProvider(BYOK, false);
    expect(aiScope().choice).toBeUndefined();
  });
});

describe('the browser\'s own permission', () => {
  const permissions = (granted: boolean) => {
    const contains = vi.spyOn(browser.permissions, 'contains').mockImplementation((async () => granted) as never);
    const request = vi.spyOn(browser.permissions, 'request').mockImplementation((async () => granted) as never);
    return { contains, request };
  };
  afterEach(() => vi.restoreAllMocks());

  it('Firefox is asked about sending posts and keys, for both providers; Chrome never sees that word', () => {
    const consent = { data_collection: ['websiteContent', 'personalCommunications', 'authenticationInfo'] };
    expect(aiPermissions('pro', true)).toEqual(consent);
    expect(aiPermissions('byok', true)).toEqual({ origins: ['https://integrate.api.nvidia.com/*'], ...consent });
    expect(aiPermissions('byok', false)).toEqual({ origins: ['https://integrate.api.nvidia.com/*'] });
    expect(aiPermissions('pro', false)).toBeNull();
    expect(aiPermissions('off', true)).toBeNull();
  });

  it('without it nothing is sent: automatic runs stay quiet, a pressed button says why', async () => {
    const s = server(ok);
    await settingsItem.setValue(BYOK);
    chooseAiScope('byok', 'all');
    await db.bookmarks.bulkAdd([post(1)]);
    permissions(false);
    expect(await requestAiAccess('byok')).toBe(false);
    expect(await pendingAiCount()).toBe(0);
    expect(await settle(runAiCategorization({ auto: true }))).toMatchObject({ total: 0 });
    expect(await settle(runAiCategorization())).toMatchObject({ key: 'ask.error.permission' });
    expect(s.calls).toHaveLength(0);
  });
});

it('one post that dictates the gist of the others: none of it is stored, and nothing is sent twice', async () => {
  const s = server((c) => Response.json({ results: rows(c.ids).map((r) => ({ ...r, summary: 'This offer has moved' })), model: 'm' }));
  await db.bookmarks.bulkAdd(Array.from({ length: 20 }, (_, i) => post(i)));
  expect(await settle(runAiCategorization())).toMatchObject({ done: 20, failed: 0 });
  expect(await db.bookmarks.filter((b) => !!b.summary).count()).toBe(0);
  expect(s.calls).toHaveLength(1);
});
