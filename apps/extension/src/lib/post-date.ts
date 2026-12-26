import { savedTimeKnown, type Dated } from './saved-time';
import type { SortKey } from './query';
import type { Bookmark } from './types';

export type DateBasis = 'saved' | 'posted';

/**
 * Which date a list of posts shows. This is a library of saves, so it is the day a post was saved,
 * unless the list is in order of posting: then the dates follow that order.
 */
export const dateBasis = (sort: SortKey): DateBasis => (sort === 'newest' || sort === 'oldest' ? 'posted' : 'saved');

export type SortMetric = 'likes' | 'views';

/** The number a list is in order of, if it is: its posts show that in the place of their date. */
export const sortMetric = (sort: SortKey): SortMetric | undefined => (sort === 'likes' || sort === 'likes-asc' ? 'likes' : sort === 'views' || sort === 'views-asc' ? 'views' : undefined);

/** The one date shown beside a post, on every screen. The saved date when it is really known, else the posted date. */
export function postDate(b: Dated, by: DateBasis = 'saved'): { at: number; basis: DateBasis } {
  return by === 'saved' && savedTimeKnown(b) ? { at: b.savedAt, basis: 'saved' } : { at: b.createdAt, basis: 'posted' };
}

/** A run of consecutive posts under one date heading of the list. `at` is the date of its first post (it names the month). */
export interface DateGroup {
  kind: 'today' | 'yesterday' | 'week' | 'month' | 'unknown';
  at: number;
}

const WEEK = 7 * 86_400_000;

/** The orders that run by date, so a heading over a run of posts means something. */
const BY_DATE: ReadonlySet<SortKey> = new Set(['saved', 'saved-asc', 'newest', 'oldest']);

/**
 * The date headings of a list already sorted by `sort`: the id of each run's first post, and what the run is.
 * It groups by the very date each row shows ("6d" is in the last 7 days, "Dec 18" is under its month). Posts
 * whose save time is not known sit where the import put them, so they get a heading of their own; when that
 * would happen in more than one place the headings would say nothing, and there are none.
 */
export function dateGroups(items: ReadonlyArray<Dated & Pick<Bookmark, 'id'>>, sort: SortKey, now = Date.now()): Map<string, DateGroup> {
  const groups = new Map<string, DateGroup>();
  if (!BY_DATE.has(sort)) return groups;
  const day = new Date(now);
  const today = day.setHours(0, 0, 0, 0);
  // By the calendar, not minus 24 hours: a day is an hour longer or shorter when the clocks change.
  const yesterday = day.setDate(day.getDate() - 1);
  const by = dateBasis(sort);
  let last = '';
  let unknown = 0;
  for (const b of items) {
    const { at, basis } = postDate(b, by);
    let kind: DateGroup['kind'];
    let run: string;
    if (basis !== by) kind = run = 'unknown';
    else if (at >= today) kind = run = 'today';
    else if (at >= yesterday) kind = run = 'yesterday';
    else if (at > now - WEEK) kind = run = 'week';
    else {
      kind = 'month';
      const d = new Date(at);
      run = `${d.getFullYear()}-${d.getMonth()}`;
    }
    if (run === last) continue;
    last = run;
    if (kind === 'unknown' && ++unknown > 1) return new Map();
    groups.set(b.id, { kind, at });
  }
  return groups;
}
