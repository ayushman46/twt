import { describe, expect, it } from 'vitest';
import type { Bookmark } from '../types';
import { HIDE_FROM, openingOf } from '../recall-opening';

const post = (text: string, patch: Partial<Bookmark> = {}) => ({ text, media: [], ...patch }) as unknown as Bookmark;
const seen = { reviews: 1 };
const REST = 'Then comes the part that is worth remembering, with a number in it: 42 percent.';

describe('openingOf', () => {
  it('hides nothing the first time, in a short post, or in one a picture or poll carries', () => {
    const long = post(`One rule for pricing. ${REST}`);
    expect(openingOf(long, undefined)).toBeNull();
    expect(openingOf(long, { reviews: 0 })).toBeNull();
    expect(openingOf(post('x '.repeat(HIDE_FROM / 2 - 1)), seen)).toBeNull();
    expect(openingOf(post(''), seen)).toBeNull();
    expect(openingOf(post(`${'https://example.com/a/b/c '.repeat(6)}short`), seen)).toBeNull();
    expect(openingOf({ ...long, media: [{ type: 'photo', url: 'x' }] } as Bookmark, seen)).toBeNull();
    expect(openingOf({ ...long, poll: { options: [] } } as unknown as Bookmark, seen)).toBeNull();
  });

  it('gives the first line or the first sentence', () => {
    expect(openingOf(post(`One rule for pricing. ${REST}`), seen)).toBe('One rule for pricing.');
    expect(openingOf(post(`How I sleep better\n\n${REST}`), seen)).toBe('How I sleep better');
    expect(openingOf(post(`कीमत तय करने का एक नियम। ${REST}`), seen)).toBe('कीमत तय करने का एक नियम।');
    // "Dr." and "Rs." end no sentence.
    expect(openingOf(post(`Dr. Rao charges Rs. 500 for this. ${REST}`), seen)).toBe('Dr. Rao charges Rs. 500 for this.');
  });

  it('cuts one long sentence at a word, and always keeps a good part back', () => {
    const run = 'word '.repeat(60).trim();
    const o = openingOf(post(run), seen)!;
    expect(o).toMatch(/word…$/);
    expect(o.length).toBeLessThanOrEqual(81);
    // The first sentence is nearly the whole post: less of it is shown.
    const text = `${'a word '.repeat(11)}ends here. And so on, ok?`;
    expect(text.length).toBeGreaterThanOrEqual(HIDE_FROM);
    expect(openingOf(post(text), seen)!.length).toBeLessThan(text.length / 2 + 1);
  });

  it('never cuts a character in half, with or without spaces', () => {
    expect(openingOf(post('🚀'.repeat(80)), seen)).toMatch(/^(🚀)+…$/u);
    const ki = 'कि'.repeat(70);
    expect(openingOf(post(ki), seen)).toMatch(/^(कि)+…$/);
  });
});
