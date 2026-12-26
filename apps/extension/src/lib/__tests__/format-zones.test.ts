import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/core';
import { fmtRelative } from '../format';

// In a file of its own: the zone and the cached formatters made in it would reach the other format tests.
type When = [month: number, day: number, hour: number, minute?: number];
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();

describe('today and yesterday when the clocks change', () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = zone;
  });

  it.each<[string, string, When, When, RegExp]>([
    ['two days ago, after a 23-hour day', 'America/New_York', [3, 9, 10], [3, 7, 23, 30], /^1 day ago$/],
    ['yesterday, a 23-hour day', 'America/New_York', [3, 9, 10], [3, 8, 0, 30], /^yesterday/],
    ['the first hour of a 25-hour yesterday', 'America/New_York', [11, 2, 10], [11, 1, 0, 30], /^yesterday/],
    ['the last hour of a 25-hour today', 'America/New_York', [11, 1, 10], [11, 1, 23, 30], /^today/],
    ['the first hour of yesterday, when today has no midnight', 'Africa/Cairo', [4, 24, 10], [4, 23, 0, 30], /^yesterday/],
  ])('%s', async (_, tz, now, then, words) => {
    await setLocale('en');
    process.env.TZ = tz;
    // Without this, a runner that ignores the change of zone would pass every row.
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(tz);
    vi.useFakeTimers({ now: at(...now) });
    expect(fmtRelative(at(...then))).toMatch(words);
  });
});
