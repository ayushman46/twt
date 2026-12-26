/**
 * How good library search is, measured on labelled queries over the demo library (see eval/search-data.ts).
 *
 * Before the December 2026 rework, with these same labels and posts:
 *             precision  recall  exactly right (the labelled posts and no others, typed words first)
 *   QUERIES       0.833   0.837   0.587      now 0.966  0.995  0.929
 *   UNSEEN        0.951   0.750   0.640      now 0.965  0.995  0.920
 *   SAME_WORD      62 of 180 searches find the other word, now 180
 *   FALSE_FRIENDS  98 of 120 searches do not, now 120
 * UNSEEN scored 0.965, 0.945 and 0.860 before SEARCH_SOURCE was added to the dictionary; two of its labels
 * were widened to the translations that brought. The dictionary covers every SAME_WORD pair, so that list
 * guards against losing one; it does not say how words that are in neither will do.
 * The floors below are a little under what the search scores now. Raise them when it gets better; a change
 * that drops below one has made some search worse, and the failure lists which.
 */
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db';
import { loadDemoLibrary } from '../demo';
import { applyOperators, parseQuery, sortBookmarks } from '../query';
import { SearchIndex } from '../scan-search';
import type { Bookmark } from '../types';
import { buildIndiaDemoPosts } from './eval/demo-india';
import { COLLECTIONS, EXTRA, FALSE_FRIENDS, QUERIES, SAME_WORD, UNSEEN, extraBookmark, type QueryKind } from './eval/search-data';
import { runQuery, shortId, summarize, type Engine, type QueryResult } from './eval/search-eval';

const FLOOR: Record<QueryKind, { precision: number; recall: number }> = {
  english: { precision: 0.95, recall: 0.99 },
  hindi: { precision: 0.95, recall: 0.99 },
  hinglish: { precision: 0.95, recall: 0.95 },
  handle: { precision: 1, recall: 1 },
  operator: { precision: 0.95, recall: 1 },
  typo: { precision: 0.98, recall: 0.94 },
};

describe('search relevance', () => {
  let library: Bookmark[] = [];
  let results: QueryResult[] = [];
  let unseen: QueryResult[] = [];
  const index = new SearchIndex();

  beforeAll(async () => {
    await loadDemoLibrary();
    library = [...(await db.bookmarks.toArray()), ...buildIndiaDemoPosts(), ...EXTRA.map(extraBookmark)];
    index.sync(library);
    const engine: Engine = { parseQuery, applyOperators, sortBookmarks, search: (text) => index.search(text) };
    const score = (q: (typeof QUERIES)[number]) => runQuery(engine, q, library, { categories: [], collections: COLLECTIONS });
    results = QUERIES.map(score);
    unseen = UNSEEN.map(score);
  });

  const misses = (kind: QueryKind) =>
    results
      .filter((r) => r.query.kind === kind && (r.precision < 1 || r.recall < 1))
      .map((r) => `${r.query.q}: got ${r.got.join(' ') || 'nothing'}, wanted ${r.query.rel.join(' ') || 'nothing'}`)
      .join('\n');

  it('has at least 120 distinct queries, and labels only posts that exist', () => {
    const all = [...QUERIES, ...UNSEEN];
    expect(new Set(all.map((q) => q.q)).size).toBe(all.length);
    expect(QUERIES.length).toBeGreaterThanOrEqual(120);
    const ids = new Set(library.map((b) => shortId(b.id)));
    for (const q of all) for (const id of [...q.rel, ...(q.first ?? [])]) expect(ids.has(id), `${q.q} → ${id}`).toBe(true);
  });

  it.each(Object.keys(FLOOR) as QueryKind[])('%s queries', (kind) => {
    const { precision, recall } = summarize(results, kind);
    expect(precision, misses(kind)).toBeGreaterThanOrEqual(FLOOR[kind].precision);
    expect(recall, misses(kind)).toBeGreaterThanOrEqual(FLOOR[kind].recall);
  });

  it('queries the rules were not written with', () => {
    const { precision, recall, perfect } = summarize(unseen);
    expect(precision).toBeGreaterThanOrEqual(0.95);
    expect(recall).toBeGreaterThanOrEqual(0.93);
    expect(perfect).toBeGreaterThanOrEqual(0.84);
  });

  it('puts posts with the word as typed before every other match', () => {
    expect([...results, ...unseen].filter((r) => !r.ordered).map((r) => `${r.query.q}: ${r.got.join(' ')}`)).toEqual([]);
  });

  it('says so whenever the results are for another spelling than the one typed, and only then', () => {
    for (const { query } of results) {
      const hits = index.search(parseQuery(query.q).text);
      if (query.kind !== 'typo') expect(hits.corrections, query.q).toEqual([]);
      else if (hits.size && query.q !== 'pyhton') expect(hits.corrections, query.q).toHaveLength(1);
    }
  });

  describe('across languages and scripts', () => {
    const both = (pairs: Array<[string, string]>) => pairs.flatMap(([a, b]): Array<[string, string]> => [[a, b], [b, a]]);
    /** Search for `q` among a post with `word` and one with `q` itself. */
    const find = (q: string, word: string) => {
      const pair = new SearchIndex();
      pair.sync([extraBookmark({ id: 'other', text: `… ${word} …` }, 0), extraBookmark({ id: 'typed', text: `… ${q} …` }, 1)]);
      return pair.search(q);
    };

    it('finds the same word, below the word as typed and marked as translated', () => {
      expect(SAME_WORD.length).toBeGreaterThanOrEqual(80);
      const wrong = both(SAME_WORD).filter(([q, word]) => {
        const hits = find(q, word);
        return !hits.has('other') || hits.get('other')! >= hits.get('typed')! || [...hits.translated].join() !== 'other';
      });
      expect(wrong.map((p) => p.join(' → '))).toEqual([]);
    });

    it('hears loanwords the dictionary does not have, typed in either script', () => {
      const unlisted: Array<[string, string]> = [
        ['traffic', 'ट्रैफिक'], ['battery', 'बैटरी'], ['festival', 'फेस्टिवल'], ['cinema', 'सिनेमा'], ['library', 'लाइब्रेरी'],
        ['passport', 'पासपोर्ट'], ['cancer', 'कैंसर'], ['vitamin', 'विटामिन'], ['policy', 'पॉलिसी'], ['tractor', 'ट्रैक्टर'],
        ['stadium', 'स्टेडियम'], ['driver', 'ड्राइवर'], ['network', 'नेटवर्क'], ['password', 'पासवर्ड'], ['shopping', 'शॉपिंग'],
      ];
      expect(both(unlisted).filter(([q, word]) => !find(q, word).translated.has('other')).map((p) => p.join(' → '))).toEqual([]);
      // Hindi words with an English word's consonants but not its vowels.
      expect(find('देता', 'data').has('other')).toBe(false);
      expect(find('करना', 'ukraine').has('other')).toBe(false);
    });

    it('does not take one word for another that only looks or sounds a little like it', () => {
      expect(FALSE_FRIENDS.length).toBeGreaterThanOrEqual(50);
      const wrong = both(FALSE_FRIENDS).filter(([q, word]) => find(q, word).has('other'));
      expect(wrong.map((p) => p.join(' → '))).toEqual([]);
    });
  });

  it('reports the scores', () => {
    const row = (name: string, kind?: QueryKind, from = results) => {
      const s = summarize(from, kind);
      return `${name.padEnd(9)} ${String(s.queries).padStart(3)} queries  precision ${s.precision.toFixed(3)}  recall ${s.recall.toFixed(3)}  exactly right ${s.perfect.toFixed(3)}`;
    };
    console.info(['Search relevance', ...(Object.keys(FLOOR) as QueryKind[]).map((k) => row(k, k)), row('all'), row('unseen', undefined, unseen)].join('\n'));
    expect(summarize(results).perfect).toBeGreaterThanOrEqual(0.9);
  });
});
