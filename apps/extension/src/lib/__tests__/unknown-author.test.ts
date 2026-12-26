import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AuthorMenuItem } from '@/components/BookmarkMenu';
import { moreFromAuthor, relatedPosts } from '@/components/DetailPanel';
import { QuotedPost } from '@/components/TweetParts';
import type { Bookmark } from '../types';

const post = (id: string, handle: string, savedAt: number) => ({ id, savedAt, author: { handle, name: handle } }) as Bookmark;

describe('posts whose author X did not name', () => {
  it('are not "more from" one another', () => {
    const all = [post('1', '', 1), post('2', '', 2), post('3', 'dan', 3), post('4', 'dan', 4), post('5', 'dan', 5)];
    expect(moreFromAuthor(all[0]!, all)).toEqual([]);
    expect(moreFromAuthor(all[2]!, all).map((b) => b.id)).toEqual(['5', '4']);
  });

  it('have no "More from" in the menu', () => {
    expect(renderToStaticMarkup(createElement(AuthorMenuItem, { b: post('1', '', 1) }))).toBe('');
  });
});

it('a quoted post without an author still has a link with a name', () => {
  const author = { id: '', name: '', handle: '', avatar: '', verified: false };
  const html = renderToStaticMarkup(createElement(QuotedPost, { q: { id: '1', url: 'https://x.com/i/status/1', text: 'Words', createdAt: 0, author, media: [] } }));
  expect(html).toMatch(/<a[^>]*href="https:\/\/x\.com\/i\/status\/1".*Open on X.*<\/a>/);
  expect(html).not.toContain('@');
});

describe('posts under the open one', () => {
  const row = (id: string, savedAt: number, tags: string[] = [], more: Partial<Bookmark> = {}) => ({ ...post(id, id, savedAt), category: 'dev', tags, ...more }) as Bookmark;
  const open = row('0', 1, ['rust', 'cli']);
  const latest = [2, 3, 4, 5, 6].map((n) => row(`n${n}`, n));
  const ids = (r: { posts: Bookmark[] }) => r.posts.map((b) => b.id);

  it('are related only when they share a tag: the most shared first, then the latest', () => {
    const shared = [row('a', 1, ['rust']), row('b', 2, ['rust']), row('c', 1, ['cli', 'rust'])];
    const others = [row('d', 9, ['rust'], { category: 'ai' }), row('e', 9, ['rust'], { archived: 1 })];
    const r = relatedPosts(open, [open, ...latest, ...shared, ...others], []);
    expect(r.byTag).toBe(true);
    expect(ids(r)).toEqual(['c', 'b', 'a']);
    // Four at most, whatever order they come in.
    const many = [...shared, row('f', 5, ['cli']), row('g', 4, ['rust', 'cli'])];
    for (const all of [many, [...many].reverse()]) expect(ids(relatedPosts(open, [...latest, ...all], []))).toEqual(['g', 'c', 'f', 'b']);
  });

  it('without a shared tag are the latest of the category, and not called related', () => {
    const r = relatedPosts(open, [open, ...latest], [latest[4]!]);
    expect(r.byTag).toBe(false);
    expect(ids(r)).toEqual(['n5', 'n4', 'n3', 'n2']);
  });
});
