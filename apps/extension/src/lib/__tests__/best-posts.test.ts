import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bestPosts } from '../best-posts';
import { defaultCategories } from '../db';
import { searchIndex } from '../scan-search';
import type { Bookmark } from '../types';

const post = (id: string, text: string, archived = 0) =>
  ({ id, text, url: '', savedAt: Number(id), createdAt: Number(id), author: { id: 'a', handle: 'writer', name: 'Writer', avatar: '', verified: false }, sources: ['bookmark'], media: [], links: [], hashtags: [], mentions: [], metrics: {}, category: 'other', facets: [], tags: [], collections: [], note: '', read: 0, starred: 0, archived }) as unknown as Bookmark;

describe('posts for what is typed, and how many "Show all" promises', () => {
  const bookmarks = [post('1', 'sourdough bread'), post('2', 'sourdough starter', 1), post('3', 'rye sourdough'), post('4', 'heat pump', 1)];
  const lib = { bookmarks, byId: new Map(bookmarks.map((b) => [b.id, b])), categories: defaultCategories(), collections: [] };
  const found = (typed: string, archive?: boolean) => {
    const { posts, total, archived } = bestPosts(typed, lib, 5, { archive });
    return { ids: posts.map((b) => b.id).sort().join(), total, archived };
  };
  beforeAll(() => searchIndex.sync(bookmarks));
  afterAll(() => searchIndex.sync([]));

  it('counts and lists what the Library opens: nothing from the Archive', () => expect(found('sourdough')).toEqual({ ids: '1,3', total: 2, archived: false }));
  it('counts them when the search asks for them', () => {
    expect(found('sourdough is:archived')).toEqual({ ids: '2', total: 1, archived: false });
    expect(found('is:unread').total).toBe(2);
  });
  it('gives those of the Archive, and says so, when there is nothing else', () => expect(found('heat pump')).toEqual({ ids: '4', total: 1, archived: true }));
  it('has them beside the others where each says what it is (Ctrl+K)', () => expect(found('sourdough', true)).toEqual({ ids: '1,2,3', total: 3, archived: false }));
});
