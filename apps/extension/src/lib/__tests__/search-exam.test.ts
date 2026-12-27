/**
 * An exam for library search (eval/data/exam.json): 120 half-remembered searches and 20 for posts that do not exist, half over
 * the sample library and half over 64 invented posts on other subjects. Written, and sealed, before their author read any
 * search code. The figures are first place, first three, first five, and posts listed that have nothing to do with it.
 *
 *            1.3.0               1.4.0 when first asked   1.4.0 after general repairs (no longer blind)
 *   sample   56, 60, 60, 610     57, 60, 60, 39           57, 60, 60, 32
 *   second   45, 54, 57, 392     45, 51, 54, 46           45, 52, 54, 47
 *
 * Do not add a word or a rule because of a search in here: it is only worth something as long as nobody does.
 */
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, defaultCategories } from '../db';
import { loadDemoLibrary } from '../demo';
import { applyOperators, mayRelate, parseQuery, sortBookmarks } from '../query';
import { listed, SearchIndex } from '../scan-search';
import type { Bookmark } from '../types';
import exam from './eval/data/exam.json';
import { extraBookmark } from './eval/search-data';

const names = new Map(defaultCategories().map((c) => [c.id, c.name]));
const libraries: Record<string, Bookmark[]> = {
  second: exam.posts.map((p, i) => {
    const b = extraBookmark({ id: p.id, text: p.text } as Parameters<typeof extraBookmark>[0], i);
    return { ...b, author: { ...b.author, name: p.name, handle: p.handle } };
  }),
};

beforeAll(async () => {
  await db.categories.bulkPut(defaultCategories());
  await loadDemoLibrary();
  libraries.sample = await db.bookmarks.toArray();
});

function sit(set: string) {
  const library = libraries[set]!;
  const index = new SearchIndex();
  index.sync(library, { key: 'names', of: (b) => names.get(b.category) ?? '' });
  const score = { first: 0, three: 0, five: 0, wrong: 0, listedForNone: 0 };
  for (const x of exam.searches.filter((s) => s.set === set)) {
    const pq = parseQuery(x.q);
    const hits = index.search(pq.text, { related: mayRelate(pq) });
    const found = listed(applyOperators(library, pq, { categories: defaultCategories(), collections: [] }), hits);
    const got = sortBookmarks(found.posts, 'relevance', found.scores).map((b) => b.id);
    if (!x.want.length) {
      score.listedForNone += got.length;
      continue;
    }
    const right = new Set([...x.want, ...(x.also ?? [])]);
    const at = got.findIndex((id) => x.want.includes(id));
    if (at === 0) score.first++;
    if (at >= 0 && at < 3) score.three++;
    if (at >= 0 && at < 5) score.five++;
    score.wrong += got.filter((id) => !right.has(id)).length;
  }
  return score;
}

describe('the search exam', () => {
  it('asks for posts that exist', () => {
    expect(exam.searches.filter((x) => x.want.length)).toHaveLength(120);
    for (const x of exam.searches) for (const id of [...x.want, ...(x.also ?? [])]) expect(libraries[x.set]!.some((b) => b.id === id), `${x.q}: ${id}`).toBe(true);
  });

  it('is passed', () => {
    const [sample, second] = [sit('sample'), sit('second')];
    console.info('Search exam, of 60 each', { sample, second });
    expect(sample.first).toBeGreaterThanOrEqual(55);
    expect(sample.three).toBeGreaterThanOrEqual(59);
    expect(sample.wrong).toBeLessThanOrEqual(55);
    expect(second.first).toBeGreaterThanOrEqual(43);
    expect(second.three).toBeGreaterThanOrEqual(50);
    expect(second.wrong).toBeLessThanOrEqual(60);
  });
});
