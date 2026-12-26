import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { matchScore, palettePosts } from '@/components/CommandPalette';
import { tagOptions } from '@/components/TagCombobox';
import { authorStats, liveAuthors, tagStats } from '@/hooks/library';
import { parseHash, scopeHash } from '@/hooks/route';
import { normalizeTag } from '../actions';
import { defaultCategories } from '../db';
import { foldText, matchesScope, sortBookmarks } from '../query';
import { searchIndex } from '../scan-search';
import type { Bookmark } from '../types';

const post = (id: string, savedAt: number, text: string, patch: Partial<Bookmark> = {}): Bookmark => ({
  id,
  url: '',
  text,
  lang: 'en',
  createdAt: savedAt,
  author: { id: '1', name: 'Paul', handle: 'paulg', avatar: '', verified: false },
  media: [],
  links: [],
  hashtags: [],
  mentions: [],
  metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
  isReply: false,
  isNote: false,
  sources: ['bookmark'],
  savedAt,
  capturedAt: 1,
  updatedAt: 1,
  category: 'other',
  categorySource: 'rule',
  tags: [],
  collections: [],
  starred: 0,
  archived: 0,
  read: 1,
  note: '',
  facets: [],
  ...patch,
});

describe('posts in the palette', () => {
  const bookmarks = [
    post('both', 1, 'agents trading crypto all day'),
    post('agents', 2, 'agents that write code'),
    post('unread', 3, 'gardening in small spaces', { read: 0 }),
    post('newer', 4, 'bread for beginners', { read: 0 }),
  ];
  const lib = { bookmarks, byId: new Map(bookmarks.map((b) => [b.id, b])), categories: defaultCategories(), collections: [] };
  const ids = (typed: string) => palettePosts(typed, lib).map((b) => b.id);
  beforeAll(() => searchIndex.sync(bookmarks));
  afterAll(() => searchIndex.sync([]));

  it('finds words', () => expect(ids('agents').sort()).toEqual(['agents', 'both']));
  it('leaves out an excluded word instead of looking for it', () => expect(ids('agents -crypto')).toEqual(['agents']));
  it('lists what a filter alone finds, newest saved first', () => expect(ids('is:unread')).toEqual(['newer', 'unread']));
  it('takes words and a filter together', () => expect(ids('gardening is:unread')).toEqual(['unread']));
  it('does not look for a filter that is still being typed', () => {
    expect(ids('agents from:').sort()).toEqual(['agents', 'both']);
    expect(ids('from:')).toEqual([]);
  });
  it('gives the first five of the whole sorted list', () => {
    const many = Array.from({ length: 60 }, (_, i) => post(`m${i}`, (i * 37) % 23, i % 3 ? 'some agents here' : 'agents agents', { read: i % 2 ? 0 : 1 }));
    searchIndex.sync(many);
    const all = { ...lib, bookmarks: many, byId: new Map(many.map((b) => [b.id, b])) };
    const first = (list: Bookmark[]) => list.slice(0, 5).map((b) => b.id);
    const scores = searchIndex.search('agents');
    expect(first(palettePosts('agents', all))).toEqual(first(sortBookmarks(many, 'relevance', scores)));
    expect(first(palettePosts('is:unread', all))).toEqual(first(sortBookmarks(many.filter((b) => !b.read), 'saved')));
    expect(palettePosts('agents', all)).toHaveLength(5);
    searchIndex.sync(bookmarks);
  });
});

it('matchScore agrees with the plain rules, without the early exit', () => {
  const before = (query: string, label: string, words = '') => {
    const l = foldText(label);
    const all = `${l} ${foldText(words)}`;
    const split = (s: string) => s.split(/[\s:/·()-]+/);
    if (l === foldText(query)) return 5;
    return Math.min(4, ...foldText(query).split(/\s+/).filter(Boolean).map((tok) => (l.startsWith(tok) ? 4 : split(l).some((w) => w.startsWith(tok)) ? 3 : split(all).some((w) => w.startsWith(tok)) ? 2 : (tok.length > 2 || /[^\x00-\x7f]/.test(tok)) && l.includes(tok) ? 1 : 0)));
  };
  const labels = ['Dan Ortiz', 'Jordan Lee', 'José 🚀 Ñandú', 'dark-mode', 'हिन्दी', ''];
  for (const q of ['dan', 'an', 'jose', 'dan or', 'dan zz', 'mode', 'theme', 'हि', '-m', '🚀']) for (const l of labels) expect(matchScore(q, l, 'Theme colour'), `${q} in ${l}`).toBe(before(q, l, 'Theme colour'));
});

describe('a tag cut inside an emoji', () => {
  const letters = 'a'.repeat(39);

  it('loses the emoji, not half of it', () => {
    expect(normalizeTag(`${letters}🚀`)).toBe(letters);
    expect(normalizeTag(`${letters.slice(1)}🚀`)).toBe(`${letters.slice(1)}🚀`);
    expect(normalizeTag(`${letters.slice(1)} 🚀`)).toBe(letters.slice(1));
  });

  it('has an address even when it was stored that way', () => {
    const value = `${letters}🚀`.slice(0, 40);
    expect(parseHash(scopeHash({ kind: 'tag', value })).scope.value).toBe(`${letters}\ufffd`);
    expect(parseHash(scopeHash({ kind: 'tag', value: 'go 🚀' })).scope.value).toBe('go 🚀');
  });
});

it('knows a tag that only archived posts have, and leaves it out of the lists of the Library', () => {
  const list = [post('1', 1, 'a', { tags: ['ai'] }), post('2', 2, 'b', { tags: ['kafka', 'ai'], archived: 1 }), post('3', 3, 'c', { tags: ['kafka'], archived: 1 }), post('4', 4, 'd', { tags: ['rag'] })];
  const { tags, allTags } = tagStats(list);
  expect(tags).toEqual([['ai', 1], ['rag', 1]]);
  expect(allTags).toEqual([['ai', 2], ['kafka', 2], ['rag', 1]]);
  expect(tagOptions(allTags, 'kafka', [])).toEqual([{ tag: 'kafka', count: 2 }]);
});

it('counts an author as the author page lists them, and a from: filter as the Library does', () => {
  const kim = { id: '2', name: 'Kim', handle: 'Kim', avatar: '', verified: false };
  const gone = { ...kim, id: '3', handle: 'gone' };
  const list = [post('1', 1, 'a', { author: kim }), post('2', 2, 'b', { author: { ...kim, handle: 'kim' }, archived: 1 }), post('3', 3, 'c', { author: gone, archived: 1 })];
  const stats = authorStats(list);
  expect(stats.map((a) => [a.handle, a.count])).toEqual([['Kim', 2], ['gone', 1]]);
  for (const a of stats) expect(a.count).toBe(list.filter((b) => matchesScope(b, { kind: 'author', value: a.handle })).length);
  expect(liveAuthors(stats).map((a) => [a.handle, a.count])).toEqual([['Kim', 1]]);
});
