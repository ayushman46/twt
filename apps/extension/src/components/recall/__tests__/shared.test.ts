import { describe, expect, it } from 'vitest';
import { DAY_MS, NEVER } from '@/lib/recall';
import type { Bookmark, RecallCard } from '@/lib/types';
import { endGroups, spokenText, swipeAnswers } from '../shared';

const post = (patch: Partial<Bookmark>) => ({ text: '', media: [], ...patch }) as unknown as Bookmark;

describe('swipeAnswers', () => {
  it('takes a long pull at any speed and a flick from 32 pixels, the way it went', () => {
    expect(swipeAnswers(96, 0)).toBe(true);
    expect(swipeAnswers(-96, 0)).toBe(true);
    expect(swipeAnswers(95, 0.49)).toBe(false);
    expect(swipeAnswers(32, 0.5)).toBe(true);
    expect(swipeAnswers(-32, -0.5)).toBe(true);
    expect(swipeAnswers(31, 3)).toBe(false);
    // Pulled right, let go on the way back.
    expect(swipeAnswers(60, -1)).toBe(false);
  });
});

describe('endGroups', () => {
  const NOW = new Date(2026, 9, 24, 10).getTime();
  const TODAY = '2026-10-24';
  const row = (id: string, card?: Partial<RecallCard>, b: Partial<Bookmark> = {}) => ({ id, b: { id, archived: 0, ...b } as Bookmark, card: card as RecallCard });

  it('sorts the day by what happens next, keeps the order of answers, and leaves out empty groups', () => {
    const rows = [
      row('good', { state: 'learning', lastRating: 'good', due: NOW + 3 * DAY_MS }),
      row('done', { state: 'done', lastRating: 'mastered', due: NEVER }),
      row('far', { state: 'review', lastRating: 'good', due: NOW + 14 * DAY_MS }),
      row('again', { state: 'learning', lastRating: 'again', due: NOW + DAY_MS }),
      row('no', { state: 'done', lastRating: 'notUseful', due: NEVER }, { archived: 1 }),
    ];
    expect(endGroups(rows, TODAY).map((g) => [g.id, g.posts.map((b) => b.id)])).toEqual([['soon', ['good', 'again']], ['later', ['far']], ['done', ['done']], ['archived', ['no']]]);
    expect(endGroups([rows[2]!], TODAY).map((g) => g.id)).toEqual(['later']);
    expect(endGroups([], TODAY)).toEqual([]);
  });
});

describe('spokenText', () => {
  it('a text of links run together does not hang the page', () => {
    // 24 are enough to block the old check for seconds; each two more took four times as long.
    const t0 = performance.now();
    expect(spokenText(post({ text: `${'https://a'.repeat(24)} x` }))).toContain('x');
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it('reads a link as the site it leads to', () => {
    expect(spokenText(post({ text: 'Read this:\n\nhttps://www.example.com/a/very/long?path=1#x and https://t.co/abc' }))).toBe('Read this: example.com and t.co');
  });

  it('stops at 240 characters, at the end of a word', () => {
    const text = 'word '.repeat(100).trim();
    const said = spokenText(post({ text }));
    expect(said.length).toBeLessThanOrEqual(241);
    expect(said).toMatch(/word…$/);
    expect(spokenText(post({ text: 'x'.repeat(240) }))).toBe('x'.repeat(240));
  });

  it('never cuts a character in half', () => {
    const said = spokenText(post({ text: `a${'🚀'.repeat(200)}` }));
    expect(said).toMatch(/^a(🚀)+…$/u);
  });

  it('without words, says what the post links to or shows', () => {
    const card = { url: 'https://example.com', title: 'A field report', domain: 'example.com' };
    expect(spokenText(post({ card }))).toBe('A field report');
    expect(spokenText(post({ card, text: 'https://t.co/abc' }))).toBe('A field report');
    expect(spokenText(post({ text: 'https://t.co/abc' }))).toBe('t.co');
    expect(spokenText(post({ media: [{ type: 'photo', url: '', alt: 'A cat on a roof' }] }))).toBe('A cat on a roof');
    expect(spokenText(post({ media: [{ type: 'photo', url: '' }] }))).not.toBe('');
  });
});
