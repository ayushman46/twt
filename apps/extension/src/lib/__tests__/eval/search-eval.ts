/** Runs the labelled queries the way the library does (operators, then text, then best match) and scores the results. */
import type { FilterContext, ParsedQuery, SortKey } from '../../query';
import type { Bookmark } from '../../types';
import type { LabelledQuery, QueryKind } from './search-data';

/** The search under test, passed in so that an older version can be scored with the same labels. */
export interface Engine {
  parseQuery: (raw: string) => ParsedQuery;
  applyOperators: (list: Bookmark[], q: ParsedQuery, ctx: FilterContext) => Bookmark[];
  sortBookmarks: (list: Bookmark[], sort: SortKey, scores?: Map<string, number>) => Bookmark[];
  search: (text: string) => Map<string, number>;
}

export interface QueryResult {
  query: LabelledQuery;
  got: string[];
  precision: number;
  recall: number;
  /** Every post with the word as typed comes before every other result. */
  ordered: boolean;
}

export interface Scores {
  queries: number;
  precision: number;
  recall: number;
  /** Share of queries whose results are exactly the labelled posts, in an acceptable order. */
  perfect: number;
}

export const shortId = (id: string) => id.replace(/^demo-/, '');

export function runQuery(engine: Engine, query: LabelledQuery, library: Bookmark[], ctx: FilterContext): QueryResult {
  const pq = engine.parseQuery(query.q);
  const scores = pq.text.trim() ? engine.search(pq.text) : null;
  const filtered = engine.applyOperators(library, pq, { ...ctx, matchText: engine.search });
  const matched = scores ? filtered.filter((b) => scores.has(b.id)) : filtered;
  const got = engine.sortBookmarks(matched, scores ? 'relevance' : 'saved', scores ?? undefined).map((b) => shortId(b.id));
  const rel = new Set(query.rel);
  const right = got.filter((id) => rel.has(id)).length;
  return {
    query,
    got,
    // Nothing found: right when nothing should be, and otherwise a miss that recall already counts.
    precision: got.length ? right / got.length : 1,
    recall: rel.size ? right / rel.size : 1,
    ordered: !query.first || query.first.every((id) => got.indexOf(id) >= 0 && got.indexOf(id) < query.first!.length),
  };
}

export function summarize(results: QueryResult[], kind?: QueryKind): Scores {
  const rows = kind ? results.filter((r) => r.query.kind === kind) : results;
  const mean = (f: (r: QueryResult) => number) => rows.reduce((n, r) => n + f(r), 0) / (rows.length || 1);
  return {
    queries: rows.length,
    precision: mean((r) => r.precision),
    recall: mean((r) => r.recall),
    perfect: mean((r) => (r.precision === 1 && r.recall === 1 && r.ordered ? 1 : 0)),
  };
}
