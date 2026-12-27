/**
 * Searches the way people talk: sentences, half-remembered and other words (eval/remembered.ts), over the sample library.
 *
 * Before 1.4.0, with these same searches (first place, first five, posts listed that have nothing to do with it):
 *   TUNED     30 of 36, 34 of 36, 415      now 35, 36, 31
 *   HELD_OUT  24 of 40, 34 of 40, 475      now 31, 35, 61
 * The floors are a little under what it does now. HELD_OUT was never tuned on.
 */
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, defaultCategories } from '../db';
import { loadDemoLibrary } from '../demo';
import { applyOperators, heldTogether, mayRelate, parseQuery, sortBookmarks } from '../query';
import { relatedTo } from '../related-words';
import { listed, SearchIndex, wordsUsed } from '../scan-search';
import { hasPhrase, postText } from '../search-text';
import type { Bookmark } from '../types';
import { shortId } from './eval/search-eval';
import { HELD_OUT, TUNED, type Remembered } from './eval/remembered';

const index = new SearchIndex();
let library: Bookmark[] = [];
const names = new Map(defaultCategories().map((c) => [c.id, c.name]));

beforeAll(async () => {
  await db.categories.bulkPut(defaultCategories());
  await loadDemoLibrary();
  library = await db.bookmarks.toArray();
  index.sync(library, { key: 'names', of: (b) => names.get(b.category) ?? '' });
});

function find(q: string, list = library) {
  const pq = parseQuery(q);
  const hits = index.search(pq.text, { related: mayRelate(pq) });
  const found = listed(applyOperators(list, pq, { categories: defaultCategories(), collections: [], matchText: (t) => index.search(t, { related: false }) }), hits);
  return { ids: sortBookmarks(found.posts, 'relevance', found.scores).map((b) => shortId(b.id)), hits };
}

function score(set: Remembered[]) {
  let [first, five, wrong, asked, wrongNone] = [0, 0, 0, 0, 0];
  for (const x of set) {
    const { ids } = find(x.q);
    const right = new Set([...x.want, ...(x.also ?? [])]);
    const off = ids.filter((id) => !right.has(id)).length;
    if (!x.want.length) {
      wrongNone += off;
      continue;
    }
    asked++;
    wrong += off;
    if (x.want.includes(ids[0]!)) first++;
    if (ids.slice(0, 5).some((id) => x.want.includes(id))) five++;
  }
  return { asked, first, five, wrong, wrongNone };
}

describe('half-remembered searches', () => {
  it('labels only posts that exist, each search once', () => {
    const ids = new Set(library.map((b) => shortId(b.id)));
    const all = [...TUNED, ...HELD_OUT];
    expect(new Set(all.map((x) => x.q)).size).toBe(all.length);
    expect(all.length).toBeGreaterThanOrEqual(60);
    for (const x of all) for (const id of [...x.want, ...(x.also ?? [])]) expect(ids.has(id), `${x.q}: ${id}`).toBe(true);
  });

  it('puts the post meant first, and lists little else', () => {
    const [tuned, held] = [score(TUNED), score(HELD_OUT)];
    console.info('Half-remembered searches', { tuned, held });
    expect(tuned.first).toBeGreaterThanOrEqual(33);
    expect(tuned.five).toBeGreaterThanOrEqual(35);
    expect(tuned.wrong).toBeLessThanOrEqual(45);
    expect(held.first).toBeGreaterThanOrEqual(30);
    expect(held.five).toBeGreaterThanOrEqual(35);
    expect(held.wrong).toBeLessThanOrEqual(75);
  });

  it('finds the annual pricing post for "that tweet about charging yearly", and says how', () => {
    const { ids, hits } = find('that tweet about charging yearly');
    expect(ids).toEqual(['013']);
    expect(hits.partial).toBe(true);
    expect(hits.related).toEqual([
      { typed: 'charging', used: ['pricing'] },
      { typed: 'yearly', used: ['annual'] },
    ]);
  });
});

describe('words that only hold a sentence together', () => {
  const left = (q: string) => q.split(' ').filter((_, i, w) => !heldTogether(w)[i]).join(' ');
  it.each([
    ['that tweet about charging yearly', 'charging yearly'],
    ['someone who said you should cut the first paragraph', 'cut first paragraph'],
    ['the thread I saved on memos', 'memos'],
    ['find me the post about sleep', 'sleep'],
    ['that sleep thread', 'sleep'],
    ['pricing wala tweet', 'pricing'],
    ['how to make it work', 'make work'],
    // The subject, not the way it is asked for.
    ['blog post about sleep', 'blog post sleep'],
    ['video editing tips', 'video editing tips'],
    ['IT jobs in Pune', 'IT jobs Pune'],
    ['it jobs in pune', 'it jobs pune'],
    ['WHO report on sugar', 'WHO report sugar'],
    // Nothing else to look for.
    ['that tweet about', 'tweet'],
  ])('"%s" looks for "%s"', (q, want) => expect(left(q)).toBe(want));

  it('are neither found nor marked, whatever they stand beside', () => {
    expect(find('that tweet about sleep').ids).toEqual(find('sleep').ids);
    expect(parseQuery('that tweet about sleep').highlight).toEqual(['sleep']);
  });

  it('keep an OR an OR', () => {
    expect(find('sleep OR yearly').ids).toEqual(find('sleep').ids);
    expect(find('the sleep OR postgres').ids.length).toBeGreaterThan(find('sleep').ids.length);
    // Either side was chosen, small as it is.
    expect(find('sleep OR would').ids.length).toBeGreaterThan(find('sleep').ids.length);
    expect(parseQuery('sleep OR would').highlight).toContain('would');
  });
});

describe('related words', () => {
  it('are looked for only when no post has the words as typed', () => {
    expect(find('annual pricing').hits.related).toEqual([]);
    expect(find('annual pricing').ids).toEqual(['013']);
    const { ids, hits } = find('yearly');
    expect(ids).toContain('013');
    expect([hits.partial, hits.related[0]!.used]).toEqual([false, ['annual']]);
  });

  it('are left alone by quotes, a hidden word and OR', () => {
    expect(find('"yearly"').ids).toEqual([]);
    expect(find('yearly -crypto').ids).toEqual([]);
    expect(find('yearly OR annually').ids).toEqual([]);
    // A click on a category is no such sign.
    expect(find('yearly cat:startups').ids).toEqual(['013']);
  });

  it('are not taken for typing slips, and go by any form of the word', () => {
    expect(find('charging').hits.corrections).toEqual([]);
    expect(relatedTo('charged')).toContain('pricing');
    expect(relatedTo('constructor')).toEqual([]);
  });

  it('a filter still finds the weaker posts when it leaves out the best', () => {
    const q = 'sleep postgres schemas migration';
    expect(find(q).ids).not.toContain('028');
    expect(find(`${q} cat:health`).ids).toContain('028');
  });

  it('are told of only when a post that is listed has them', () => {
    const say = (q: string) => {
      const pq = parseQuery(q);
      const hits = index.search(pq.text, { related: mayRelate(pq) });
      const { posts } = listed(applyOperators(library, pq, { categories: defaultCategories(), collections: [] }), hits);
      return { posts, ...wordsUsed(posts, hits) };
    };
    const has = (posts: Bookmark[], word: string) => posts.some((b) => hasPhrase(postText(b).all, word));
    const cats = ['', ...defaultCategories().map((c) => ` cat:${c.id}`)];
    let told = 0;
    for (const { q } of [...TUNED, ...HELD_OUT]) {
      for (const cat of cats) {
        const { posts, related } = say(q + cat);
        for (const c of related) for (const w of c.used) {
          told++;
          expect(has(posts, w), `${q}${cat}: ${w}`).toBe(true);
        }
      }
    }
    expect(told).toBeGreaterThan(50);
  }, 60_000);

  it('do not take a word for something else', () => {
    // [typed, what it must not lead to]
    const apart: Array<[string, string]> = [
      ['share', 'stocks'], ['sharing', 'equity'], ['save', 'fund'], ['fire', 'layoff'], ['training', 'workout'], ['train', 'exercise'], ['run', 'cardio'], ['shipping', 'launch'],
      ['fasting', 'quick'], ['tipping', 'advice'], ['booking', 'reading'], ['deal', 'coupon'], ['pay', 'salary'], ['raise', 'investor'], ['image', 'photo'], ['library', 'package'],
      ['class', 'course'], ['space', 'astronomy'], ['star', 'galaxy'], ['night', 'sleep'], ['day', 'daily'], ['free', 'open source'], ['recipe', 'framework'], ['formula', 'recipe'],
      ['client', 'customer'], ['program', 'code'], ['application', 'software'], ['break', 'failure'], ['investing', 'portfolio'], ['ai', 'model'], ['crypto', 'token'], ['improve', 'better'],
    ];
    for (const [typed, not] of apart) expect(relatedTo(typed), typed).not.toContain(not);
    expect(relatedTo('fired')).toContain('layoff');
    expect(relatedTo('shares')).toContain('stocks');
  });
});
