import { afterEach, expect, it, vi } from 'vitest';
import { parseQuery, applyOperators, queryFilters, withFilter, withoutFilter, withoutUnfinished } from '../query';
import { collectionWord, suggest } from '../search-suggest';
import { rememberSearch, recentSearches, clearRecentSearches } from '../recent-searches';
const store = vi.hoisted(() => {
  const m = new Map<string, string>();
  const localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
  Object.assign(globalThis, { localStorage });
  return m;
});
const eq = (a: unknown, b: unknown, m?: string) => expect(a, m).toEqual(b);
afterEach(() => store.clear());
it('unfinished', () => {
  const cases: Array<[string, string]> = [
    ['from:', ''], ['rust from:', 'rust'], ['rust from: ', 'rust'], ['-tag:', ''], ['rust -from:', 'rust'], ['from:"', ''], ['rust from:"maya ch', 'rust'],
    ['in:"', ''], ['in:"r', ''], ['in:"read la', 'in:"read la"'], ['-in:"read la', '-in:"read la"'], ['tag:"ai ag', ''], ['lang:h', ''], ['lang:hi', 'lang:hi'],
    ['from:ma', 'from:ma'], ['from: paulg', 'from: paulg'], ['http:', 'http:'], ['note:', 'note:'], ['"foo in:"', '"foo in:"'], ['in:"read later"', 'in:"read later"'], ['', ''], ['rust ', 'rust '], ['collection:"Read la', 'in:"Read la"'], ['has:image from:', 'has:image'],
  ];
  for (const [a, b] of cases) eq(withoutUnfinished(a), b, a);
});
it('parse is untouched', () => { eq(parseQuery('from:').text, 'from:'); eq(parseQuery('in:"read later').collections, ['"read']); });
it('filters', () => {
  const q = 'rust from:"mayabuilds" OR from:dan tag:ai -has:tags by:x "a b" -c http://x.y';
  const f = queryFilters(q);
  eq(f.map((x) => [x.key, x.value, x.neg, x.quoted, x.either]), [['from', 'mayabuilds', false, true, true], ['from', 'dan', false, false, true], ['tag', 'ai', false, false, false], ['has', 'tags', true, false, false], ['from', 'x', false, false, false]]);
  eq(withoutFilter(q, f[0]!), 'rust from:dan tag:ai -has:tags by:x "a b" -c http://x.y');
  eq(withoutFilter(q, f[1]!), 'rust from:"mayabuilds" tag:ai -has:tags by:x "a b" -c http://x.y');
  eq(withoutFilter('tag:ai', queryFilters('tag:ai')[0]!), '');
  eq(withFilter('rust ', 'tag', 'ai agents', { exact: true }), 'rust tag:"ai agents"');
  eq(withFilter('', 'has', 'tags', { neg: true }), '-has:tags');
  // A quote still open does not swallow the filter.
  eq(withFilter('foo "bar', 'from', 'maya', { exact: true }), 'foo "bar" from:"maya"');
  for (const x of f) { const rest = withoutFilter(q, x); eq(queryFilters(rest).length, f.length - 1); }
});
const bm = (id: string, p: object) => ({ id, url: '', text: 't', lang: 'en', createdAt: 1, author: { id: '1', name: 'Paul', handle: 'paulg', avatar: '', verified: false }, media: [], links: [], hashtags: [], mentions: [], metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 }, isReply: false, isNote: false, sources: ['bookmark'], savedAt: 1, capturedAt: 1, updatedAt: 1, category: 'ai', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...p }) as never;
const ctx = { categories: [{ id: 'ai', name: 'AI' }], collections: [] } as never;
it('tag exact', () => {
  const list = [bm('a', { tags: ['ai'] }), bm('b', { tags: ['ai agents'] }), bm('c', { tags: ['ai', 'ai agents'] }), bm('d', { tags: [] })];
  const ids = (q: string) => applyOperators(list, parseQuery(q), ctx).map((b) => b.id);
  eq(ids('tag:ai'), ['a', 'b', 'c']); eq(ids('tag:"ai"'), ['a', 'c']); eq(ids('tag:"ai" tag:"ai agents"'), ['c']); eq(ids('-has:tags'), ['d']); eq(ids('tag:"AI" OR tag:"ai agents"'), ['a', 'b', 'c']);
  eq(ids('tag:ai tag:"ai"'), ['a', 'c'], 'same value typed both ways: the narrower one');
});
const src = { authors: [{ handle: 'mayabuilds', name: 'Maya Chen', count: 9 }, { handle: 'chris', name: 'Chris Maynard', count: 20 }, { handle: 'virat', name: 'विराट कोहली', count: 3 }], tags: [['ai', 30], ['ai agents', 12], ['machine learning', 4], ['क्रिकेट', 2]] as Array<[string, number]>, collections: [{ id: 'c1', name: 'Read later', count: 5 }, { id: 'c2', name: 'AI papers', count: 2 }], categories: [{ id: 'ai', name: 'AI & ML', count: 40 }, { id: 'cricket', name: 'क्रिकेट', count: 6 }], values: { has: [{ value: 'image', name: 'Images' }, { value: 'video', name: 'Videos' }], is: [{ value: 'unread', name: 'Unread' }], saved: [{ value: '7d', name: 'Last 7 days' }] } };
const show = (q: string, r: string[] = []) => suggest(q, src, r).map((s) => `${s.kind}|${s.label}|${s.query}`);
it('suggest', () => {
  eq(show('', ['rust', 'ai']), ['recent|rust|rust', 'recent|ai|ai']);
  eq(show('a'), []);
  eq(show('ai'), ['tag|ai|tag:"ai" ', 'tag|ai agents|tag:"ai agents" ', 'collection|AI papers|in:"ai papers" ', 'category|AI & ML|cat:ai ']);
  eq(show('rust maya ch'), ['person|Maya Chen|rust from:"mayabuilds" ', 'person|Chris Maynard|rust maya from:"chris" ']);
  eq(show('maya'), ['person|Maya Chen|from:"mayabuilds" ']);
  eq(show('may'), ['person|Maya Chen|from:"mayabuilds" ', 'person|Chris Maynard|from:"chris" ']);
  eq(show('from:'), ['person|Chris Maynard|from:"chris" ', 'person|Maya Chen|from:"mayabuilds" ', 'person|विराट कोहली|from:"virat" ']);
  eq(show('rust -from:@ma'), ['person|Maya Chen|rust -from:"mayabuilds" ']);
  eq(show('in:"read l'), ['collection|Read later|in:"read later" ']);
  eq(show('has:'), ['value|Images|has:image ', 'value|Videos|has:video ']);
  eq(show('क्रि'), ['tag|क्रिकेट|tag:"क्रिकेट" ', 'category|क्रिकेट|cat:cricket ']);
  eq(show('विराट को'), ['person|विराट कोहली|from:"virat" ']);
  eq(show('lang:'), []); eq(show('"exact ai'), []); eq(show('rust '), []); eq(show('-ai'), []); eq(show('has:image'), []);
});
it('recents', () => {
  for (const q of ['a', 'one', 'two ', ' three', 'four', 'five', 'six', 'TWO', 'x'.repeat(300)]) rememberSearch(q);
  eq([...recentSearches()], ['TWO', 'six', 'five', 'four', 'three']); eq(recentSearches(), recentSearches()); eq(JSON.parse(localStorage.getItem('twtdash:recent-searches')!).length, 5); clearRecentSearches(); eq([...recentSearches()], []); eq(localStorage.getItem('twtdash:recent-searches'), null);
});
it('recents: a word typed further is one search', () => {
  for (const q of ['rus', 'rust', 'rust', 'ai', 'ai agents', 'क्रि', 'क्रिकेट']) rememberSearch(q);
  eq([...recentSearches()], ['क्रिकेट', 'ai agents', 'ai', 'rust']); clearRecentSearches();
});
it('a collection is named by its id when its name would not find it', () => {
  const all = [{ id: 'c1', name: 'Read later' }, { id: 'c2', name: 'read  Later' }, { id: 'c3', name: 'The "best"' }, { id: 'c4', name: 'Work' }];
  eq(all.map((c) => collectionWord(c, all)), ['c1', 'c2', 'c3', 'work']);
});
