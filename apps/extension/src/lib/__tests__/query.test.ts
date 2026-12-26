import { describe, expect, it } from 'vitest';
import { SORT_LABELS, SORT_MENU, applyOperators, authorMatches, fromAuthor, isEmptyQuery, isSortKey, matchesScope, parseQuery, sortBookmarks } from '../query';
import type { FilterContext } from '../query';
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
    expect(q.before).toBe(new Date(2025, 0, 1).getTime());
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
    expect(parseQuery('saved:2025-01-01').saved).toBe(new Date(2025, 0, 1).getTime());
    expect(parseQuery('SAVED:30D').saved).toBeDefined();
    expect(parseQuery('saved:whenever').saved).toBeUndefined();
  });

  it('leaves out a post whose saved date is only a placeholder, like the numbers in Insights', () => {
    const at = now - 60_000;
    const posts = [...list, bm('undated', { savedAt: at, capturedAt: at + 1, createdAt: now - 400 * DAY })];
    const found = (q: string) => applyOperators(posts, parseQuery(q), ctx).map((b) => b.id);
    expect(found('saved:7d')).toEqual(['today', 'lastWeek']);
    expect(found('-saved:7d')).toContain('undated');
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

describe('OR between operators, phrases and words', () => {
  const dan = { id: '1', name: 'Dan Ortiz', handle: 'devdan_codes', avatar: '', verified: false };
  const maya = { id: '2', name: 'Maya Chen', handle: 'mayabuilds', avatar: '', verified: false };
  const list = [
    bm('d1', { author: dan, text: 'the organizer of the forum' }),
    bm('d2', { author: dan, tags: ['agents'] }),
    bm('m1', { author: maya, text: 'new telescope images', facets: ['image', 'media'] }),
    bm('m2', { author: maya, category: 'ai' }),
    bm('x1', { tags: ['agents'], text: 'orbital mechanics for beginners' }),
    bm('x2', { text: 'nothing to see' }),
  ];
  const ids = (q: string, c: FilterContext = ctx) => applyOperators(list, parseQuery(q), c).map((b) => b.id);

  it('from:a OR from:b is the union of the two authors', () => {
    expect(ids('from:devdan_codes OR from:mayabuilds')).toEqual(['d1', 'd2', 'm1', 'm2']);
    expect(ids('from:devdan_codes')).toHaveLength(2);
    expect(ids('from:mayabuilds')).toHaveLength(2);
    expect(ids('from:devdan_codes | from:mayabuilds')).toEqual(['d1', 'd2', 'm1', 'm2']);
  });

  it('never searches for, or highlights, the joiner', () => {
    const q = parseQuery('from:devdan_codes OR from:mayabuilds');
    expect(q.text).toBe('');
    expect(q.highlight).toEqual([]);
    expect(q.any).toHaveLength(1);
    expect(parseQuery('llm OR rag').highlight).toEqual(['llm', 'rag']);
    expect(parseQuery('llm and rag').highlight).toEqual(['llm', 'rag']);
    expect(parseQuery('tag:agents OR telescope').highlight).toEqual(['telescope']);
  });

  it('mixes different operators, phrases and plain words', () => {
    expect(ids('tag:agents OR from:mayabuilds')).toEqual(['d2', 'm1', 'm2', 'x1']);
    expect(ids('has:image OR cat:ai OR tag:agents')).toEqual(['d2', 'm1', 'm2', 'x1']);
    expect(ids('from:devdan_codes OR "telescope images"')).toEqual(['d1', 'd2', 'm1']);
    expect(ids('from:devdan_codes OR telescope')).toEqual(['d1', 'd2', 'm1']);
    expect(ids('-from:mayabuilds OR has:image')).toEqual(['d1', 'd2', 'm1', 'x1', 'x2']);
  });

  it('binds tighter than the AND between the other terms', () => {
    expect(ids('from:devdan_codes OR from:mayabuilds tag:agents')).toEqual(['d2']);
    expect(ids('tag:agents from:devdan_codes OR from:mayabuilds')).toEqual(['d2']);
    expect(ids('from:devdan_codes OR from:mayabuilds tag:agents OR has:image')).toEqual(['d2', 'm1']);
  });

  it('uses the search index for a word alternative when one is given', () => {
    const matchText = (text: string) => new Set(text === 'telescope' ? ['x2'] : []);
    expect(ids('from:devdan_codes OR telescope', { ...ctx, matchText })).toEqual(['d1', 'd2', 'x2']);
  });

  it('leaves word-only OR to the text search, as before', () => {
    const q = parseQuery('llm OR rag from:paulg');
    expect(q.text).toBe('llm OR rag');
    expect(q.any).toEqual([]);
    expect(q.from).toEqual(['paulg']);
  });

  it('ignores an OR that joins nothing (still typing), and only uppercase OR joins', () => {
    expect(ids('from:mayabuilds OR')).toEqual(['m1', 'm2']);
    expect(ids('OR from:mayabuilds')).toEqual(['m1', 'm2']);
    expect(parseQuery('from:mayabuilds OR').text).toBe('');
    expect(parseQuery('from:mayabuilds OR OR from:devdan_codes').any).toEqual([]);
    // Lowercase "or" is a word like any other next to an operator.
    expect(parseQuery('from:mayabuilds or from:devdan_codes').text).toBe('or');
    expect(parseQuery('llm OR').text).toBe('llm OR');
  });

  it('counts as a filter, and an unknown category on one side does not empty the other', () => {
    expect(isEmptyQuery(parseQuery('from:a OR from:b'))).toBe(false);
    expect(ids('cat:nosuchcategory OR from:mayabuilds')).toEqual(['m1', 'm2']);
  });
});

describe('from: matches a handle or a name', () => {
  const author = (name: string, handle: string) => ({ id: handle, name, handle, avatar: '', verified: false });
  const list = [
    bm('dan', { author: author('Dan Ortiz', 'devdan_codes') }),
    bm('danny', { author: author('Danny Sullivan', 'dannys') }),
    bm('jordan', { author: author('Jordan Lee', 'jlee') }),
    bm('sam', { author: author('Sam', 'sama') }),
    bm('samantha', { author: author('Samantha Ruth', 'samantha') }),
    bm('hindi', { author: author('विराट कोहली', 'imVkohli') }),
  ];
  const ids = (q: string) => applyOperators(list, parseQuery(q), ctx).map((b) => b.id);

  it('plain: the start of the handle, or of any word of the display name', () => {
    expect(ids('from:dan')).toEqual(['dan', 'danny']);
    expect(ids('from:ortiz')).toEqual(['dan']);
    expect(ids('from:devdan')).toEqual(['dan']);
    expect(ids('from:sam')).toEqual(['sam', 'samantha']);
    expect(ids('from:विराट')).toEqual(['hindi']);
    // Not from the middle of a word: "dan" is inside Jordan.
    expect(ids('from:dan')).not.toContain('jordan');
    expect(ids('from:DAN')).toEqual(['dan', 'danny']);
  });

  it('@: the start of a handle only', () => {
    expect(ids('from:@dan')).toEqual(['danny']);
    expect(ids('from:@sam')).toEqual(['sam', 'samantha']);
    expect(ids('from:@ortiz')).toEqual([]);
    expect(parseQuery('from:@dan').fromTerms).toEqual([{ value: 'dan', mode: 'handle' }]);
  });

  it('quoted: exactly that handle or that full name', () => {
    expect(ids('from:"sama"')).toEqual(['sam']);
    expect(ids('from:"@sama"')).toEqual(['sam']);
    expect(ids('from:"dan ortiz"')).toEqual(['dan']);
    expect(ids('from:"dan"')).toEqual([]);
    expect(ids(fromAuthor('sama'))).toEqual(['sam']);
    expect(fromAuthor('@Sama')).toBe('from:"Sama"');
  });

  it('-from: hides one account (the exact handle, or a quoted name)', () => {
    expect(ids('-from:sama')).not.toContain('sam');
    expect(ids('-from:sama')).toContain('samantha');
    expect(ids('-from:"dan ortiz"')).not.toContain('dan');
    expect(ids('-from:dan')).toHaveLength(list.length);
  });

  it('authorMatches is what the empty state uses to tell "nobody by that name"', () => {
    expect(authorMatches({ handle: 'devdan_codes', name: 'Dan Ortiz' }, { value: 'dan', mode: 'loose' })).toBe(true);
    expect(authorMatches({ handle: 'devdan_codes', name: 'Dan Ortiz' }, { value: 'zzz', mode: 'loose' })).toBe(false);
  });
});

describe('sort orders', () => {
  const list = [
    bm('a', { savedAt: 3, metrics: { likes: 5, retweets: 0, replies: 0, quotes: 0, views: 900, bookmarks: 0 }, author: { id: '1', name: 'Zed', handle: 'Zed', avatar: '', verified: false } }),
    bm('b', { savedAt: 2, metrics: { likes: 50, retweets: 0, replies: 0, quotes: 0, views: 10, bookmarks: 0 }, author: { id: '2', name: 'Amy', handle: 'amy', avatar: '', verified: false } }),
    bm('c', { savedAt: 9, metrics: { likes: 20, retweets: 0, replies: 0, quotes: 0, views: 100, bookmarks: 0 }, author: { id: '2', name: 'Amy', handle: 'amy', avatar: '', verified: false } }),
  ];
  const order = (sort: Parameters<typeof sortBookmarks>[1]) => sortBookmarks(list, sort).map((b) => b.id);

  it('likes and views sort both ways (the table headers flip them)', () => {
    expect(order('likes')).toEqual(['b', 'c', 'a']);
    expect(order('likes-asc')).toEqual(['a', 'c', 'b']);
    expect(order('views')).toEqual(['a', 'c', 'b']);
    expect(order('views-asc')).toEqual(['b', 'c', 'a']);
  });

  it('author sorts by handle ignoring case, newest saved first within one author', () => {
    expect(order('author')).toEqual(['c', 'b', 'a']);
    expect(order('author-desc')).toEqual(['a', 'c', 'b']);
  });

  it('every order has a label, and the menu lists only the usual ones', () => {
    for (const k of Object.keys(SORT_LABELS)) expect(isSortKey(k)).toBe(true);
    expect(isSortKey('nope')).toBe(false);
    expect(isSortKey('toString')).toBe(false);
    expect(SORT_MENU).not.toContain('likes-asc');
  });
});
