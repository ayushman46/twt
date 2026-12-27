import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { bookmarkStore } from '@/lib/library-store';
import { mark, perfStat } from '@/lib/perf';
import { searchIndex } from '@/lib/scan-search';
import type { Bookmark, Category, Collection, Facet } from '@/lib/types';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import { catName, useLocale } from '@/i18n';
import { useCategories, useCollections } from './data';

export interface AuthorStat {
  handle: string;
  name: string;
  avatar: string;
  verified: boolean;
  /** Every saved post, archived ones too: what the author's page lists. */
  count: number;
  /** Without the archived ones: what `from:` finds in the Library. */
  live: number;
}

/** The authors of these posts, most saved first. */
export function authorStats(bookmarks: readonly Bookmark[]): AuthorStat[] {
  const map = new Map<string, AuthorStat>();
  for (const { author, archived } of bookmarks) {
    const key = author.handle.toLowerCase();
    // Known only by a link that does not name anybody.
    if (!key) continue;
    let a = map.get(key);
    if (!a) map.set(key, (a = { handle: author.handle, name: author.name, avatar: author.avatar, verified: author.verified, count: 0, live: 0 }));
    a.count++;
    if (!archived) a.live++;
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

/** The authors to offer as a `from:` filter, counted as the Library lists them. */
export const liveAuthors = (authors: readonly AuthorStat[]): AuthorStat[] =>
  authors.filter((a) => a.live).map((a) => ({ ...a, count: a.live })).sort((a, b) => b.count - a.count);

/** Tags with their number of posts, most used first: `tags` as the Library lists them, `allTags` with archived posts too. */
export function tagStats(bookmarks: readonly Bookmark[]): Pick<LibraryData, 'tags' | 'allTags'> {
  const live = new Map<string, number>();
  const all = new Map<string, number>();
  for (const b of bookmarks) {
    for (const t of b.tags) {
      all.set(t, (all.get(t) ?? 0) + 1);
      if (!b.archived) live.set(t, (live.get(t) ?? 0) + 1);
    }
  }
  return {
    tags: [...live].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    // Only its most used tags are ever listed in this order. With thousands of tags, localeCompare would add 20 ms to every change.
    allTags: [...all].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
  };
}

export interface LibraryData {
  loading: boolean;
  /** Still streaming the rest of the library in (counts are incomplete). */
  partial: boolean;
  /** The database could not be read: say so instead of showing a loading screen for ever. */
  failed: boolean;
  bookmarks: Bookmark[];
  byId: Map<string, Bookmark>;
  categories: Category[];
  categoryMap: Map<string, Category>;
  collections: Collection[];
  collectionMap: Map<string, Collection>;
  counts: {
    all: number;
    unread: number;
    starred: number;
    archived: number;
    likes: number;
    total: number;
    categories: Map<string, number>;
    collections: Map<string, number>;
    facets: Map<Facet, number>;
  };
  /** Without archived posts: what a tag's page lists. */
  tags: Array<[string, number]>;
  /** Every tag there is, archived posts too: whether a typed tag is new. */
  allTags: Array<[string, number]>;
  authors: AuthorStat[];
}

const Ctx = createContext<LibraryData | null>(null);

function useStoreBookmarks() {
  const snap = useSyncExternalStore(bookmarkStore.subscribe, bookmarkStore.get);
  return { raw: snap.version === 0 ? undefined : snap.list, partial: snap.partial, failed: snap.failed };
}

/** Pre-optimization loader (full-table live query), kept only for A/B benchmarks. */
function useLegacyBookmarks() {
  const raw = useLiveQuery(async () => {
    const t0 = performance.now();
    const list = await db.bookmarks.toArray();
    perfStat('loadAll', performance.now() - t0);
    return list;
  }, []);
  return { raw, partial: false, failed: false };
}

const useRawBookmarks = (globalThis as { __twtdashLegacyLoad?: boolean }).__twtdashLegacyLoad ? useLegacyBookmarks : useStoreBookmarks;

export function LibraryProvider({ children }: { children: ReactNode }) {
  const { raw, partial, failed } = useRawBookmarks();
  const categories = useCategories();
  const collections = useCollections();
  const locale = useLocale();

  // Search also matches the name of each post's category, in English and the UI language. Not of its collections: those
  // are one person's shelves, not what a post says, and `in:` finds them.
  const labels = useMemo(() => {
    const cat = new Map(categories.map((c) => [c.id, c.name === catName(c) ? c.name : `${c.name} ${catName(c)}`]));
    const key = `${locale}|${[...cat.values()].join('|')}`;
    return { key, of: (b: Bookmark) => cat.get(b.category) ?? '' };
  }, [categories, locale]);

  const value = useMemo<LibraryData>(() => {
    if (raw !== undefined) mark('data:ready');
    const t0 = performance.now();
    const bookmarks = raw ?? [];
    searchIndex.sync(bookmarks, labels);
    const byId = new Map<string, Bookmark>();
    const catCounts = new Map<string, number>();
    const colCounts = new Map<string, number>();
    const facetCounts = new Map<Facet, number>();
    let unread = 0;
    let starred = 0;
    let archived = 0;
    let likes = 0;
    for (const b of bookmarks) {
      byId.set(b.id, b);
      if (b.starred) starred++;
      for (const c of b.collections) colCounts.set(c, (colCounts.get(c) ?? 0) + 1);
      if (b.archived) {
        archived++;
        continue;
      }
      if (!b.read) unread++;
      if (b.sources.includes('like')) likes++;
      catCounts.set(b.category, (catCounts.get(b.category) ?? 0) + 1);
      for (const f of b.facets) facetCounts.set(f, (facetCounts.get(f) ?? 0) + 1);
    }
    const result: LibraryData = {
      loading: raw === undefined,
      partial,
      failed,
      bookmarks,
      byId,
      categories,
      categoryMap: new Map(categories.map((c) => [c.id, c])),
      collections,
      collectionMap: new Map(collections.map((c) => [c.id, c])),
      counts: {
        all: bookmarks.length - archived,
        unread,
        starred,
        archived,
        likes,
        total: bookmarks.length,
        categories: catCounts,
        collections: colCounts,
        facets: facetCounts,
      },
      ...tagStats(bookmarks),
      authors: authorStats(bookmarks),
    };
    if (raw !== undefined) perfStat('derive', performance.now() - t0);
    return result;
  }, [raw, partial, failed, categories, collections, labels]);

  // Build search haystacks in idle time once the library is on screen.
  useEffect(() => {
    if (!value.loading && !value.partial) searchIndex.warm();
  }, [value]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLibrary(): LibraryData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLibrary must be used inside LibraryProvider');
  return v;
}
