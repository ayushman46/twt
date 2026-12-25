/**
 * The popup's numbers. They are shown at once from what the last popup counted (localStorage: read
 * before the first paint), then counted again: totals first, categories after.
 *
 * Deliberately not a live query: one of those is thrown away and started over by every write that lands
 * while it runs, so during a sync of a big library it never finished and the numbers stayed blank.
 * Here one count runs at a time, always to the end, and the next starts a few seconds later.
 */
import Dexie from 'dexie';
import { useEffect, useState } from 'react';
import { readLocal, writeLocal } from '@/lib/ai-config';
import { db } from '@/lib/db';
import { DEMO_PREFIX } from '@/lib/demo';
import { savedTimeKnown } from '@/lib/saved-time';
import type { Bookmark } from '@/lib/types';

export interface PopupStats {
  /** Every post, archived ones included. */
  total: number;
  /** What Library shows: everything not archived. */
  library: number;
  /** Sample posts among them. */
  samples: number;
  /** Not archived, like the sidebar's counts. */
  unread: number;
  starred: number;
  /** Biggest categories, with what it takes to draw them before the database has answered. */
  top: TopCategory[];
  /** The posts saved last, newest first, archived ones left out. */
  recent: RecentPost[];
}

/** Just enough of a post to recognise it. It is kept in localStorage with the numbers, and goes with them on "Delete everything". */
export interface RecentPost {
  id: string;
  /** The first words, on one line, as plain text. */
  text: string;
  name: string;
  /** The post's language from X ("und" when unknown). */
  lang: string;
  /** 0 when X never said when it was saved. */
  savedAt: number;
}

export interface TopCategory {
  id: string;
  name: string;
  emoji: string;
  builtin: boolean;
  count: number;
}

export const POPUP_STATS_KEY = 'twtdash:popup-stats';
/** Rest between two counts while a sync is adding posts. */
const REST_MS = 3_000;
const TOP = 5;
const RECENT = 3;
const RECENT_CHARS = 160;

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/** One line, at most 160 characters, never ending in half an emoji. */
const firstWords = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, RECENT_CHARS).replace(/[\ud800-\udbff]$/, '');

function recentPost(b: Bookmark): RecentPost {
  return {
    id: b.id,
    text: firstWords(b.text || b.article?.title || b.card?.title || ''),
    name: b.author.name || b.author.handle,
    lang: b.lang,
    savedAt: savedTimeKnown(b) ? b.savedAt : 0,
  };
}

/** Kept posts are drawn before the database has answered: anything that does not look like one is dropped. */
function validRecent(v: unknown): RecentPost[] {
  if (!Array.isArray(v)) return [];
  return (v as Array<Partial<RecentPost> | null>)
    .filter((x): x is RecentPost => !!x && typeof x.id === 'string' && !!x.id && typeof x.text === 'string' && typeof x.name === 'string' && typeof x.lang === 'string' && isCount(x.savedAt))
    .slice(0, RECENT)
    .map(({ id, text, name, lang, savedAt }) => ({ id, text: firstWords(text), name, lang, savedAt }));
}

/**
 * The library with a search that finds this post. The dashboard has no address for a single post, so its own
 * first words are looked for: enough of them that hardly any other post has them all.
 */
export function recentHash(p: Pick<RecentPost, 'text' | 'name'>): string {
  const words = (p.text.length === RECENT_CHARS ? p.text.replace(/\S+$/, '') : p.text)
    .replace(/https?:\/\/\S+/g, ' ')
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu);
  const author = p.name.replace(/"/g, '').trim();
  const q = words && words.length > 2 ? words.slice(0, 8).join(' ') : [author ? `from:"${author}"` : '', ...(words ?? [])].filter(Boolean).join(' ');
  return q ? `#/library/all?q=${encodeURIComponent(q)}` : '#/library/all';
}

/** What the last popup counted, or null when there is nothing usable. */
export function cachedStats(): PopupStats | null {
  const v = readLocal<PopupStats>(POPUP_STATS_KEY);
  if (!isCount(v.total) || !isCount(v.library) || !isCount(v.unread) || !isCount(v.starred) || !Array.isArray(v.top)) return null;
  const top = v.top.filter((x): x is TopCategory => !!x && typeof x.id === 'string' && typeof x.name === 'string' && isCount(x.count)).slice(0, TOP);
  return { total: v.total, library: v.library, samples: isCount(v.samples) ? v.samples : 0, unread: v.unread, starred: v.starred, top, recent: validRecent(v.recent) };
}

/**
 * Index-only counts; the only posts read are the three saved last. `publish` gets the totals as soon as they are known, then the categories.
 * One read transaction for all of it: during a sync every separate read would wait its turn behind another write.
 */
export async function countStats(previous: PopupStats | null, publish: (s: PopupStats) => void): Promise<PopupStats> {
  const stats = await db.transaction('r', [db.bookmarks, db.categories], async () => {
    const posts = db.bookmarks;
    const [total, library, samples, archived, unreadAll, starredAll] = await Promise.all([
      db.bookmarks.count(),
      db.bookmarks.where('[archived+category]').between([0, Dexie.minKey], [0, Dexie.maxKey]).count(),
      posts.where('id').startsWith(DEMO_PREFIX).count(),
      posts.where('archived').equals(1).primaryKeys(),
      posts.where('read').equals(0).count(),
      posts.where('starred').equals(1).count(),
    ]);
    let unread = unreadAll;
    let starred = starredAll;
    if (archived.length) {
      const gone = new Set(archived);
      const kept = async (index: 'read' | 'starred', value: 0 | 1) => (await posts.where(index).equals(value).primaryKeys()).filter((id) => !gone.has(id)).length;
      [unread, starred] = await Promise.all([kept('read', 0), kept('starred', 1)]);
    }
    const totals: PopupStats = { total, library, samples, unread, starred, top: total ? (previous?.top ?? []) : [], recent: total ? (previous?.recent ?? []) : [] };
    publish(totals);
    if (!total) return totals;
    // Ids first, so that archived posts are never read to be thrown away.
    const gone = new Set(archived);
    const newest = (await posts.orderBy('savedAt').reverse().limit(RECENT + archived.length).primaryKeys()).filter((id) => !gone.has(id)).slice(0, RECENT);
    const recent = (await posts.bulkGet(newest)).filter((b) => !!b).map(recentPost);
    const enabled = (await db.categories.toArray()).filter((c) => c.enabled);
    const counts = await Promise.all(enabled.map((c) => db.bookmarks.where('[archived+category]').equals([0, c.id]).count()));
    const top = enabled
      .map((c, i): TopCategory => ({ id: c.id, name: c.name, emoji: c.emoji, builtin: c.builtin, count: counts[i]! }))
      .filter((c) => c.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, TOP);
    return { ...totals, top, recent };
  });
  publish(stats);
  writeLocal(POPUP_STATS_KEY, stats);
  return stats;
}

/** Null only until the very first count of this browser is in. `syncing`: keep counting while posts arrive. */
export function usePopupStats(syncing: boolean): PopupStats | null {
  const [stats, setStats] = useState(cachedStats);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = cachedStats();
    const count = async () => {
      try {
        last = await countStats(last, (s) => live && setStats(s));
      } catch {
        /* the database is busy or gone: what is on screen stays */
      }
      if (live && syncing) timer = setTimeout(() => void count(), REST_MS);
    };
    void count();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [syncing]);
  return stats;
}
