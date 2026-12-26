import { describe, expect, it } from 'vitest';
import { orderGroups, type RankedGroup } from '@/lib/palette-order';

const g = (id: string, best: number, ...entries: string[]): RankedGroup<string> => ({ id, heading: id, best, entries });

describe('orderGroups', () => {
  it('takes the best match out and leaves the groups in their places', () => {
    const r = orderGroups([g('pages', 2, 'p1', 'p2'), g('commands', 1, 'c1'), g('people', 5, 'x1', 'x2')]);
    expect(r.best).toBe('x1');
    expect(r.rest.map((x) => `${x.id}:${x.entries.join()}`)).toEqual(['pages:p1,p2', 'commands:c1', 'people:x2']);
  });

  it('gives a tie to the group that stands higher', () => {
    expect(orderGroups([g('pages', 3, 'p1'), g('commands', 3, 'c1')]).best).toBe('p1');
  });

  it('leaves out empty groups, also the one its only entry was taken from', () => {
    const r = orderGroups([g('pages', 0), g('commands', 1, 'c1'), g('tags', 1, 't1')]);
    expect(r.best).toBe('c1');
    expect(r.rest.map((x) => x.id)).toEqual(['tags']);
    expect(orderGroups([g('pages', 0)])).toEqual({ best: undefined, rest: [] });
  });

  it('takes nothing out when no match is good enough', () => {
    const groups = [g('pages', 2, 'p1', 'p2'), g('commands', 1, 'c1'), g('tags', 0)];
    expect(orderGroups(groups, 3)).toEqual({ best: undefined, rest: groups.slice(0, 2) });
    expect(orderGroups([...groups, g('people', 3, 'x1')], 3).best).toBe('x1');
  });

  it('never lists an entry twice', () => {
    const r = orderGroups([g('pages', 1, 'a', 'b'), g('commands', 4, 'c', 'd')]);
    const all = [r.best, ...r.rest.flatMap((x) => x.entries)];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(4);
  });
});
