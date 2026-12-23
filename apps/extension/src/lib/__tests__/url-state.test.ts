import { describe, expect, it } from 'vitest';
import { hashPath, isLibraryHash, readLibraryAddress, withLibraryAddress } from '../url-state';

describe('library search in the address', () => {
  it('writes the search and a non-default sort as the hash query', () => {
    expect(withLibraryAddress('#/library/all', { q: 'agents', sort: 'saved' })).toBe('#/library/all?q=agents');
    expect(withLibraryAddress('#/library/all', { q: '', sort: 'likes' })).toBe('#/library/all?sort=likes');
    expect(withLibraryAddress('#/library/tag/ai', { q: 'from:"dan ortiz" OR tag:rag', sort: 'author-desc' })).toBe('#/library/tag/ai?q=from%3A%22dan+ortiz%22+OR+tag%3Arag&sort=author-desc');
  });

  it('leaves a clean address when there is nothing to say', () => {
    expect(withLibraryAddress('#/library/all?q=old&sort=likes', { q: '', sort: 'saved' })).toBe('#/library/all');
  });

  it('replaces the previous query rather than appending to it', () => {
    expect(withLibraryAddress('#/library/all?q=a', { q: 'ab', sort: 'saved' })).toBe('#/library/all?q=ab');
  });

  it('reads back exactly what it wrote', () => {
    for (const q of ['agents', 'from:"dan ortiz" OR tag:rag', 'a&b=c #x +y %z', 'क्रिकेट या फ़ुटबॉल', '  spaced  ']) {
      const hash = withLibraryAddress('#/library/all', { q, sort: 'views-asc' });
      expect(readLibraryAddress(hash)).toEqual({ q, sort: 'views-asc' });
    }
  });

  it('tells "no search asked for" from "an empty search", and ignores an unknown sort', () => {
    expect(readLibraryAddress('#/library/all')).toEqual({});
    expect(readLibraryAddress('#/library/all?q=&sort=saved')).toEqual({ q: '', sort: 'saved' });
    expect(readLibraryAddress('#/library/all?q=x&sort=sideways')).toEqual({ q: 'x' });
  });

  it('knows a library address', () => {
    expect(hashPath('#/library/unread?q=a')).toBe('#/library/unread');
    expect(isLibraryHash('#/library/all?q=a')).toBe(true);
    expect(isLibraryHash('#/library')).toBe(true);
    expect(isLibraryHash('#/ask?q=a')).toBe(false);
    expect(isLibraryHash('#/home')).toBe(false);
  });
});
