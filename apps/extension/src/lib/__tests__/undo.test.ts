import { beforeEach, describe, expect, it } from 'vitest';
import { clearUndo, popUndo, pushUndo, splitByPrevious, takeUndo, undoSize } from '@/lib/undo';
import { rangeIds } from '@/store/ui';

describe('undo stack', () => {
  beforeEach(() => clearUndo());

  it('pops the newest action first', () => {
    pushUndo({ label: 'a', ids: ['1'], run: () => undefined });
    pushUndo({ label: 'b', ids: ['2'], run: () => undefined });
    expect(popUndo()?.label).toBe('b');
    expect(popUndo()?.label).toBe('a');
    expect(popUndo()).toBeUndefined();
  });

  it("a toast's Undo takes its own entry and leaves the others", () => {
    const a = pushUndo({ label: 'a', ids: [], run: () => undefined });
    pushUndo({ label: 'b', ids: [], run: () => undefined });
    expect(takeUndo(a.id)?.label).toBe('a');
    expect(takeUndo(a.id)).toBeUndefined();
    expect(undoSize()).toBe(1);
    expect(popUndo()?.label).toBe('b');
  });

  it('keeps the last 30 actions', () => {
    for (let i = 0; i < 40; i++) pushUndo({ label: String(i), ids: [], run: () => undefined });
    expect(undoSize()).toBe(30);
    expect(popUndo()?.label).toBe('39');
  });

  it('splits a mixed selection by its previous value, so undo restores each post exactly', () => {
    const posts = [
      { id: 'a', starred: 1 },
      { id: 'b', starred: 0 },
      { id: 'c', starred: 0 },
    ];
    expect(splitByPrevious(posts, (p) => p.starred)).toEqual({ wasOn: ['a'], wasOff: ['b', 'c'] });
  });
});

describe('range selection', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];

  it('selects from the anchor to the target in list order, both directions', () => {
    expect(rangeIds(order, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(rangeIds(order, 'd', 'b')).toEqual(['b', 'c', 'd']);
    expect(rangeIds(order, 'c', 'c')).toEqual(['c']);
  });

  it('falls back to the target alone when the anchor is gone, and to nothing for an unknown target', () => {
    expect(rangeIds(order, null, 'c')).toEqual(['c']);
    expect(rangeIds(order, 'zz', 'c')).toEqual(['c']);
    expect(rangeIds(order, 'a', 'zz')).toEqual([]);
  });
});
