import { describe, expect, it } from 'vitest';
import { beginOperator, setOperator, toggleOperator, withoutFilters } from '@/components/library/filter-text';
import { operatorValues } from '@/components/library/SearchSuggestions';
import { computeFacets } from '../facets';
import { applyOperators, asksForArchived, matchesScope, OPERATOR_HELP, parseQuery, queryWarnings, withoutUnfinished, type Scope } from '../query';
import { libraryQuery } from '../resources';
import { MAX_ROWS, suggest, type SuggestSource } from '../search-suggest';
import type { Bookmark, TweetData } from '../types';

const bm = (id: string, patch: Partial<Bookmark> = {}): Bookmark => ({
  id, url: '', text: 'hello', lang: 'en', createdAt: 1, author: { id: '1', name: 'Paul', handle: 'paulg', avatar: '', verified: false },
  media: [], links: [], hashtags: [], mentions: [], metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
  isReply: false, isNote: false, sources: ['bookmark'], savedAt: 1, capturedAt: 1, updatedAt: 1, category: 'other', categorySource: 'rule',
  tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...patch,
});
const ctx = { categories: [{ id: 'ai', name: 'AI & ML' }], collections: [] } as never;
const find = (list: Bookmark[], q: string) => applyOperators(list, parseQuery(q), ctx).map((b) => b.id);
const link = (url: string, display = 'short…') => ({ url, display, domain: new URL(url).hostname.replace(/^www\./, '') });

describe('suggestions after an operator with more than one word', () => {
  const src: SuggestSource = {
    authors: [{ handle: 'danortiz', name: 'Dan Ortiz', count: 3 }],
    tags: [['machine learning', 4], ['learning', 2]],
    collections: [],
    categories: [{ id: 'eng', name: 'AI engineer', count: 2 }],
    values: {},
  };
  const offered = (q: string) => suggest(q, src).map((s) => s.query);
  it.each([
    ['tag:machine learning', ['tag:"machine learning" ']],
    ['rust -tag:machine lear', ['rust -tag:"machine learning" ']],
    ['from:dan ortiz', ['from:"danortiz" ']],
    ['cat:ai engineer', ['cat:eng ']],
    // The value and the next word are no name together: the word stands alone and the operator stays whole.
    ['tag:rust ortiz', ['tag:rust from:"danortiz" ']],
    ['tag:rust dan ortiz', ['tag:rust from:"danortiz" ']],
    ['http:foo ortiz', ['http:foo from:"danortiz" ']],
  ])('%s', (q, want) => expect(offered(q)).toEqual(want));
});

describe('the help under Filters', () => {
  it('begins an operator and filters nothing until it is finished', () => {
    expect(beginOperator('rust ', 'from:')).toEqual({ query: 'rust from:', back: 0 });
    expect(beginOperator('', '"…"')).toEqual({ query: '""', back: 1 });
    expect(beginOperator('"open', 'tag:').query).toBe('"open" tag:');
    for (const { op } of OPERATOR_HELP) {
      const now = withoutUnfinished(beginOperator('rust', op).query);
      expect(parseQuery(now).text, op).toBe('rust');
      expect(find([bm('a')], withoutUnfinished(beginOperator('', op).query)), op).toEqual(['a']);
    }
    expect(withoutUnfinished('rust -')).toBe('rust');
    expect(withoutUnfinished('rust -c')).toBe('rust -c');
  });
  it('names what the list after has: and is: offers, all of it in sight', () => {
    const { has, is } = operatorValues(((key: string) => key) as never, { unread: 1, starred: 1, likes: 1, facets: new Map() });
    const help = OPERATOR_HELP.find((o) => o.op === 'has:')!.description.split(', ').filter((v) => v !== 'media');
    expect(has!.map((v) => v.value)).toEqual(help);
    expect(is!.map((v) => v.value)).toContain('liked');
    expect(is!.length).toBeLessThanOrEqual(MAX_ROWS);
  });
});

describe('a tag or a language that is not there', () => {
  const warned = (q: string, tags?: string[]) => queryWarnings(parseQuery(q), { ...(ctx as object), tags } as never).map((w) => [w.reason, w.suggestion]);
  const tags = ['design', 'machine learning'];
  it('is said, with the near one', () => {
    expect(warned('tag:desgin', tags)).toEqual([['unknown-name', 'tag:design']]);
    expect(warned('-tag:"machine learnin"', tags)).toEqual([['unknown-name', '-tag:"machine learning"']]);
    expect(warned('tag:nope', tags)).toEqual([['unknown-name', undefined]]);
  });
  it('not for one that finds something, or before the tags are known', () => {
    for (const q of ['tag:des', 'tag:#Design', 'tag:"design"', '-tag:design']) expect(warned(q, tags), q).toEqual([]);
    expect(warned('tag:nope')).toEqual([]);
  });
  it('lang: takes a code and ignores anything else', () => {
    expect(warned('lang:english')).toEqual([['bad-lang', undefined]]);
    expect(find([bm('a')], 'lang:english')).toEqual(['a']);
    for (const q of ['lang:en', 'lang:zh-CN', '-lang:und']) expect(warned(q), q).toEqual([]);
  });
});

describe('is:archived', () => {
  const list = [bm('a'), bm('b', { archived: 1 }), bm('c', { archived: 1, category: 'ai' }), bm('d', { starred: 1 })];
  const inView = (q: string, scope: Scope = { kind: 'all' }) => {
    const pq = parseQuery(q);
    return find(list.filter((b) => matchesScope(b, scope, asksForArchived(pq))), q);
  };
  it('finds archived posts in views that leave them out', () => {
    expect(inView('is:archived')).toEqual(['b', 'c']);
    expect(inView('is:archived cat:ai')).toEqual(['c']);
    expect(inView('is:archived OR is:starred')).toEqual(['b', 'c', 'd']);
    expect(inView('is:archived', { kind: 'category', value: 'ai' })).toEqual(['c']);
  });
  it('no other search lets them in', () => {
    expect(inView('')).toEqual(['a', 'd']);
    expect(inView('-is:archived')).toEqual(['a', 'd']);
    expect(inView('cat:ai')).toEqual([]);
  });
});

describe('domain: and url: with a pasted address', () => {
  const list = [
    bm('next', { links: [link('https://github.com/vercel/next.js?tab=readme')] }),
    bm('deep', { links: [link('https://www.github.com/Vercel/Next.js/issues/1')] }),
    bm('other', { links: [link('https://github.com/vercel/next.js-site')] }),
    bm('card', { card: { url: 'https://github.com/vercel/next.js', domain: 'github.com' } }),
    bm('else', { links: [link('https://example.com/vercel/next.js')] }),
    bm('none'),
  ];
  it.each([
    ['domain:https://github.com/', ['next', 'deep', 'other', 'card']],
    ['domain:github.com:443', ['next', 'deep', 'other', 'card']],
    ['url:https://github.com/vercel/next.js', ['next', 'deep', 'card']],
    ['url:https://www.github.com/vercel/next.js/', ['next', 'deep', 'card']],
    ['-url:https://github.com/vercel/next.js', ['other', 'else', 'none']],
    ['domain:hub.com', []],
    ['domain:/', []],
    // Half typed: no filter yet.
    ['-domain:https://', ['next', 'deep', 'other', 'card', 'else', 'none']],
  ])('%s', (q, want) => expect(find(list, q)).toEqual(want));
});

it('finds the posts of a video whose id stands only in the full address', () => {
  const list = [
    bm('watch', { links: [link('https://www.youtube.com/watch?v=kCc8FmEb1nY&t=10', 'www.youtube.com/watch?v=kCc8…')] }),
    bm('short', { links: [link('https://youtu.be/kCc8FmEb1nY?si=demo')] }),
    bm('card', { card: { url: 'https://youtu.be/kCc8FmEb1nY', domain: 'youtu.be' } }),
    bm('slug', { links: [link('https://example.com/web-design')] }),
  ];
  const q = libraryQuery({ subtype: 'youtube', id: 'kCc8FmEb1nY', url: 'https://youtube.com/watch?v=kCc8FmEb1nY', domain: 'youtube.com', key: 'youtube:kCc8FmEb1nY' });
  expect(find(list, q)).toEqual(['watch', 'short', 'card']);
  // A quoted word is not looked for inside the words of an address.
  expect(find(list, '"design"')).toEqual([]);
});

describe('a minus before a word with a colon', () => {
  const list = [bm('re', { text: 'Notes from re:Invent on aws' }), bm('url', { text: 'aws https://example.com/post' }), bm('note', { text: 'aws note:a b' }), bm('b', { text: 'aws b' })];
  it.each([
    ['-re:invent', ['url', 'note', 'b']],
    ['-https://example.com/post', ['re', 'note', 'b']],
    ['-note:"a b"', ['re', 'url', 'b']],
  ])('%s hides', (q, want) => {
    expect(parseQuery(`aws ${q}`).text).toBe('aws');
    expect(find(list, q)).toEqual(want);
    expect(find(list, withoutFilters(parseQuery(q)))).toEqual(want);
  });
  it('is a side of an OR, and a near miss is still pointed out', () => {
    expect(find(list, 'cat:ai OR -re:invent')).toEqual(['url', 'note', 'b']);
    expect(queryWarnings(parseQuery('-form:dan'), ctx)).toMatchObject([{ reason: 'unknown-operator', suggestion: '-from:dan' }]);
  });
});

it('lang: knows the old codes X uses for Indonesian and Hebrew', () => {
  const list = [bm('id', { lang: 'in' }), bm('he', { lang: 'iw' }), bm('en')];
  for (const q of ['lang:id', 'lang:in']) expect(find(list, q), q).toEqual(['id']);
  for (const q of ['lang:he', 'lang:iw']) expect(find(list, q), q).toEqual(['he']);
  expect(find(list, '-lang:id')).toEqual(['he', 'en']);
});

describe('the word "thread"', () => {
  const isThread = (text: string) => computeFacets({ text, media: [], links: [], author: { handle: 'a' } } as unknown as TweetData).includes('thread');
  it.each(['Never block the main thread in your app', 'A thread pool is enough', 'Great thread by Paul', 'It is multi-thread.', 'This runs on one thread', 'Pull the thread and see'])('%s: not one', (s) => expect(isThread(s)).toBe(false));
  it.each(['Thread: how we got here', 'How I raised $2M, a thread', 'How I raised $2M\n\nA thread 👇', 'My year (a thread)', 'A short thread on pricing', 'Here is a thread:', 'Intro\nThread\nmore', 'THREAD 👇 on rust', 'Lessons 🧵', 'Lessons (1/9)'])('%s: one', (s) => expect(isThread(s)).toBe(true));
});

describe('switching a filter that is one side of an OR', () => {
  it('takes the OR with it', () => {
    expect(toggleOperator('cat:ai has:image OR has:video', 'has:image')).toBe('cat:ai has:video');
    expect(toggleOperator('from:dan OR has:image has:link', 'has:image')).toBe('from:dan has:link');
    expect(toggleOperator('rust has:image', 'has:image')).toBe('rust');
    expect(toggleOperator('rust', 'has:image')).toBe('rust has:image');
  });
  it('changes the saved period in place', () => {
    const saved = (q: string, v: string | null) => setOperator(q, ['saved', 'saved_after'], v);
    expect(saved('from:dan OR saved:7d', '30d')).toBe('from:dan OR saved:30d');
    expect(saved('from:dan OR saved_after:7d rust', null)).toBe('from:dan rust');
    expect(saved('saved:7d rust saved_after:1y', '30d')).toBe('saved:30d rust');
    expect(saved('rust -saved:7d', '30d')).toBe('rust -saved:7d saved:30d');
    expect(saved('rust', null)).toBe('rust');
  });
});
