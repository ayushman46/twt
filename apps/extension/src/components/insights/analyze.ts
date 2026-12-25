/**
 * What the Insights page says about a library. Pure: every sentence on the page comes from a finding
 * here, and a finding is only made when the numbers carry it. Calendar maths is in local time.
 */
import { addDays, addMonths, addWeeks, addYears, differenceInCalendarDays, startOfDay, startOfMonth, startOfWeek, startOfYear, subDays, subMonths } from 'date-fns';
import { savedTimeKnown } from '@/components/home/saved-time';
import type { Bookmark, Facet } from '@/lib/types';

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

const STEP: Record<Unit, { floor: (t: number) => Date; next: (d: Date) => Date }> = {
  day: { floor: startOfDay, next: (d) => addDays(d, 1) },
  week: { floor: (t) => startOfWeek(t, MONDAY), next: (d) => addWeeks(d, 1) },
  month: { floor: startOfMonth, next: (d) => addMonths(d, 1) },
  year: { floor: startOfYear, next: (d) => addYears(d, 1) },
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
  if (total < 10 || buckets.length < 3) return { kind: 'thin' };
  let index = 0;
  let ties = 0;
  buckets.forEach((b, i) => {
    if (b.count > buckets[index]!.count) {
      index = i;
      ties = 0;
    } else if (i !== index && b.count === buckets[index]!.count) ties++;
  });
  if (ties || buckets[index]!.count < 3) return { kind: 'even' };
  return { kind: 'peak', index, soFar: buckets[index]!.partial };
}

/** Saves per finished period. Undefined with fewer than two of them. */
export function usualRate({ buckets }: Timeline): number | undefined {
  // The first column starts with the first save, so it may be a part of a period too.
  const whole = buckets.slice(1).filter((b) => !b.partial);
  return whole.length < 2 ? undefined : whole.reduce((s, b) => s + b.count, 0) / whole.length;
}

/* ------------------------------------------------------------------ When */

export type Part = 'morning' | 'afternoon' | 'evening' | 'night';
/** Hours of each part. The small hours belong to the night before: 1 am on Monday is Sunday night. */
export const PARTS: Record<Part, number[]> = {
  morning: [5, 6, 7, 8, 9, 10, 11],
  afternoon: [12, 13, 14, 15, 16],
  evening: [17, 18, 19, 20],
  night: [21, 22, 23, 0, 1, 2, 3, 4],
};
export const PART_ORDER: Part[] = ['morning', 'afternoon', 'evening', 'night'];
const PART_OF = Array.from({ length: 24 }, (_, h) => PART_ORDER.find((p) => PARTS[p].includes(h))!);

/** Fewer than this and any pattern in the week would be chance. */
export const WHEN_MIN = 30;

export interface When {
  total: number;
  /** [weekday, Monday = 0][hour] as the clock said. */
  hours: number[][];
  /** [weekday, Monday = 0][part], the small hours counted with the evening before. */
  parts: Array<Record<Part, number>>;
  finding: { kind: 'thin' } | { kind: 'cell'; day: number; part: Part; count: number } | { kind: 'day'; day: number; count: number } | { kind: 'part'; part: Part; count: number } | { kind: 'even' };
}

/** Whether the leader is ahead by more than the wobble you would expect between two such counts. */
const ahead = (top: number, second: number) => top - second >= 1.5 * Math.sqrt(top + second);

export function whenSaved(timed: readonly Bookmark[]): When {
  const hours = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const parts = Array.from({ length: 7 }, () => ({ morning: 0, afternoon: 0, evening: 0, night: 0 }));
  /** The dates behind each day and part: one long evening is an event, not a habit. */
  const dates = new Map<string, Set<number>>();
  for (const b of timed) {
    const at = new Date(b.savedAt);
    const h = at.getHours();
    const day = (at.getDay() + 6) % 7;
    hours[day]![h]!++;
    const part = PART_OF[h]!;
    const own = h < 5 ? (day + 6) % 7 : day;
    parts[own]![part]++;
    const date = Math.floor((b.savedAt - at.getTimezoneOffset() * 60_000 - (h < 5 ? 86_400_000 : 0)) / 86_400_000);
    for (const key of [`${own}`, part, `${own}${part}`]) {
      let set = dates.get(key);
      if (!set) dates.set(key, (set = new Set()));
      set.add(date);
    }
  }
  const total = timed.length;
  const base = { total, hours, parts };
  if (total < WHEN_MIN) return { ...base, finding: { kind: 'thin' } };

  type Row = { key: string; count: number; /** Its share of the week's hours. */ share: number };
  const winner = (rows: Row[]): Row | undefined => {
    const [a, b] = [...rows].sort((x, y) => y.count - x.count);
    // Ahead of the next, more than its hours alone would give it, and on at least three dates.
    return a && b && ahead(a.count, b.count) && a.count >= 1.3 * a.share * total && (dates.get(a.key)?.size ?? 0) >= 3 ? a : undefined;
  };
  const cells = parts.flatMap((row, d) => PART_ORDER.map((p) => ({ key: `${d}${p}`, count: row[p], share: PARTS[p].length / 168 })));
  const cell = winner(cells);
  if (cell) return { ...base, finding: { kind: 'cell', day: Number(cell.key[0]), part: cell.key.slice(1) as Part, count: cell.count } };
  const day = winner(parts.map((row, d) => ({ key: `${d}`, count: PART_ORDER.reduce((s, p) => s + row[p], 0), share: 1 / 7 })));
  if (day) return { ...base, finding: { kind: 'day', day: Number(day.key), count: day.count } };
  const part = winner(PART_ORDER.map((p) => ({ key: p, count: parts.reduce((s, row) => s + row[p], 0), share: PARTS[p].length / 24 })));
  if (part) return { ...base, finding: { kind: 'part', part: part.key as Part, count: part.count } };
  return { ...base, finding: { kind: 'even' } };
}

/* --------------------------------------------------------------- Ranked */

export interface Ranked {
  key: string;
  count: number;
}

export type Leader = { kind: 'thin' } | { kind: 'one'; top: Ranked } | { kind: 'two'; top: Ranked; second: Ranked } | { kind: 'even' };

/** Who or what comes first in a list sorted by count: one name, a tie of two, or nobody. */
export function leader(rows: readonly Ranked[], total: number): Leader {
  if (total < 10) return { kind: 'thin' };
  const [a, b, c] = rows;
  if (!a || a.count < 3) return { kind: 'even' };
  if (!b || a.count > b.count) return { kind: 'one', top: a };
  return c && c.count === a.count ? { kind: 'even' } : { kind: 'two', top: a, second: b };
}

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
    else people.set(id, { key: b.author.handle, name: b.author.name || `@${b.author.handle}`, avatar: b.author.avatar, count: 1 });
    // "media" repeats images, videos and GIFs; being a reply says nothing about what is in it.
    for (const f of b.facets as Facet[]) if (f !== 'media' && f !== 'reply') kinds.set(f, (kinds.get(f) ?? 0) + 1);
    if (!b.media.length && !b.links.length && !b.card && !b.quoted) text++;
    if (b.read) read++;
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
