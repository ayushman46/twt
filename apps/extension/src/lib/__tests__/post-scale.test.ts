import { describe, expect, it } from 'vitest';
import { isIndic, postScale } from '@/components/TweetCard';
import type { Bookmark } from '@/lib/types';

/** Only the fields the two functions read. */
const post = (text: string, over: Partial<Bookmark> = {}) => ({ text, media: [], lang: 'en', ...over }) as unknown as Bookmark;

describe('postScale: how large a post is set', () => {
  it('shorter posts are larger, at 100 and 150 characters', () => {
    expect(postScale(post('a'.repeat(100)))).toBe('display');
    expect(postScale(post('a'.repeat(101)))).toBe('lead');
    expect(postScale(post('a'.repeat(150)))).toBe('lead');
    expect(postScale(post('a'.repeat(151)))).toBe('body');
    expect(postScale(post(''))).toBe('body');
  });

  it('an address does not count towards the length, and is never display text by itself', () => {
    expect(postScale(post('Read this https://example.com/a/very/long/address/that/goes/on/and/on/and/on'))).toBe('display');
    expect(postScale(post('https://example.com/a'))).toBe('body');
  });

  it('lists and posts with something attached stay at body size', () => {
    expect(postScale(post('a\nb\nc\nd'))).toBe('body');
    expect(postScale(post('Look', { card: { url: 'https://example.com', title: 'A page' } }))).toBe('body');
  });

  it('Indian scripts are recognised by language tag or by their letters', () => {
    expect(isIndic(post('नमस्ते दुनिया', { lang: undefined }))).toBe(true);
    expect(isIndic(post('hello', { lang: 'hi' }))).toBe(true);
    expect(isIndic(post('hello world', { lang: 'en' }))).toBe(false);
  });
});
