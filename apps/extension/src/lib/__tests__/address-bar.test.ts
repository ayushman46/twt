/** Search from the address bar: what a row says, where Enter leads, and a background that has only just started. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BarSearch, listenToAddressBar, placeFor, suggestionFor, type Suggestion } from '../address-bar';
import { db, defaultCategories } from '../db';
import { forAiPost as post } from './for-ai-reader';

const by = (handle: string, name: string) => ({ id: handle, handle, name, avatar: '', verified: false });
const plainXml = (s: string) => /^(?:[^<>&]|&(?:amp|lt|gt|quot|apos);|<dim>|<\/dim>)*$/.test(s) && !/[\u0000-\u001f\ufffe\uffff]|\p{Surrogate}/u.test(s);

describe('a row', () => {
  it('is XML that Chrome accepts, whatever the post and the name say', () => {
    const nasty = post('1', { text: `<b>R&D</b> "it's" \u0007\n]]> &amp; <match>x</dim> \ud83d \u202eabc 🚀`, author: by('eve', `Eve <dim> & \u0000Co`) });
    const { description, content } = suggestionFor(nasty, ['r&d'], true);
    expect(plainXml(description), description).toBe(true);
    expect(description).toBe('&lt;b&gt;R&amp;D&lt;/b&gt; &quot;it&apos;s&quot; ]]&gt; &amp;amp; &lt;match&gt;x&lt;/dim&gt; abc 🚀 <dim>· Eve &lt;dim&gt; &amp; Co</dim>');
    expect(content).toBe('https://x.com/eve/status/1');
  });
  it('is plain text for Firefox', () => {
    expect(suggestionFor(post('1', { text: 'R&D <3', author: by('eve', 'Eve & Co') }), [], false).description).toBe('R&D <3 · Eve & Co');
  });
  it('shows the word that was looked for, and never cuts an emoji in half', () => {
    const long = post('1', { text: `${'intro words '.repeat(30)}about postgres and ${'🚀'.repeat(200)}` });
    const { description } = suggestionFor(long, ['Postgres'], true);
    expect(description).toMatch(/^… .*postgres and 🚀/);
    expect(plainXml(description)).toBe(true);
    expect(suggestionFor(post('1', { text: '🚀'.repeat(200) }), [], true).description).toMatch(/^(🚀){100}… /u);
    expect(suggestionFor(post('1', { text: 'https://t.co/abc', author: by('eve', 'Eve') }), [], true).description).toBe('Eve');
  });
});

describe('Enter', () => {
  it('opens the library with what was typed, and with the post that was chosen', () => {
    expect(placeFor('from:ana c++ & हिंदी', '', false)).toBe(`#/library/all?${new URLSearchParams({ q: 'from:ana c++ & हिंदी' })}`);
    expect(placeFor('#/settings', '', false)).toBe('#/library/all?q=%23%2Fsettings');
    expect(placeFor('', '', false)).toBe('#/library/all');
    expect(placeFor('https://x.com/eve/status/12', 'postgres', true)).toBe('#/library/all?q=postgres&post=12');
    expect(placeFor('https://x.com/eve/status/12', '', true)).toBe('#/library/all?post=12');
    // Typed or pasted by hand: no search finds an address, so the post opens in the whole library.
    expect(placeFor('https://x.com/eve/status/12', 'https://x.com/eve/status/12', true)).toBe('#/library/all?post=12');
    // The address of a post that is not here is something to search for.
    expect(placeFor('https://x.com/eve/status/12', 'postgres', false)).toBe(`#/library/all?${new URLSearchParams({ q: 'https://x.com/eve/status/12' })}`);
  });
});

it('finds what the Library finds: words, operators, categories in both languages; best first', () => {
  const posts = [
    post('1', { text: 'Postgres indexes', author: by('ana', 'Ana'), savedAt: 1 }),
    post('2', { text: 'a postgresql thread', author: by('ben', 'Ben'), savedAt: 3 }),
    post('3', { text: 'Bread', category: 'design', author: by('ana', 'Ana'), savedAt: 2 }),
  ];
  const s = new BarSearch(posts, defaultCategories(), [], { 'cat.design': 'डिज़ाइन' });
  const ids = (q: string) => s.find(q).map((b) => b.id).join();
  expect(ids('postgres')).toBe('1,2');
  expect(ids('from:ana')).toBe('3,1');
  expect(ids('from:')).toBe('');
  expect(ids('postgres from:ben')).toBe('2');
  expect(ids('डिज़ाइन')).toBe('3');
  expect(s.find('from:ana', 1)).toHaveLength(1);
});

describe('in the background', () => {
  type Fn = (...a: never[]) => unknown;
  let on: Record<'onInputStarted' | 'onInputChanged' | 'onInputCancelled' | 'onInputEntered', Fn>;
  const firstRow = vi.fn(async (_: { description: string }) => undefined);
  const open = vi.fn(async (_hash: string, _where: string) => undefined);
  const start = () => {
    const event = (name: string) => ({ addListener: (fn: Fn) => ((on as Record<string, Fn>)[name] = fn) });
    on = {} as typeof on;
    Object.assign(fakeBrowser, { omnibox: { setDefaultSuggestion: firstRow, onInputStarted: event('onInputStarted'), onInputChanged: event('onInputChanged'), onInputCancelled: event('onInputCancelled'), onInputEntered: event('onInputEntered') } });
    listenToAddressBar(open, true);
  };
  const type = (q: string) => new Promise<Suggestion[]>((r) => void on.onInputChanged(...([q, r] as never[])));

  beforeEach(async () => {
    vi.clearAllMocks();
    fakeBrowser.reset();
    await Promise.all([db.bookmarks.clear(), db.collections.clear()]);
    await db.bookmarks.bulkPut([post('1', { text: 'Postgres <tips>', author: by('ana', 'Ana') }), post('2', { text: 'Postgres, archived', archived: 1 }), { id: '3', text: 5, archived: 0 } as never]);
    start();
  });
  afterEach(() => {
    delete (fakeBrowser as { omnibox?: unknown }).omnibox;
  });

  it('answers the first letters though nothing was started before them; leaves out the archive and broken rows', async () => {
    expect(await type('postgres')).toEqual([{ content: 'https://x.com/ana/status/1', description: 'Postgres &lt;tips&gt; <dim>· Ana</dim>' }]);
    expect(firstRow).toHaveBeenLastCalledWith({ description: 'Search your bookmarks for “postgres”' });
    await type('a <b> & c');
    expect(firstRow).toHaveBeenLastCalledWith({ description: 'Search your bookmarks for “a &lt;b&gt; &amp; c”' });
  });

  it('answers only the last of several letters, and reads the library once for one search', async () => {
    const read = vi.spyOn(db.bookmarks, 'toArray');
    on.onInputStarted();
    const early = vi.fn();
    on.onInputChanged(...(['pos', early] as never[]));
    expect(await type('postg')).toHaveLength(1);
    expect(early).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
    on.onInputCancelled();
    await type('postgres');
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRestore();
  });

  it('a library that could not be read is asked for again, and Enter works meanwhile', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const read = vi.spyOn(db.bookmarks, 'toArray').mockRejectedValueOnce(new Error('busy'));
    on.onInputStarted();
    await vi.waitFor(() => expect(quiet).toHaveBeenCalled());
    expect(await type('postgres')).toHaveLength(1);
    read.mockRestore();
    quiet.mockRestore();
  });

  it('opens where the keys say; a chosen post opens in its search', async () => {
    const enter = async (content: string, how: string) => {
      open.mockClear();
      on.onInputEntered(...([content, how] as never[]));
      await vi.waitFor(() => expect(open).toHaveBeenCalled());
      return open.mock.calls[0]!.join(' ');
    };
    expect(await enter('postgres', 'currentTab')).toBe('#/library/all?q=postgres here');
    expect(await enter('postgres', 'newForegroundTab')).toBe('#/library/all?q=postgres newTab');
    await type('tips');
    expect(await enter('https://x.com/ana/status/1', 'newBackgroundTab')).toBe('#/library/all?q=tips&post=1 behind');
    await db.bookmarks.clear();
    expect(await enter('postgres', 'currentTab')).toBe('#/home here');
    on.onInputStarted();
    await vi.waitFor(() => expect(firstRow).toHaveBeenLastCalledWith({ description: 'Open twtdash to bring in your bookmarks' }));
  });

  it('does nothing in a browser without it', () => {
    delete (fakeBrowser as { omnibox?: unknown }).omnibox;
    expect(() => listenToAddressBar(open)).not.toThrow();
  });
});

it('the name of a collection is not a word of its posts; in: finds them', () => {
  const posts = [post('1', { text: 'Bread', collections: ['c'] }), post('2', { text: 'A wedding speech' })];
  const s = new BarSearch(posts, defaultCategories(), [{ id: 'c', name: 'Wedding', emoji: '', color: '', createdAt: 1, order: 0 }]);
  const ids = (q: string) => s.find(q).map((b) => b.id).join();
  expect(ids('wedding')).toBe('2');
  expect(ids('in:wedding')).toBe('1');
});
