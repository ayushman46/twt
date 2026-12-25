import { describe, expect, it } from 'vitest';
import { parseQuery } from '@/lib/query';
import { dateBasis, dateGroups, postDate } from '@/lib/post-date';
import { withoutFilters } from '@/views/LibraryView';

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 24, 12);
/** Saved a day after it was posted, and imported a week later. */
const known = { createdAt: now - 48 * HOUR, savedAt: now - 24 * HOUR, capturedAt: now + 7 * 24 * HOUR, sortIndex: undefined };
/** X gave no bookmark time: the import handed out one just before it ran. */
const unknown = { ...known, savedAt: now - HOUR, capturedAt: now };

describe('which date a post shows', () => {
  it('shows the saved date in every order but the two by posting date', () => {
    expect(dateBasis('saved')).toBe('saved');
    expect(dateBasis('saved-asc')).toBe('saved');
    expect(dateBasis('relevance')).toBe('saved');
    expect(dateBasis('likes')).toBe('saved');
    expect(dateBasis('newest')).toBe('posted');
    expect(dateBasis('oldest')).toBe('posted');
  });

  it('never shows an invented saved time', () => {
    expect(postDate(known)).toEqual({ at: known.savedAt, basis: 'saved' });
    expect(postDate(known, 'posted')).toEqual({ at: known.createdAt, basis: 'posted' });
    expect(postDate(unknown)).toEqual({ at: unknown.createdAt, basis: 'posted' });
  });
});

describe('date headings of the list', () => {
  /** Local time, like the headings: Thursday 24 December 2026, 10:00. */
  const at = new Date(2026, 11, 24, 10).getTime();
  const DAY = 24 * HOUR;
  /** Saved at `savedAt`, imported long after: a save time that is known. */
  const post = (id: string, savedAt: number, createdAt = savedAt - HOUR) => ({ id, savedAt, createdAt, capturedAt: savedAt + 400 * DAY, sortIndex: undefined });
  const guess = (id: string, savedAt: number) => ({ id, savedAt, createdAt: savedAt - 300 * DAY, capturedAt: savedAt + HOUR, sortIndex: undefined });
  const runs = (l: ReturnType<typeof post>[], sort: Parameters<typeof dateGroups>[1] = 'saved', now = at) => [...dateGroups(l, sort, now)].map(([id, g]) => `${id}:${g.kind}`);
  const local = (...a: [number, number, number, number?, number?, number?]) => new Date(...(a as [number, number, number])).getTime();

  it('changes at local midnight', () => {
    const l = [post('a', local(2026, 11, 24, 0, 0)), post('b', local(2026, 11, 24, 0, 0) - 1), post('c', local(2026, 11, 23, 0, 0)), post('d', local(2026, 11, 23, 0, 0) - 1)];
    expect(runs(l)).toEqual(['a:today', 'b:yesterday', 'd:week']);
  });

  it('ends the last 7 days where the rows stop saying "6d"', () => {
    expect(runs([post('a', at - 7 * DAY + 1), post('b', at - 7 * DAY)])).toEqual(['a:week', 'b:month']);
  });

  it('starts a new run for each month, also between two years', () => {
    const l = [post('a', local(2026, 0, 1)), post('b', local(2025, 11, 31)), post('c', local(2025, 11, 2)), post('d', local(2024, 11, 2))];
    expect(runs(l)).toEqual(['a:month', 'b:month', 'd:month']);
    expect(dateGroups(l, 'saved', at).get('d')?.at).toBe(l[3]!.savedAt);
  });

  it('works in both directions and by the posting date', () => {
    const l = [post('a', at), post('b', at - DAY), post('c', at - 3 * DAY), post('d', at - 40 * DAY)];
    expect(runs(l)).toEqual(['a:today', 'b:yesterday', 'c:week', 'd:month']);
    expect(runs([...l].reverse(), 'saved-asc')).toEqual(['d:month', 'c:week', 'b:yesterday', 'a:today']);
    // Saved today, posted long ago: the row shows the posting date, so does the heading.
    expect(runs([post('e', at, at - DAY), post('f', at, at - 40 * DAY)], 'newest')).toEqual(['e:yesterday', 'f:month']);
    expect(runs([post('f', at, at - 40 * DAY), post('e', at, at - DAY)], 'oldest')).toEqual(['f:month', 'e:yesterday']);
  });

  it('puts posts without a known save time in one run, and drops every heading when there would be two', () => {
    expect(runs([post('a', at), guess('b', at - HOUR), guess('c', at - 2 * HOUR), post('d', at - 40 * DAY)])).toEqual(['a:today', 'b:unknown', 'd:month']);
    expect(runs([guess('a', at), post('b', at - HOUR), guess('c', at - 2 * HOUR)])).toEqual([]);
    // By posting date nothing is unknown.
    expect(runs([guess('a', at), post('b', at - 350 * DAY)], 'newest')).toEqual(['a:month', 'b:month']);
  });

  it('has none in orders that do not run by date', () => {
    for (const sort of ['likes', 'views', 'author', 'relevance'] as const) expect(runs([post('a', at)], sort)).toEqual([]);
  });
});

describe('Clear filters', () => {
  const clear = (q: string) => withoutFilters(parseQuery(q));
  it('drops the filters and keeps every typed word, hidden ones too', () => {
    expect(clear('design -css cat:ai')).toBe('design -css');
    expect(clear('design -"dark mode" "type scale" has:image -cat:ai saved:7d')).toBe('design "type scale" -"dark mode"');
    expect(clear('cat:ai "web apps" OR rust')).toBe('"web apps" OR rust');
    expect(clear('from:dan OR tag:x')).toBe('');
  });
});
