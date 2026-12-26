import { describe, expect, it } from 'vitest';
import type { Bookmark } from '@/lib/types';
import { spokenText } from '../shared';

const post = (patch: Partial<Bookmark>) => ({ text: '', media: [], ...patch }) as unknown as Bookmark;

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
