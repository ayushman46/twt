/**
 * Searches as 25 kinds of people would type them weeks after saving a post (eval/data/people.json: 300 invented posts, 450
 * searches, each checked by a second reader). All posts are in one library, so near neighbours of other people compete.
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyOperators, parseQuery, sortBookmarks } from '../query';
import { SearchIndex } from '../scan-search';
import type { Bookmark } from '../types';
import people from './eval/data/people.json';
import { extraBookmark } from './eval/search-data';

type Kind = 'exact' | 'synonym' | 'typo' | 'word-form' | 'half-remembered' | 'none';
interface Row { kind: Kind; q: string; want: string[]; got: string[] }

const library: Bookmark[] = people.flatMap((s, i) =>
  s.posts.map((p, j) => ({ ...extraBookmark({ id: `${s.area}/${p.id}`, text: p.text } as Parameters<typeof extraBookmark>[0], i * 12 + j), ...(('linkTitle' in p && p.linkTitle) ? { card: { title: p.linkTitle, url: 'https://example.com/a' } as Bookmark['card'] } : {}) })),
);

function run(): Row[] {
  const index = new SearchIndex();
  index.sync(library);
  return people.flatMap((s) =>
    s.queries.map((x) => {
      const pq = parseQuery(x.q);
      const scores = index.search(pq.text);
      const rows = applyOperators(library, pq, { categories: [], collections: [], matchText: (t: string) => index.search(t) } as never).filter((b) => scores.has(b.id));
      return { kind: x.kind as Kind, q: x.q, want: x.want.map((id) => `${s.area}/${id}`), got: sortBookmarks(rows, 'relevance', scores).map((b) => b.id) };
    }),
  );
}

/** Share of searches with a right post in the first three, a little below what it was in December 2026. Synonyms have no floor: those searches share no word with their post. */
const FLOOR: Partial<Record<Kind, number>> = { exact: 1, 'word-form': 0.93, typo: 0.93, 'half-remembered': 0.85 };

describe('searches people really type', () => {
  it('finds the post they mean', () => {
    const rows = run();
    const table = (['exact', 'word-form', 'typo', 'half-remembered', 'synonym', 'none'] as Kind[]).map((kind) => {
      const r = rows.filter((x) => x.kind === kind);
      const top = r.filter((x) => (x.want.length ? x.got.slice(0, 3).some((id) => x.want.includes(id)) : !x.got.length)).length;
      const nothing = r.filter((x) => !x.got.length).length;
      return `${kind.padEnd(16)} ${String(r.length).padStart(4)}  right in first 3: ${((100 * top) / r.length).toFixed(0)}%  empty: ${((100 * nothing) / r.length).toFixed(0)}%`;
    });
    // SEARCH_REPORT=<file>: the scores, and every search whose post is not among the first three.
    if (process.env.SEARCH_REPORT) {
      const missed = rows.filter((x) => x.want.length && !x.got.slice(0, 3).some((id) => x.want.includes(id)));
      writeFileSync(process.env.SEARCH_REPORT, [...table, ...missed.map((x) => `${x.kind}: "${x.q}" got ${x.got.length}`), ...rows.filter((x) => !x.want.length && x.got.length).map((x) => `none: "${x.q}" got ${x.got.length}`)].join('\n'));
    }
    expect(rows.length).toBe(450);
    for (const [kind, floor] of Object.entries(FLOOR)) {
      const r = rows.filter((x) => x.kind === kind);
      const missed = r.filter((x) => !x.got.slice(0, 3).some((id) => x.want.includes(id)));
      expect(1 - missed.length / r.length, `${kind}: ${missed.length} missed`).toBeGreaterThanOrEqual(floor);
    }
  }, 60_000);
});
