import { describe, expect, it } from 'vitest';
import { postDir } from '@/components/TweetText';
import { speechLang } from '@/components/VoiceSearchButton';

describe('postDir', () => {
  it('lays out what is written from right to left that way, whatever word it opens with', () => {
    expect(['ar', 'he', 'iw', 'fa', 'ur', 'ar-EG'].map(postDir)).toEqual(Array(6).fill('rtl'));
    expect(['en', 'hi', 'und', 'arn', undefined].map(postDir)).toEqual(Array(5).fill('auto'));
  });
});

describe('speechLang', () => {
  it('listens for the English the reader speaks, and only for kinds a speech service knows', () => {
    expect(speechLang('en-IN', ['en-GB', 'en-US'])).toBe('en-GB');
    expect(speechLang('en-IN', ['hi', 'en-in'])).toBe('en-IN');
    expect(speechLang('en-IN', ['en-DE', 'de'])).toBe('en-US');
    expect(speechLang('hi-IN', ['en-US'])).toBe('hi-IN');
  });
});
