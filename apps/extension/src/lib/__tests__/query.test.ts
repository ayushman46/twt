import { describe, expect, it } from 'vitest';
import { applyOperators, isEmptyQuery, matchesScope, parseQuery } from '../query';
import type { Bookmark } from '../types';
import { defaultCategories } from '../db';

function bm(id: string, patch: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    url: '',
    text: 'hello world',
    lang: 'en',
    createdAt: Date.UTC(2025, 0, 10),
    author: { id: '1', name: 'Paul', handle: 'paulg', avatar: '', verified: false },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: 10, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    savedAt: 1,
    capturedAt: 1,
    updatedAt: 1,
    category: 'startups',
    categorySource: 'rule',
    tags: [],
    collections: [],
    starred: 0,
    archived: 0,
    read: 0,
    note: '',
    facets: [],
    ...patch,
  };
}

const ctx = { categories: defaultCategories(), collections: [{ id: 'c1', name: 'Read later', emoji: '📌', color: '', createdAt: 0, order: 0 }] };

describe('parseQuery', () => {
  it('splits operators from free text', () => {
    const q = parseQuery('react hooks from:@dan_abramov has:video -crypto "server components" min_likes:1.5k in:"read later"');
    expect(q.text).toBe('react hooks');
    expect(q.from).toEqual(['dan_abramov']);
    expect(q.has).toEqual(['video']);
    expect(q.exclude).toEqual(['crypto']);
    expect(q.phrases).toEqual(['server components']);
    expect(q.minLikes).toBe(1500);
    expect(q.collections).toEqual(['read later']);
    expect(q.highlight).toEqual(['react', 'hooks', 'server components']);
  });

  it('parses relative and absolute dates', () => {
    const q = parseQuery('after:7d before:2025-01-01');
    expect(q.after).toBeGreaterThan(Date.now() - 8 * 86_400_000);
    expect(q.before).toBe(Date.parse('2025-01-01'));
  });

  it('detects empty queries', () => {
    expect(isEmptyQuery(parseQuery('   '))).toBe(true);
    expect(isEmptyQuery(parseQuery('is:starred'))).toBe(false);
  });
});

describe('applyOperators', () => {
  const list = [
    bm('a', { author: { id: '1', name: 'Paul', handle: 'paulg', avatar: '', verified: false }, facets: ['video', 'media'], metrics: { likes: 5000, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 } }),
    bm('b', { category: 'ai', tags: ['llm'], text: 'crypto is back', collections: ['c1'] }),
    bm('c', { category: 'design', starred: 1, links: [{ url: 'https://github.com/a', display: '', domain: 'github.com' }], note: 'great repo' }),
  ];
  const ids = (q: string) => applyOperators(list, parseQuery(q), ctx).map((b) => b.id);

  it('filters by author, facets, likes', () => {
    expect(ids('from:paulg has:video min_likes:1k')).toEqual(['a']);
  });
  it('filters by category id or name prefix, and tags', () => {
    expect(ids('cat:ai')).toEqual(['b']);
    expect(ids('cat:design')).toEqual(['c']);
    expect(ids('tag:ll')).toEqual(['b']);
  });
  it('filters by collection name, domain, notes and state', () => {
    expect(ids('in:"read later"')).toEqual(['b']);
    expect(ids('domain:github.com')).toEqual(['c']);
    expect(ids('has:note is:starred')).toEqual(['c']);
  });
  it('excludes words and unknown collections', () => {
    expect(ids('-crypto')).toEqual(['a', 'c']);
    expect(ids('in:nope')).toEqual([]);
  });
});

describe('matchesScope', () => {
  it('hides archived posts from regular views', () => {
    const archived = bm('x', { archived: 1 });
    expect(matchesScope(archived, { kind: 'all' })).toBe(false);
    expect(matchesScope(archived, { kind: 'archived' })).toBe(true);
  });
});

describe('saved: operator (when a post was saved to the library)', () => {
  const DAY = 86_400_000;
  const now = Date.now();
  const list = [
    bm('today', { savedAt: now - 2 * 3_600_000, createdAt: now - 400 * DAY }),
    bm('lastWeek', { savedAt: now - 5 * DAY, createdAt: now - 5 * DAY }),
    bm('lastMonth', { savedAt: now - 20 * DAY, createdAt: now - 1 * DAY }),
    bm('lastQuarter', { savedAt: now - 80 * DAY, createdAt: now - 80 * DAY }),
    bm('old', { savedAt: Date.parse('2024-03-10'), createdAt: now - 1 * DAY }),
  ];
  const ids = (q: string) => applyOperators(list, parseQuery(q), ctx).map((b) => b.id);

  it('takes the same value forms as after:', () => {
    const rel = parseQuery('saved:7d');
    expect(rel.saved).toBeGreaterThan(now - 7 * DAY - 5_000);
    expect(rel.saved).toBeLessThanOrEqual(Date.now() - 7 * DAY);
    expect(parseQuery('saved:2w').saved).toBeLessThanOrEqual(Date.now() - 14 * DAY);
    expect(parseQuery('saved:3m').saved).toBeLessThanOrEqual(Date.now() - 90 * DAY);
    expect(parseQuery('saved:1y').saved).toBeLessThanOrEqual(Date.now() - 365 * DAY);
    expect(parseQuery('saved:2025-01-01').saved).toBe(Date.parse('2025-01-01'));
    expect(parseQuery('SAVED:30D').saved).toBeDefined();
    expect(parseQuery('saved:whenever').saved).toBeUndefined();
  });

  it('filters by the saved date, not the posted date', () => {
    expect(ids('saved:7d')).toEqual(['today', 'lastWeek']);
    expect(ids('saved:30d')).toEqual(['today', 'lastWeek', 'lastMonth']);
    expect(ids('saved:90d')).toEqual(['today', 'lastWeek', 'lastMonth', 'lastQuarter']);
    expect(ids('saved:1y')).toEqual(['today', 'lastWeek', 'lastMonth', 'lastQuarter']);
    expect(ids('saved:2024-01-01')).toEqual(['today', 'lastWeek', 'lastMonth', 'lastQuarter', 'old']);
    // after: is about when the post was written.
    expect(ids('after:7d')).toEqual(['lastWeek', 'lastMonth', 'old']);
  });

  it('combines with other operators and counts as a filter', () => {
    expect(ids('saved:30d after:7d')).toEqual(['lastWeek', 'lastMonth']);
    expect(isEmptyQuery(parseQuery('saved:7d'))).toBe(false);
    expect(parseQuery('saved:7d react').text).toBe('react');
    // An unreadable value filters nothing rather than hiding everything.
    expect(ids('saved:whenever')).toHaveLength(list.length);
  });
});
