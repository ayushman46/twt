/**
 * What a library's numbers are strong enough to say. Insights and Wrapped both ask here, so one can
 * never call a day, an hour or an account "yours" while the other says that nothing stands out.
 */

/** Never opened in twtdash. Posts filed as read by the first import (Bookmark.imported) were not read here. */
export const neverOpened = (b: { read: 0 | 1; imported?: 1 }): boolean => !b.read || b.imported === 1;

/** Fewer posts than this and no period, topic or account is called the top one. */
export const RANK_MIN = 10;
/** Fewer than this and any pattern in the week would be chance. */
export const WHEN_MIN = 30;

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

export interface When {
  total: number;
  /** [weekday, Monday = 0][hour] as the clock said. */
  hours: number[][];
  /** [weekday, Monday = 0][part], the small hours counted with the evening before. */
  parts: Array<Record<Part, number>>;
  /** The most precise thing that stands out. */
  finding: { kind: 'thin' } | { kind: 'cell'; day: number; part: Part; count: number } | { kind: 'day'; day: number; count: number } | { kind: 'part'; part: Part; count: number } | { kind: 'even' };
  /** The weekday (Monday = 0) that stands out as a whole, if one does. */
  day?: number;
  /** The part of the day that stands out over the whole week, if one does. */
  part?: Part;
  /** The one hour that leads within that part. Only when the part is the finding: it says the same thing, closer. */
  hour?: number;
}

/** Whether the leader is ahead by more than the wobble you would expect between two such counts. */
const ahead = (top: number, second: number) => top - second >= 1.5 * Math.sqrt(top + second);

const mod7 = (n: number) => ((n % 7) + 7) % 7;

/** Counts saves by weekday and hour. `localDay` is the day in the reader's zone, in days since 1 January 1970. */
export function whenCounter(): { add: (localDay: number, hour: number) => void; result: () => When } {
  const hours = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const parts = Array.from({ length: 7 }, () => ({ morning: 0, afternoon: 0, evening: 0, night: 0 }));
  /** The dates behind each day, part and hour: one long evening is an event, not a habit. */
  const dates = new Map<string, Set<number>>();
  const seen = (key: string, date: number) => {
    const set = dates.get(key);
    if (set) set.add(date);
    else dates.set(key, new Set([date]));
  };
  let total = 0;

  const add = (localDay: number, hour: number) => {
    total++;
    hours[mod7(localDay + 3)]![hour]!++; // 1 January 1970 was a Thursday
    const date = hour < 5 ? localDay - 1 : localDay;
    const own = mod7(date + 3);
    const part = PART_OF[hour]!;
    parts[own]![part]++;
    seen(`${own}`, date);
    seen(part, date);
    seen(`${own}${part}`, date);
    seen(`h${hour}`, date);
  };

  type Row = { key: string; count: number; /** Its share of the week's hours. */ share: number };
  const winner = (rows: Row[]): Row | undefined => {
    const [a, b] = [...rows].sort((x, y) => y.count - x.count);
    // Ahead of the next, more than its hours alone would give it, and on at least three dates.
    return a && b && ahead(a.count, b.count) && a.count >= 1.3 * a.share * total && (dates.get(a.key)?.size ?? 0) >= 3 ? a : undefined;
  };

  const result = (): When => {
    const base = { total, hours, parts };
    if (total < WHEN_MIN) return { ...base, finding: { kind: 'thin' } };
    const cell = winner(parts.flatMap((row, d) => PART_ORDER.map((p) => ({ key: `${d}${p}`, count: row[p], share: PARTS[p].length / 168 }))));
    const dayRow = winner(parts.map((row, d) => ({ key: `${d}`, count: PART_ORDER.reduce((s, p) => s + row[p], 0), share: 1 / 7 })));
    const partRow = winner(PART_ORDER.map((p) => ({ key: p, count: parts.reduce((s, row) => s + row[p], 0), share: PARTS[p].length / 24 })));
    const day = dayRow && Number(dayRow.key);
    const part = partRow?.key as Part | undefined;
    const known = { ...base, day, part };
    if (cell) return { ...known, finding: { kind: 'cell', day: Number(cell.key[0]), part: cell.key.slice(1) as Part, count: cell.count } };
    if (dayRow) return { ...known, finding: { kind: 'day', day: day!, count: dayRow.count } };
    if (!partRow) return { ...known, finding: { kind: 'even' } };
    const top = winner(Array.from({ length: 24 }, (_, h) => ({ key: `h${h}`, count: hours.reduce((s, row) => s + row[h]!, 0), share: 1 / 24 })));
    const hour = top && Number(top.key.slice(1));
    return { ...known, hour: hour !== undefined && PART_OF[hour] === part ? hour : undefined, finding: { kind: 'part', part: part!, count: partRow.count } };
  };
  return { add, result };
}

/** Index of the one count above all others, or undefined for a tie or too few posts. */
export function clearPeak(counts: readonly number[]): number | undefined {
  let index = 0;
  let total = 0;
  let ties = 0;
  counts.forEach((n, i) => {
    total += n;
    if (n > counts[index]!) {
      index = i;
      ties = 0;
    } else if (i !== index && n === counts[index]!) ties++;
  });
  return total < RANK_MIN || ties || counts[index]! < 3 ? undefined : index;
}

export interface Ranked {
  key: string;
  count: number;
}

export type Leader<T extends { count: number } = Ranked> = { kind: 'thin' } | { kind: 'one'; top: T } | { kind: 'two'; top: T; second: T } | { kind: 'even' };

/** Who or what comes first in a list sorted by count: one name, a tie of two, or nobody. */
export function leader<T extends { count: number }>(rows: readonly T[], total: number): Leader<T> {
  if (total < RANK_MIN) return { kind: 'thin' };
  const [a, b, c] = rows;
  if (!a || a.count < 3) return { kind: 'even' };
  if (!b || a.count > b.count) return { kind: 'one', top: a };
  return c && c.count === a.count ? { kind: 'even' } : { kind: 'two', top: a, second: b };
}
