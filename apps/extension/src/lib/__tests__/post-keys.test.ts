import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropHeld, HOLD_MS, KeyHold } from '@/hooks/key-hold';
import { gapAt, usePostKeys } from '@/hooks/post-keys';
import type { Bookmark } from '@/lib/types';
import { useUi } from '@/store/ui';
import { mount } from './hooks-runner';

const { starPosts, archivePosts, removePosts } = vi.hoisted(() => ({ starPosts: vi.fn(), archivePosts: vi.fn(), removePosts: vi.fn() }));
vi.mock('@/lib/library-ops', () => ({ starPosts, archivePosts, focusPost: vi.fn(), readPosts: vi.fn(), removePosts }));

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

describe('a page without a list of its own', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useUi.setState({ activeId: null });
    starPosts.mockClear();
  });
  const press = (key: string, singleKeys = true) => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    vi.stubGlobal('Element', class {});
    vi.stubGlobal('document', { querySelector: () => null, activeElement: null });
    const post = { id: 'a' } as Bookmark;
    mount(() => usePostKeys([], new Map([['a', post]]), singleKeys), {}, { effects: true }).render();
    const e = Object.assign(new Event('keydown', { cancelable: true }), { key });
    win.dispatchEvent(e);
    vi.advanceTimersByTime(HOLD_MS);
    return e.defaultPrevented;
  };
  it('has the letters of the open post, and leaves moving to the page', () => {
    useUi.setState({ activeId: 'a' });
    expect(press('s')).toBe(true);
    expect(starPosts).toHaveBeenCalledWith([{ id: 'a' }]);
    expect([press('j'), press('ArrowDown')]).toEqual([false, false]);
    expect(useUi.getState().activeId).toBe('a');
  });
  it('closes a post that is removed, and leaves an archived one open', () => {
    useUi.setState({ activeId: 'a' });
    expect(press('e')).toBe(true);
    expect(archivePosts).toHaveBeenCalledWith([{ id: 'a' }], true);
    expect(useUi.getState().activeId).toBe('a');
    expect(press('d')).toBe(true);
    expect(removePosts).toHaveBeenCalledWith(['a']);
    expect(useUi.getState().activeId).toBeNull();
  });
  it('does nothing without an open post, or with one-key shortcuts off', () => {
    press('s');
    useUi.setState({ activeId: 'a' });
    press('s', false);
    expect(starPosts).not.toHaveBeenCalled();
  });
});

it('Z while E is still waiting takes back that E, and nothing before it', () => {
  vi.useFakeTimers();
  try {
    const hold = new KeyHold();
    const run = vi.fn();
    expect(dropHeld()).toBe(false);
    hold.press({ key: 'e', ctrlKey: false, metaKey: false, altKey: false });
    hold.hold('e', run);
    vi.advanceTimersByTime(HOLD_MS / 2);
    expect(dropHeld()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
    expect(dropHeld()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

describe('E right after posts were selected', () => {
  const typed = (word: string, gap: number) => {
    vi.useFakeTimers();
    try {
      const hold = new KeyHold();
      let done = 0;
      for (const key of word) {
        hold.press({ key, ctrlKey: false, metaKey: false, altKey: false })?.();
        if (key === 'e') hold.hold(key, () => done++);
        vi.advanceTimersByTime(gap);
      }
      vi.advanceTimersByTime(1000);
      return done;
    } finally {
      vi.useRealTimers();
    }
  };
  it('counts, however fast: X, J, J, E', () => {
    expect(typed('xe', 60)).toBe(1);
    expect(typed('xjje', 60)).toBe(1);
    expect(typed('xjxe', 60)).toBe(1);
  });
  it('but not in a word with an X', () => {
    for (const word of ['boxed', 'text', 'xerox', 'exam', 'index']) expect([word, typed(word, 90)]).toEqual([word, 0]);
  });
});
