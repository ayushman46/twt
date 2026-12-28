/* lib/__tests__/match-reason.test.ts */
import { describe, expect, it } from 'vitest';
import { matchReason, rowText, tileNote, tileText } from '../match-reason';
import type { Bookmark } from '../types';

const post = (over: object): Bookmark => ({ id: '1', text: 'about pasta', note: '', tags: [], links: [], media: [], collections: [], author: { handle: 'maya_r', name: 'Maya' }, ...over }) as unknown as Bookmark;
const far = `${'word '.repeat(80)}biryani ${'more '.repeat(20)}`;

describe('matchReason', () => {
  it('says nothing for words the tile shows', () => {
    expect(matchReason(post({ tags: ['pasta'] }), ['pasta'])).toBe(null);
    expect(matchReason(post({}), ['maya'])).toBe(null);
    expect(matchReason(post({ note: 'biryani later' }), ['biryani'])).toBe(null);
    expect(matchReason(post({ quoted: { text: 'biryani' } }), ['biryani'])).toBe(null);
    expect(matchReason(post({ card: { title: 'Biryani' } }), ['biryani'])).toBe(null);
    expect(matchReason(post({ article: { title: 'Food', preview: 'Biryani and more' } }), ['biryani'])).toBe(null);
    expect(matchReason(post({}), ['nothing'])).toBe(null);
    expect(matchReason(post({}), [])).toBe(null);
    expect(matchReason(post({}), undefined)).toBe(null);
  });

  it('gives a tile the start of a very long note, and names a match further on', () => {
    const note = `${'क्या '.repeat(119)}भारत ${'😀'.repeat(5000)} biryani`;
    const shown = tileNote(note);
    expect(shown.length).toBeLessThanOrEqual(600);
    expect(note.startsWith(shown)).toBe(true);
    expect(/[\ud800-\udbff]$/.test(shown)).toBe(false);
    expect(tileNote('short')).toBe('short');
    expect(matchReason(post({ note }), ['biryani'])).toMatchObject({ field: 'note' });
  });

  it('names the place it does not show', () => {
    expect(matchReason(post({ tags: ['biryani'] }), ['biryani'])).toEqual({ field: 'tag', text: '#biryani' });
    expect(matchReason(post({}), ['maya_r'])).toEqual({ field: 'name', text: '@maya_r' });
    expect(matchReason(post({ media: [{ alt: 'a plate of biryani' }] }), ['biryani'])?.field).toBe('picture');
    expect(matchReason(post({ links: [{ display: 'biryani.example/one' }] }), ['biryani'])?.field).toBe('link');
    expect(matchReason(post({ quoted: { text: far } }), ['biryani'])?.field).toBe('quote');
    const note = matchReason(post({ note: far }), ['biryani'])!;
    expect(note.field).toBe('note');
    expect(note.text.includes('biryani')).toBe(true);
    expect(note.text.length <= 81).toBe(true);
    // The tile folds a note after three lines, however short they are.
    expect(matchReason(post({ note: 'one\ntwo\nthree\nbiryani' }), ['biryani'])?.field).toBe('note');
    expect(matchReason(post({ note: 'one\ntwo\nbiryani' }), ['biryani'])).toBe(null);
  });

  it('two words: the first one that is not to be seen', () => {
    expect(matchReason(post({ tags: ['pasta', 'dinner'] }), ['pasta', 'dinner'])).toEqual({ field: 'tag', text: '#dinner' });
  });

  it('a list row shows its one text and nothing else', () => {
    expect(matchReason(post({ note: 'biryani later' }), ['biryani'], 'row')?.field).toBe('note');
    expect(matchReason(post({ card: { title: 'Biryani' } }), ['biryani'], 'row')?.field).toBe('link');
    // Without words the title is that text.
    expect(matchReason(post({ text: '', card: { title: 'Biryani' } }), ['biryani'], 'row')).toBe(null);
  });
});

describe('rowText', () => {
  const link = { text: 'https://example.com/a', links: [{ display: 'example.com/a' }] };

  it('is the words, or what stands in for them', () => {
    expect(rowText(post({ text: 'see https://example.com/a', card: { title: 'A title' } }))).toBe('see https://example.com/a');
    expect(rowText(post({ ...link, card: { title: 'A title' }, summary: 'S' }))).toBe('A title');
    expect(rowText(post(link))).toBe('https://example.com/a');
    expect(rowText(post({ text: '', quoted: { text: 'Quoted words' } }))).toBe('Quoted words');
    expect(rowText(post({ text: '', poll: { options: [{ label: 'Yes' }, { label: 'No' }] } }))).toBe('Yes / No');
    expect(rowText(post({ text: '' }))).toBe('');
  });

  it('a row says where the match is only when that text does not show it', () => {
    const titled = post({ ...link, card: { title: 'A title' } });
    expect(matchReason(titled, ['example'], 'row')).toEqual({ field: 'link', text: 'example.com/a' });
    expect(matchReason(titled, ['title'], 'row')).toBe(null);
    expect(matchReason(post(link), ['example'], 'row')).toBe(null);
    expect(matchReason(post({ text: '', quoted: { text: 'biryani' } }), ['biryani'], 'row')).toBe(null);
  });

  it('a table row shows the handle, not the name', () => {
    expect(matchReason(post({}), ['maya_r'], 'table')).toBe(null);
    expect(matchReason(post({ author: { handle: 'mr', name: 'Maya' } }), ['maya'], 'table')).toEqual({ field: 'name', text: 'Maya' });
  });

  it('a row without room for its author names a match there', () => {
    expect(matchReason(post({}), ['maya'], 'row')).toBe(null);
    expect(matchReason(post({ author: { handle: 'mr', name: 'Maya' } }), ['maya'], 'words')).toEqual({ field: 'name', text: 'Maya' });
    expect(matchReason(post({}), ['pasta'], 'words')).toBe(null);
  });
});

describe('a match in the AI summary', () => {
  const b = post({ summary: 'How to cook biryani' });
  it('is named wherever the summary is not shown', () => {
    expect(matchReason(b, ['biryani'], 'tile', true)).toBe(null);
    expect(matchReason(b, ['biryani'], 'tile', false)).toEqual({ field: 'summary', text: 'How to cook biryani' });
    expect(matchReason(b, ['biryani'], 'row')?.field).toBe('summary');
    expect(matchReason(post({ text: '', summary: 'biryani' }), ['biryani'], 'row')).toBe(null);
  });
});

describe('tileText', () => {
  it('starts a folded post shortly before a late match, else leaves it alone', () => {
    const cut = tileText(far, ['biryani']);
    expect(cut.startsWith('… word')).toBe(true);
    expect(cut.indexOf('biryani') < 70).toBe(true);
    expect(tileText(far, ['word'])).toBe(far);
    expect(tileText(far, ['absent'])).toBe(far);
    expect(tileText(far, undefined)).toBe(far);
  });

  it('counts line breaks, and never cuts a character or an address in half', () => {
    expect(tileText(`${'a\n'.repeat(12)}biryani`, ['biryani']).startsWith('… ')).toBe(true);
    const hindi = `${'यह एक लंबी पोस्ट है। '.repeat(20)}बिरयानी`;
    expect(tileText(hindi, ['बिरयानी']).endsWith('बिरयानी')).toBe(true);
    expect(/^… [\udc00-\udfff]/.test(tileText(`${'😀'.repeat(150)}biryani`, ['biryani']))).toBe(false);
    expect(tileText(`${'word '.repeat(60)}https://example.com/a/biryani`, ['biryani']).includes('https://example.com/a/biryani')).toBe(true);
  });

  it('takes no time on a huge word before the match', () => {
    const hostile = `${'a'.repeat(100_000)} ${'b'.repeat(70)}/rust`;
    const from = performance.now();
    expect(tileText(hostile, ['rust']).endsWith('/rust')).toBe(true);
    expect(performance.now() - from).toBeLessThan(500);
  });
});
