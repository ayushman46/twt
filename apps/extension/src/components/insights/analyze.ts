/**
 * What the Insights page says about a library. Pure: every sentence on the page comes from a finding
 * here, and a finding is only made when the numbers carry it. Calendar maths is in local time.
 */
import { addDays, addMonths, addWeeks, addYears, differenceInCalendarDays, formatISO, startOfDay, startOfMonth, startOfWeek, startOfYear, subDays, subMonths } from 'date-fns';
import { clearPeak, neverOpened, PARTS, RANK_MIN, whenCounter, type Ranked, type When } from '@/lib/habits';
import { savedTimeKnown } from '@/lib/saved-time';
import type { Bookmark, Facet } from '@/lib/types';

export { leader, PART_ORDER, PARTS, WHEN_MIN, type Leader, type Part, type Ranked, type When } from '@/lib/habits';

/** Hours in one block of the week grid when the saves are too few for single hours. */
export const BLOCK = 3;

/**
 * The week in 3-hour blocks, or null when single hours are worth showing: some hour of the week holds five
 * saves or more, or the headline is about a time of day. A handful of ones over 168 cells reads as noise.
 */
export function weekBlocks({ hours, finding }: Pick<When, 'hours' | 'finding'>): number[][] | null {
  if ((finding.kind !== 'even' && finding.kind !== 'day') || hours.some((row) => row.some((n) => n >= 5))) return null;
  return hours.map((row) => Array.from({ length: 24 / BLOCK }, (_, i) => row.slice(i * BLOCK, (i + 1) * BLOCK).reduce((a, b) => a + b, 0)));
}

/**
 * Whether the headline talks about this cell of the week grid. Rows are clock days, but the small hours count
 * with the evening before: "Sunday nights" are Sunday from 9 pm and Monday until 5 am.
 */
export function namedCell(finding: When['finding'], day: number, hour: number): boolean {
  const own = hour < 5 ? (day + 6) % 7 : day;
  const onDay = (finding.kind === 'cell' || finding.kind === 'day') && finding.day === own;
  const onHour = (finding.kind === 'cell' || finding.kind === 'part') && PARTS[finding.part].includes(hour);
  return finding.kind === 'cell' ? onDay && onHour : onDay || onHour;
}

export type Range = '30d' | '90d' | '12m' | 'all';
export type Unit = 'day' | 'week' | 'month' | 'year';

const MONDAY = { weekStartsOn: 1 } as const;

/** Whole days, weeks or months, so the first column is never a cut-off one that looks like a quiet period. */
export function rangeStart(range: Range, now: number): number {
  if (range === '30d') return startOfDay(subDays(now, 29)).getTime();
  if (range === '90d') return startOfWeek(subDays(now, 89), MONDAY).getTime();
  if (range === '12m') return startOfMonth(subMonths(now, 11)).getTime();
  return -Infinity;
}

const RANGE_IDS: readonly string[] = ['30d', '90d', '12m', 'all'] satisfies Range[];

/** The range an address asks for (`#/insights?range=all`), if it names one. */
export function rangeOf(hash: string): Range | undefined {
  const id = new URLSearchParams(hash.split('?')[1] ?? '').get('range');
  return id !== null && RANGE_IDS.includes(id) ? (id as Range) : undefined;
}

/** A year, unless X gave no save time for most of the library: then a year would hold next to nothing. */
export function defaultRange(bookmarks: readonly Bookmark[]): Range {
  let dated = 0;
  for (const b of bookmarks) if (savedTimeKnown(b)) dated++;
  return dated * 2 >= bookmarks.length ? '12m' : 'all';
}

/** The library search for the posts saved in a range. */
export function rangeQuery(range: Range, now: number): string {
  return range === 'all' ? '' : `saved:${formatISO(rangeStart(range, now), { representation: 'date' })}`;
}

export interface Selection {
  /** Posts the page counts. */
  posts: Bookmark[];
  /** Those with a real save time: only they can say anything about when. */
  timed: Bookmark[];
  /** Posts left out of this range because X never said when they were saved. */
  undated: number;
}

export function select(bookmarks: readonly Bookmark[], range: Range, now: number): Selection {
  const start = rangeStart(range, now);
  const posts: Bookmark[] = [];
  const timed: Bookmark[] = [];
  let undated = 0;
  for (const b of bookmarks) {
    if (!savedTimeKnown(b)) {
      undated++;
      if (range === 'all') posts.push(b);
    } else if (b.savedAt >= start && b.savedAt <= now) {
      posts.push(b);
      timed.push(b);
    }
  }
  return { posts, timed, undated };
}

/* ------------------------------------------------------------- Over time */

export interface Bucket {
  start: number;
  /** Exclusive. */
  end: number;
  count: number;
  /** The period is still running: its count will grow, so it is never compared as if it were whole. */
  partial: boolean;
}

export interface Timeline {
  unit: Unit;
  buckets: Bucket[];
}

/** Each step lands on the start of its period again: where clocks change at midnight, that day starts at 01:00 and the next ones do not. */
const STEP: Record<Unit, { floor: (t: number) => Date; next: (d: Date) => Date }> = {
  day: { floor: startOfDay, next: (d) => startOfDay(addDays(d, 1)) },
  week: { floor: (t) => startOfWeek(t, MONDAY), next: (d) => startOfWeek(addWeeks(d, 1), MONDAY) },
  month: { floor: startOfMonth, next: (d) => startOfMonth(addMonths(d, 1)) },
  year: { floor: startOfYear, next: (d) => startOfYear(addYears(d, 1)) },
};

export function timeline(timed: readonly Bookmark[], range: Range, now: number): Timeline {
  let first = Infinity;
  for (const b of timed) if (b.savedAt < first) first = b.savedAt;
  if (!Number.isFinite(first)) return { unit: 'month', buckets: [] };
  const days = differenceInCalendarDays(now, first);
  const unit: Unit = range === '30d' ? 'day' : range === '90d' ? 'week' : range === '12m' ? 'month' : days < 32 ? 'day' : days < 120 ? 'week' : days < 6 * 366 ? 'month' : 'year';
  const { floor, next } = STEP[unit];
  // Start at the first save in view: empty columns before it would only say the library is young.
  const buckets: Bucket[] = [];
  for (let d = floor(first); d.getTime() <= now; d = next(d)) buckets.push({ start: d.getTime(), end: next(d).getTime(), count: 0, partial: next(d).getTime() > now });
  for (const b of timed) {
    let lo = 0;
    let hi = buckets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (buckets[mid]!.start <= b.savedAt) lo = mid;
      else hi = mid - 1;
    }
    buckets[lo]!.count++;
  }
  return { unit, buckets };
}

export type TimeFinding = { kind: 'thin' } | { kind: 'peak'; index: number; soFar: boolean } | { kind: 'even' };

/** The one period with the most saves, if there is one. The running period can only win outright. */
export function timeFinding({ buckets }: Timeline): TimeFinding {
  const total = buckets.reduce((s, b) => s + b.count, 0);
  if (total < RANK_MIN || buckets.length < 3) return { kind: 'thin' };
  const index = clearPeak(buckets.map((b) => b.count));
  return index === undefined ? { kind: 'even' } : { kind: 'peak', index, soFar: buckets[index]!.partial };
}

/**
 * The average of saves per finished period. Undefined with fewer than two of them, and where it would describe no period there is:
 * a library that came in at once has "0.3 a month" beside a month of 20.
 */
export function usualRate({ buckets }: Timeline): number | undefined {
  // The first column starts with the first save, so it may be a part of a period too.
  const whole = buckets.slice(1).filter((b) => !b.partial);
  if (whole.length < 2) return undefined;
  const mean = (list: typeof whole) => list.reduce((s, b) => s + b.count, 0) / list.length;
  const rate = mean(whole);
  const middle = whole.map((b) => b.count).sort((a, b) => a - b)[Math.floor(whole.length / 2)]!;
  return rate >= 1 && middle * 2 >= rate && mean([buckets[0]!, ...whole]) <= rate * 2 ? rate : undefined;
}

/* ------------------------------------------------------------------ When */

export function whenSaved(timed: readonly Bookmark[]): When {
  const { add, result } = whenCounter();
  for (const b of timed) {
    const at = new Date(b.savedAt);
    add(Math.floor((b.savedAt - at.getTimezoneOffset() * 60_000) / 86_400_000), at.getHours());
  }
  return result();
}

/* ----------------------------------------------------------------- News */

export interface Shift {
  category: string;
  /** Posts on it among the last `of`, and among the `beforeOf` before those. */
  count: number;
  of: number;
  before: number;
  beforeOf: number;
}

/** So few saves can be one evening of reading. */
const LATELY = 20;

/**
 * A topic that takes up far more of the latest saves than of those before: what someone has got into. Only when it is at least
 * a quarter of them, twice its earlier share, and too much for chance even with fifteen topics to choose from. `skip`: posts nobody sorted.
 */
export function topicShift(timed: readonly Bookmark[], skip: string): Shift | undefined {
  if (timed.length < LATELY * 3) return undefined;
  const byTime = [...timed].sort((a, b) => b.savedAt - a.savedAt);
  const of = Math.min(100, Math.max(LATELY, Math.floor(timed.length / 5)));
  const beforeOf = byTime.length - of;
  const now = new Map<string, number>();
  const then = new Map<string, number>();
  byTime.forEach((b, i) => {
    const m = i < of ? now : then;
    m.set(b.category, (m.get(b.category) ?? 0) + 1);
  });
  let best: Shift | undefined;
  let most = 0;
  for (const [category, count] of now) {
    if (category === skip) continue;
    const before = then.get(category) ?? 0;
    const [p, q] = [count / of, before / beforeOf];
    const all = (count + before) / byTime.length;
    const z = (p - q) / Math.sqrt(all * (1 - all) * (1 / of + 1 / beforeOf) || 1);
    if (p >= 0.25 && p >= q * 2 && z >= 3 && z > most) {
      most = z;
      best = { category, count, of, before, beforeOf };
    }
  }
  return best;
}

/* --------------------------------------------------------------- Ranked */

const sorted = (m: Map<string, number>): Ranked[] => [...m].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));

export interface Person extends Ranked {
  name: string;
  avatar: string;
}

export interface Makeup {
  topics: Ranked[];
  people: Person[];
  /** How many different people. */
  peopleCount: number;
  /** Links, images, threads…; a post can be in several. `text` is words alone. */
  kinds: Ranked[];
  read: number;
  popular: Bookmark[];
}

export function makeup(posts: readonly Bookmark[]): Makeup {
  const topics = new Map<string, number>();
  const kinds = new Map<string, number>();
  const people = new Map<string, Person>();
  let read = 0;
  let text = 0;
  const popular: Bookmark[] = [];
  for (const b of posts) {
    topics.set(b.category, (topics.get(b.category) ?? 0) + 1);
    const id = b.author.handle.toLowerCase();
    const p = people.get(id);
    if (p) p.count++;
    // Nobody knows who posted it: that is not one person.
    else if (id) people.set(id, { key: b.author.handle, name: b.author.name || `@${b.author.handle}`, avatar: b.author.avatar, count: 1 });
    // "media" repeats images, videos and GIFs; being a reply says nothing about what is in it.
    for (const f of b.facets as Facet[]) if (f !== 'media' && f !== 'reply') kinds.set(f, (kinds.get(f) ?? 0) + 1);
    if (!b.media.length && !b.links.length && !b.card && !b.quoted && !b.poll && !b.article) text++;
    if (!neverOpened(b)) read++;
    if (b.metrics.likes > 0 && (popular.length < 5 || b.metrics.likes > popular[4]!.metrics.likes)) {
      popular.push(b);
      popular.sort((x, y) => y.metrics.likes - x.metrics.likes);
      if (popular.length > 5) popular.pop();
    }
  }
  if (text) kinds.set('text', text);
  return {
    topics: sorted(topics),
    people: [...people.values()].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1)),
    peopleCount: people.size,
    kinds: sorted(kinds),
    read,
    popular,
  };
}
