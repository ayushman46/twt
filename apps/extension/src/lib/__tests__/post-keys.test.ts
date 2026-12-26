import { describe, expect, it } from 'vitest';
import { gapAt } from '@/hooks/post-keys';

const list = (ids: string) => [...ids].map((id) => ({ id }));

describe('where the reader stands when the open post is not in the list', () => {
  it('right after the last listed post: next is the one below it, previous the post itself', () => {
    const items = list('abcd');
    const gap = gapAt(items, { id: 'b', index: 1 });
    expect([items[gap - 1]?.id, items[gap]?.id]).toEqual(['b', 'c']);
  });

  it('finds that post where it is now, not where it was', () => {
    expect(gapAt(list('xabcd'), { id: 'b', index: 1 })).toBe(3);
  });

  it('where the post was, once it has left: the one that moved up is next', () => {
    const items = list('acd');
    const gap = gapAt(items, { id: 'b', index: 1 });
    expect([items[gap - 1]?.id, items[gap]?.id]).toEqual(['a', 'c']);
  });

  it('stays inside the list, and starts at its top with nothing read yet', () => {
    expect(gapAt(list('ab'), { id: 'z', index: 9 })).toBe(2);
    expect(gapAt(list('ab'), null)).toBe(0);
    expect(gapAt([], { id: 'z', index: 3 })).toBe(0);
  });
});
