import { describe, expect, it } from 'vitest';
import { parseQuery } from '@/lib/query';
import type { Bookmark } from '@/lib/types';
import { defaultRange, leader, makeup, namedCell, rangeOf, rangeQuery, rangeStart, select, timeFinding, timeline, topicShift, usualRate, weekBlocks, whenSaved } from '../analyze';

const DAY = 86_400_000;
/** Friday, 25 December 2026, 10:00 local. */
const NOW = new Date(2026, 11, 25, 10).getTime();
let seq = 0;

function bm(savedAt: number, patch: Partial<Bookmark> = {}): Bookmark {
  const id = `p${++seq}`;
  return {
    id, url: '', text: 'words', lang: 'en', createdAt: savedAt - DAY,
    author: { id: 'a', name: 'Asha', handle: 'asha', avatar: '', verified: false },
    media: [], links: [], hashtags: [], mentions: [],
    metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false, isNote: false, sources: ['bookmark'], savedAt, capturedAt: savedAt, updatedAt: savedAt,
    category: 'dev', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 1, note: '', facets: [],
    ...patch,
  };
}
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const many = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => bm(f(i)));

describe('week grid', () => {
  const grid = (cells: Array<[day: number, hour: number, n: number]>) => {
    const hours = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
    for (const [d, h, n] of cells) hours[d]![h] = n;
    return hours;
  };

  it('adds hours into 3-hour blocks when they are few and no time of day stands out', () => {
    const blocks = weekBlocks({ hours: grid([[0, 0, 1], [0, 2, 1], [0, 3, 4], [6, 23, 2]]), finding: { kind: 'even' } })!;
    expect(blocks.map((r) => r.length)).toEqual(new Array(7).fill(8));
    expect(blocks[0]).toEqual([2, 4, 0, 0, 0, 0, 0, 0]);
    expect(blocks[6]).toEqual([0, 0, 0, 0, 0, 0, 0, 2]);
    expect(weekBlocks({ hours: grid([[1, 9, 2]]), finding: { kind: 'day', day: 1, count: 2 } })).not.toBeNull();
  });

  it('keeps the 24 hours once one of them holds five saves, or the headline is about a time', () => {
    expect(weekBlocks({ hours: grid([[2, 9, 5]]), finding: { kind: 'even' } })).toBeNull();
    expect(weekBlocks({ hours: grid([[2, 9, 2]]), finding: { kind: 'part', part: 'morning', count: 20 } })).toBeNull();
    expect(weekBlocks({ hours: grid([[2, 9, 2]]), finding: { kind: 'cell', day: 2, part: 'morning', count: 12 } })).toBeNull();
  });
});

describe('namedCell', () => {
  const hoursOf = (finding: Parameters<typeof namedCell>[0], day: number) => Array.from({ length: 24 }, (_, h) => h).filter((h) => namedCell(finding, day, h));

  it('marks Sunday from 9 pm and Monday until 5 am for "Sunday nights"', () => {
    const f = { kind: 'cell', day: 6, part: 'night', count: 20 } as const;
    expect(hoursOf(f, 6)).toEqual([21, 22, 23]);
    expect(hoursOf(f, 0)).toEqual([0, 1, 2, 3, 4]);
    expect(hoursOf(f, 5)).toEqual([]);
  });

  it('marks a whole day from 5 am to 5 am, and a part of the day on every day', () => {
    const day = { kind: 'day', day: 6, count: 20 } as const;
    expect(hoursOf(day, 6)).toEqual(Array.from({ length: 19 }, (_, i) => i + 5));
    expect(hoursOf(day, 0)).toEqual([0, 1, 2, 3, 4]);
    for (let d = 0; d < 7; d++) expect(hoursOf({ kind: 'part', part: 'night', count: 20 }, d)).toEqual([0, 1, 2, 3, 4, 21, 22, 23]);
    expect(hoursOf({ kind: 'even' }, 0)).toEqual([]);
  });
});

describe('select', () => {
  it('starts ranges on whole periods', () => {
    expect(new Date(rangeStart('30d', NOW))).toEqual(new Date(2026, 10, 26));
    expect(new Date(rangeStart('90d', NOW)).getDay()).toBe(1);
    expect(new Date(rangeStart('12m', NOW))).toEqual(new Date(2026, 0, 1));
  });

  it('keeps posts whose save time X never gave out of dated ranges, and says how many', () => {
    // An import without bookmark times: counted down a millisecond at a time from when it ran.
    const guessed = many(4, (i) => NOW - 1 - i).map((b) => ({ ...b, capturedAt: NOW }));
    const real = many(3, (i) => at(2026, 12, 1 + i));
    const recent = select([...guessed, ...real], '30d', NOW);
    expect([recent.posts.length, recent.timed.length, recent.undated]).toEqual([3, 3, 4]);
    const all = select([...guessed, ...real], 'all', NOW);
    expect([all.posts.length, all.timed.length, all.undated]).toEqual([7, 3, 4]);
    // Mostly undated: a year would open on an almost empty page.
    expect(defaultRange([...guessed, ...real])).toBe('all');
    expect(defaultRange([...guessed.slice(1), ...real])).toBe('12m');
    expect(defaultRange([])).toBe('12m');
  });

  it('searches the library from the very start of the range', () => {
    for (const r of ['30d', '90d', '12m'] as const) expect(parseQuery(rangeQuery(r, NOW)).saved).toBe(rangeStart(r, NOW));
    expect(rangeQuery('12m', NOW)).toBe('saved:2026-01-01');
    expect(rangeQuery('all', NOW)).toBe('');
  });

  it('reads the range from the address, and only one it knows', () => {
    expect(['#/insights?range=all', '#/insights?range=30d', '#/insights', '#/insights?range=5y'].map(rangeOf)).toEqual(['all', '30d', undefined, undefined]);
  });
});

describe('timeline', () => {
  it('starts every day at midnight after a change of clocks that skips one', () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    process.env.TZ = 'Africa/Cairo'; // 24 April 2026 starts at 01:00 there.
    try {
      const { unit, buckets } = timeline([bm(at(2026, 4, 22)), bm(new Date(2026, 3, 27, 0, 30).getTime())], '30d', new Date(2026, 3, 28, 0, 30).getTime());
      expect(unit).toBe('day');
      expect(buckets.map((b) => [new Date(b.start).getDate(), new Date(b.start).getHours(), b.count])).toEqual([[22, 0, 1], [23, 0, 0], [24, 1, 0], [25, 0, 0], [26, 0, 0], [27, 0, 1], [28, 0, 0]]);
    } finally {
      process.env.TZ = zone;
    }
  });

  it('has a column for every month, empty ones too, and marks the running month', () => {
    const { unit, buckets } = timeline([bm(at(2026, 8, 20)), bm(at(2026, 10, 1, 0)), bm(at(2026, 12, 24))], '12m', NOW);
    expect(unit).toBe('month');
    expect(buckets.map((b) => b.count)).toEqual([1, 0, 1, 0, 1]);
    expect(buckets.map((b) => b.partial)).toEqual([false, false, false, false, true]);
  });

  it('chooses the unit by how long the library goes back', () => {
    const since = (days: number) => timeline([bm(NOW - days * DAY)], 'all', NOW).unit;
    expect([since(10), since(80), since(500), since(3000)]).toEqual(['day', 'week', 'month', 'year']);
    expect(timeline([], 'all', NOW).buckets).toEqual([]);
  });
});

describe('timeFinding', () => {
  const months = (...counts: number[]) => ({ unit: 'month' as const, buckets: counts.map((count, i) => ({ start: i, end: i + 1, count, partial: i === counts.length - 1 })) });

  it('names one busiest period, never a tie or a handful of posts', () => {
    expect(timeFinding(months(2, 9, 4, 1))).toEqual({ kind: 'peak', index: 1, soFar: false });
    expect(timeFinding(months(2, 9, 9, 1))).toEqual({ kind: 'even' });
    expect(timeFinding(months(1, 4, 2))).toEqual({ kind: 'thin' });
    expect(timeFinding(months(20, 5))).toEqual({ kind: 'thin' });
  });

  it('says so when the leader is still running', () => {
    expect(timeFinding(months(2, 9, 4, 13))).toEqual({ kind: 'peak', index: 3, soFar: true });
  });

  it('leaves the running and the first period out of the usual rate', () => {
    expect(usualRate(months(1, 10, 20, 2))).toBe(15);
    expect(usualRate(months(1, 10, 2))).toBeUndefined();
    // "About 0.3 a month" beside "20 posts in May" helps nobody: no rate where most periods are far from it.
    expect(usualRate(months(20, 1, 0, 0, 1, 0, 0))).toBeUndefined();
    expect(usualRate(months(5, 0, 0, 60, 1, 0, 0))).toBeUndefined();
    expect(usualRate(months(30, 2, 2, 2, 2))).toBeUndefined();
    expect(usualRate(months(300, 339, 306, 339, 0, 2))).toBe(246);
  });
});

describe('whenSaved', () => {
  /** One save an hour, round the clock, for `n` hours. */
  const flat = (n: number) => many(n, (i) => at(2026, 9, 7, 0) + i * 3_600_000);

  it('claims nothing under 30 saves, or when saves are spread evenly', () => {
    expect(whenSaved(many(29, (i) => at(2026, 9, 6 + 7 * (i % 4), 22))).finding).toEqual({ kind: 'thin' });
    expect(whenSaved(flat(168 * 4)).finding).toEqual({ kind: 'even' });
  });

  it('finds Sunday nights, counting the small hours of Monday with them', () => {
    const sundays = many(20, (i) => at(2026, 9, 6 + 7 * (i % 5), 22));
    const small = many(10, (i) => at(2026, 9, 7 + 7 * (i % 5), 1));
    const w = whenSaved([...sundays, ...small, ...flat(24)]);
    expect(w.finding).toMatchObject({ kind: 'cell', day: 6, part: 'night' });
    // The grid itself stays on the clock: 1 am is still Monday's.
    expect(w.hours[0]![1]).toBeGreaterThanOrEqual(10);
  });

  it('does not call one long evening a habit', () => {
    const f = whenSaved([...many(40, (i) => at(2026, 9, 6, 21) + i * 60_000), ...flat(24)]).finding;
    expect(f).toEqual({ kind: 'even' });
  });

  it('falls back to the day or the time of day', () => {
    const saturdays = many(48, (i) => at(2026, 9, 5 + 7 * (i % 4), (i * 5) % 24));
    expect(whenSaved([...saturdays, ...flat(168)]).finding).toMatchObject({ kind: 'day', day: 5 });
    const mornings = many(70, (i) => at(2026, 9, 1 + i, 5 + (i % 7)));
    expect(whenSaved([...mornings, ...flat(48)]).finding).toMatchObject({ kind: 'part', part: 'morning' });
  });
});

describe('leader and makeup', () => {
  it('names one, two or nobody', () => {
    const rows = (...n: number[]) => n.map((count, i) => ({ key: `${i}`, count }));
    expect(leader(rows(4, 1), 5).kind).toBe('thin');
    expect(leader(rows(7, 6), 13).kind).toBe('one');
    expect(leader(rows(7, 7, 3), 17).kind).toBe('two');
    expect(leader(rows(7, 7, 7), 21).kind).toBe('even');
    expect(leader(rows(2, 1, 1), 12).kind).toBe('even');
  });

  it('counts topics, people whatever the case of the handle, kinds, read and likes', () => {
    const likes = (n: number) => ({ likes: n, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 });
    const m = makeup([
      bm(1, { metrics: likes(5) }),
      bm(2, { metrics: likes(9), read: 0, author: { id: 'a', name: 'Asha', handle: 'ASHA', avatar: '', verified: false } }),
      bm(3, { category: 'ai', facets: ['media', 'image'], media: [{ type: 'photo', url: 'x' }] }),
      ...[1, 2, 3, 4].map((n) => bm(4, { category: 'ai', metrics: likes(n) })),
    ]);
    expect(m.topics).toEqual([{ key: 'ai', count: 5 }, { key: 'dev', count: 2 }]);
    expect(m.peopleCount).toBe(1);
    expect(m.kinds).toEqual([{ key: 'text', count: 6 }, { key: 'image', count: 1 }]);
    expect(m.read).toBe(6);
    expect(m.popular.map((b) => b.metrics.likes)).toEqual([9, 5, 4, 3, 2]);
  });

  it('does not call a poll or an article words alone', () => {
    const poll = bm(1, { facets: ['poll'], poll: { options: [] } as unknown as Bookmark['poll'] });
    const article = bm(2, { facets: ['article'], article: { title: 'A' } as Bookmark['article'] });
    expect(makeup([poll, article]).kinds).toEqual([{ key: 'article', count: 1 }, { key: 'poll', count: 1 }]);
  });
});

describe('what someone has got into lately', () => {
  const saves = (n: number, from: number, category: (i: number) => string) => Array.from({ length: n }, (_, i) => bm(from + i * 1000, { category: category(i) }));
  const mixed = (i: number) => ['dev', 'ai', 'health', 'news', 'other'][i % 5]!;

  it('names the topic, with both counts', () => {
    const posts = [...saves(60, at(2026, 1, 1), mixed), ...saves(20, at(2026, 6, 1), (i) => (i < 11 ? 'design' : mixed(i)))];
    expect(topicShift(posts, 'other')).toEqual({ category: 'design', count: 11, of: 20, before: 0, beforeOf: 60 });
  });

  it('says nothing for few saves, for what was always there, for chance, and for unsorted posts', () => {
    expect(topicShift(saves(59, 1, (i) => (i > 40 ? 'design' : 'dev')), 'other')).toBeUndefined();
    expect(topicShift(saves(100, 1, () => 'dev'), 'other')).toBeUndefined();
    expect(topicShift([...saves(60, 1, mixed), ...saves(20, 1e9, (i) => (i < 6 ? 'dev' : mixed(i)))], 'other')).toBeUndefined();
    expect(topicShift([...saves(60, 1, mixed), ...saves(20, 1e9, () => 'other')], 'other')).toBeUndefined();
  });
});
