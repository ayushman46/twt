import { describe, expect, it } from 'vitest';
import { advanceFrontier, frontierFromHistory, frontierOf, mostlyUnreadable, reachedEnd, reachedFrontier, type SyncPage } from '../sync-frontier';
import type { SyncRun } from '../types';
import { idOf, range, savedAt, position } from './sync-sim';

const page = (from: number, to: number, patch: Partial<SyncPage> = {}): SyncPage => ({
  cursor: from ? `c${from}` : undefined,
  bottom: `c${to}`,
  entryCount: to - from + 2,
  unreadable: 0,
  posts: range(from, to).map((i) => ({ id: idOf(i), sortIndex: position(savedAt(i)) })),
  added: [],
  ...patch,
});
const plain = (p: SyncPage): SyncPage => ({ ...p, posts: p.posts.map(({ id }) => ({ id })) });
const at = (i: number) => ({ sortIndex: position(savedAt(i)), ids: [] });

describe('the end of a timeline', () => {
  const end = page(40, 40);
  it('is an empty page that continues one we saw', () => {
    expect(reachedEnd([page(0, 20), page(20, 40), end])).toBe(true);
    expect(reachedEnd([{ ...end, cursor: undefined }])).toBe(true); // nothing saved at all
  });
  it('is not an empty answer to "anything newer?", nor posts we could not read', () => {
    expect(reachedEnd([page(0, 20), { ...end, cursor: 'top0' }])).toBe(false);
    expect(reachedEnd([page(0, 20), { ...end, cursor: undefined }])).toBe(false);
    expect(reachedEnd([page(0, 40), { ...end, unreadable: 1, entryCount: 3 }])).toBe(false);
  });
  it('still works if cursors could not be read', () => {
    expect(reachedEnd([page(0, 40, { cursor: '', bottom: undefined }), { ...end, cursor: '' }])).toBe(true);
  });
});

describe('the frontier', () => {
  it('is reached by position, not by posts being known', () => {
    expect(reachedFrontier([page(0, 20), page(20, 40)], at(100))).toBe(false);
    expect(reachedFrontier([page(0, 20)], at(19))).toBe(true);
    expect(reachedFrontier([page(0, 20)], undefined)).toBe(false);
  });
  it('does not hold where a post below it was missing, or for another account', () => {
    expect(reachedFrontier([page(0, 20, { added: [idOf(19)] })], at(10))).toBe(false);
    expect(reachedFrontier([page(0, 20)], { ...at(10), handle: 'me' }, { handle: 'other' })).toBe(false);
    expect(reachedFrontier([page(0, 20)], { ...at(10), handle: 'Me' }, { handle: 'me' })).toBe(true);
  });
  it('does not count a page that is not stored yet', () => {
    expect(reachedFrontier([page(0, 20, { added: undefined })], at(10))).toBe(false);
  });
  it('falls back to several known top posts when X gives no positions', () => {
    const f = { ids: range(15, 60).map(idOf) };
    expect(reachedFrontier([plain(page(0, 19))], f)).toBe(false); // 4 could have been re-saved
    expect(reachedFrontier([plain(page(0, 20))], f)).toBe(true);
  });
  it('comes from the top of the run, and only moves up', () => {
    const f = frontierOf([page(5, 25, { cursor: undefined }), page(25, 45), page(0, 5, { cursor: 'top' })], { handle: 'me' })!;
    expect(f).toMatchObject({ sortIndex: position(savedAt(5)), handle: 'me' });
    expect(advanceFrontier(at(3), f)!.sortIndex).toBe(position(savedAt(3)));
    expect(advanceFrontier(at(30), f)).toEqual(f);
    expect(advanceFrontier({ ...at(3), handle: 'other' }, f)).toEqual(f);
    expect(advanceFrontier(f, undefined)).toEqual(f);
  });
});

it('a run is unreadable when most posts are', () => {
  expect(mostlyUnreadable([page(0, 20, { unreadable: 1 })])).toBe(false);
  expect(mostlyUnreadable([page(0, 0, { unreadable: 20 })])).toBe(true);
});

describe('the frontier of a library from before', () => {
  const DAY = 86_400_000;
  const T = Date.UTC(2026, 5, 1);
  const run = (day: number, patch: Partial<SyncRun>): SyncRun => ({ id: String(day), source: 'bookmark', mode: 'quick', startedAt: T + day * DAY, found: 45, added: 5, status: 'done', ended: false, ...patch });
  const saves = (day: number, n: number, captured = day) => range(0, n).map((i) => ({ id: `${day}-${i}`, savedAt: T + day * DAY - 3_600_000 - i, capturedAt: T + captured * DAY + 1000 }));
  const covered = (runs: SyncRun[], rows: ReturnType<typeof saves>) => frontierFromHistory(runs, 'bookmark', T, rows).sortIndex;
  const upTo = (day: number) => position(T + (day - 1) * DAY);
  const first = run(0, { mode: 'full', ended: true, found: 500, added: 500 });

  it('follows healthy quick syncs up, so nobody reads everything again', () => {
    expect(covered([first, run(1, {}), run(2, {}), run(3, {})], [...saves(0, 500), ...saves(1, 5), ...saves(2, 5), ...saves(3, 5)])).toBe(upTo(3));
  });
  it('stays below a gap: interrupted runs, and "finished" ones that only met posts above it', () => {
    expect(covered([first, run(1, {}), run(2, { status: 'stopped', found: 40, added: 40 }), run(3, { found: 40, added: 0 })], [...saves(0, 500), ...saves(1, 5), ...saves(2, 40)])).toBe(upTo(1));
    // Stalled after one page.
    expect(covered([first, run(2, { found: 20, added: 20 })], [...saves(0, 500), ...saves(2, 20)])).toBe(upTo(0));
  });
  it('without any history, starts at the first import', () => {
    expect(covered([], saves(0, 5))).toBe(upTo(0));
  });
});
