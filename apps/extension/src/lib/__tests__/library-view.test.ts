import { describe, expect, it } from 'vitest';
import { joinAuthor, splitAuthor } from '@/components/library/author-filter';
import { HeldPosts } from '@/components/library/held';

const lib = (unread: Record<string, 0 | 1>) => new Map(Object.entries(unread).map(([id, u]) => [id, { read: (u ? 0 : 1) as 0 | 1 }]));

describe('posts read in Unread', () => {
  const open = (h: HeldPosts, id: string | null, at: number, now = lib({ a: 1, b: 1, c: 1 })) => [...h.settle(now, 'unread', id, at)];

  it('holds the post the reader marked as read by itself', () => {
    const h = new HeldPosts();
    expect(open(h, 'a', 0)).toEqual([]);
    expect([...h.settle(lib({ a: 0, b: 1 }), 'unread', 'a', 950)]).toEqual(['a']);
  });

  it('also when the write lands just after going on to the next post', () => {
    const h = new HeldPosts();
    open(h, 'a', 0);
    open(h, 'b', 905);
    expect([...h.settle(lib({ a: 0, b: 1 }), 'unread', 'b', 1100)]).toEqual(['a']);
  });

  it('lets go of what is read by hand: sooner than the reader would, with R, or from elsewhere', () => {
    const quick = new HeldPosts();
    open(quick, 'a', 0);
    expect([...quick.settle(lib({ a: 0 }), 'unread', 'a', 400)]).toEqual([]);

    const key = new HeldPosts();
    open(key, 'a', 0);
    key.byHand(['a']);
    expect([...key.settle(lib({ a: 0 }), 'unread', 'a', 950)]).toEqual([]);

    const other = new HeldPosts();
    open(other, 'a', 0);
    expect([...other.settle(lib({ a: 1, b: 0 }), 'unread', 'a', 950)]).toEqual([]);
  });

  it('marked unread and read again is a decision: it leaves', () => {
    const h = new HeldPosts();
    open(h, 'a', 0);
    h.settle(lib({ a: 0 }), 'unread', 'a', 950);
    expect([...h.settle(lib({ a: 1 }), 'unread', 'a', 2000)]).toEqual([]);
    expect([...h.settle(lib({ a: 0 }), 'unread', 'a', 4000)]).toEqual([]);
  });

  it('keeps one that is gone for now (Undo brings it back in place), and forgets all in another list', () => {
    const h = new HeldPosts();
    open(h, 'a', 0);
    h.settle(lib({ a: 0, b: 1 }), 'unread', 'a', 950);
    expect([...h.settle(lib({ b: 1 }), 'unread', 'b', 1500)]).toEqual(['a']);
    expect([...h.settle(lib({ a: 0, b: 1 }), 'unread|rust', 'b', 1600)]).toEqual([]);
    expect([...h.settle(lib({ a: 0, b: 1 }), null, 'b', 1700)]).toEqual([]);
  });

  it('gives the same set back while nothing changes', () => {
    const h = new HeldPosts();
    open(h, 'a', 0);
    const one = h.settle(lib({ a: 0 }), 'unread', 'a', 950);
    expect(h.settle(lib({ a: 0 }), 'unread', 'a', 1200)).toBe(one);
  });
});

describe('the author chip', () => {
  it('takes one person out of the search and puts them back', () => {
    expect(splitAuthor('from:"mayabuilds"')).toEqual({ who: 'mayabuilds', rest: '' });
    expect(splitAuthor('from:"mayabuilds" rust ')).toEqual({ who: 'mayabuilds', rest: 'rust ' });
    expect(splitAuthor('rust from:"maya" has:image')).toEqual({ who: 'maya', rest: 'rust has:image' });
    expect(joinAuthor('mayabuilds', '')).toBe('from:"mayabuilds"');
    expect(joinAuthor('mayabuilds', 'rust ')).toBe('from:"mayabuilds" rust ');
  });

  it('leaves alone what a chip cannot say', () => {
    for (const q of ['', 'maya', 'from:maya', '-from:"maya"', 'from:"a" from:"b"', 'from:"a" OR rust', 'xfrom:"a"']) expect(splitAuthor(q), q).toBeNull();
  });
});
