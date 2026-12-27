/** "Copy as list", and the one rule about private notes: nothing people read or copy has them unless they were asked for. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asShown, buildList, copyAsList } from '../copy-list';
import { db, defaultCategories } from '../db';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian, writeClipboard } from '../export';
import type { Bookmark } from '../types';
import { forAiPost } from './for-ai-reader';

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('sonner', () => ({ toast }));

const AT = new Date(2026, 9, 16, 12).getTime();
const post = (id: string, patch: Partial<Bookmark> = {}) =>
  forAiPost(id, { url: `https://x.com/priya/status/${id}`, text: `Words of ${id}`, createdAt: AT, author: { id: '1', handle: 'priya', name: 'Priya Sharma', avatar: '', verified: false }, ...patch });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a list to send to someone', () => {
  it('has name, handle, date, words and link of each post, in the order given', () => {
    const { text, html } = buildList([post('2', { category: 'ai', savedAt: 1 }), post('1', { category: 'design', text: 'First line\n\n- second\nthird', savedAt: 5 })]);
    expect(text).toBe('Priya Sharma (@priya), Oct 16, 2026\nWords of 2\nhttps://x.com/priya/status/2\n\nPriya Sharma (@priya), Oct 16, 2026\nFirst line\n\n- second\nthird\nhttps://x.com/priya/status/1'.replace(/Oct 16, 2026/g, date()));
    expect(html).toBe(
      `<p><strong>Priya Sharma</strong> (@priya), ${date()}</p><blockquote dir="auto"><p>Words of 2</p></blockquote><p><a href="https://x.com/priya/status/2">https://x.com/priya/status/2</a></p>` +
        `<p><strong>Priya Sharma</strong> (@priya), ${date()}</p><blockquote dir="auto"><p>First line</p><p>- second<br>third</p></blockquote><p><a href="https://x.com/priya/status/1">https://x.com/priya/status/1</a></p>`,
    );
    expect(text + html).not.toMatch(/twtdash|exported|design|\*\*|^#/im);
  });

  it('leaves the note out unless it was asked for', () => {
    const b = post('1', { note: 'My *own* <idea>', tags: ['secret-tag'], collections: ['c1'] });
    const off = buildList([b]);
    expect(off.text + off.html).not.toMatch(/idea|secret/);
    const on = buildList([b], { notes: true });
    expect(on.text).toMatch(/\nNote: My \*own\* <idea>$/);
    expect(on.html).toMatch(/<p><strong>Note:<\/strong> My \*own\* &lt;idea&gt;<\/p>$/);
    expect(on.text + on.html).not.toContain('secret');
  });

  it('gives hostile posts as inert text, and only http(s) links', () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(1)</script> javascript:alert(1) https://a.example/"onmouseover="x <https://ok.example/a?b=1&c=2>. (see https://en.wikipedia.org/wiki/Raft_(algorithm))';
    const { html, text } = buildList([
      post('1', { text: evil, url: 'javascript:alert(1)', author: { id: '', handle: '"><b>', name: '<svg onload=alert(1)>', avatar: '', verified: false }, note: '<iframe src=//evil>', quoted: { id: '9', url: 'https://x.com/a/status/9', text: '</blockquote><form>', createdAt: 1, author: { id: '', handle: 'a', name: 'a', avatar: '', verified: false }, media: [] } }),
    ], { notes: true });
    const tags = [...html.matchAll(/<\/?([a-z]+)([^>]*)>/gi)];
    expect([...new Set(tags.map((m) => m[1]))].sort()).toEqual(['a', 'blockquote', 'br', 'p', 'strong']);
    for (const m of tags) if (m[2]) expect(m[2]).toMatch(/^ (dir="(auto|rtl)"|href="https?:\/\/[^"<>\s]+")$/);
    expect(html).toContain('<a href="https://ok.example/a?b=1&amp;c=2">');
    expect(html).toContain('<a href="https://en.wikipedia.org/wiki/Raft_(algorithm)">');
    expect(html).toContain('<a href="https://x.com/i/status/1">');
    expect(text).toContain('https://x.com/i/status/1');
  });

  it('copes with posts that lack something', () => {
    const nobody = { id: '', handle: '', name: '', avatar: '', verified: false };
    // Known only by its link: nothing is made up about it.
    expect(buildList([post('1', { text: '', author: nobody, createdAt: 0, url: 'https://x.com/i/status/1' })])).toEqual({ text: 'https://x.com/i/status/1', html: '<p><a href="https://x.com/i/status/1">https://x.com/i/status/1</a></p>' });
    expect(buildList([post('1', { text: '', author: { ...nobody, handle: 'dan', name: 'dan' }, media: [{ type: 'photo', url: 'https://pbs.twimg.com/a.jpg' }] })]).text).toBe(`@dan, ${date()}\n(photo or video)\nhttps://x.com/priya/status/1`);
    // Half an emoji and characters that only hide text.
    expect(buildList([post('1', { text: 'ok \ud83d and\u202e\u200b more' })]).text).toContain('ok \ufffd and more');
    expect(buildList([post('1', { text: 'مرحبا', lang: 'ar' })]).html).toContain('<blockquote dir="rtl">');
  });

  it('is quick for a large list and with hostile text', () => {
    const t0 = performance.now();
    buildList(Array.from({ length: 5000 }, (_, i) => post(String(i), { text: 'https://a.example/x '.repeat(10) })));
    buildList([post('1', { text: `https://${'('.repeat(12_000)}${')'.repeat(12_000)}` })]);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

it('selected posts go in the order of the list, not of the clicks; those not in it come last', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  expect(asShown([d!, c!, a!], [a!, b!, c!]).map((x) => x.id)).toEqual(['a', 'c', 'd']);
});

describe('the clipboard', () => {
  const written: Array<Record<string, Blob>> = [];
  beforeEach(() => {
    written.length = 0;
    vi.stubGlobal('ClipboardItem', class { constructor(readonly data: Record<string, Blob>) {} });
    vi.stubGlobal('navigator', { clipboard: { write: async ([i]: Array<{ data: Record<string, Blob> }>) => void written.push(i!.data), writeText: async (s: string) => void written.push({ 'text/plain': new Blob([s]) }) } });
  });

  it('gets rich and plain text at once, and the message says what became of the notes', async () => {
    expect(await copyAsList([post('1', { note: 'mine' })])).toBe(true);
    expect(await written[0]!['text/plain']!.text()).toMatch(/^Priya Sharma \(@priya\)/);
    expect(await written[0]!['text/html']!.text()).toMatch(/^<p><strong>Priya/);
    expect(toast.success).toHaveBeenLastCalledWith('Copied 1 post', { description: 'Paste into an email, a document, Slack or Notion. Your note is not included.' });
    await copyAsList([post('1', { note: 'mine' })], { notes: true });
    expect(await written[1]!['text/plain']!.text()).toContain('mine');
    expect(toast.success.mock.lastCall![1].description).toMatch(/Your note is included\.$/);
    await copyAsList([post('1')]);
    expect(toast.success.mock.lastCall![1].description).not.toMatch(/note/);
  });

  it('is refused by the browser: said, not thrown', async () => {
    vi.stubGlobal('navigator', { clipboard: { write: async () => Promise.reject(new Error('NotAllowed')) } });
    vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {}, createElement: () => { throw new Error('no'); } });
    expect(await writeClipboard('a', '<p>a</p>')).toBe(false);
    expect(await copyAsList([post('1')])).toBe(false);
    expect(toast.error).toHaveBeenCalled();
  });
});

describe('private notes', () => {
  const NOTE = 'PRIVATE THOUGHT';
  let files: Blob[];
  let copied: string;
  beforeEach(async () => {
    files = [];
    copied = '';
    await Promise.all([db.bookmarks.clear(), db.categories.clear()]);
    await db.categories.bulkPut(defaultCategories());
    await db.bookmarks.bulkPut([post('1', { note: NOTE }), post('2')]);
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => (files.push(b as Blob), 'blob:x'));
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {} }), body: { append() {} } });
    vi.stubGlobal('navigator', { clipboard: { writeText: async (s: string) => void (copied = s) } });
  });
  const last = async () => new TextDecoder().decode(await files.at(-1)!.arrayBuffer());

  it.each([
    ['CSV', exportCsv],
    ['Markdown', exportMarkdown],
    ['Obsidian', exportObsidian],
  ])('%s: out by default, for the library and for a selection; in when asked for; the message says which', async (_, run) => {
    for (const list of [undefined, await db.bookmarks.toArray()]) {
      await run(list);
      expect(await last()).not.toContain(NOTE);
      expect(toast.success.mock.lastCall![1].description).toBe('Your notes are not included.');
      await run(list, { notes: true });
      expect(await last()).toContain(NOTE);
      expect(toast.success.mock.lastCall![1].description).toBe('Your notes are included.');
    }
    await run([post('2')]);
    expect(toast.success.mock.lastCall![1].description).toBeUndefined();
    expect((await db.bookmarks.get('1'))!.note).toBe(NOTE);
  });

  it('Copy for Notion: the same', async () => {
    await copyMarkdown();
    expect(copied).toContain('Words of 1');
    expect(copied).not.toContain(NOTE);
    await copyMarkdown(undefined, { notes: true });
    expect(copied).toContain(NOTE);
  });

  it('a full backup always has them; one of a selection only leaves them out when told to', async () => {
    await exportJson();
    expect(await last()).toContain(NOTE);
    // Nothing a caller passes can make a full backup lose them.
    await exportJson(undefined, { notes: false });
    expect(await last()).toContain(NOTE);
    const list = await db.bookmarks.toArray();
    await exportJson(list);
    expect(await last()).toContain(NOTE);
    await exportJson(list, { notes: false });
    expect(await last()).not.toContain(NOTE);
  });
});

function date() {
  return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' }).format(AT);
}
