import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bookmark } from '@/lib/types';
import { featuredOrder, plainText, readMemory, writeMemory } from '../featured';
import { savedTimeKnown } from '../saved-time';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 25, 10).getTime();

const bm = (id: string, daysAgo: number, patch: Partial<Bookmark> = {}) =>
  ({ id, text: `Post ${id} with a few words in it`, createdAt: NOW - (daysAgo + 1) * DAY, savedAt: NOW - daysAgo * DAY, capturedAt: NOW - daysAgo * DAY, archived: 0, read: 1, starred: 0, note: '', ...patch }) as Bookmark;

const order = (bookmarks: Bookmark[], o: { day?: string; hidden?: string[]; skip?: string } = {}) =>
  featuredOrder({ bookmarks, day: o.day ?? '2026-12-25', now: NOW, hidden: new Set(o.hidden), skip: o.skip }).map((b) => b.id);

describe('featuredOrder', () => {
  const old = Array.from({ length: 30 }, (_, i) => bm(`o${i}`, 20 + i));

  it('offers posts from at least two weeks back, the same all day and different tomorrow', () => {
    const today = order([...old, bm('new', 2)]);
    expect(today).toHaveLength(30);
    expect(today).not.toContain('new');
    expect(order([...old].reverse())).toEqual(today);
    expect(order(old, { day: '2026-12-26' })).not.toEqual(today);
  });

  it('dismissing the first one brings up the second', () => {
    const [first, second] = order(old);
    expect(order(old, { hidden: [first!] })[0]).toBe(second);
    expect(order(old, { skip: first })[0]).toBe(second);
  });

  it('keeps its order when a post is read, starred or noted', () => {
    const today = order(old);
    const touched = old.map((b) => (b.id === today[0] ? { ...b, read: 0 as const, starred: 1 as const, note: 'x' } : b));
    expect(order(touched)).toEqual(today);
  });

  it('uses everything in a young library, and leaves out what has no words or is archived', () => {
    expect(order([bm('a', 1), bm('b', 3)]).sort()).toEqual(['a', 'b']);
    expect(order([bm('a', 40, { archived: 1 }), bm('b', 40, { text: 'https://t.co/abc' })])).toEqual([]);
  });
});

describe('plainText', () => {
  it('drops links and falls back to the title of what is linked', () => {
    expect(plainText({ text: 'Read\n\nthis https://t.co/abc now' })).toBe('Read this now');
    expect(plainText({ text: 'https://t.co/abc', card: { url: '', title: 'A talk' } })).toBe('A talk');
  });
});

describe('savedTimeKnown', () => {
  it('tells an import placeholder from a real time', () => {
    const base = { createdAt: NOW - 90 * DAY, sortIndex: undefined };
    expect(savedTimeKnown({ ...base, savedAt: NOW - 5, capturedAt: NOW })).toBe(false);
    expect(savedTimeKnown({ ...base, savedAt: NOW, capturedAt: NOW })).toBe(true);
    expect(savedTimeKnown({ ...base, savedAt: NOW - 40 * DAY, capturedAt: NOW })).toBe(true);
    const flake = String((BigInt(NOW - 3600_000) - 1288834974657n) << 22n);
    expect(savedTimeKnown({ ...base, sortIndex: flake, savedAt: NOW - 3600_000, capturedAt: NOW })).toBe(true);
  });
});

describe('memory', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps dismissed posts for good and the shuffle for the day, and survives bad data', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    writeMemory({ hidden: ['a'], day: '2026-12-25', turn: 3 });
    expect(readMemory('2026-12-25')).toEqual({ hidden: ['a'], day: '2026-12-25', turn: 3 });
    expect(readMemory('2026-12-26')).toEqual({ hidden: ['a'], day: '2026-12-26', turn: 0 });
    data.set('twtdash:home', '{"hidden":5');
    expect(readMemory('2026-12-26')).toEqual({ hidden: [], day: '2026-12-26', turn: 0 });
  });
});
