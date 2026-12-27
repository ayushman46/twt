import { applyOperators, asksForArchived, isEmptyQuery, matchesScope, mayRelate, parseQuery, withoutUnfinished } from './query';
import { listed, searchIndex, type SearchHits } from './scan-search';
import type { Bookmark, Category, Collection } from './types';

export interface BestPosts {
  posts: Bookmark[];
  /** How many there are in all. */
  total: number;
  /** What the words found, for the line that says how close it is (`wordsUsed`). */
  hits?: SearchHits;
  /** Nothing outside the Archive matches: these are the ones in it. */
  archived: boolean;
}

/**
 * The best posts for what is typed, read as the Library reads it: its operators filter, its words are searched for, and posts
 * in the Archive are left out unless asked for. `archive`: list those too, where each says that it is one.
 */
export function bestPosts(typed: string, lib: { bookmarks: Bookmark[]; byId: Map<string, Bookmark>; categories: Category[]; collections: Collection[] }, max: number, { archive = false }: { archive?: boolean } = {}): BestPosts {
  const pq = parseQuery(withoutUnfinished(typed));
  if (isEmptyQuery(pq)) return { posts: [], total: 0, archived: false };
  const hits = pq.text.trim() ? searchIndex.search(pq.text, { related: mayRelate(pq) }) : undefined;
  const list = hits ? [...hits.keys(), ...hits.weaker.keys()].flatMap((id) => lib.byId.get(id) ?? []) : lib.bookmarks;
  const every = applyOperators(list, pq, { categories: lib.categories, collections: lib.collections, matchText: (text) => searchIndex.search(text, { related: false }) });
  const pick = (all: Bookmark[]) => (hits ? listed(all, hits) : { posts: all, scores: undefined });
  const own = archive || asksForArchived(pq) ? every : every.filter((b) => matchesScope(b, { kind: 'all' }));
  let { posts: found, scores } = pick(own);
  const archived = !found.length && own.length < every.length;
  if (archived) ({ posts: found, scores } = pick(every));
  // One pass, not a sort: a common word or `is:unread` finds most of a big library, and this runs on every key.
  const order = (a: Bookmark, b: Bookmark) => (scores ? scores.get(b.id)! - scores.get(a.id)! : 0) || b.savedAt - a.savedAt;
  const best: Bookmark[] = [];
  for (const b of found) {
    if (best.length === max && order(b, best[max - 1]!) >= 0) continue;
    const at = best.findIndex((x) => order(b, x) < 0);
    best.splice(at < 0 ? best.length : at, 0, b);
    if (best.length > max) best.pop();
  }
  return { posts: best, total: found.length, hits, archived: archived && found.length > 0 };
}
