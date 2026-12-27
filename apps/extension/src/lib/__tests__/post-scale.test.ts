import { describe, expect, it } from 'vitest';
import { isForeign } from '@/components/TranslateButton';
import { isIndic, readScale } from '@/components/TweetCard';
import type { Bookmark } from '@/lib/types';

/** Only the fields the two functions read. */
const post = (text: string, over: Partial<Bookmark> = {}) => ({ text, media: [], lang: 'en', ...over }) as unknown as Bookmark;

describe('how large an open post is set', () => {
  it('the reader has sizes of its own, at 90 and 280 characters, whatever is attached', () => {
    expect(readScale({ text: 'a'.repeat(90) })).toBe('short');
    expect(readScale({ text: 'a'.repeat(91) })).toBe('medium');
    expect(readScale({ text: 'a'.repeat(280) })).toBe('medium');
    expect(readScale({ text: 'a'.repeat(281) })).toBe('long');
    expect(readScale({ text: 'a\nb\nc\nd' })).toBe('medium');
    expect(readScale({ text: 'https://example.com/a' })).toBe('long');
  });

  it('Translate stands above a post in another language than the app', () => {
    const hindi = 'यूपीएससी प्रीलिम्स की तैयारी का सरल रूटीन: सुबह दो घंटे पढ़ाई और दोपहर में नोट्स';
    const english = 'The best agents share one trait: boring, well defined tools that do what they say';
    expect([isForeign(hindi, 'en'), isForeign(hindi, 'hi'), isForeign(hindi, 'mr')]).toEqual([true, false, false]);
    expect([isForeign(english, 'en'), isForeign(english, 'hi')]).toEqual([false, true]);
    expect(isForeign('12 34 56', 'hi')).toBe(false);
    // Only X's label tells Spanish from English; its codes for "no language" say nothing.
    const spanish = 'Los mejores agentes tienen herramientas aburridas y bien definidas';
    expect([isForeign(spanish, 'en', 'es'), isForeign(english, 'en', 'en'), isForeign(english, 'en', 'und'), isForeign('12 34', 'en', 'es')]).toEqual([true, false, false, false]);
    expect([isForeign('今日はいい天気ですね', 'en', 'ja'), isForeign('aaj ka match kaisa tha bhai', 'hi', 'hi')]).toEqual([true, false]);
  });

  it('Indian scripts are recognised by language tag or by their letters', () => {
    expect(isIndic(post('नमस्ते दुनिया', { lang: undefined }))).toBe(true);
    expect(isIndic(post('hello', { lang: 'hi' }))).toBe(true);
    expect(isIndic(post('hello world', { lang: 'en' }))).toBe(false);
  });
});
