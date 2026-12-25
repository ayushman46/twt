/**
 * How a sync knows that it is finished. Pure, so the rules are unit-tested.
 *
 * "This post is already stored" does not mean "everything older is stored": live captures, pages the
 * user scrolled by hand and interrupted syncs all leave stored posts above a hole. So each source keeps
 * a *frontier*: the newest save the last complete sync saw. Everything on X at or below it has been
 * read. A quick sync may stop only when it gets down to the frontier, and only a run that got there (or
 * to the end of the timeline) moves it up.
 */
import { snowflakeToMs } from './parse';
import type { Source, SyncRun } from './types';

export interface Frontier {
  /** Timeline position of the newest save covered (X's sortIndex: larger is newer). */
  sortIndex?: string;
  /** Newest covered post ids, for timelines without a usable sortIndex. */
  ids: string[];
  /** X account it was read from: another account's timeline proves nothing. */
  handle?: string;
}

/** One timeline page X loaded in the sync tab. */
export interface SyncPage {
  /** Bottom cursor the request asked for; none for the top of the timeline, '' when it couldn't be read. */
  cursor?: string;
  /** Cursor of the next page. */
  bottom?: string;
  entryCount: number;
  /** Entries that hold a post we could not read. */
  unreadable: number;
  posts: Array<{ id: string; sortIndex?: string }>;
  /** Ids the library didn't have yet; undefined until the page has been stored. */
  added?: string[];
  /** Storing it failed for good. */
  failed?: boolean;
}

const MAX_IDS = 60;
/** Without positions, this many known top posts must turn up (one could have been re-saved). */
const MIN_ID_HITS = 5;

const usable = (sortIndex: string | undefined): sortIndex is string => snowflakeToMs(sortIndex) !== undefined;

/** Does this timeline response belong to a run of `source`? Bookmark folders and other lists don't. */
export function belongsToRun(source: Source, page: { source: Source; op: string; folderId?: string }): boolean {
  return page.source === source && !page.folderId && page.op === (source === 'like' ? 'Likes' : 'Bookmarks');
}

/** The run read the page after the last post: it holds nothing but cursors, and continues a page we saw. */
export function reachedEnd(pages: SyncPage[]): boolean {
  const bottoms = new Set<string>();
  let posts = 0;
  for (const p of pages) {
    if (!p.posts.length && !p.unreadable && p.entryCount > 0 && p.entryCount <= 3) {
      // X also asks for *newer* posts (a top cursor), and that answer is usually empty too.
      if (p.cursor === undefined ? posts === 0 : !p.cursor || !bottoms.size || bottoms.has(p.cursor)) return true;
    }
    posts += p.posts.length;
    if (p.bottom) bottoms.add(p.bottom);
  }
  return false;
}

/** The run got down to posts that an earlier complete sync covered. */
export function reachedFrontier(pages: SyncPage[], frontier: Frontier | undefined, handle?: string | null): boolean {
  if (!frontier) return false;
  if (frontier.handle && handle && frontier.handle.toLowerCase() !== handle.toLowerCase()) return false;
  const known = new Set(frontier.ids);
  const hits = new Set<string>();
  for (const p of pages) {
    if (!p.added || !p.posts.length) continue;
    const added = new Set(p.added);
    if (usable(frontier.sortIndex)) {
      const limit = BigInt(frontier.sortIndex);
      const placed = p.posts.filter((x) => usable(x.sortIndex));
      const covered = placed.filter((x) => BigInt(x.sortIndex!) <= limit);
      // A post below the frontier that we didn't have means the frontier was wrong here: read on.
      if (covered.length && covered.at(-1) === placed.at(-1) && !covered.some((x) => added.has(x.id))) return true;
      if (placed.length) continue;
    }
    for (const x of p.posts) if (known.has(x.id) && !added.has(x.id)) hits.add(x.id);
    if (known.size && hits.size >= Math.min(MIN_ID_HITS, known.size)) return true;
  }
  return false;
}

/** The frontier a finished run leaves behind. */
export function frontierOf(pages: SyncPage[], handle?: string | null): Frontier | undefined {
  // Only what was there when the run started at the top: later pages X loads on top may leave a gap.
  const start = Math.max(0, pages.findIndex((p) => p.cursor === undefined));
  const top = pages.slice(start).find((p) => p.posts.length);
  if (!top) return undefined;
  let sortIndex: string | undefined;
  for (const x of top.posts) if (usable(x.sortIndex) && (!sortIndex || BigInt(x.sortIndex) > BigInt(sortIndex))) sortIndex = x.sortIndex;
  const ids = [...new Set(pages.slice(start).flatMap((p) => p.posts.map((x) => x.id)))].slice(0, MAX_IDS);
  return { sortIndex, ids, handle: handle || undefined };
}

/** Frontiers only move up: what was covered stays covered, even if its newest post was un-saved. */
export function advanceFrontier(prev: Frontier | undefined, next: Frontier | undefined): Frontier | undefined {
  if (!prev || !next) return next ?? prev;
  const sameAccount = !prev.handle || !next.handle || prev.handle.toLowerCase() === next.handle.toLowerCase();
  if (!sameAccount || !usable(prev.sortIndex) || !usable(next.sortIndex)) return next;
  return BigInt(prev.sortIndex) > BigInt(next.sortIndex) ? { ...next, sortIndex: prev.sortIndex } : next;
}

/** X changed its format (or sent posts we can't read): most of what it listed could not be stored. */
export function mostlyUnreadable(pages: SyncPage[]): boolean {
  let bad = 0;
  let good = 0;
  for (const p of pages) {
    bad += p.unreadable;
    good += p.posts.length;
  }
  return bad > good;
}

const TWITTER_EPOCH = 1288834974657n;
const snowflakeAt = (ms: number) => String((BigInt(Math.max(0, Math.floor(ms))) - TWITTER_EPOCH) << 22n);

/** The local clock and X's may differ; a day of extra reading is cheap, a hole is not. */
const CLOCK_SLACK = 86_400_000;
/** Known posts a past quick run must have met beyond those that could sit above a hole (about a page). */
const JOIN_MARGIN = 20;

/**
 * The frontier for a library synced before frontiers were recorded, from its sync history, so that
 * nobody has to read everything again. Start: the last run that reached the end. A later quick run
 * moves it up only if it met more known posts than were stored above the frontier by then, which proves
 * it got down to covered ones; interrupted or falsely "finished" runs don't. The next quick sync
 * then reads just that stretch once and closes any hole in it.
 */
export function frontierFromHistory(
  runs: SyncRun[],
  source: Source,
  completedAt: number,
  saves: Array<{ id: string; savedAt: number; capturedAt: number }>,
): Frontier {
  const mine = runs.filter((r) => r.source === source).sort((a, b) => a.startedAt - b.startedAt);
  // Runs from before `ended` was recorded: a finished full sync counts.
  const last = mine.findLastIndex((r) => r.status === 'done' && (r.ended || (r.mode === 'full' && r.ended === undefined)));
  let covered = last >= 0 ? mine[last]!.startedAt : completedAt;
  for (const r of last >= 0 ? mine.slice(last + 1) : []) {
    if (r.status !== 'done') continue;
    const above = saves.filter((b) => b.savedAt > covered - 5 * 60_000 && b.capturedAt < r.startedAt).length;
    if (r.found - r.added >= above + JOIN_MARGIN) covered = r.startedAt;
  }
  const at = covered - CLOCK_SLACK;
  const ids = saves
    .filter((b) => b.savedAt <= at)
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, MAX_IDS)
    .map((b) => b.id);
  return { sortIndex: snowflakeAt(at), ids };
}
