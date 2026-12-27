/**
 * How a sync knows that it is finished. Pure, so the rules are unit-tested.
 *
 * "This post is already stored" does not mean "everything older is stored": live captures, pages the
 * user scrolled by hand and interrupted syncs all leave stored posts above a hole. So each source keeps
 * a *frontier*: the newest save the last complete sync saw. Everything on X at or below it has been
 * read. A quick sync may stop only when it gets down to the frontier, and only a run that got there (or
 * to the end of the timeline) moves it up.
 */
import { placeOf, positionAt } from './parse';
import type { Source, SyncRun } from './types';

export interface Frontier {
  /** Timeline position of the newest save covered (X's sortIndex: larger is newer). */
  sortIndex?: string;
  /** Newest covered post ids, for timelines without a usable sortIndex. */
  ids: string[];
  /** X account it was read from: another account's timeline proves nothing. */
  handle?: string;
  /** The same by its number, which the page knows also where it doesn't show the name. */
  account?: string;
}

/** One timeline page X loaded in the sync tab. */
export interface SyncPage {
  /** Bottom cursor the request asked for; none for the top of the timeline, '' when it couldn't be read. */
  cursor?: string;
  /** Cursor of the next page. */
  bottom?: string;
  /** Cursor for posts newer than these. */
  top?: string;
  /** X said that nothing older follows. */
  last?: boolean;
  /** A list we recognised, with nothing at all in it. */
  empty?: boolean;
  entryCount: number;
  /** Entries that hold a post we could not read. */
  unreadable: number;
  posts: Array<{ id: string; sortIndex?: string }>;
  /** Ids the library didn't have yet; undefined until the page has been stored. */
  added?: string[];
  /** Storing it failed for good. */
  failed?: boolean;
  /** X showed it, but what came could not be read at all. */
  lost?: boolean;
}

/** Nothing is known to be covered: the next quick sync reads to the end. */
export const NOTHING_COVERED: Frontier = { ids: [] };
const coversNothing = (f: Frontier): boolean => !f.ids.length && !f.sortIndex;

const MAX_IDS = 60;
/** Without positions, this many known top posts must turn up (one could have been re-saved). */
const MIN_ID_HITS = 5;

const usable = (sortIndex: string | undefined): sortIndex is string => placeOf(sortIndex) !== undefined;
/** Whose list it is. Either may be unknown. */
export interface Reader {
  handle?: string | null;
  account?: string;
}
const otherAccount = (f: Frontier, who: Reader): boolean =>
  f.account && who.account ? f.account !== who.account : !!f.handle && !!who.handle && f.handle.toLowerCase() !== who.handle.toLowerCase();

/** Does this timeline response belong to a run of `source`? Bookmark folders and other lists don't. */
export function belongsToRun(source: Source, page: { source: Source; op: string; folderId?: string }): boolean {
  return page.source === source && !page.folderId && page.op === (source === 'like' ? 'Likes' : 'Bookmarks');
}

/**
 * The run read the page after the last post: it holds nothing but cursors, or nothing, and continues a page we saw. Or X
 * said that a page was the last one, or offers the same page as the next one again.
 */
export function reachedEnd(pages: SyncPage[]): boolean {
  let posts = 0;
  // Of every page: answers can come in another order than they were asked for.
  const from = new Map<string, SyncPage[]>();
  for (const p of pages) if (p.bottom) from.set(p.bottom, [...(from.get(p.bottom) ?? []), p]);
  const asked = new Map<string, boolean>();
  for (const p of pages) if (p.cursor) asked.set(p.cursor, asked.get(p.cursor) || p.posts.length > 0 || p.unreadable > 0);
  for (const p of pages) {
    // X also asks for *newer* posts (a top cursor), and that answer is usually empty too.
    const others = p.cursor ? from.get(p.cursor)?.some((o) => o !== p) : false;
    const known = from.size > (p.bottom && from.get(p.bottom)!.length === 1 ? 1 : 0);
    const follows = p.cursor === undefined ? posts === 0 : !p.cursor || !known || others;
    // X can send a page with nothing in it and go on after it.
    const wentOn = !!p.bottom && p.bottom !== p.cursor && !!asked.get(p.bottom);
    if (follows && !p.unreadable && !wentOn) {
      if (!p.posts.length && (p.empty || (p.entryCount > 0 && p.entryCount <= 3))) return true;
      if (p.last || (p.cursor && p.bottom === p.cursor)) return true;
    }
    posts += p.posts.length;
  }
  return false;
}

/** X has said so itself, or has no further page to ask for. Otherwise an empty page is only the end once X does not go on after it. */
export function endIsCertain(pages: SyncPage[]): boolean {
  return pages.some((p) => !p.unreadable && (p.last || (p.cursor && p.bottom === p.cursor))) || (!!pages.at(-1) && !pages.at(-1)!.posts.length && !pages.at(-1)!.bottom);
}

/**
 * A page of the list went past us: one asks for posts after a page that no page we hold comes before. The first page of the
 * rebuilt site is part of the page itself, so it is the one most easily missed. What is not known is not held against X.
 */
export function pageMissing(pages: SyncPage[]): boolean {
  const known = new Set(pages.flatMap((p) => [p.bottom, p.top]).filter(Boolean));
  const strays = pages.filter((p) => p.cursor && !known.has(p.cursor));
  if (!strays.length) return false;
  if (!pages.some((p) => !p.cursor)) return true;
  // One of them may just ask for newer posts, where X's cursors for that could not be read.
  return pages.some((p) => p.top) && strays.some((p) => p.posts.length > 0);
}

/** How many posts a page of X's lists has: fewer means that there were no more. */
const PAGE_SIZE = 20;
const notFull = (p: SyncPage) => p.entryCount > 0 && p.entryCount - 2 < PAGE_SIZE;
/**
 * X has long stopped asking for more. After a page that was not full the rebuilt site has no reason to: a short list ends
 * without a last, empty page. After a full one it has stalled. So it has where a page that was not full was followed by
 * another before: X leaves out posts that are gone, and its pages say nothing about the end. (The old site asks for the
 * empty page at the end: there, silence only counts after a list of one page, see the caller.) No proof, and so not called one: see `quiet` in ./storage.
 */
export function endedQuietly(pages: SyncPage[]): boolean {
  const older = pages.filter((p) => !p.cursor || pages.some((x) => x.bottom === p.cursor));
  const last = older.at(-1);
  if (older.some((p) => p !== last && p.bottom && p.bottom !== last?.bottom && notFull(p))) return false;
  return !!last && !last.failed && !last.unreadable && last.posts.length > 0 && notFull(last);
}

/** The run got down to posts that an earlier complete sync covered. */
export function reachedFrontier(pages: SyncPage[], frontier: Frontier | undefined, reader: Reader = {}): boolean {
  if (!frontier || otherAccount(frontier, reader)) return false;
  const known = new Set(frontier.ids);
  const hits = new Set<string>();
  for (const p of pages) {
    if (!p.added || !p.posts.length) continue;
    const added = new Set(p.added);
    if (usable(frontier.sortIndex)) {
      const limit = placeOf(frontier.sortIndex)!;
      const placed = p.posts.filter((x) => usable(x.sortIndex));
      const covered = placed.filter((x) => placeOf(x.sortIndex)! <= limit);
      // A post below the frontier that we didn't have means the frontier was wrong here: read on.
      if (covered.length && covered.at(-1) === placed.at(-1) && !covered.some((x) => added.has(x.id))) return true;
      if (placed.length) continue;
    }
    for (const x of p.posts) if (known.has(x.id) && !added.has(x.id)) hits.add(x.id);
    if (known.size && hits.size >= Math.min(MIN_ID_HITS, known.size)) return true;
  }
  return false;
}

/**
 * Whether the run came to any post that an earlier complete sync covered. A list that ends without one has lost all of those
 * on X, or ended too soon. Undefined when there is nothing to compare with.
 */
export function metFrontier(pages: SyncPage[], frontier: Frontier | undefined, reader: Reader = {}): boolean | undefined {
  if (!frontier?.ids.length || otherAccount(frontier, reader)) return undefined;
  const known = new Set(frontier.ids);
  const limit = placeOf(frontier.sortIndex);
  return pages.some((p) => p.posts.some((x) => known.has(x.id) || (limit !== undefined && usable(x.sortIndex) && placeOf(x.sortIndex)! <= limit)));
}

/**
 * An end that X did not show: it went silent after its only page, or sent an answer without posts and without a way on. More
 * may follow, so this run covers nothing until the next one has come to the same end.
 */
export function endIsWeak(pages: SyncPage[], quiet: boolean): boolean {
  if (quiet) return pages.filter((p) => p.posts.length).length <= 1;
  if (pages.some((p) => !p.unreadable && (p.last || (p.cursor && p.bottom === p.cursor)))) return false;
  return !pages.some((p) => !p.posts.length && !p.unreadable && p.entryCount > 0);
}

/** What a run that reached the end may leave as covered. */
export function frontierAtEnd(pages: SyncPage[], quiet: boolean, before: Frontier | undefined, reader: Reader = {}): Frontier {
  const next = frontierOf(pages, reader);
  if (!next) return NOTHING_COVERED;
  const confirmed = metFrontier(pages, before, reader) || (!!before && coversNothing(before));
  return confirmed || !endIsWeak(pages, quiet) ? next : NOTHING_COVERED;
}

/** The frontier a finished run leaves behind. */
export function frontierOf(pages: SyncPage[], reader: Reader = {}): Frontier | undefined {
  // Only what was there when the run started at the top: later pages X loads on top may leave a gap.
  const start = Math.max(0, pages.findIndex((p) => p.cursor === undefined));
  const top = pages.slice(start).find((p) => p.posts.length);
  if (!top) return undefined;
  let sortIndex: string | undefined;
  for (const x of top.posts) if (usable(x.sortIndex) && (!sortIndex || placeOf(x.sortIndex)! > placeOf(sortIndex)!)) sortIndex = x.sortIndex;
  const ids = [...new Set(pages.slice(start).flatMap((p) => p.posts.map((x) => x.id)))].slice(0, MAX_IDS);
  return { sortIndex, ids, handle: reader.handle || undefined, ...(reader.account ? { account: reader.account } : {}) };
}

/** Frontiers only move up: what was covered stays covered, even if its newest post was un-saved. */
export function advanceFrontier(prev: Frontier | undefined, next: Frontier | undefined): Frontier | undefined {
  if (!prev || !next) return next ?? prev;
  if (otherAccount(prev, next) || !usable(prev.sortIndex) || !usable(next.sortIndex)) return next;
  return placeOf(prev.sortIndex)! > placeOf(next.sortIndex)! ? { ...next, sortIndex: prev.sortIndex } : next;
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
  return { sortIndex: positionAt(at), ids };
}
