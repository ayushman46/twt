import { describe, expect, it } from 'vitest';
import { t } from '@/i18n/core';
import { rangeStart, whenSaved } from '@/components/insights/analyze';
import type { Bookmark, Facet } from '../types';
import {
  PERSONAS,
  buildShareText,
  civilFromDays,
  computeWrapped,
  countByPeriod,
  daysFromCivil,
  hasStreak,
  hasStreakSlide,
  hourLabel,
  isLikeOnly,
  pickPersona,
  shareIntentUrl,
  storyFacts,
  type PersonaFeatures,
  type PersonaId,
  type WrappedStats,
  mostlyCategory,
  shareDrafts,
  topInterest,
  wrappedYears,
} from '../wrapped';

let seq = 0;
function bm(savedAt: number, patch: Partial<Bookmark> = {}): Bookmark {
  const id = patch.id ?? `p${String(++seq).padStart(6, '0')}`;
  return {
    id,
    url: `https://x.com/i/status/${id}`,
    text: 'hello world',
    lang: 'en',
    createdAt: savedAt,
    author: { id: '1', name: 'Paul Graham', handle: 'paulg', avatar: '', verified: false },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: 10, retweets: 0, replies: 0, quotes: 0, views: 100, bookmarks: 0 },
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    savedAt,
    capturedAt: savedAt,
    updatedAt: savedAt,
    category: 'dev',
    categorySource: 'rule',
    tags: [],
    collections: [],
    starred: 0,
    archived: 0,
    read: 0,
    note: '',
    facets: [],
    ...patch,
  };
}

const author = (handle: string, name = handle) => ({ id: handle, name, handle, avatar: '', verified: false });
const NOW = Date.UTC(2026, 5, 15, 12, 0); // 15 Jun 2026, 12:00 UTC = 17:30 IST
const IST = 'Asia/Kolkata';
const UTC = 'UTC';

describe('calendar helpers', () => {
  it('round-trips civil dates', () => {
    for (const day of [-719468, -1, 0, 1, 10_957, 20_000, 20_454, 25_000, 60_000]) {
      const { y, m, d } = civilFromDays(day);
      expect(daysFromCivil(y, m, d)).toBe(day);
    }
    expect(civilFromDays(0)).toEqual({ y: 1970, m: 1, d: 1 });
    expect(civilFromDays(daysFromCivil(2024, 2, 29))).toEqual({ y: 2024, m: 2, d: 29 });
  });

  it('labels hours in 12-hour time', () => {
    expect([0, 1, 11, 12, 13, 23].map(hourLabel)).toEqual(['12 AM', '1 AM', '11 AM', '12 PM', '1 PM', '11 PM']);
  });
});

describe('computeWrapped — empty and tiny libraries', () => {
  it('handles an empty library', () => {
    const s = computeWrapped([], { period: 'year', now: NOW, timeZone: IST });
    expect(s.total).toBe(0);
    expect(s.categories).toEqual([]);
    expect(s.authors).toEqual([]);
    expect(s.streak).toBeNull();
    expect(s.busiestHour).toBeNull();
    expect(s.busiestWeekday).toBeNull();
    expect(s.busiestMonth).toBeNull();
    expect(s.mostLiked).toBeNull();
    expect(s.firstSaveEver).toBeNull();
    expect(s.readShare).toBe(0);
    expect(s.persona.id).toBe('fresh');
    expect(s.funFacts).toEqual([]);
    // Jan → Jun of the current year, all zero.
    expect(s.timeline.buckets.map((b) => b.label)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
    expect(s.timeline.buckets.every((b) => b.count === 0)).toBe(true);
    expect(computeWrapped([], { period: 'all', now: NOW }).timeline.buckets).toEqual([]);
  });

  it('handles a single post', () => {
    const t = Date.UTC(2026, 2, 10, 4, 30); // 10:00 IST, Tuesday
    const s = computeWrapped([bm(t, { read: 1, metrics: { likes: 5, retweets: 0, replies: 0, quotes: 0, views: 9, bookmarks: 0 } })], { period: 'year', now: NOW, timeZone: IST });
    expect(s.total).toBe(1);
    expect(s.streak?.days).toBe(1);
    expect(s.streak?.startLabel).toBe('Mar 10');
    expect(s.busiestHour).toEqual({ hour: 10, label: '10 AM', count: 1 });
    expect(s.busiestWeekday?.label).toBe('Tuesday');
    expect(s.busiestMonth?.label).toBe('March 2026');
    expect(s.categories).toEqual([expect.objectContaining({ id: 'dev', name: 'Programming', emoji: '💻', count: 1, share: 1 })]);
    expect(s.authors[0]).toMatchObject({ handle: 'paulg', count: 1, share: 1 });
    expect(s.readShare).toBe(1);
    expect(s.mostLiked?.likes).toBe(5);
    expect(s.firstSaveLabel).toBe('Mar 10, 2026');
    expect(s.persona.id).toBe('fresh');
    expect(s.mix.text).toBe(1);
  });

  it('counts a post with a broken savedAt for all time, as undated', () => {
    const list = [bm(NaN), bm(Date.UTC(2026, 0, 5))];
    expect(computeWrapped(list, { period: 'all', now: NOW, timeZone: UTC })).toMatchObject({ total: 2, timed: 1, undated: 1, libraryTotal: 2, activeDays: 1 });
    expect(computeWrapped(list, { period: 'year', now: NOW, timeZone: UTC }).total).toBe(1);
  });
});

describe('computeWrapped — time zones (IST vs UTC)', () => {
  // 19:00 UTC on 31 Dec 2025 is 00:30 on 1 Jan 2026 in India.
  const newYearEve = Date.UTC(2025, 11, 31, 19, 0);

  it('puts a save in the right calendar year', () => {
    expect(computeWrapped([bm(newYearEve)], { period: 'year', now: NOW, timeZone: IST }).total).toBe(1);
    expect(computeWrapped([bm(newYearEve)], { period: 'year', now: NOW, timeZone: UTC }).total).toBe(0);
  });

  it('uses local hours and weekdays', () => {
    const t = Date.UTC(2026, 2, 10, 18, 45); // Tue 18:45 UTC = Wed 00:15 IST
    const ist = computeWrapped([bm(t)], { period: 'year', now: NOW, timeZone: IST });
    const utc = computeWrapped([bm(t)], { period: 'year', now: NOW, timeZone: UTC });
    expect(ist.busiestHour?.hour).toBe(0);
    expect(ist.busiestWeekday?.label).toBe('Wednesday');
    expect(utc.busiestHour?.hour).toBe(18);
    expect(utc.busiestWeekday?.label).toBe('Tuesday');
    expect(ist.nightShare).toBe(1);
    expect(utc.nightShare).toBe(0);
  });

  it('counts streaks on local days', () => {
    const list = [Date.UTC(2026, 2, 1, 20, 0), Date.UTC(2026, 2, 2, 10, 0), Date.UTC(2026, 2, 3, 10, 0)].map((t) => bm(t));
    const ist = computeWrapped(list, { period: 'year', now: NOW, timeZone: IST });
    const utc = computeWrapped(list, { period: 'year', now: NOW, timeZone: UTC });
    expect(ist.streak).toMatchObject({ days: 2, startLabel: 'Mar 2', endLabel: 'Mar 3' });
    expect(ist.activeDays).toBe(2);
    expect(utc.streak).toMatchObject({ days: 3, startLabel: 'Mar 1', endLabel: 'Mar 3' });
  });

  it('assigns months on local dates', () => {
    const list = [bm(Date.UTC(2026, 3, 30, 20, 0)), bm(Date.UTC(2026, 3, 30, 21, 0)), bm(Date.UTC(2026, 3, 10, 9, 0))];
    expect(computeWrapped(list, { period: 'year', now: NOW, timeZone: IST }).busiestMonth?.label).toBe('May 2026');
    expect(computeWrapped(list, { period: 'year', now: NOW, timeZone: UTC }).busiestMonth?.label).toBe('April 2026');
  });

  it('handles DST transition days exactly', () => {
    // US clocks jump from 2:00 to 3:00 EST→EDT at 07:00 UTC on 8 Mar 2026.
    const before = Date.UTC(2026, 2, 8, 6, 30); // 01:30 EST
    const after = Date.UTC(2026, 2, 8, 7, 30); // 03:30 EDT
    const s = computeWrapped([bm(before), bm(after)], { period: 'year', now: NOW, timeZone: 'America/New_York' });
    expect(s.hours[1]).toBe(1);
    expect(s.hours[3]).toBe(1);
    expect(s.hours[2]).toBe(0);
  });

  it('matches the runtime zone by default', () => {
    const t = Date.UTC(2026, 4, 20, 13, 5);
    const s = computeWrapped([bm(t)], { period: 'all', now: NOW });
    expect(s.busiestHour?.hour).toBe(new Date(t).getHours());
    expect(s.busiestWeekday?.day).toBe(new Date(t).getDay());
  });
});

describe('computeWrapped — saves by day (the cover’s year grid)', () => {
  it('files a save under the reader’s own day, not the UTC one', () => {
    // 28 Feb 2026, 20:00 UTC is already 1 March in India.
    const at = Date.UTC(2026, 1, 28, 20, 0);
    const day = (timeZone: string) => [...computeWrapped([bm(at)], { period: 'year', year: 2026, now: NOW, timeZone }).byDay];
    expect(day('Asia/Kolkata')).toEqual([[daysFromCivil(2026, 3, 1), 1]]);
    expect(day('UTC')).toEqual([[daysFromCivil(2026, 2, 28), 1]]);
  });

  it('keeps 29 February apart from 1 March, and only days inside the year', () => {
    const at = (y: number, m: number, d: number) => bm(Date.UTC(y, m - 1, d, 12));
    const s = computeWrapped([at(2024, 2, 29), at(2024, 2, 29), at(2024, 3, 1), at(2023, 12, 31), at(2025, 1, 1)], { period: 'year', year: 2024, now: NOW, timeZone: 'UTC' });
    expect(s.byDay).toEqual(new Map([[daysFromCivil(2024, 2, 29), 2], [daysFromCivil(2024, 3, 1), 1]]));
    expect(daysFromCivil(2024, 3, 1) - daysFromCivil(2024, 2, 29)).toBe(1);
  });
});

describe('computeWrapped — periods and comparisons', () => {
  it('filters rolling windows and compares with the window before', () => {
    const day = 86_400_000;
    const list = [
      ...Array.from({ length: 15 }, (_, i) => bm(NOW - (i + 1) * day)), // last 30 days
      ...Array.from({ length: 10 }, (_, i) => bm(NOW - (31 + i) * day)), // 30 days before
      bm(NOW - 400 * day),
    ];
    const s30 = computeWrapped(list, { period: '30d', now: NOW, timeZone: IST });
    expect(s30.total).toBe(15);
    expect(s30.previous).toMatchObject({ total: 10, change: 0.5 });
    expect(s30.timeline.unit).toBe('day');
    expect(s30.timeline.buckets).toHaveLength(30);
    expect(s30.timeline.buckets.reduce((a, b) => a + b.count, 0)).toBe(15);

    const s12 = computeWrapped(list, { period: '12m', now: NOW, timeZone: IST });
    expect(s12.total).toBe(25);
    expect(s12.previous?.total).toBe(1);
    // July 2025 to June 2026: twelve calendar months.
    expect(s12.timeline.buckets).toHaveLength(12);

    const all = computeWrapped(list, { period: 'all', now: NOW, timeZone: IST });
    expect(all.total).toBe(26);
    expect(all.previous).toBeNull();
    expect(all.firstSaveEver).toBe(NOW - 400 * day);
    expect(countByPeriod(list, NOW, IST)).toEqual({ year: 25, '12m': 25, '30d': 15, all: 26 });
  });

  it('compares the year with the same stretch of last year', () => {
    const list = [bm(Date.UTC(2025, 2, 1)), bm(Date.UTC(2025, 3, 1)), bm(Date.UTC(2025, 10, 1)), bm(Date.UTC(2026, 2, 1))];
    const s = computeWrapped(list, { period: 'year', now: NOW, timeZone: UTC });
    expect(s.total).toBe(1);
    expect(s.previous).toMatchObject({ total: 2, change: -0.5, label: 'this time last year' });
  });

  it('switches long all-time timelines to years', () => {
    const list = [bm(Date.UTC(2019, 5, 1)), bm(Date.UTC(2022, 1, 1)), bm(Date.UTC(2026, 1, 1))];
    const s = computeWrapped(list, { period: 'all', now: NOW, timeZone: UTC });
    expect(s.timeline.unit).toBe('year');
    expect(s.timeline.buckets.map((b) => b.label)).toEqual(['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  });
});

describe('the finished year stays available', () => {
  const saves2026 = Array.from({ length: 365 }, (_, i) => bm(Date.UTC(2026, 0, 1, 6) + i * 86_400_000));
  const saves2025 = Array.from({ length: 20 }, (_, i) => bm(Date.UTC(2025, 9, 1 + i, 6)));
  const lib = [...saves2025, ...saves2026];
  const at = (iso: string) => Date.parse(iso);

  it('shows the year that just ended through January', () => {
    for (const now of [at('2027-01-01T00:00:00+05:30'), at('2027-01-01T09:00:00+05:30'), at('2027-01-31T23:59:00+05:30')]) {
      const s = computeWrapped(lib, { period: 'year', now, timeZone: IST });
      expect(s).toMatchObject({ label: '2026', year: 2026, yearFinished: true, total: 365 });
      expect(countByPeriod(lib, now, IST).year).toBe(365);
    }
    expect(computeWrapped(lib, { period: 'year', now: at('2026-12-31T23:59:00+05:30'), timeZone: IST })).toMatchObject({ label: '2026', yearFinished: false });
    // Even after a few saves in the new year.
    const more = [...lib, ...Array.from({ length: 8 }, (_, i) => bm(at('2027-01-02T09:00:00+05:30') + i))];
    expect(computeWrapped(more, { period: 'year', now: at('2027-01-05T09:00:00+05:30'), timeZone: IST })).toMatchObject({ label: '2026', total: 365 });
    // The other periods carry the same year, so its tab keeps its name.
    expect(computeWrapped(more, { period: '30d', now: at('2027-01-05T09:00:00+05:30'), timeZone: IST }).year).toBe(2026);
  });

  it('moves on in February, or in January when last year has too little to tell', () => {
    expect(computeWrapped(lib, { period: 'year', now: at('2027-02-01T00:00:00+05:30'), timeZone: IST })).toMatchObject({ label: '2027', total: 0 });
    const newcomer = [bm(at('2026-12-31T10:00:00+05:30')), ...Array.from({ length: 6 }, (_, i) => bm(at('2027-01-02T09:00:00+05:30') + i))];
    expect(computeWrapped(newcomer, { period: 'year', now: at('2027-01-05T09:00:00+05:30'), timeZone: IST })).toMatchObject({ label: '2027', total: 6 });
  });

  it('opens any year on request and compares it with the whole year before', () => {
    const now = at('2027-06-10T09:00:00+05:30');
    const s = computeWrapped(lib, { period: 'year', year: 2026, now, timeZone: IST });
    expect(s).toMatchObject({ label: '2026', total: 365, yearFinished: true, previous: { total: 20, label: '2025' } });
    expect(s.timeline.buckets).toHaveLength(12);
    expect(s.timeline.buckets.reduce((a, b) => a + b.count, 0)).toBe(365);
    expect(s.perDay).toBeCloseTo(1);
    expect(countByPeriod(lib, now, IST, 2026).year).toBe(365);
    const growth = s.allFacts.find((f) => f.id === 'growth')!;
    expect(growth).toMatchObject({ key: 'growthTimesYear', vars: { year: '2025' } });
    expect(growth.text).toContain('as much as in 2025');
    expect(shareDrafts(s)[0]).toContain('My 2026 on X');
  });

  it('lists the years with saves, newest first, always with this one', () => {
    expect(wrappedYears(lib, at('2027-01-01T09:00:00+05:30'), IST)).toEqual([
      { year: 2027, count: 0 },
      { year: 2026, count: 365 },
      { year: 2025, count: 20 },
    ]);
    // Local years, no corrupt dates.
    expect(wrappedYears([bm(Date.UTC(2025, 11, 31, 19)), bm(NaN), bm(0), bm(Date.UTC(2090, 0, 1))], NOW, IST)).toEqual([{ year: 2026, count: 1 }]);
  });
});

describe('rolling windows match their chart', () => {
  const now = Date.parse('2026-12-25T10:00:00+05:30');
  const chart = (s: WrappedStats) => s.timeline.buckets.reduce((a, b) => a + b.count, 0);
  const many = (iso: string, n: number) => Array.from({ length: n }, (_, i) => bm(Date.parse(iso) + i));

  it('12 months are whole months, compared with the same stretch a year earlier', () => {
    const list = [
      ...many('2026-06-10T12:00:00+05:30', 30),
      ...many('2026-01-01T00:00:00+05:30', 10),
      ...many('2025-12-28T12:00:00+05:30', 60), // in neither: after this day last year, before January
      ...many('2025-12-25T09:59:00+05:30', 3),
      ...many('2025-01-01T00:00:00+05:30', 17),
      ...many('2024-12-31T23:59:00+05:30', 5),
    ];
    const s = computeWrapped(list, { period: '12m', now, timeZone: IST });
    expect(s.total).toBe(40);
    expect(chart(s)).toBe(40);
    expect(s.previous).toEqual({ total: 20, label: 'this time last year', change: 1 });
    expect(s.timeline.buckets).toHaveLength(12);
    expect(s.timeline.buckets[0]).toMatchObject({ key: '2026-1', count: 10 });
    expect(s.busiestMonth?.label).toBe('June 2026');
    expect(countByPeriod(list, now, IST)['12m']).toBe(40);
    // On 29 February the year before has no such day; nothing is counted twice.
    const leap = Date.parse('2028-02-29T10:00:00+05:30');
    expect(computeWrapped([...many('2027-03-01T05:00:00+05:30', 4), ...many('2027-02-28T22:00:00+05:30', 2)], { period: '12m', now: leap, timeZone: IST })).toMatchObject({ total: 4, previous: { total: 2 } });
  });

  it('12 months hold the same saves in Wrapped and Insights, on any day of the month', () => {
    // No timeZone: Insights reads the clock of this machine.
    for (const day of [new Date(2026, 11, 25, 10), new Date(2026, 11, 1, 0, 5), new Date(2026, 0, 31, 23)]) {
      const at = day.getTime();
      const list = Array.from({ length: 420 }, (_, i) => bm(at - i * 86_400_000));
      const start = rangeStart('12m', at)!;
      expect(computeWrapped(list, { period: '12m', now: at }).start).toBe(start);
      expect(countByPeriod(list, at)['12m']).toBe(list.filter((b) => b.savedAt >= start).length);
    }
  });

  it('starts 30 days at a local midnight', () => {
    const list = [...many('2026-11-25T15:00:00+05:30', 9), ...many('2026-11-26T00:00:00+05:30', 1), ...many('2026-12-01T12:00:00+05:30', 3)];
    const s = computeWrapped(list, { period: '30d', now, timeZone: IST });
    expect(s.total).toBe(4);
    expect(chart(s)).toBe(4);
    expect(s.previous?.total).toBe(9);
    expect(countByPeriod(list, now, IST)['30d']).toBe(4);
  });
});

describe('computeWrapped — rankings and ties', () => {
  const t0 = Date.UTC(2026, 1, 2, 6, 0);

  it('ranks categories and authors with deterministic tie-breaks', () => {
    const list = [
      bm(t0, { category: 'design', author: author('zed') }),
      bm(t0 + 1, { category: 'ai', author: author('Amy') }),
      bm(t0 + 2, { category: 'design', author: author('amy') }),
      bm(t0 + 3, { category: 'ai', author: author('zed') }),
      bm(t0 + 4, { category: 'custom-x', author: author('bob') }),
    ];
    const s = computeWrapped(list, { period: 'year', now: NOW, timeZone: IST, categories: [{ id: 'custom-x', name: 'Cricket', emoji: '🏏', color: '#0f0' }] });
    expect(s.categories.map((c) => c.id)).toEqual(['ai', 'design', 'custom-x']);
    expect(s.categories[2]).toMatchObject({ name: 'Cricket', emoji: '🏏', share: 0.2 });
    // Handles are case-insensitive; ties sort alphabetically.
    expect(s.authors.map((a) => [a.handle, a.count])).toEqual([
      ['Amy', 2],
      ['zed', 2],
      ['bob', 1],
    ]);
    expect(s.authorCount).toBe(3);
  });

  it('breaks hour, weekday, day and most-liked ties toward the earliest', () => {
    const list = [
      bm(Date.UTC(2026, 0, 6, 15, 0), { id: 'b', metrics: { likes: 50, retweets: 0, replies: 0, quotes: 0, views: 1, bookmarks: 0 } }),
      bm(Date.UTC(2026, 0, 5, 9, 0), { id: 'a', metrics: { likes: 50, retweets: 0, replies: 0, quotes: 0, views: 1, bookmarks: 0 } }),
    ];
    const s = computeWrapped(list, { period: 'year', now: NOW, timeZone: UTC });
    expect(s.busiestHour?.hour).toBe(9);
    expect(s.busiestWeekday?.label).toBe('Monday');
    expect(s.busiestDay?.label).toBe('Jan 5, 2026');
    expect(s.mostLiked?.id).toBe('a');
    expect(s.mostViewed?.id).toBe('a');
  });

  it('splits the format mix into exclusive buckets', () => {
    const f = (...facets: Facet[]) => ({ facets });
    const list = [bm(t0, f('thread', 'media')), bm(t0, f('long')), bm(t0, f('media', 'image')), bm(t0, f('link')), bm(t0, f()), bm(t0, f('article', 'link'))];
    const s = computeWrapped(list, { period: 'year', now: NOW, timeZone: IST });
    expect(s.mix).toEqual({ thread: 1, article: 2, media: 1, link: 1, text: 1 });
    expect(Object.values(s.mix).reduce((a, b) => a + b, 0)).toBe(s.total);
  });

  it('is independent of input order', () => {
    const list = Array.from({ length: 300 }, (_, i) =>
      bm(Date.UTC(2026, 0, 1) + i * 13 * 3_600_000, { category: ['ai', 'dev', 'design', 'finance'][i % 4]!, author: author(`u${i % 17}`), read: (i % 3 === 0 ? 1 : 0) as 0 | 1 }),
    );
    const a = computeWrapped(list, { period: 'year', now: NOW, timeZone: IST });
    const b = computeWrapped([...list].reverse(), { period: 'year', now: NOW, timeZone: IST });
    expect(b).toEqual(a);
  });
});

describe('personas', () => {
  const base: PersonaFeatures = { total: 200, perDay: 1, readShare: 0.3, nightShare: 0.1, morningShare: 0.1, weekendShare: 0.28, habit: { night: false, morning: false, weekend: false }, categoryShares: { other: 1 } };
  const habit = { night: true, morning: true, weekend: true };
  const cases: Array<[PersonaId, Partial<PersonaFeatures>]> = [
    ['fresh', { total: 3 }],
    ['hoarder', { total: 4000, perDay: 11, readShare: 0.02, categoryShares: { dev: 0.3, finance: 0.3, health: 0.4 } }],
    ['night-owl', { nightShare: 0.45, habit }],
    ['early-bird', { morningShare: 0.42, habit }],
    ['completionist', { readShare: 0.9 }],
    ['weekend', { weekendShare: 0.62, habit }],
    ['prompt', { categoryShares: { ai: 0.55, dev: 0.05, other: 0.4 } }],
    ['builder', { categoryShares: { dev: 0.35, ai: 0.15, tools: 0.1, other: 0.4 } }],
    ['aesthete', { categoryShares: { design: 0.4, other: 0.6 } }],
    ['market', { categoryShares: { finance: 0.2, crypto: 0.15, startups: 0.1, other: 0.55 } }],
    ['learner', { categoryShares: { learning: 0.2, science: 0.15, other: 0.65 } }],
    ['optimizer', { categoryShares: { health: 0.2, productivity: 0.2, other: 0.6 } }],
    ['sports', { categoryShares: { sports: 0.3, humor: 0.1, other: 0.6 } }],
    ['culture', { categoryShares: { culture: 0.2, humor: 0.2, other: 0.6 } }],
    ['news', { categoryShares: { news: 0.35, other: 0.65 } }],
    ['polymath', { categoryShares: { ai: 0.15, dev: 0.12, design: 0.15, finance: 0.15, health: 0.15, news: 0.14, humor: 0.14 } }],
  ];

  it.each(cases)('reaches %s', (id, patch) => {
    const p = pickPersona({ ...base, ...patch });
    expect(p.id).toBe(id);
    expect(p.name).toBe(PERSONAS[id].name);
    expect(p.reason.length).toBeGreaterThan(5);
  });

  it('covers every persona', () => {
    expect(new Set(cases.map(([id]) => id))).toEqual(new Set(Object.keys(PERSONAS)));
    expect(Object.keys(PERSONAS).length).toBeGreaterThanOrEqual(8);
    for (const p of Object.values(PERSONAS)) {
      expect(p.emoji).toBeTruthy();
      expect(p.line.length).toBeGreaterThan(15);
    }
  });

  it('counts the same interests on the cover and in the persona, never "Other"', () => {
    const cats = ['ai', 'dev', 'design', 'finance', 'health', 'news', 'sports', 'learning'];
    // Eight big ones, two with a single save, and what no topic matched.
    const list = [...Array.from({ length: 64 }, (_, i) => cats[i % 8]!), 'humor', 'science', ...Array<string>(6).fill('other')].map((category, i) => bm(NOW - (i + 1) * 3_600_000, { category }));
    const s = computeWrapped(list, { period: 'year', now: NOW, timeZone: UTC });
    expect(s).toMatchObject({ categoryCount: 11, interestCount: 10, persona: { why: { key: 'polymath', vars: { count: 10 } } } });
    expect(s.persona.reason).toMatch(/^10 different interests/);
    expect(computeWrapped(list.filter((b) => b.category === 'other'), { period: 'year', now: NOW, timeZone: UTC }).interestCount).toBe(0);
  });

  it('groups custom categories by name', () => {
    const p = pickPersona({ ...base, categoryShares: { 'c-123': 0.45, other: 0.55 }, categoryNames: { 'c-123': 'Cricket & IPL' } });
    expect(p.id).toBe('sports');
    expect(p.why).toEqual({ key: 'group.sports', vars: { pct: 45 } });
    expect(pickPersona({ ...base, categoryShares: { 'c-9': 0.45, other: 0.55 }, categoryNames: { 'c-9': 'Bollywood & music' } }).id).toBe('culture');
    const why = (name: string) => pickPersona({ ...base, categoryShares: { 'c-9': 0.45, other: 0.55 }, categoryNames: { 'c-9': name } }).why?.key;
    expect(['Smart money', 'Art', 'Arts & culture', 'Esports', 'Motorsport', 'Education'].map(why)).toEqual(['group.market', 'group.culture', 'group.culture', 'group.sports', 'group.sports', 'group.learner']);
    // Part of another word is not the topic.
    for (const name of ['Transport', 'Scheduling']) expect(why(name) ?? '').not.toMatch(/^group\./);
  });

  it('breaks category ties in the reader’s own category order, whatever order the posts arrive in', () => {
    const at = Date.parse('2026-05-01T10:00:00Z');
    const list = ['design', 'dev', 'design', 'ai', 'dev', 'ai'].map((category, i) => bm(at + i * 3_600_000, { category }));
    const cats = [
      { id: 'dev', name: 'Programming', emoji: '', color: '' },
      { id: 'ai', name: 'AI & ML', emoji: '', color: '' },
      { id: 'design', name: 'Design & UI', emoji: '', color: '' },
    ];
    const ids = (l: Bookmark[], categories?: typeof cats) => computeWrapped(l, { period: 'year', now: NOW, timeZone: UTC, categories }).categories.map((c) => c.id);
    expect(ids(list, cats)).toEqual(['dev', 'ai', 'design']);
    expect(ids([...list].reverse(), cats)).toEqual(['dev', 'ai', 'design']);
    // Without the reader's list: the built-in order.
    expect(ids(list)).toEqual(['ai', 'dev', 'design']);
  });

  it('keeps every fact for the story and never repeats what a slide already said', () => {
    const s = computeWrapped(
      Array.from({ length: 120 }, (_, i) =>
        bm(Date.parse('2026-03-01T15:00:00Z') + (i % 40) * 86_400_000 + (i % 3) * 3_600_000, { author: { id: 'u', name: 'A', handle: i % 4 ? `h${i % 9}` : 'top', avatar: '', verified: false }, facets: i % 5 ? [] : ['thread'], text: 'word '.repeat(400) }),
      ),
      { period: 'year', now: NOW, timeZone: UTC },
    );
    expect(s.funFacts).toEqual(s.allFacts.slice(0, 3));
    const story = storyFacts(s).map((f) => f.id);
    expect(story.length).toBeGreaterThan(0);
    for (const told of ['author', 'growth', 'weekday', 'read', 'most-liked']) expect(story).not.toContain(told);
    expect(new Set(story).size).toBe(story.length);
  });

  it('falls back to a moderate lean, then the polymath', () => {
    expect(pickPersona({ ...base, categoryShares: { dev: 0.32, other: 0.68 } }).id).toBe('builder');
    expect(pickPersona({ ...base, categoryShares: { other: 1 } }).id).toBe('polymath');
  });

  it('is deterministic for real libraries', () => {
    const night = Array.from({ length: 40 }, (_, i) => bm(Date.UTC(2026, 1, 1 + i, 18, 30 + (i % 20)), { category: ['ai', 'news', 'humor', 'health'][i % 4]! })); // 00:00–00:20 IST
    const a = computeWrapped(night, { period: 'year', now: NOW, timeZone: IST });
    expect(a.persona.id).toBe('night-owl');
    expect(computeWrapped([...night].reverse(), { period: 'year', now: NOW, timeZone: IST }).persona).toEqual(a.persona);
    // Same saves seen from UTC happen in the evening — no night owl there.
    expect(computeWrapped(night, { period: 'year', now: NOW, timeZone: UTC }).persona.id).not.toBe('night-owl');

    const dev = Array.from({ length: 60 }, (_, i) => bm(Date.UTC(2026, 0, 2 + i, 6, 0), { category: i % 5 === 0 ? 'humor' : 'dev', read: (i % 2) as 0 | 1 }));
    expect(computeWrapped(dev, { period: 'year', now: NOW, timeZone: IST }).persona.id).toBe('builder');
  });
});

describe('posts X gave no save time for', () => {
  // What lib/ingest stores then: times counting down from the moment of the import (01:20 local, a Monday).
  const ran = Date.UTC(2026, 5, 15, 1, 20);
  const now = ran + 3_600_000;
  const undated = (n: number) => Array.from({ length: n }, (_, i) => bm(ran - 1 - i, { capturedAt: ran, author: author(i % 3 ? 'top' : `u${i}`) }));

  it('makes no claim about when from them', () => {
    const s = computeWrapped(undated(64), { period: 'all', now, timeZone: UTC });
    expect(s).toMatchObject({ total: 64, timed: 0, undated: 64, busiestHour: null, busiestWeekday: null, busiestDay: null, busiestMonth: null, streak: null, activeDays: 0, firstSaveEver: null, firstSaveLabel: null, nightShare: 0, perDay: 0 });
    expect(s.when.finding.kind).toBe('thin');
    expect(s.persona.id).not.toBe('night-owl');
    expect(hasStreak(s)).toBe(false);
    expect(s.allFacts.map((f) => f.id).filter((id) => ['big-day', 'weekday', 'night', 'first', 'growth'].includes(id))).toEqual([]);
    // Who and what are still known.
    expect(s.authors[0]).toMatchObject({ handle: 'top', count: 42 });
  });

  it('leaves them out of the shares of nights, mornings and weekends, and of the usual day', () => {
    const nights = Array.from({ length: 60 }, (_, i) => bm(Date.UTC(2026, 0, 2 + i, 23, 30), { category: 'other' }));
    const s = computeWrapped([...nights, ...undated(55)], { period: 'all', now, timeZone: UTC });
    expect(s).toMatchObject({ total: 115, timed: 60, nightShare: 1, morningShare: 0 });
    expect(s.weekendShare).toBeCloseTo(18 / 60);
    expect(s.persona).toMatchObject({ id: 'night-owl', why: { vars: { pct: 100 } } });
    // Mondays only: no quiet day with saves to compare with, so the fact is about the usual day.
    const mondays = Array.from({ length: 40 }, (_, i) => bm(Date.UTC(2026, 0, 5 + 7 * (i % 20), 12, i)));
    const fact = (list: Bookmark[]) => computeWrapped(list, { period: 'all', now, timeZone: UTC }).allFacts.find((f) => f.key === 'weekdayPower')?.vars.ratio;
    expect(fact(mondays)).toBe('7×');
    expect(fact([...mondays, ...undated(55)])).toBe('7×');
  });

  it('counts them under all time only, so the default period is not a year they were not saved in', () => {
    const list = [...undated(64), bm(Date.UTC(2026, 2, 3))];
    expect(countByPeriod(list, now, UTC)).toEqual({ year: 1, '12m': 1, '30d': 0, all: 65 });
    expect(wrappedYears(list, now, UTC)).toEqual([{ year: 2026, count: 1 }]);
    expect(computeWrapped(list, { period: 'year', now, timeZone: UTC })).toMatchObject({ total: 1, undated: 64 });
    // January opens on last year only for posts known to be from it.
    const jan = Date.UTC(2027, 0, 1, 1);
    const newYear = Array.from({ length: 20 }, (_, i) => bm(jan - 2 * 3_600_000 - i, { capturedAt: jan }));
    expect(computeWrapped(newYear, { period: 'year', now: jan, timeZone: UTC }).year).toBe(2027);
  });
});

describe('Wrapped and Insights say the same about when', () => {
  const day = 86_400_000;
  const insights = (list: Bookmark[]) => whenSaved(list);
  // No timeZone: Insights reads the clock of this machine.
  const wrapped = (list: Bookmark[]) => computeWrapped(list, { period: 'all', now: NOW });
  const local = (d: number, h: number, m = 0) => new Date(2026, 0, 1 + d, h, m).getTime();

  it.each([
    ['spread over every hour', Array.from({ length: 96 }, (_, i) => bm(local(i, (i * 5) % 24)))],
    ['every night', Array.from({ length: 60 }, (_, i) => bm(local(i, 23, i % 50)))],
    ['Thursdays', Array.from({ length: 60 }, (_, i) => bm(local(i % 3 ? i - (i % 7) : i, (i * 7) % 24)))],
    ['too few', Array.from({ length: 20 }, (_, i) => bm(local(i, 1)))],
    ['one long night', Array.from({ length: 60 }, (_, i) => bm(local(40, 1, i % 59)))],
  ])('%s', (_name, list) => {
    expect(wrapped(list).when).toEqual(insights(list));
  });

  it('gives an hour, a weekday fact or a night owl only when that stands out', () => {
    // 31% between 11 PM and 5 AM, and one hour barely ahead: what an even spread looks like.
    const even = Array.from({ length: 64 }, (_, i) => bm(NOW - i * 3 * day - ((i * 7) % 24) * 3_600_000, { category: 'other' }));
    const s = wrapped([...even, bm(new Date(2026, 1, 3, 1).getTime()), bm(new Date(2026, 1, 9, 1).getTime())]);
    expect(s.busiestHour!.count).toBeGreaterThan(0);
    expect(s.when.finding).toEqual({ kind: 'even' });
    expect([s.when.hour, s.when.day, s.when.part]).toEqual([undefined, undefined, undefined]);
    expect(s.persona.id).not.toBe('night-owl');
    expect(s.allFacts.map((f) => f.id)).not.toContain('night');
    expect(s.allFacts.map((f) => f.id)).not.toContain('weekday');

    const owl = wrapped(Array.from({ length: 60 }, (_, i) => bm(local(i, 23, i % 50), { category: 'other' })));
    expect(owl.when).toMatchObject({ part: 'night', hour: 23 });
    expect(owl.persona.id).toBe('night-owl');
    // One long night is an event, not a habit.
    const binge = wrapped(Array.from({ length: 60 }, (_, i) => bm(local(40, 1, i % 59), { category: 'other' })));
    expect(binge.persona.id).not.toBe('night-owl');
    expect(binge.persona.id).not.toBe('weekend');
  });

  it('needs well over a quarter of saves at night for the night owl', () => {
    const f: PersonaFeatures = { total: 200, perDay: 1, readShare: 0.3, nightShare: 0.31, morningShare: 0.1, weekendShare: 0.28, habit: { night: true, morning: false, weekend: false }, categoryShares: { other: 1 } };
    expect(pickPersona(f).id).not.toBe('night-owl');
    expect(pickPersona({ ...f, nightShare: 0.41 }).id).toBe('night-owl');
  });

  it('names no month, day, topic or account that only ties for first', () => {
    const list = Array.from({ length: 24 }, (_, i) => bm(local((i % 4) * 31, 12, i), { category: i % 2 ? 'ai' : 'design', author: author(i % 2 ? 'dan' : 'leo') }));
    const s = wrapped(list);
    expect(s.peak).toEqual({ month: false, day: false, bucket: undefined });
    expect(s.allFacts.map((f) => f.id)).not.toContain('big-day');
    expect(s.allFacts.map((f) => f.id)).not.toContain('author');
    expect(mostlyCategory(s)).toBeNull();
    const clear = wrapped([...list, bm(local(31, 9), { category: 'ai', author: author('dan') })]);
    expect(clear.peak).toMatchObject({ month: true, day: true });
    expect(clear.allFacts.map((f) => f.id)).toContain('author');
    expect(mostlyCategory(clear)?.id).toBe('ai');
  });
});

describe('uncategorised saves and lopsided shares', () => {
  const at = Date.UTC(2026, 2, 3, 9);
  const lib = (n: number, patch: (i: number) => Partial<Bookmark>) => computeWrapped(Array.from({ length: n }, (_, i) => bm(at + i * 86_400_000, patch(i))), { period: 'year', now: NOW, timeZone: IST });

  it('never presents "Other" as an interest', () => {
    const s = lib(10, (i) => ({ category: 'other', author: author(`u${i}`) }));
    expect(s.persona).toMatchObject({ id: 'polymath', why: { key: 'mixed' } });
    expect(s.persona.reason).not.toMatch(/interests/);
    expect(topInterest(s)).toBeNull();
    expect(shareDrafts(s).join()).not.toMatch(/mostly|Other/);
    // It keeps its row, so the percentages add up.
    expect(s.categories).toEqual([expect.objectContaining({ id: 'other', share: 1 })]);
  });

  it('leads with the first real interest, and says "mostly" only when it is', () => {
    const s = lib(20, (i) => ({ category: i < 11 ? 'other' : i < 18 ? 'sports' : 'news', author: author(`u${i}`) }));
    expect(topInterest(s)?.id).toBe('sports');
    expect(mostlyCategory(s)?.id).toBe('sports');
    expect(shareDrafts(s)[0]).toContain('mostly Sports');
    const spread = lib(20, (i) => ({ category: ['other', 'other', 'sports', 'news', 'dev', 'ai', 'health'][i % 7]!, author: author(`u${i}`) }));
    expect(topInterest(spread)).not.toBeNull();
    expect(mostlyCategory(spread)).toBeNull();
    expect(shareDrafts(spread)[0]).not.toContain('mostly');
  });

  it('says a percentage instead of a false "1 in every 2"', () => {
    const all = lib(10, () => ({ facets: ['thread'] }));
    expect(all.allFacts.find((f) => f.id === 'author')).toMatchObject({ key: 'authorMost', vars: { pct: 100 }, text: '100% of your saves were from @paulg.' });
    expect(all.allFacts.find((f) => f.id === 'threads')).toMatchObject({ key: 'threadsMost', vars: { pct: 100 }, text: '100% of your saves were threads.' });
    const half = lib(10, (i) => ({ author: author(i % 2 ? 'a' : `u${i}`), facets: i % 2 ? ['thread'] : [] }));
    expect(half.allFacts.find((f) => f.id === 'author')).toMatchObject({ key: 'author', vars: { every: 2 } });
    expect(half.allFacts.find((f) => f.id === 'threads')).toMatchObject({ key: 'threads', vars: { every: 2 } });
  });
});

describe('what was opened in twtdash', () => {
  const at = Date.UTC(2026, 2, 3, 9);
  /** `n` posts with no known save time (so no streak), `read` of them opened. */
  const lib = (n: number, read: number, timed = false) =>
    computeWrapped(
      Array.from({ length: n }, (_, i) => bm(timed ? at + i * 60_000 : NaN, { read: i < read ? 1 : 0, metrics: { likes: 5000, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 } })),
      { period: 'all', now: NOW, timeZone: UTC },
    );
  const opened = (s: WrappedStats) => s.allFacts.find((f) => f.id === 'read');

  it('never prints 0%, also when a few opened posts round down to it', () => {
    for (const s of [lib(300, 0), lib(300, 1)]) {
      expect(opened(s)).toBeUndefined();
      expect(hasStreakSlide(s)).toBe(false);
      // The slide that names the most-liked post is not shown, so the last slide may.
      expect(storyFacts(s).map((f) => f.id)).toContain('most-liked');
    }
    const some = lib(300, 6);
    expect(opened(some)?.text).toBe('You opened 2% of your saves in twtdash.');
    expect(hasStreakSlide(some)).toBe(true);
    expect(storyFacts(some).map((f) => f.id)).not.toContain('most-liked');
  });

  it('gives the Hoarder no 0% either', () => {
    const why = (readShare: number) => pickPersona({ total: 4000, perDay: 11, readShare, nightShare: 0, morningShare: 0, weekendShare: 0, habit: { night: false, morning: false, weekend: false }, categoryShares: { other: 1 } }).why;
    expect(why(0).key).toBe('hoarder');
    expect(t('wrapped.why.hoarder', why(0.001).vars)).toBe('11 saves a day, and less than 1% opened in twtdash');
    expect(t('wrapped.why.hoarder', why(0.02).vars)).toBe('11 saves a day, and only 2% opened in twtdash');
  });

  it('keeps the slide for a streak alone', () => {
    expect(hasStreakSlide(lib(300, 0, true))).toBe(true);
  });
});

describe('which posts count as bookmarks', () => {
  it('leaves out a post that is only a like, and keeps one that was removed from X', () => {
    expect(isLikeOnly({ sources: ['like'] })).toBe(true);
    for (const sources of [['bookmark'], ['bookmark', 'like'], ['like', 'bookmark'], []] as Bookmark['sources'][]) expect(isLikeOnly({ sources })).toBe(false);
  });
});

describe('fun facts and sharing', () => {
  function rich(): WrappedStats {
    const list: Bookmark[] = [];
    for (let i = 0; i < 120; i++) {
      const d = new Date(Date.UTC(2026, 0, 4)); // a Sunday
      const dayOffset = i % 3 === 0 ? 0 : (i % 7) + 1; // lots of Sundays
      d.setUTCDate(d.getUTCDate() + Math.floor(i / 7) * 7 + (dayOffset % 7));
      list.push(
        bm(d.getTime() + 10 * 3_600_000, {
          author: i % 4 === 0 ? author('karpathy', 'Andrej Karpathy') : author(`a${i}`),
          category: i % 3 ? 'ai' : 'learning',
          metrics: { likes: i * 1000, retweets: 0, replies: 0, quotes: 0, views: i * 10_000, bookmarks: 0 },
        }),
      );
    }
    return computeWrapped(list, { period: 'year', now: NOW, timeZone: UTC });
  }

  it('produces two or three ranked facts', () => {
    const s = rich();
    expect(s.funFacts.length).toBeGreaterThanOrEqual(2);
    expect(s.funFacts.length).toBeLessThanOrEqual(3);
    const ids = s.funFacts.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    const author = s.funFacts.find((f) => f.id === 'author');
    expect(author?.text).toMatch(/^@karpathy got 30 of your saves — 1 in every 4\.$/);
    expect(author?.mentionsAuthor).toBe(true);
    const weekday = s.funFacts.find((f) => f.id === 'weekday');
    expect(weekday?.text).toMatch(/more on Sundays than on/);
    const sorted = [...s.funFacts].sort((a, b) => b.score - a.score);
    expect(s.funFacts).toEqual(sorted);
  });

  it('builds a share post within 250 characters', () => {
    const s = rich();
    const text = buildShareText(s);
    expect(text.length).toBeLessThanOrEqual(250);
    expect(text).toContain(s.persona.name);
    expect(text).toContain(s.categories[0]!.name);
    expect(text).toContain('Made with twtdash');
    expect(text).toContain('https://twtdash.vercel.app');
    expect(shareIntentUrl(s)).toMatch(/^https:\/\/x\.com\/intent\/post\?text=/);
    expect(decodeURIComponent(shareIntentUrl(s).split('text=')[1]!)).toBe(text);

    for (const id of Object.keys(PERSONAS) as PersonaId[]) {
      const long: WrappedStats = {
        ...s,
        total: 1_234_567,
        persona: { ...PERSONAS[id], reason: '', why: { key: 'firstSave', vars: {} } },
        categories: [{ id: 'x', name: 'An Extremely Long Custom Category Name That Goes On And On Forever And Ever', emoji: '🏏', color: '#000', count: 1, share: 1 }],
      };
      const t = buildShareText(long);
      expect(t.length).toBeLessThanOrEqual(250);
      expect(t).toContain(PERSONAS[id].name);
      expect(t).toContain('https://twtdash.vercel.app');
    }
  });
});

describe('performance', () => {
  function synthetic(n: number): Bookmark[] {
    let s = 7;
    const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const cats = ['ai', 'dev', 'design', 'startups', 'finance', 'crypto', 'health', 'learning', 'humor', 'news'];
    const facets: Facet[][] = [[], ['media', 'image'], ['link'], ['thread'], ['long']];
    const authors = Array.from({ length: 800 }, (_, i) => author(`user_${i}`, `User ${i}`));
    return Array.from({ length: n }, (_, i) =>
      bm(NOW - Math.floor(rand() * 4 * 365 * 86_400_000), {
        id: `perf${i}`,
        category: cats[Math.floor(rand() * cats.length)]!,
        author: authors[Math.floor(Math.pow(rand(), 2) * authors.length)]!,
        facets: facets[Math.floor(rand() * facets.length)]!,
        read: (rand() < 0.3 ? 1 : 0) as 0 | 1,
        metrics: { likes: Math.floor(rand() * 50_000), retweets: 0, replies: 0, quotes: 0, views: Math.floor(rand() * 1e6), bookmarks: 0 },
      }),
    );
  }

  // Timing test: opt in with PERF_TESTS=1 (load-sensitive under parallel test workers).
  it.skipIf(!process.env.PERF_TESTS)('computes 50k posts in well under 200ms', () => {
    const list = synthetic(50_000);
    // Warm up the JIT and ICU's time-zone data (first Intl call costs ~100ms on its own).
    computeWrapped(list, { period: 'all', now: NOW });
    computeWrapped(list, { period: 'all', now: NOW, timeZone: IST });
    for (const timeZone of [undefined, IST]) {
      for (const period of ['year', 'all'] as const) {
        const t0 = performance.now();
        const s = computeWrapped(list, { period, now: NOW, timeZone });
        const ms = performance.now() - t0;
        expect(s.total).toBeGreaterThan(0);
        expect(ms).toBeLessThan(200);
      }
    }
  });
});
