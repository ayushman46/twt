import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postEntry, postHidden, postPopped, postShown, takePostLink } from '../post-history';
import { followSearch, hashPath, isLibraryHash, readLibraryAddress, readLibraryEntry, restoreScroll, saveLibraryScroll, takePendingScroll, withLibraryAddress, writeLibraryAddress } from '../url-state';

describe('library search in the address', () => {
  it('writes the search and a non-default sort as the hash query', () => {
    expect(withLibraryAddress('#/library/all', { q: 'agents', sort: 'saved' })).toBe('#/library/all?q=agents');
    expect(withLibraryAddress('#/library/all', { q: '', sort: 'likes' })).toBe('#/library/all?sort=likes');
    expect(withLibraryAddress('#/library/tag/ai', { q: 'from:"dan ortiz" OR tag:rag', sort: 'author-desc' })).toBe('#/library/tag/ai?q=from%3A%22dan+ortiz%22+OR+tag%3Arag&sort=author-desc');
  });

  it('leaves a clean address when there is nothing to say', () => {
    expect(withLibraryAddress('#/library/all?q=old&sort=likes', { q: '', sort: 'saved' })).toBe('#/library/all');
  });

  it('replaces the previous query rather than appending to it', () => {
    expect(withLibraryAddress('#/library/all?q=a', { q: 'ab', sort: 'saved' })).toBe('#/library/all?q=ab');
  });

  it('reads back exactly what it wrote', () => {
    for (const q of ['agents', 'from:"dan ortiz" OR tag:rag', 'a&b=c #x +y %z', 'क्रिकेट या फ़ुटबॉल', '  spaced  ']) {
      const hash = withLibraryAddress('#/library/all', { q, sort: 'views-asc' });
      expect(readLibraryAddress(hash)).toEqual({ q, sort: 'views-asc' });
    }
  });

  it('tells "no search asked for" from "an empty search", and ignores an unknown sort', () => {
    expect(readLibraryAddress('#/library/all')).toEqual({});
    expect(readLibraryAddress('#/library/all?q=&sort=saved')).toEqual({ q: '', sort: 'saved' });
    expect(readLibraryAddress('#/library/all?q=x&sort=sideways')).toEqual({ q: 'x' });
  });

  it('knows a library address', () => {
    expect(hashPath('#/library/unread?q=a')).toBe('#/library/unread');
    expect(isLibraryHash('#/library/all?q=a')).toBe(true);
    expect(isLibraryHash('#/library')).toBe(true);
    expect(isLibraryHash('#/ask?q=a')).toBe(false);
    expect(isLibraryHash('#/home')).toBe(false);
  });
});

/** The parts of a browser's session history these modules use. Moving to another entry is up to the test (`go`). */
function fakeBrowserHistory(hash: string) {
  const entries: Array<{ state: unknown; hash: string }> = [{ state: null, hash }];
  let at = 0;
  const push = (state: unknown, hash: string) => {
    entries.splice(++at, entries.length, { state, hash });
  };
  const loc = {
    get hash() {
      return entries[at]!.hash;
    },
    set hash(h: string) {
      push(null, h);
    },
  };
  const back = vi.fn();
  vi.stubGlobal('location', loc);
  vi.stubGlobal('window', { scrollY: 0, addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('history', {
    get state() {
      return entries[at]!.state;
    },
    scrollRestoration: 'auto',
    replaceState: (state: unknown, _: string, url?: string) => (entries[at] = { state, hash: url ?? entries[at]!.hash }),
    pushState: (state: unknown) => push(state, entries[at]!.hash),
    back,
  });
  return { entries, back, go: (d: number) => (at += d), scrollTo: (y: number) => ((globalThis as unknown as { window: { scrollY: number } }).window.scrollY = y) };
}

describe('Back in the library', () => {
  let h: ReturnType<typeof fakeBrowserHistory>;
  beforeEach(() => {
    h = fakeBrowserHistory('#/library/all?q=design');
    writeLibraryAddress({ q: 'design', sort: 'saved' });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('following an author is a step, and Back has the search and the place', () => {
    h.scrollTo(900);
    followSearch({ q: 'from:"leo"', sort: 'saved' });
    expect(h.entries).toHaveLength(2);
    expect(readLibraryEntry()).toEqual({ q: 'from:"leo"', sort: undefined });
    // The new results start at the top, whatever the old ones were scrolled to.
    writeLibraryAddress({ q: 'from:"leo"', sort: 'saved' });
    expect(readLibraryEntry()?.q).toBe('from:"leo"');
    expect(takePendingScroll()).toBeNull();
    h.go(-1);
    expect(readLibraryEntry()).toEqual({ q: 'design', sort: 'saved' });
    expect(takePendingScroll()).toBe(900);
  });

  it('a scroll position nobody took does not reach the next view', () => {
    h.scrollTo(560);
    saveLibraryScroll();
    readLibraryEntry();
    location.hash = '#/library/starred';
    readLibraryEntry();
    expect(takePendingScroll()).toBeNull();
  });

  it('a post over the page is one step, however many posts j / k walk through; closing it takes the step back', () => {
    postShown('1', false);
    postShown('2', false);
    expect(h.entries).toHaveLength(2);
    expect(postEntry()).toEqual({ id: '2', step: true });
    expect(readLibraryEntry()?.q).toBe('design');
    postHidden();
    expect(h.back).toHaveBeenCalledTimes(1);
    h.go(-1);
    expect(postPopped(null, false)).toBeNull();
    expect(postEntry()).toBeNull();
    // Forward shows it again.
    h.go(1);
    expect(postPopped(null, false)).toBe('2');
  });

  it('a link to one post: the entry shows it, the address and the search do not carry it on', () => {
    location.hash = '#/library/all?post=17';
    expect(takePostLink()).toBe('17');
    expect(location.hash).toBe('#/library/all');
    expect(postEntry()).toEqual({ id: '17', step: false });
    expect(readLibraryEntry()).toEqual({ q: '', sort: undefined });
    // Over the page (a small window) it gets its step, and Back closes it.
    postShown('17', false);
    expect(postEntry()).toEqual({ id: '17', step: true });
    h.go(-1);
    expect(postEntry()).toBeNull();
    // Once only; other addresses are left alone.
    expect(takePostLink()).toBeNull();
    for (const hash of ['#/library/all?q=post', '#/home?post=17']) {
      location.hash = hash;
      expect(takePostLink()).toBeNull();
      expect(location.hash).toBe(hash);
    }
    location.hash = '#/library/all?post=18&sort=likes';
    expect(takePostLink()).toBe('18');
    expect(location.hash).toBe('#/library/all?sort=likes');
  });

  it('a post opened while the last one is still closing gets its own step', () => {
    postShown('1', false);
    postHidden();
    postShown('2', false);
    h.go(-1);
    expect(postPopped('2', false)).toBeUndefined();
    expect(postEntry()).toEqual({ id: '2', step: true });
    expect(h.entries).toHaveLength(2);
  });

  it('a post beside the page adds no step, and Back from an author finds it again', () => {
    postShown('1', true);
    expect(h.entries).toHaveLength(1);
    followSearch({ q: 'from:"leo"', sort: 'saved' });
    // Another view keeps a docked post open.
    expect(postPopped('1', true)).toBeUndefined();
    h.go(-1);
    expect(postPopped(null, true)).toBe('1');
    postHidden();
    expect(postEntry()).toBeNull();
    expect(h.back).not.toHaveBeenCalled();
  });
});

describe('restoreScroll', () => {
  const page = { height: 0 };
  let frames: Array<() => void>;
  let scrolled: number[];
  const frame = () => frames.splice(0).forEach((f) => f());
  beforeEach(() => {
    frames = [];
    scrolled = [];
    page.height = 5000;
    vi.stubGlobal('window', { innerHeight: 800, addEventListener: () => undefined, removeEventListener: () => undefined, scrollTo: ({ top }: { top: number }) => scrolled.push(top) });
    vi.stubGlobal('document', { documentElement: { get scrollHeight() { return page.height; } } });
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('waits for the page to be tall enough and for the list to be laid out as it was, then scrolls once', () => {
    let ready = false;
    page.height = 1000;
    restoreScroll(2957, () => ready);
    frame();
    page.height = 9000;
    frame();
    expect(scrolled).toEqual([]);
    ready = true;
    frame();
    frame();
    expect(scrolled).toEqual([2957]);
  });

  it('the top of the page on the way there is not remembered as the place', () => {
    vi.unstubAllGlobals();
    const h = fakeBrowserHistory('#/library/all');
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    writeLibraryAddress({ q: '', sort: 'saved' });
    h.scrollTo(900);
    saveLibraryScroll();
    h.scrollTo(0);
    const cancel = restoreScroll(900, () => false);
    saveLibraryScroll();
    readLibraryEntry();
    expect(takePendingScroll()).toBe(900);
    // The user took over: from here on it counts again.
    cancel();
    h.scrollTo(40);
    saveLibraryScroll();
    readLibraryEntry();
    expect(takePendingScroll()).toBe(40);
  });

  it('goes there anyway when the list never gets ready', () => {
    restoreScroll(900, () => false, 3);
    for (let i = 0; i < 10; i++) frame();
    expect(scrolled).toEqual([900]);
  });
});
