import { afterEach, describe, expect, it, vi } from 'vitest';
import { cutAtWord, highlightRegex, postSummary } from '@/components/TweetText';
import { shareLabel, sharePost, shareWords, whatsappUrl } from '@/lib/share-post';
import type { Bookmark } from '@/lib/types';

const marks = (term: string, text: string) => text.match(highlightRegex([term])!) ?? [];

describe('what a search marks', () => {
  it('a short Latin word only as a whole word', () => {
    expect(marks('ai', 'Pairs of trains, training AI and #ai: AI-first')).toEqual(['AI', 'ai', 'AI']);
    expect(marks('ai', 'aim, email')).toEqual([]);
    expect(marks('c++', 'C++ and Objective-C++, not abc++')).toEqual(['C++', 'C++']);
    expect(marks('10', '10 of 100, 210')).toEqual(['10']);
  });
  it('a longer one where a word begins', () => {
    expect(marks('fund', 'Fund, funding, #fund, refund, mutual_fund')).toEqual(['Fund', 'fund', 'fund']);
    expect(marks('padhai', 'Padhai karo, padhaiwala')).toEqual(['Padhai', 'padhai']);
  });
  it('any match in an Indian script or in Chinese', () => {
    expect(marks('योजना', 'महायोजना और योजनाएं')).toEqual(['योजना', 'योजना']);
    expect(marks('設計', '建築設計図')).toEqual(['設計']);
  });
  it('the longest of several words first, and nothing for single letters', () => {
    expect('design systems'.match(highlightRegex(['design', 'design systems'])!)).toEqual(['design systems']);
    expect(highlightRegex(['a', ' '])).toBeNull();
  });
});

describe('a post in one line, for a screen reader', () => {
  const post = (over: Partial<Bookmark>) => ({ text: '', ...over }) as Bookmark;
  it('ends with a whole word and never exceeds the limit', () => {
    const text = 'The best interface is the one you stop noticing after a week, honestly.';
    for (let max = 10; max < 80; max++) {
      const out = postSummary(post({ text }), max);
      expect(out.length).toBeLessThanOrEqual(max + 1);
      if (out.endsWith('…')) expect(text.startsWith(out.slice(0, -1)) && !/\w/.test(text[out.length - 1]!), out).toBe(true);
      else expect(out).toBe(text);
    }
  });
  it('names an address by its site and joins the lines', () => {
    expect(postSummary(post({ text: 'Read this:\n\nhttps://www.example.com/a/b?c=1 now' }), 240)).toBe('Read this: example.com now');
  });
  it('never splits a character where there are no spaces', () => {
    expect(cutAtWord('😀'.repeat(30), 21)).toBe(`${'😀'.repeat(10)}…`);
  });
  it('without words, says what the post holds', () => {
    expect(postSummary(post({ card: { url: 'https://x.example', title: 'A page' } as Bookmark['card'] }), 240)).toBe('A page');
    expect(postSummary(post({}), 240)).toBe('Media post');
  });
});

describe('sharing a post', () => {
  afterEach(() => vi.unstubAllGlobals());
  const b = {
    text: `${'word '.repeat(60)}end`,
    author: { name: 'Maya Chen', handle: 'mayabuilds' },
    url: 'https://x.com/mayabuilds/status/1',
    note: 'SECRET NOTE',
    tags: ['private-tag'],
    category: 'finance',
    collections: ['col_1'],
    summary: 'an AI summary',
  } as unknown as Bookmark;

  it('at most 200 characters of the post, then its author', () => {
    const [words, name, ...rest] = shareWords(b).split('\n');
    expect(words!.length).toBeLessThanOrEqual(201);
    expect(words).toMatch(/word…$/);
    expect([name, rest.length]).toEqual(['Maya Chen', 0]);
    expect(shareWords({ ...b, text: '', author: { ...b.author, name: '' } })).toBe('@mayabuilds');
  });

  it('half an emoji, as a broken import can hold, does not stop the link', () => {
    const broken = { ...b, text: 'Nice \uD83D day 🚀' };
    expect(shareWords(broken)).toBe('Nice \uFFFD day 🚀\nMaya Chen');
    expect(decodeURIComponent(whatsappUrl(broken))).toContain('🚀');
  });

  it('nothing that was added here goes along, either way', async () => {
    const share = vi.fn(async (_: unknown) => undefined);
    vi.stubGlobal('navigator', { share });
    expect(shareLabel()).toBe('menu.share');
    await sharePost(b);
    expect(share).toHaveBeenCalledWith({ text: shareWords(b), url: b.url });
    const sent = JSON.stringify(share.mock.calls) + decodeURIComponent(whatsappUrl(b));
    for (const own of ['SECRET', 'private-tag', 'finance', 'col_1', 'summary']) expect(sent).not.toContain(own);
    expect(decodeURIComponent(whatsappUrl(b))).toContain(b.url);
  });

  it('closing the share sheet is silent; a refusal copies the link; without a sheet it is WhatsApp', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { share: () => Promise.reject(new DOMException('', 'AbortError')), clipboard: { writeText } });
    await sharePost(b);
    expect(writeText).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { share: () => Promise.reject(new DOMException('', 'NotAllowedError')), clipboard: { writeText } });
    await sharePost(b);
    expect(writeText).toHaveBeenCalledWith(b.url);
    const open = vi.fn();
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', { open });
    expect(shareLabel()).toBe('wrapped.shareOnWhatsApp');
    await sharePost(b);
    expect(open).toHaveBeenCalledWith(whatsappUrl(b), '_blank', 'noopener');
  });
});
