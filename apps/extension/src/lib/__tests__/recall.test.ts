import 'fake-indexeddb/auto';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { setArchived } from '../actions';
import { db, defaultCategories } from '../db';
import {
  DAY_MS,
  EMPTY_STATS,
  AGAIN_DELAY_MS,
  NEVER,
  NEW_SHARE,
  STREAK_MIN_REVIEWS,
  addDays,
  bringBack,
  buildQueue,
  completeSession,
  computeStreak,
  dayKey,
  dayStart,
  diffDays,
  doneWithPosts,
  dropPlan,
  ensureTodaySession,
  extendSession,
  firstDay,
  fmtCountdown,
  fmtInterval,
  getRecallSummary,
  filterKey,
  goodInterval,
  intervalParts,
  isPlayable,
  markDayComplete,
  markRestDay,
  nextDayStart,
  normalizePrefs,
  offAtFirst,
  pendingIds,
  postpone,
  ratingHint,
  recallPriority,
  recallReasons,
  recallSessionItem,
  recallStatsItem,
  recordReviews,
  resetRecall,
  review,
  schedule,
  skipCard,
  undoBringBack,
  undoPostpone,
  undoReview,
  updateRecallPrefs,
  type QueueInput,
  type RecallStats,
} from '../recall';
import type { Bookmark, RecallCard } from '../types';

const IST = 'Asia/Kolkata';
const UTC = 'UTC';
/** 2026-10-24 10:00 IST (04:30Z). */
const NOW = Date.parse('2026-10-24T04:30:00Z');
const CATS = ['ai', 'design', 'dev', 'startups', 'health'];

function mk(i: number, over: Partial<Bookmark> = {}): Bookmark {
  const id = `p${String(i).padStart(5, '0')}`;
  const savedAt = NOW - (30 + (i % 300)) * DAY_MS;
  return {
    id,
    url: `https://x.com/u/status/${id}`,
    text: `Post number ${i} with enough words to look like a real saved post about something useful.`,
    lang: 'en',
    createdAt: savedAt - DAY_MS,
    author: { id: String(i % 40), name: `Author ${i % 40}`, handle: `author${i % 40}`, avatar: '', verified: false },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: i % 500, retweets: i % 50, replies: 0, quotes: 0, views: 0, bookmarks: i % 30 },
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    savedAt,
    capturedAt: savedAt,
    updatedAt: savedAt,
    category: CATS[i % CATS.length]!,
    categorySource: 'rule',
    tags: [],
    collections: [],
    starred: 0,
    archived: 0,
    read: 1,
    note: '',
    facets: [],
    ...over,
  };
}

const library = (n: number, f?: (i: number) => Partial<Bookmark>) => Array.from({ length: n }, (_, i) => mk(i, f?.(i)));

function input(bookmarks: Bookmark[], over: Partial<QueueInput> = {}): QueueInput {
  return { bookmarks, dueCards: [], knownIds: new Set(), limit: 10, day: '2026-10-24', now: NOW, ...over };
}

function card(id: string, over: Partial<RecallCard> = {}): RecallCard {
  return { id, due: NOW - DAY_MS, interval: 3, ease: 2.2, reps: 2, lapses: 0, state: 'learning', reviews: 2, ...over };
}

describe('local-day maths', () => {
  it('puts the same instant on different days in IST and UTC', () => {
    const lateUtc = Date.parse('2026-10-24T20:00:00Z'); // 01:30 on the 25th in India
    expect(dayKey(lateUtc, UTC)).toBe('2026-10-24');
    expect(dayKey(lateUtc, IST)).toBe('2026-10-25');
    expect(dayKey(Date.parse('2026-10-24T18:29:59Z'), IST)).toBe('2026-10-24');
    expect(dayKey(Date.parse('2026-10-24T18:30:00Z'), IST)).toBe('2026-10-25');
  });

  it('finds local midnight', () => {
    expect(new Date(dayStart('2026-10-25', IST)).toISOString()).toBe('2026-10-24T18:30:00.000Z');
    expect(new Date(dayStart('2026-10-25', UTC)).toISOString()).toBe('2026-10-25T00:00:00.000Z');
    expect(new Date(nextDayStart(NOW, IST)).toISOString()).toBe('2026-10-24T18:30:00.000Z');
    // DST zone: New York falls back on 2026-11-01.
    expect(new Date(dayStart('2026-11-01', 'America/New_York')).toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(new Date(dayStart('2026-11-02', 'America/New_York')).toISOString()).toBe('2026-11-02T05:00:00.000Z');
  });

  it('does calendar arithmetic across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(diffDays('2026-10-24', '2026-11-03')).toBe(10);
  });

  it('formats countdowns and intervals', () => {
    expect(fmtCountdown((6 * 60 + 12) * 60_000 + 30_000)).toBe('6h 12m');
    expect(fmtCountdown(5 * 60_000)).toBe('5m');
    expect(fmtCountdown(10_000)).toBe('under a minute');
    expect(fmtInterval(1)).toBe('tomorrow');
    expect(fmtInterval(3)).toBe('in 3 days');
    expect(fmtInterval(16)).toBe('in 2 weeks');
    expect(fmtInterval(77)).toBe('in 3 months');
  });
});

describe('schedule', () => {
  it('climbs about 3 → 7 → 14 → 31 → 68 → 150 days on repeated "Good", a little differently for each post', () => {
    const steps: Set<number>[] = Array.from({ length: 6 }, () => new Set());
    for (const b of library(300)) {
      let c: RecallCard | undefined;
      let t = NOW;
      for (let i = 0; i < 6; i++) {
        const before = c?.interval ?? 0;
        // The button says exactly what will happen.
        const hint = ratingHint(b.id, c, 'good', t, IST);
        c = schedule(c, b.id, 'good', t, IST);
        expect(hint).toEqual(intervalParts(c.interval));
        expect(diffDays(dayKey(t, IST), dayKey(c.due, IST))).toBe(c.interval);
        expect(c.interval).toBeGreaterThan(before);
        if (i > 2) expect(Math.abs(c.interval - before * 2.2)).toBeLessThanOrEqual(before * 0.22 + 1);
        // Whatever its own days are, a post is learned at the same step as every other.
        expect(c.state).toBe(i ? 'review' : 'learning');
        steps[i]!.add(c.interval);
        t = c.due + 10 * 3_600_000;
      }
      expect(c!.reviews).toBe(6);
    }
    const sorted = steps.map((s) => [...s].sort((a, b) => a - b));
    expect(sorted.slice(0, 3)).toEqual([[3, 4], [6, 7, 8], [12, 13, 14, 15, 16]]);
    // Later steps have more days to spread over.
    expect(sorted.slice(3).every((s, i) => s.length > sorted[i + 2]!.length)).toBe(true);
  });

  it('schedules at local midnight, N days later', () => {
    const c = schedule(undefined, 'a', 'good', NOW, IST);
    expect([3, 4]).toContain(c.interval);
    expect(c.due).toBe(dayStart(addDays('2026-10-24', c.interval), IST));
    expect(c.state).toBe('learning');
    expect(c.firstReviewedAt).toBe(NOW);
    const c2 = schedule(c, 'a', 'good', c.due + 3_600_000, IST);
    expect(dayKey(c2.due, IST)).toBe(addDays(dayKey(c.due, IST), c2.interval));
    expect(c2.state).toBe('review');
  });

  it('"Again" brings a card back later today, then tomorrow, and counts a lapse only once it was learned', () => {
    const fresh = schedule(undefined, 'a', 'again', NOW, IST);
    expect(fresh).toMatchObject({ state: 'learning', interval: 0, lapses: 0, reps: 0, ease: 2.2 });
    expect(fresh.due).toBe(NOW + AGAIN_DELAY_MS);
    // A second "Again" on the same day means tomorrow.
    const twice = schedule(fresh, 'a', 'again', NOW + 5 * 60_000, IST);
    expect(twice).toMatchObject({ interval: 1, lapses: 0 });
    expect(twice.due).toBe(dayStart('2026-10-25', IST));
    // So does "Again" on the only card left: showing it straight back teaches nothing.
    expect(schedule(undefined, 'a', 'again', NOW, IST, { alone: true }).due).toBe(dayStart('2026-10-25', IST));
    // The next day it can come back the same day again.
    expect(schedule(twice, 'a', 'again', NOW + DAY_MS, IST).due).toBe(NOW + DAY_MS + AGAIN_DELAY_MS);

    const learned = card('a', { state: 'review', interval: 14, reps: 3, ease: 2.2 });
    const lapsed = schedule(learned, 'a', 'again', NOW, IST);
    expect(lapsed).toMatchObject({ state: 'learning', interval: 0, lapses: 1, reps: 0, ease: 2 });
    // The ladder restarts after a lapse.
    expect([3, 4]).toContain(schedule(lapsed, 'a', 'good', NOW + DAY_MS, IST).interval);
  });

  it('tells each button exactly what it will do', () => {
    expect(ratingHint('a', undefined, 'again', NOW, IST)).toEqual({ unit: 'later', count: 0 });
    expect(ratingHint('a', undefined, 'again', NOW, IST, true)).toEqual({ unit: 'tomorrow', count: 1 });
    expect(ratingHint('a', schedule(undefined, 'a', 'again', NOW, IST), 'again', NOW + 60_000, IST)).toEqual({ unit: 'tomorrow', count: 1 });
    expect(ratingHint('a', undefined, 'good', NOW, IST)).toEqual({ unit: 'days', count: schedule(undefined, 'a', 'good', NOW, IST).interval });
    expect(ratingHint('a', card('a', { reps: 1, interval: 3 }), 'good', NOW, IST)).toEqual({ unit: 'days', count: goodInterval('a', card('a', { reps: 1, interval: 3 })) });
    expect(ratingHint('a', card('a', { reps: 4, interval: 31 }), 'good', NOW, IST).unit).toBe('months');
    expect(ratingHint('a', undefined, 'mastered', NOW, IST)).toEqual({ unit: 'never', count: 0 });
    expect(ratingHint('a', undefined, 'notUseful', NOW, IST)).toEqual({ unit: 'archive', count: 0 });
  });

  it('never lets ease fall below the floor or intervals exceed a year', () => {
    let c = card('a', { state: 'review', ease: 1.35, interval: 30, reps: 6 });
    c = schedule(c, 'a', 'again', NOW, IST);
    expect(c.ease).toBe(1.3);
    const long = schedule(card('a', { state: 'review', interval: 300, reps: 9, ease: 2.5 }), 'a', 'good', NOW, IST);
    expect(long.interval).toBe(365);
  });

  it('retires mastered and not-useful cards for good', () => {
    expect(schedule(undefined, 'a', 'mastered', NOW)).toMatchObject({ state: 'done', due: NEVER, lastRating: 'mastered' });
    expect(schedule(card('a'), 'a', 'notUseful', NOW)).toMatchObject({ state: 'done', due: NEVER, lastRating: 'notUseful' });
  });
});

describe('buildQueue', () => {
  const lib = library(500);

  it('begins with the most overdue review and spreads the reviews among new picks', () => {
    const due = [card(lib[3]!.id, { due: NOW - 2 * DAY_MS }), card(lib[9]!.id, { due: NOW - 5 * DAY_MS }), card(lib[12]!.id, { due: NOW + DAY_MS })];
    const q = buildQueue(input(lib, { dueCards: due, knownIds: new Set(due.map((c) => c.id)) }));
    expect(q).toHaveLength(10);
    expect(q[0]).toBe(lib[9]!.id);
    expect(q.indexOf(lib[3]!.id)).toBeGreaterThan(1);
    expect(q).not.toContain(lib[12]!.id); // not due yet
  });

  it('keeps places for new posts however many reviews are due, and mixes the two', () => {
    const due = lib.slice(0, 40).map((b, i) => card(b.id, { due: NOW - i * 1000 }));
    const known = new Set(due.map((c) => c.id));
    for (const [limit, fresh] of [[5, 2], [10, 4], [20, 8], [30, 12]] as const) {
      const q = buildQueue(input(lib, { dueCards: due, knownIds: known, limit }));
      expect(q).toHaveLength(limit);
      expect(q.filter((id) => !known.has(id))).toHaveLength(fresh);
      expect(fresh).toBe(Math.ceil(limit * NEW_SHARE));
      expect(q.filter((id) => known.has(id))).toEqual(due.slice(-(limit - fresh)).reverse().map((c) => c.id));
      const kinds = q.map((id) => (known.has(id) ? 'd' : 'n')).join('');
      expect(kinds).toMatch(/^d/);
      expect(kinds).not.toMatch(/ddd|nn/);
    }
  });

  it('gives a place one kind cannot fill to the other', () => {
    const small = library(12);
    const due = small.slice(0, 10).map((b) => card(b.id));
    const q = buildQueue(input(small, { dueCards: due, knownIds: new Set(due.map((c) => c.id)) }));
    expect(q).toHaveLength(10);
    expect(q.filter((id) => id === small[10]!.id || id === small[11]!.id)).toHaveLength(2);
    expect(buildQueue(input(small.slice(0, 10), { dueCards: due, knownIds: new Set(due.map((c) => c.id)) }))).toHaveLength(10);
    expect(buildQueue(input(small, { dueCards: due.slice(0, 1), knownIds: new Set([due[0]!.id]) }))).toHaveLength(10);
  });

  it('measures lateness against the interval: 3 days late after 3 days comes before 5 days late after 60', () => {
    const due = [card(lib[1]!.id, { interval: 60, due: NOW - 5 * DAY_MS }), card(lib[2]!.id, { interval: 3, due: NOW - 3 * DAY_MS })];
    const q = buildQueue(input(lib, { dueCards: due, knownIds: new Set(due.map((c) => c.id)) }));
    expect(q[0]).toBe(lib[2]!.id);
  });

  it('60 days, 500 posts, 10 a day: something new every day, and reviews never come in a heap', () => {
    const cards = new Map<string, RecallCard>();
    const falling: number[] = [];
    for (let d = 0; d < 60; d++) {
      const now = NOW + d * DAY_MS;
      const day = dayKey(now, IST);
      const all = [...cards.values()];
      falling.push(all.filter((c) => dayKey(c.due, IST) === day).length);
      const q = buildQueue(input(lib, { dueCards: all.filter((c) => c.due <= now), knownIds: new Set(cards.keys()), day, now }));
      expect(q).toHaveLength(10);
      const fresh = q.filter((id) => !cards.has(id)).length;
      expect(fresh).toBeGreaterThanOrEqual(4);
      for (const id of q) cards.set(id, schedule(cards.get(id), id, 'good', now, IST));
    }
    // The first days only have new posts in them.
    const settled = falling.slice(10);
    const average = settled.reduce((a, b) => a + b, 0) / settled.length;
    expect(Math.max(...settled)).toBeLessThanOrEqual(average * 2);
  });

  it('is deterministic for a day, whatever the input order', () => {
    const a = buildQueue(input(lib));
    const b = buildQueue(input([...lib].reverse()));
    expect(a).toEqual(b);
    const tomorrow = buildQueue(input(lib, { day: '2026-10-25' }));
    expect(tomorrow).not.toEqual(a);
  });

  it('never repeats a post and skips archived, partial, retired and known posts', () => {
    const mixed = library(60, (i) => ({ archived: i % 4 === 0 ? 1 : 0, partial: i % 5 === 0 ? true : undefined }));
    const known = new Set(mixed.slice(1, 10).map((b) => b.id));
    const due = [card(mixed[0]!.id), card(mixed[1]!.id, { state: 'done', due: 0 })];
    const q = buildQueue(input(mixed, { dueCards: due, knownIds: known, limit: 30 }));
    expect(new Set(q).size).toBe(q.length);
    for (const id of q) {
      const b = mixed.find((x) => x.id === id)!;
      expect(b.archived).toBe(0);
      expect(b.partial).toBeFalsy();
      expect(known.has(id)).toBe(false);
    }
  });

  it('spreads new picks across categories (round-robin)', () => {
    const q = buildQueue(input(lib, { limit: 10 }));
    const cats = q.map((id) => lib.find((b) => b.id === id)!.category);
    expect(new Set(cats.slice(0, 5)).size).toBe(5);
    expect(new Set(cats.slice(5, 10)).size).toBe(5);
  });

  it('gives a large category more places, by the square root of what is unseen, but never more than a third', () => {
    // 4000 / 100 / 25 / 25 unseen: 63 / 10 / 5 / 5.
    const sizes = { dev: 4000, ai: 100, design: 25, health: 25 };
    const big = Object.entries(sizes).flatMap(([category, n], c) => Array.from({ length: n }, (_, i) => mk(c * 10_000 + i, { category })));
    const of = (q: string[]) => q.map((id) => big.find((b) => b.id === id)!.category);
    const count = (cats: string[], c: string) => cats.filter((x) => x === c).length;
    const cats = of(buildQueue(input(big, { limit: 10 })));
    expect(count(cats, 'dev')).toBe(4);
    expect(new Set(cats).size).toBe(4);
    expect(count(cats, 'ai')).toBeGreaterThanOrEqual(count(cats, 'design'));
    // Only one category: no limit on it.
    expect(buildQueue(input(big.slice(0, 50), { limit: 10 }))).toHaveLength(10);
  });

  it('leaves jokes, sports and old job adverts out of new picks, unless starred, noted or asked for', () => {
    const jokes = library(200, (i) => ({ category: (['humor', 'sports', 'dev', 'career'] as const)[i % 4]!, savedAt: NOW - 90 * DAY_MS, text: i % 8 === 3 ? 'We are hiring a designer in Pune. Apply by Friday.' : `Post number ${i} with enough words to be worth it.` }));
    const byId = new Map(jokes.map((b) => [b.id, b]));
    const picked = (over: Partial<QueueInput> = {}, list = jokes) => buildQueue(input(list, { limit: 30, ...over })).map((id) => byId.get(id)!);
    expect(picked().every((b) => b.category === 'dev' || (b.category === 'career' && !/hiring/.test(b.text)))).toBe(true);
    expect(picked().some((b) => b.category === 'career')).toBe(true);
    expect(new Set(picked({ everything: true }).map((b) => b.category)).size).toBe(4);
    expect(picked({ categories: ['humor'] }).every((b) => b.category === 'humor')).toBe(true);

    const joke = jokes[0]!;
    expect(offAtFirst(joke, NOW)).toBe(true);
    expect(offAtFirst({ ...joke, starred: 1 }, NOW)).toBe(false);
    expect(offAtFirst({ ...joke, note: 'tell this at the party' }, NOW)).toBe(false);
    const advert = { ...jokes[3]!, savedAt: NOW - 61 * DAY_MS };
    expect(offAtFirst(advert, NOW)).toBe(true);
    expect(offAtFirst({ ...advert, savedAt: NOW - 59 * DAY_MS }, NOW)).toBe(false);
    expect(offAtFirst({ ...advert, text: 'What a hiring manager looks for in the first ten seconds.' }, NOW)).toBe(false);
  });

  it('a library of nothing but memes still gets its cards, and a few other posts come first', () => {
    const memes = library(40, () => ({ category: 'humor' }));
    expect(buildQueue(input(memes))).toHaveLength(10);
    const few = memes.map((b, i) => (i < 3 ? { ...b, category: 'dev' } : b));
    const q = buildQueue(input(few));
    expect(q).toHaveLength(10);
    expect(q.slice(0, 3).sort()).toEqual(few.slice(0, 3).map((b) => b.id));
    // A joke you once answered is in the schedule like any other post.
    const due = card(memes[9]!.id);
    expect(buildQueue(input([...memes, ...library(60).slice(40)], { dueCards: [due], knownIds: new Set([due.id]) }))).toContain(due.id);
  });

  it('keeps choices made before, and knows "everything" from "nothing picked"', () => {
    expect(normalizePrefs({ categories: ['ai'], everything: true })).toEqual({ cardsPerDay: 10, categories: ['ai'], everything: false, hideFirst: true });
    expect(normalizePrefs({ cardsPerDay: 20, categories: [] })).toEqual({ cardsPerDay: 20, categories: [], everything: false, hideFirst: true });
    expect(filterKey(normalizePrefs({ everything: true }))).toBe('*');
    expect(filterKey(normalizePrefs({}))).toBe('');
    expect(filterKey(normalizePrefs({ categories: ['b', 'a'] }))).toBe('a,b');
  });

  it('prefers starred, never-opened, substantial posts', () => {
    const boosted = library(400, (i) =>
      i % 37 === 0 ? { starred: 1, read: 0, facets: ['thread'], metrics: { likes: 40_000, retweets: 2000, replies: 0, quotes: 0, views: 0, bookmarks: 9000 } } : {},
    );
    const special = new Set(boosted.filter((b) => b.starred).map((b) => b.id));
    // 11 boosted posts spread over all 5 categories: every round-robin slot should go to one.
    const q = buildQueue(input(boosted, { limit: 10 }));
    expect(q.every((id) => special.has(id))).toBe(true);
  });

  it('treats an old bookmark that came in marked as read like one never opened', () => {
    const old = mk(1, { read: 1, imported: 1 });
    expect(recallReasons(old, undefined, NOW)).toContain('unopened');
    expect(recallReasons({ ...old, imported: undefined }, undefined, NOW)).not.toContain('unopened');
    expect(recallPriority(old, NOW)).toBe(recallPriority({ ...old, read: 0, imported: undefined }, NOW));
  });

  it('answering an old import counts as opening it', async () => {
    const old = mk(900, { read: 1, imported: 1 });
    await db.bookmarks.put(old);
    await review(old.id, 'good', { now: NOW, tz: IST });
    const b = await db.bookmarks.get(old.id);
    expect([b?.read, b?.imported]).toEqual([1, undefined]);
  });

  it('honors the category filter and excluded ids', () => {
    const q = buildQueue(input(lib, { categories: ['design'], limit: 8 }));
    expect(q.every((id) => lib.find((b) => b.id === id)!.category === 'design')).toBe(true);
    const excluded = buildQueue(input(lib, { exclude: new Set(q), categories: ['design'], limit: 8 }));
    expect(excluded.some((id) => q.includes(id))).toBe(false);
  });

  // Timing test: opt in with PERF_TESTS=1 (load-sensitive under parallel test workers).
  it.skipIf(!process.env.PERF_TESTS)('stays fast on a 50k library', () => {
    const big = library(50_000, (i) => ({ read: i % 3 ? 1 : 0, starred: i % 97 === 0 ? 1 : 0, facets: i % 11 === 0 ? ['thread'] : [] }));
    const due = big.slice(0, 8).map((b, i) => card(b.id, { due: NOW - i * 60_000 })); // most of the 30 slots come from the full scan
    const known = new Set(big.slice(0, 2000).map((b) => b.id));
    const byId = new Map(big.map((b) => [b.id, b]));
    buildQueue(input(big, { byId, dueCards: due, knownIds: known, limit: 30 })); // warm-up (JIT)
    const median = (fn: (i: number) => void) => {
      const runs: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        fn(i);
        runs.push(performance.now() - t0);
      }
      return runs.sort((a, b) => a - b)[2]!;
    };
    // Floor: one bare pass over the same objects (absorbs a slow or busy machine).
    let sink = 0;
    const floor = median(() => {
      for (const b of big) if (!b.archived && !known.has(b.id)) sink += b.savedAt + b.text.length;
    });
    const took = median((i) => {
      const q = buildQueue(input(big, { byId, dueCards: due, knownIds: known, limit: 30, day: `2026-10-${10 + i}` }));
      expect(q).toHaveLength(30);
    });
    console.info(`[recall] buildQueue over 50k: median ${took.toFixed(1)}ms (bare loop ${floor.toFixed(1)}ms)`, sink > 0);
    expect(took).toBeLessThan(Math.max(50, floor * 3));
  });
});

describe('streaks', () => {
  const days = (start: string, n: number) => Array.from({ length: n }, (_, i) => addDays(start, i));

  it('counts consecutive active days and keeps yesterday’s streak alive until today ends', () => {
    const stats: RecallStats = { ...EMPTY_STATS, activeDays: days('2026-10-20', 4) }; // 20..23
    expect(computeStreak(stats, '2026-10-23')).toMatchObject({ current: 4, todayCounts: true, atRisk: false });
    expect(computeStreak(stats, '2026-10-24')).toMatchObject({ current: 4, todayCounts: false, atRisk: true });
    expect(computeStreak(stats, '2026-10-25')).toMatchObject({ current: 0, atRisk: false });
  });

  it('needs a finished session or enough reviews for a day to count', () => {
    let s = EMPTY_STATS;
    for (let i = 0; i < STREAK_MIN_REVIEWS - 1; i++) s = recordReviews(s, '2026-10-24');
    expect(computeStreak(s, '2026-10-24').todayCounts).toBe(false);
    s = recordReviews(s, '2026-10-24');
    expect(computeStreak(s, '2026-10-24')).toMatchObject({ current: 1, todayCounts: true });
    expect(s.totalReviews).toBe(STREAK_MIN_REVIEWS);

    const short = markDayComplete(recordReviews(EMPTY_STATS, '2026-10-24'), '2026-10-24');
    expect(computeStreak(short, '2026-10-24').current).toBe(1);
  });

  it('knows the first day of use, so that days before it are not called missed', () => {
    expect(firstDay(EMPTY_STATS)).toBeUndefined();
    // Two answers are no streak day, but it did begin then.
    const s = recordReviews(recordReviews(EMPTY_STATS, '2026-10-22', 2), '2026-10-24', 5);
    expect(s.activeDays).toEqual(['2026-10-24']);
    expect(firstDay(s)).toBe('2026-10-22');
    // Resting is not using: a day with nothing to review before the first answer does not count.
    expect(firstDay(markRestDay(s, '2026-10-20'))).toBe('2026-10-22');
  });

  it('bridges caught-up rest days without extending the streak', () => {
    let s: RecallStats = { ...EMPTY_STATS, activeDays: ['2026-10-20', '2026-10-21'] };
    s = markRestDay(s, '2026-10-22');
    s = markDayComplete(s, '2026-10-23');
    expect(computeStreak(s, '2026-10-23').current).toBe(3);
    expect(computeStreak(markRestDay(s, '2026-10-24'), '2026-10-24')).toMatchObject({ current: 3, atRisk: false });
  });

  it('tracks the longest streak after a break', () => {
    let s = EMPTY_STATS;
    for (const d of days('2026-09-01', 6)) s = markDayComplete(s, d);
    for (const d of days('2026-10-20', 2)) s = markDayComplete(s, d);
    expect(computeStreak(s, '2026-10-21')).toMatchObject({ current: 2, longest: 6 });
    expect(s.longest).toBe(6);
  });

  it('uses the user’s local day: an IST evening session and a UTC one can land on different days', () => {
    // Sessions at 23:00 IST on the 23rd and 00:30 IST on the 25th.
    const first = Date.parse('2026-10-23T17:30:00Z');
    const second = Date.parse('2026-10-24T19:00:00Z');
    const ist = [first, second].reduce((s, t) => markDayComplete(s, dayKey(t, IST)), EMPTY_STATS);
    const utc = [first, second].reduce((s, t) => markDayComplete(s, dayKey(t, UTC)), EMPTY_STATS);
    expect(ist.activeDays).toEqual(['2026-10-23', '2026-10-25']);
    expect(utc.activeDays).toEqual(['2026-10-23', '2026-10-24']);
    expect(computeStreak(ist, dayKey(second, IST)).current).toBe(1); // missed the 24th in India
    expect(computeStreak(utc, dayKey(second, UTC)).current).toBe(2);
  });
});

describe('sessions (IndexedDB + storage)', () => {
  const lib = library(200);
  const source = { bookmarks: lib, byId: new Map(lib.map((b) => [b.id, b])) };

  beforeEach(async () => {
    fakeBrowser.reset();
    await db.recall.clear();
    await db.bookmarks.clear();
    await db.bookmarks.bulkPut(lib.map((b) => ({ ...b })));
  });

  it('a filter on a deleted category no longer counts, and comes back with the category', async () => {
    const mine = { ...defaultCategories()[0]!, id: 'cat_x', builtin: false };
    await db.categories.bulkPut([...defaultCategories(), mine]);
    try {
      await updateRecallPrefs({ categories: ['cat_x'] });
      expect((await ensureTodaySession(source, { now: NOW, tz: IST })).filter).toBe('cat_x');
      await db.categories.delete('cat_x');
      expect((await getRecallSummary(NOW)).dueToday).toBe(10);
      const s = await ensureTodaySession(source, { now: NOW, tz: IST });
      expect(s.ids).toHaveLength(10);
      expect(s.filter).toBe('');
      expect((await extendSession(source, 5, { now: NOW, tz: IST }))!.ids).toHaveLength(15);
      await db.categories.put(mine);
      expect((await ensureTodaySession(source, { now: NOW, tz: IST })).filter).toBe('cat_x');

      // One of two deleted: the other still filters.
      await updateRecallPrefs({ categories: ['cat_x', 'dev'] });
      await db.categories.delete('cat_x');
      const dev = await ensureTodaySession(source, { now: NOW, tz: IST });
      expect(dev.filter).toBe('dev');
      expect(dev.ids.length).toBeGreaterThan(0);
      expect(dev.ids.every((id) => source.byId.get(id)!.category === 'dev')).toBe(true);
    } finally {
      await db.categories.clear();
    }
  });

  it('plans once per day and reloads the same queue', async () => {
    const s1 = await ensureTodaySession(source, { now: NOW, tz: IST });
    expect(s1.ids).toHaveLength(10);
    expect(s1.day).toBe('2026-10-24');
    const s2 = await ensureTodaySession(source, { now: NOW + 3 * 3_600_000, tz: IST });
    expect(s2.ids).toEqual(s1.ids);
    expect(await recallSessionItem.getValue()).toEqual(s1);
  });

  it('runs a full session: ratings persist, reviewed cards never come back, the day counts', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const ratings = ['good', 'again', 'mastered', 'good', 'good', 'good', 'again', 'good', 'good', 'good'] as const;
    let last;
    for (const [i, id] of s.ids.entries()) last = await review(id, ratings[i]!, { now: NOW + i * 60_000, tz: IST });
    // The two "Again" cards went to the back of today's session instead of ending it.
    expect(last!.completed).toBe(false);
    expect(pendingIds(last!.session)).toEqual([s.ids[1], s.ids[6]]);
    expect((await review(s.ids[1]!, 'good', { now: NOW + 11 * 60_000, tz: IST })).requeued).toBe(false);
    // "Again" on the very last card: nothing else is waiting, so it comes back tomorrow and the session ends.
    last = await review(s.ids[6]!, 'again', { now: NOW + 12 * 60_000, tz: IST });
    expect(last.requeued).toBe(false);
    expect(dayKey(last.card.due, IST)).toBe('2026-10-25');
    expect(last!.completed).toBe(true);
    expect(pendingIds(last!.session)).toEqual([]);
    expect(await db.recall.count()).toBe(10);
    expect((await db.recall.get(s.ids[2]!))!.state).toBe('done');
    // Reviewed posts are marked read.
    expect((await db.bookmarks.bulkGet(s.ids)).every((b) => b!.read === 1)).toBe(true);

    const stats = await recallStatsItem.getValue();
    expect(computeStreak(stats, '2026-10-24')).toMatchObject({ current: 1, todayCounts: true });
    expect(stats.totalReviews).toBe(12);

    // Reloading today: nothing new sneaks in.
    const again = await ensureTodaySession(source, { now: NOW + 5 * 3_600_000, tz: IST });
    expect(pendingIds(again)).toEqual([]);
    expect(await getRecallSummary(NOW + 5 * 3_600_000)).toMatchObject({ dueToday: 0, doneToday: true, streak: 1 });

    // Tomorrow (IST): only the card that got "Again" twice is due ("Good" now waits 3 days), then fresh picks.
    const tomorrow = Date.parse('2026-10-25T03:00:00Z');
    const t = await ensureTodaySession(source, { now: tomorrow, tz: IST });
    expect(t.day).toBe('2026-10-25');
    expect(t.ids).toHaveLength(10);
    expect(t.ids[0]).toBe(s.ids[6]);
    expect(t.ids.slice(1).some((id) => s.ids.includes(id))).toBe(false);
  });

  it('archives "Not useful" posts and undo restores everything', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const id = s.ids[0]!;
    await db.bookmarks.update(id, { read: 0 });
    const r = await review(id, 'notUseful', { now: NOW, tz: IST });
    expect((await db.bookmarks.get(id))!.archived).toBe(1);
    expect((await db.recall.get(id))!.state).toBe('done');
    expect((await recallStatsItem.getValue()).totalReviews).toBe(1);

    await undoReview(r);
    expect((await db.bookmarks.get(id))!.archived).toBe(0);
    expect(await db.recall.get(id)).toBeUndefined();
    expect((await recallSessionItem.getValue())!.reviewed).toEqual([]);
    expect((await recallStatsItem.getValue()).totalReviews).toBe(0);

    const g = await review(id, 'good', { now: NOW, tz: IST });
    expect((await db.bookmarks.get(id))!.read).toBe(1);
    await undoReview(g);
    expect((await db.bookmarks.get(id))!.read).toBe(0);
  });

  it('a post taken out of the archive by hand is new to Recall again, a mastered one stays retired', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const [out, known, twice] = s.ids as [string, string, string];
    await review(out, 'notUseful', { now: NOW, tz: IST });
    await review(known, 'mastered', { now: NOW + 1000, tz: IST });
    await setArchived([out, known], true);
    await setArchived([out, known], false);
    expect(await db.recall.get(out)).toBeUndefined();
    expect(await db.recall.get(known)).toMatchObject({ state: 'done', lastRating: 'mastered' });
    expect(isPlayable(await db.bookmarks.get(out), await db.recall.get(out))).toBe(true);

    // Undo in Recall still gives back the schedule the post had.
    const before = await review(twice, 'good', { now: NOW + 2000, tz: IST });
    const r = await review(twice, 'notUseful', { now: NOW + 3000, tz: IST });
    await undoReview(r);
    expect(await db.recall.get(twice)).toEqual(before.card);
  });

  it('brings a post marked "Done with it" back from tomorrow, once, and can take that back', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const [id, other] = s.ids as [string, string];
    await review(id, 'mastered', { now: NOW, tz: IST });
    await review(other, 'good', { now: NOW, tz: IST });
    expect(await bringBack(other, { now: NOW, tz: IST })).toBeUndefined(); // it never left
    expect((await doneWithPosts()).map((b) => b.id)).toEqual([id]);
    const before = (await bringBack(id, { now: NOW, tz: IST }))!;
    expect(before.state).toBe('done');
    expect(await doneWithPosts()).toEqual([]);
    expect(await db.recall.get(id)).toMatchObject({ state: 'learning', reps: 0, interval: 1, reviews: 1, due: dayStart('2026-10-25', IST) });
    expect(await bringBack(id, { now: NOW, tz: IST })).toBeUndefined();
    expect(await undoBringBack(before)).toBe(true);
    expect(await db.recall.get(id)).toEqual(before);
    // In the archive it is not on the list, nor in its number.
    await setArchived([id], true);
    expect(await doneWithPosts()).toEqual([]);
    await setArchived([id], false);
    expect((await doneWithPosts()).length).toBe(1);
    // Answered again since: that answer stands.
    await bringBack(id, { now: NOW, tz: IST });
    await review(id, 'good', { now: NOW + DAY_MS, tz: IST });
    expect(await undoBringBack(before)).toBe(false);
    expect((await db.recall.get(id))!.state).toBe('learning');
  });

  it('undoing an older review keeps the ones given after it', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const [a, b, c] = s.ids as [string, string, string];
    const first = await review(a, 'notUseful', { now: NOW, tz: IST });
    await review(b, 'good', { now: NOW + 1000, tz: IST });
    await review(c, 'good', { now: NOW + 2000, tz: IST });

    const res = await undoReview(first);
    expect(res.session!.reviewed).toEqual([b, c]);
    expect(pendingIds(res.session)[0]).toBe(a);
    expect(new Set(res.session!.ids)).toEqual(new Set(s.ids));
    expect(res.stats).toMatchObject({ totalReviews: 2, daily: { '2026-10-24': 2 } });
    expect(await db.recall.get(a)).toBeUndefined();
    expect((await db.recall.get(b))!.reps).toBe(1);
    expect((await db.bookmarks.get(a))!.archived).toBe(0);
    expect(await recallSessionItem.getValue()).toEqual(res.session);

    // A second tap on the same Undo does nothing.
    const twice = await undoReview(first);
    expect(twice.stats.totalReviews).toBe(2);
    expect(twice.session!.reviewed).toEqual([b, c]);
  });

  it('undo gives back a streak day only when it is no longer earned', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const first = await review(s.ids[0]!, 'notUseful', { now: NOW, tz: IST });
    let last = first;
    for (let i = 1; i <= STREAK_MIN_REVIEWS; i++) last = await review(s.ids[i]!, 'good', { now: NOW + i * 1000, tz: IST });
    expect(last.stats).toMatchObject({ activeDays: ['2026-10-24'], longest: 1 });
    // Five are left: the day still counts.
    expect((await undoReview(first)).stats).toMatchObject({ activeDays: ['2026-10-24'], longest: 1 });
    // Four are left: it does not.
    expect((await undoReview(last)).stats).toMatchObject({ activeDays: [], longest: 0, totalReviews: STREAK_MIN_REVIEWS - 1 });

    // An older, longer record is not touched.
    await recallStatsItem.setValue({ ...EMPTY_STATS, longest: 30 });
    const again = await review(s.ids[7]!, 'good', { now: NOW + 60_000, tz: IST });
    expect((await undoReview(again)).stats.longest).toBe(30);
    await recallStatsItem.setValue({ ...EMPTY_STATS, longest: 30, activeDays: ['2026-10-24'], daily: { '2026-10-24': 5 } });
    const sixth = await review(s.ids[7]!, 'good', { now: NOW + 61_000, tz: IST });
    await recallStatsItem.setValue({ ...sixth.stats, daily: { '2026-10-24': 5 } });
    expect((await undoReview(sixth)).stats).toMatchObject({ longest: 30, activeDays: [] });
  });

  it('an answer while the clock is behind keeps the days that are ahead of it', async () => {
    const history = { ...EMPTY_STATS, totalReviews: 40, longest: 6, activeDays: ['2026-10-23', '2026-11-20', '2026-11-21'], restDays: ['2026-11-22'], daily: { '2026-10-23': 5, '2026-11-20': 7, '2026-11-21': 8 } };
    await recallStatsItem.setValue(history);
    await updateRecallPrefs({ cardsPerDay: 5 });
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const r = await review(s.ids[0]!, 'good', { now: NOW, tz: IST });
    // Not shown: for this clock they have not come yet.
    expect(r.stats.activeDays).toEqual(['2026-10-23']);
    expect(await recallStatsItem.getValue()).toMatchObject({ totalReviews: 41, activeDays: history.activeDays, restDays: history.restDays, daily: { ...history.daily, '2026-10-24': 1 } });
    await undoReview(r);
    expect(await recallStatsItem.getValue()).toMatchObject({ totalReviews: 40, activeDays: history.activeDays, daily: history.daily });
  });

  it('undo reopens a session that a later review had finished', async () => {
    await updateRecallPrefs({ cardsPerDay: 5 });
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const first = await review(s.ids[0]!, 'notUseful', { now: NOW, tz: IST });
    let last = first;
    for (let i = 1; i < 5; i++) last = await review(s.ids[i]!, 'good', { now: NOW + i * 1000, tz: IST });
    expect(last.completed).toBe(true);
    const res = await undoReview(first);
    expect(res.session!.completedAt).toBeUndefined();
    expect(pendingIds(res.session)).toEqual([s.ids[0]]);
    expect(res.stats.activeDays).toEqual([]);
  });

  it('undo after midnight leaves the new day’s session alone', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const r = await review(s.ids[0]!, 'notUseful', { now: NOW, tz: IST });
    const t = await ensureTodaySession(source, { now: NOW + DAY_MS, tz: IST });
    const res = await undoReview(r);
    expect(res.session).toEqual(t);
    expect(res.stats).toMatchObject({ totalReviews: 0, daily: {} });
  });

  it('estimates the session from the filtered posts, before it is planned', async () => {
    const at = Date.now();
    const card = (id: string, due: number): RecallCard => ({ id, due, interval: 3, ease: 2.2, reps: 1, lapses: 0, state: 'learning', reviews: 1, lastReviewedAt: at - 3 * DAY_MS, lastRating: 'good' });
    const agree = async (expected: number) => {
      expect((await getRecallSummary(at)).dueToday).toBe(expected);
      const all = await db.bookmarks.toArray();
      expect(pendingIds(await ensureTodaySession({ bookmarks: all }, { now: at }))).toHaveLength(expected);
      await recallSessionItem.removeValue();
    };
    const dev = lib.filter((b) => b.category === 'dev').map((b) => b.id);
    expect(dev.length).toBeGreaterThanOrEqual(20);

    // Many reviewed posts in another category must not hide the waiting ones.
    await db.recall.bulkPut(dev.map((id) => card(id, at + 5 * DAY_MS)));
    await updateRecallPrefs({ categories: ['ai'] });
    await agree(10);

    // Due cards outside the filter are not promised.
    await db.recall.bulkPut(dev.map((id) => card(id, at - DAY_MS)));
    await updateRecallPrefs({ categories: ['nothing-here'] });
    await agree(0);

    // Archived and partial posts do not count either.
    await updateRecallPrefs({ categories: ['dev'] });
    await db.bookmarks.where('id').anyOf(dev.slice(4)).modify({ archived: 1 });
    await db.bookmarks.where('id').anyOf(dev.slice(3, 4)).modify({ partial: true } as Partial<Bookmark>);
    await agree(3);
  });

  it('skip moves a card to the end without scheduling it', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const next = await skipCard(s.ids[0]!);
    expect(next!.ids).toEqual([...s.ids.slice(1), s.ids[0]]);
    expect(await db.recall.count()).toBe(0);
  });

  it('"Read later" takes a post out of today without an answer; tomorrow it is there, and undo makes it next again', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const [a, b] = s.ids as [string, string];
    await review(a, 'good', { now: NOW, tz: IST });
    const p = await postpone(b, { now: NOW, tz: IST });
    expect(p.session!.ids).toEqual(s.ids.filter((x) => x !== b));
    expect(await db.recall.get(b)).toMatchObject({ state: 'new', reps: 0, due: dayStart('2026-10-25', IST) });
    expect((await db.recall.get(b))!.reviews).toBeUndefined();
    expect((await recallStatsItem.getValue()).totalReviews).toBe(1);
    // Planned again today (another number of cards), it stays away.
    await updateRecallPrefs({ cardsPerDay: 20 });
    expect((await ensureTodaySession(source, { now: NOW, tz: IST })).ids).not.toContain(b);
    await updateRecallPrefs({ cardsPerDay: 10 });
    await ensureTodaySession(source, { now: NOW, tz: IST });

    const back = await undoPostpone(p, { now: NOW, tz: IST });
    expect(pendingIds(back)[0]).toBe(b);
    expect(back!.reviewed).toEqual([a]);
    expect(await db.recall.get(b)).toBeUndefined();
    expect(await undoPostpone(p, { now: NOW, tz: IST })).toBe(undefined); // twice changes nothing, and says so

    // Tomorrow it comes first, before cards that are more overdue.
    await postpone(b, { now: NOW, tz: IST });
    await db.recall.bulkPut(lib.slice(100, 130).map((x) => card(x.id, { due: NOW - 9 * DAY_MS, lastReviewedAt: NOW - 12 * DAY_MS })));
    const next = await ensureTodaySession(source, { now: NOW + DAY_MS, tz: IST });
    expect(next.ids[0]).toBe(b);
  });

  it('putting off the last post finishes the day when something was answered, and not when nothing was', async () => {
    await updateRecallPrefs({ cardsPerDay: 5 });
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    for (const id of s.ids) await postpone(id, { now: NOW, tz: IST });
    expect((await completeSession({ now: NOW, tz: IST })).session!.completedAt).toBeUndefined();
    expect(await getRecallSummary(NOW)).toMatchObject({ dueToday: 0, doneToday: false });
    // No new plan in its place, until tomorrow.
    expect((await ensureTodaySession(source, { now: NOW, tz: IST })).ids).toEqual([]);
    expect((await ensureTodaySession(source, { now: NOW + DAY_MS, tz: IST })).ids).toHaveLength(5);
  });

  it('keeps today’s ratings when cards-per-day changes, and can keep going', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    await review(s.ids[0]!, 'good', { now: NOW, tz: IST });
    await review(s.ids[1]!, 'good', { now: NOW, tz: IST });
    await updateRecallPrefs({ cardsPerDay: 20 });
    const bigger = await ensureTodaySession(source, { now: NOW, tz: IST });
    expect(bigger.ids).toHaveLength(20);
    expect(bigger.ids.slice(0, 2)).toEqual(s.ids.slice(0, 2));
    expect(pendingIds(bigger)).toHaveLength(18);
    expect(new Set(bigger.ids).size).toBe(20);

    const more = await extendSession(source, 5, { now: NOW, tz: IST });
    expect(more!.ids).toHaveLength(25);
    expect(new Set(more!.ids).size).toBe(25);
    expect((await ensureTodaySession(source, { now: NOW, tz: IST })).ids).toEqual(more!.ids);
  });

  it('a post put off after an answer comes first the next day too, before any backlog, until it is answered', async () => {
    const at = { now: NOW, tz: IST };
    const id = lib[0]!.id;
    await db.recall.put(card(id, { state: 'review', interval: 60, reps: 5, due: NOW - 3_600_000, lastReviewedAt: NOW - 60 * DAY_MS }));
    await ensureTodaySession(source, at);
    await postpone(id, at);
    await db.recall.bulkPut(lib.slice(100, 130).map((x) => card(x.id, { due: NOW - 9 * DAY_MS, lastReviewedAt: NOW - 12 * DAY_MS })));
    expect((await ensureTodaySession(source, { now: NOW + DAY_MS, tz: IST })).ids[0]).toBe(id);
    expect((await review(id, 'good', { now: NOW + DAY_MS, tz: IST })).card).not.toHaveProperty('postponed');
  });

  it('a new plan keeps a post answered "Again" for later today, last, unless the filter leaves it out', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const id = s.ids[0]!;
    await review(id, 'again', { now: NOW, tz: IST });
    await updateRecallPrefs({ cardsPerDay: 20 });
    const more = await ensureTodaySession(source, { now: NOW + 60_000, tz: IST });
    expect(more.ids).toHaveLength(20);
    expect(new Set(more.ids).size).toBe(20);
    expect(pendingIds(more).at(-1)).toBe(id);
    const other = CATS.find((c) => c !== source.byId.get(id)!.category)!;
    await updateRecallPrefs({ categories: [other] });
    expect((await ensureTodaySession(source, { now: NOW + 120_000, tz: IST })).ids).not.toContain(id);
  });

  it('"Again" on the last post that can still be shown means tomorrow, and finishes the day', async () => {
    await updateRecallPrefs({ cardsPerDay: 5 });
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    const id = s.ids[0]!;
    await db.bookmarks.where('id').anyOf(s.ids.slice(1, 3)).modify({ archived: 1 });
    await db.bookmarks.bulkDelete(s.ids.slice(3));
    const r = await review(id, 'again', { now: NOW, tz: IST });
    expect(r).toMatchObject({ requeued: false, completed: true });
    expect(r.card.due).toBe(dayStart('2026-10-25', IST));
  });

  it('drops a plan only when nothing in it can be shown and no newer one was saved', async () => {
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    expect(await dropPlan(s)).toEqual(s);
    await db.bookmarks.where('id').anyOf(s.ids).modify({ archived: 1 });
    expect((await dropPlan({ ...s, rev: 0 }))!.ids).toEqual(s.ids);
    expect(await recallSessionItem.getValue()).not.toBeNull();
    expect(await dropPlan(s)).toBeNull();
    expect(await recallSessionItem.getValue()).toBeNull();
  });

  it('a day with nothing to review is no rest day any more once there is something', async () => {
    const today = '2026-10-24';
    await recallStatsItem.setValue({ ...EMPTY_STATS, activeDays: ['2026-10-22', '2026-10-23'] });
    await updateRecallPrefs({ categories: ['no-posts'] });
    expect((await ensureTodaySession(source, { now: NOW, tz: IST })).ids).toEqual([]);
    expect((await recallStatsItem.getValue()).restDays).toEqual([today]);
    await updateRecallPrefs({ categories: [], everything: true });
    expect((await ensureTodaySession(source, { now: NOW, tz: IST })).ids).toHaveLength(10);
    const stats = await recallStatsItem.getValue();
    expect(stats.restDays).toEqual([]);
    expect(computeStreak(stats, today)).toMatchObject({ current: 2, atRisk: true });
  });

  it('a day planned over the first posts of an import grows with the library, until the first answer', async () => {
    const few = source.bookmarks.slice(0, 3);
    const early = await ensureTodaySession({ bookmarks: few }, { now: NOW, tz: IST });
    expect(early.ids.length).toBeLessThanOrEqual(3);
    const s = await ensureTodaySession(source, { now: NOW + 60_000, tz: IST });
    expect(s.ids).toHaveLength(10);
    // Posts removed again, or no new ones: the plan stands.
    expect((await ensureTodaySession({ bookmarks: source.bookmarks.slice(1) }, { now: NOW + 90_000, tz: IST })).ids).toEqual(s.ids);

    await recallSessionItem.removeValue();
    const again = await ensureTodaySession({ bookmarks: few }, { now: NOW, tz: IST });
    await review(again.ids[0]!, 'good', { now: NOW, tz: IST });
    expect((await ensureTodaySession(source, { now: NOW + 60_000, tz: IST })).ids).toEqual(again.ids);
  });

  it('credits the day when leftover cards vanished, and reset wipes history', async () => {
    await updateRecallPrefs({ cardsPerDay: 5 });
    const s = await ensureTodaySession(source, { now: NOW, tz: IST });
    for (const id of s.ids.slice(0, 3)) await review(id, 'good', { now: NOW, tz: IST });
    expect((await getRecallSummary(NOW)).dueToday).toBe(2);
    await db.bookmarks.where('id').anyOf(s.ids.slice(3)).modify({ archived: 1 });
    expect(await getRecallSummary(NOW)).toMatchObject({ dueToday: 0, doneToday: true });
    const { stats } = await completeSession({ now: NOW, tz: IST });
    expect(computeStreak(stats, '2026-10-24').current).toBe(1);

    await resetRecall();
    expect(await db.recall.count()).toBe(0);
    expect(await recallSessionItem.getValue()).toBeNull();
    expect((await recallStatsItem.getValue()).totalReviews).toBe(0);
  });

  it('estimates today’s cards before a plan exists', async () => {
    expect(await getRecallSummary(NOW)).toMatchObject({ dueToday: 10, streak: 0, doneToday: false });
    await updateRecallPrefs({ cardsPerDay: 30, categories: ['ai'] });
    expect((await getRecallSummary(NOW)).dueToday).toBe(30);
  });
});
