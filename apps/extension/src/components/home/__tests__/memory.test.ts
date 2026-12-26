import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'twtdash:home';
const NOW = new Date(2026, 11, 25, 10).getTime();
const data = new Map<string, string>();
let full = false;
let onStorage: (e: { key: string | null; newValue: string | null }) => void;

/** A dashboard tab: its own modules, the same localStorage. */
async function tab() {
  vi.resetModules();
  const memory = await import('../memory');
  const { announceWipe } = await import('@/lib/wipe-signal');
  return { ...memory, announceWipe };
}
const saved = () => JSON.parse(data.get(KEY)!);

beforeEach(() => {
  data.clear();
  full = false;
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('window', { addEventListener: (_: string, l: typeof onStorage) => (onStorage = l) });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('what Home remembers', () => {
  it('Undo made on an earlier Home shows on the one open now', async () => {
    const home = await tab();
    const leave = home.subscribeHome(() => undefined);
    const undo = home.hideFromHome('a', 2);
    leave();
    const seen = vi.fn();
    home.subscribeHome(seen);
    expect(home.homeMemory().hidden).toEqual(['a']);
    undo();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(home.homeMemory()).toMatchObject({ hidden: [], turn: 2 });
    home.updateHome(() => ({ turn: 3 }));
    expect(saved()).toMatchObject({ hidden: [], turn: 3 });
  });

  it('Undo of one post leaves a later one hidden', async () => {
    const home = await tab();
    const undo = home.hideFromHome('a', 0);
    home.hideFromHome('b', 0);
    undo();
    expect(home.homeMemory().hidden).toEqual(['b']);
    expect(saved().hidden).toEqual(['b']);
  });

  it('keeps what another tab hid', async () => {
    const one = await tab();
    expect(one.homeMemory().hidden).toEqual([]);
    const seen = vi.fn();
    one.subscribeHome(seen);
    const hear = onStorage;
    const two = await tab();
    two.hideFromHome('b', 0);
    hear({ key: KEY, newValue: data.get(KEY)! });
    expect(seen).toHaveBeenCalledTimes(1);
    expect(one.homeMemory().hidden).toEqual(['b']);
    one.updateHome(() => ({ turn: 1 }));
    expect(saved()).toMatchObject({ hidden: ['b'], turn: 1 });
  });

  it('is the same object until something changes', async () => {
    const home = await tab();
    expect(home.homeMemory()).toBe(home.homeMemory());
    home.hideFromHome('a', 1);
    const m = home.homeMemory();
    expect(home.homeMemory()).toBe(m);
    home.updateHome(() => ({ turn: 2 }));
    expect(home.homeMemory()).not.toBe(m);
  });

  it('starts a new order on a new day', async () => {
    const home = await tab();
    home.hideFromHome('a', 4);
    vi.setSystemTime(NOW + 86_400_000);
    expect(home.onDay(home.homeMemory(), '2026-12-26')).toMatchObject({ hidden: ['a'], turn: 0 });
    home.updateHome((m) => ({ visits: m.visits + 1 }));
    expect(saved()).toMatchObject({ hidden: ['a'], day: '2026-12-26', turn: 0, visits: 1 });
  });

  it('tells a choice from a visit, also when the turn is the same number as yesterday', async () => {
    const home = await tab();
    home.updateHome(() => ({ turn: 1 }));
    const before = home.homeChoice(home.homeMemory());
    home.updateHome((m) => ({ visits: m.visits + 1 }));
    expect(home.homeChoice(home.homeMemory())).toBe(before);
    vi.setSystemTime(NOW + 86_400_000);
    home.updateHome(() => ({ turn: 1 }));
    expect(home.homeChoice(home.homeMemory())).not.toBe(before);
  });

  it('forgets everything when the library is deleted', async () => {
    const home = await tab();
    home.hideFromHome('a', 0);
    full = true;
    home.hideFromHome('b', 0);
    const seen = vi.fn();
    home.subscribeHome(seen);
    home.announceWipe();
    expect(seen).toHaveBeenCalled();
    expect(home.homeMemory().hidden).toEqual([]);
    full = false;
    home.updateHome(() => ({ turn: 1 }));
    expect(saved()).toMatchObject({ hidden: [], turn: 1 });
  });

  it('holds until the page closes when storage is full or blocked', async () => {
    const home = await tab();
    full = true;
    home.hideFromHome('a', 0);
    home.hideFromHome('b', 0);
    expect(home.homeMemory().hidden).toEqual(['a', 'b']);
    expect(data.has(KEY)).toBe(false);
  });
});
