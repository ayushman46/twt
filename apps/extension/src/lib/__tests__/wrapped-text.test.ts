import { afterAll, describe, expect, it } from 'vitest';
import { setLocale } from '@/i18n/core';
import { computeWrapped, type WrappedStats } from '../wrapped';
import { factText, shareDraftsText } from '../wrapped-text';

const base = computeWrapped([], { period: 'all', now: Date.UTC(2026, 11, 25), timeZone: 'UTC' });
const cat = (id: string, name: string, share: number) => ({ id, name, emoji: '', color: '', builtin: true, count: Math.round(share * 100), share });
const stats = (...categories: ReturnType<typeof cat>[]): WrappedStats => ({ ...base, total: 100, categories: categories as unknown as WrappedStats['categories'] });

describe('comparisons', () => {
  afterAll(() => setLocale('en'));

  it('12 months are compared with this time last year, 30 days with the 30 before', async () => {
    const growth = { id: 'growth', emoji: '', text: '', key: 'growthMore', vars: { pct: 40 }, score: 1 } as const;
    const say = (period: WrappedStats['period']) => factText(growth, { ...base, period });
    await setLocale('en');
    expect(say('12m')).toBe('You saved 40% more than this time last year.');
    expect(say('30d')).toContain('the 30 days before');
    await setLocale('hi');
    expect(say('12m')).toBe(say('year'));
  });
});

describe('share text', () => {
  afterAll(() => setLocale('en'));

  it('names a topic only when it is a real one with at least 30% of the saves', async () => {
    await setLocale('en');
    expect(shareDraftsText(stats(cat('sports', 'Sports', 0.4)))[0]).toMatch(/, mostly Sports/);
    expect(shareDraftsText(stats(cat('sports', 'Sports', 0.29)))[0]).not.toMatch(/mostly/);
    // "Other" is never an interest, however big.
    expect(shareDraftsText(stats(cat('other', 'Other', 0.9)))[0]).not.toMatch(/mostly/);
    expect(shareDraftsText(stats(cat('other', 'Other', 0.6), cat('sports', 'Sports', 0.4)))[0]).toMatch(/, mostly Sports/);
  });

  it('does the same in Hindi', async () => {
    await setLocale('hi');
    expect(shareDraftsText(stats(cat('sports', 'Sports', 0.4)))[0]).toContain('ज़्यादातर');
    expect(shareDraftsText(stats(cat('sports', 'Sports', 0.29)))[0]).not.toContain('ज़्यादातर');
    expect(shareDraftsText(stats(cat('other', 'Other', 0.9)))[0]).not.toContain('ज़्यादातर');
  });
});
