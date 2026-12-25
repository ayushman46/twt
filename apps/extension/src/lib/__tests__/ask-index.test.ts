import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bookmark, Category } from '../types';
import * as crossscript from '../crossscript';

// Count how often a post's text is really read: the expensive part of the index.
vi.mock('../crossscript', async (original) => {
  const real = await original<typeof crossscript>();
  return { ...real, normalizeText: vi.fn(real.normalizeText) };
});

const WORDS = 'agents model prompt latency founders revenue design typography react rust python database growth pricing habits sleep protein market bitcoin physics climate robots career क्रिकेट निवेश किताब'.split(' ');
const post = (i: number, extra: Partial<Bookmark> = {}): Bookmark =>
  ({ id: `p${i}`, text: Array.from({ length: 12 }, (_, k) => WORDS[(i * 7 + k * (i % 5 + 1)) % WORDS.length]).join(' ') + ` token${i}`, author: { id: 'a', name: 'A', handle: `h${i % 40}` }, links: [], media: [], savedAt: i * 1000, category: i % 2 ? 'x' : 'y', tags: [], collections: [], note: '', ...extra }) as unknown as Bookmark;
const cats = (x = 'Alpha', y = 'Beta') => new Map([['x', { name: x }], ['y', { name: y }]] as unknown as Array<[string, Category]>);
const list = (n: number) => Array.from({ length: n }, (_, i) => post(i));
const reads = () => vi.mocked(crossscript.normalizeText).mock.calls.filter(([s]) => /token\d/.test(s)).length;

/** A fresh copy of the module: an index that has seen nothing yet. */
async function fresh() {
  vi.resetModules();
  const ask = await import('../ask');
  vi.mocked(crossscript.normalizeText).mockClear();
  return ask;
}
const QUESTIONS = ['react growth', 'क्रिकेट', 'nivesh', 'alpha pricing', 'token12', 'data', '@h3 sleep', 'rust'];
const answers = (ask: typeof import('../ask'), l: Bookmark[], c: Map<string, Category>) =>
  QUESTIONS.map((q) => ask.rankBookmarks(q, l, { categories: c, now: 1e6 }).map((r) => `${r.b.id}:${r.score.toFixed(6)}`));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the Ask index', () => {
  it('is built in short slices, with the page getting a turn in between', async () => {
    const ask = await fresh();
    // Every look at the clock is 1 ms later, so a slice of 8 ms holds a handful of posts.
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock++);
    let turns = 0;
    let most = 0;
    let before = 0;
    let done = false;
    const page = (async () => {
      while (!done) {
        await new Promise((r) => setImmediate(r));
        turns++;
        most = Math.max(most, reads() - before);
        before = reads();
      }
    })();
    await ask.prepareAskIndex(list(400), cats());
    done = true;
    await page;
    expect(reads()).toBe(400);
    expect(turns).toBeGreaterThan(20);
    expect(most).toBeLessThan(40);
  });

  it('is reused: a second visit reads nothing, and an edit reads one post', async () => {
    const ask = await fresh();
    const l = list(300);
    await ask.prepareAskIndex(l, cats());
    expect(reads()).toBe(300);
    await ask.prepareAskIndex([...l], cats());
    ask.rankBookmarks('react', [...l], { categories: cats() });
    expect(reads()).toBe(300);
    const edited = l.map((b, i) => (i === 7 ? { ...b, note: 'zebra' } : b));
    await ask.prepareAskIndex(edited, cats());
    expect(reads()).toBe(301);
    expect(ask.rankBookmarks('zebra', edited, { categories: cats() }).map((r) => r.b.id)).toEqual(['p7']);
  });

  it('after edits, additions, deletions and a renamed category it answers exactly like a new one', async () => {
    const ask = await fresh();
    await ask.prepareAskIndex(list(200), cats());
    const next = list(260).filter((_, i) => i % 9).map((b, i) => (i % 11 ? b : { ...b, text: 'rust database निवेश replaced', category: 'y' }));
    await ask.prepareAskIndex(next, cats('Alpha', 'Gamma'));
    const updated = answers(ask, next, cats('Alpha', 'Gamma'));
    expect(updated.flat().length).toBeGreaterThan(100);
    expect(updated).toEqual(answers(await fresh(), next, cats('Alpha', 'Gamma')));
  });

  it('warming can be stopped, and the next build carries on from there', async () => {
    const ask = await fresh();
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock++);
    const idle: Array<() => void> = [];
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => idle.push(cb));
    const moment = async () => {
      idle.shift()!();
      await new Promise((r) => setImmediate(r));
    };
    const l = list(300);
    const stop = ask.warmAskIndex(l, cats());
    for (let i = 0; i < 5; i++) await moment();
    const sofar = reads();
    expect(sofar).toBeGreaterThan(10);
    expect(sofar).toBeLessThan(100);
    stop();
    while (idle.length) await moment();
    expect(reads()).toBe(sofar);
    await ask.prepareAskIndex(l, cats());
    expect(reads()).toBe(300);
  });

  it('a question asked during a build, or a library that changes meanwhile, still gets a complete index', async () => {
    const ask = await fresh();
    const l = list(300);
    const newer = [...l, post(900, { text: 'zebra token900' })];
    const first = ask.prepareAskIndex(l, cats());
    await new Promise((r) => setImmediate(r));
    ask.warmAskIndex(newer, cats());
    const now = answers(ask, l, cats());
    await Promise.all([first, ask.prepareAskIndex(newer, cats())]);
    expect(ask.rankBookmarks('zebra', newer, { categories: cats() }).map((r) => r.b.id)).toEqual(['p900']);
    expect(now).toEqual(answers(await fresh(), l, cats()));
  });

  it('an empty library is fine', async () => {
    const ask = await fresh();
    await ask.prepareAskIndex([], undefined);
    expect(ask.rankBookmarks('react', [])).toEqual([]);
  });
});
