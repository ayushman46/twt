import { describe, expect, it } from 'vitest';
import { parseQuery } from '@/lib/query';
import { dateBasis, postDate } from '@/lib/post-date';
import { withoutFilters } from '@/views/LibraryView';

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 24, 12);
/** Saved a day after it was posted, and imported a week later. */
const known = { createdAt: now - 48 * HOUR, savedAt: now - 24 * HOUR, capturedAt: now + 7 * 24 * HOUR, sortIndex: undefined };
/** X gave no bookmark time: the import handed out one just before it ran. */
const unknown = { ...known, savedAt: now - HOUR, capturedAt: now };

describe('which date a post shows', () => {
  it('shows the saved date in every order but the two by posting date', () => {
    expect(dateBasis('saved')).toBe('saved');
    expect(dateBasis('saved-asc')).toBe('saved');
    expect(dateBasis('relevance')).toBe('saved');
    expect(dateBasis('likes')).toBe('saved');
    expect(dateBasis('newest')).toBe('posted');
    expect(dateBasis('oldest')).toBe('posted');
  });

  it('never shows an invented saved time', () => {
    expect(postDate(known)).toEqual({ at: known.savedAt, basis: 'saved' });
    expect(postDate(known, 'posted')).toEqual({ at: known.createdAt, basis: 'posted' });
    expect(postDate(unknown)).toEqual({ at: unknown.createdAt, basis: 'posted' });
  });
});

describe('Clear filters', () => {
  const clear = (q: string) => withoutFilters(parseQuery(q));
  it('drops the filters and keeps every typed word, hidden ones too', () => {
    expect(clear('design -css cat:ai')).toBe('design -css');
    expect(clear('design -"dark mode" "type scale" has:image -cat:ai saved:7d')).toBe('design "type scale" -"dark mode"');
    expect(clear('cat:ai "web apps" OR rust')).toBe('"web apps" OR rust');
    expect(clear('from:dan OR tag:x')).toBe('');
  });
});
