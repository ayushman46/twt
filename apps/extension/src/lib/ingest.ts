/**
 * Writes captured posts into the library: merges fresh X data with the
 * user's own fields, keeps bookmark order, and auto-categorizes new posts.
 */
import { FALLBACK_CATEGORY_ID } from '@twtdash/shared';
import { storage } from 'wxt/utils/storage';
import { classifyTweet, compileCategories, inferFromAuthor } from './classify';
import { db, type Dismissed } from './db';
import { dismiss, savedAgain, undismiss, usablePosition } from './dismissed';
import { computeFacets } from './facets';
import { isXTime } from './format';
import { isFromFile } from './from-file';
import { pending, promised } from './journal';
import { bookmarkTimeFromSortIndex, isBlankPost, isWithheldNotice, type TimelineTweet } from './parse';
import type { Author, Bookmark, Media, Metrics, QuotedTweet, Source, TweetData } from './types';
import type { IngestSummary, RemoveResult } from './messages';

declare module './types' {
  interface Bookmark {
    /** The X accounts (numeric ids) this was seen saved with, per source. Unknown for posts from older versions. */
    savedBy?: Partial<Record<Source, string[]>>;
  }
}

declare module './messages' {
  interface IngestSummary {
    /** Posts left out because the user had removed them from twtdash. */
    skipped?: number;
  }
}

/**
 * The time for `updatedAt` in this transaction. Open dashboards only look at rows newer than the newest
 * they have seen, so it never runs behind one, even when the computer's clock was set back.
 */
export function changeTime(): PromiseLike<number> {
  const now = Date.now();
  // Only rows from now on matter, and as a rule there are none. Looking for the newest of all from the end of the index
  // took Chrome over a minute after thousands of the newest rows had been deleted (Undo of a large import).
  return db.bookmarks
    .where('updatedAt')
    .aboveOrEqual(now)
    .reverse()
    .limit(1)
    .keys()
    .then(([newest]) => (newest === undefined ? now : Number(newest) + 1));
}

/** Read with care: the row may come from a backup file. */
function accountsOf(b: Bookmark, source: Source): string[] {
  const list: unknown = b.savedBy?.[source];
  return Array.isArray(list) ? list : [];
}

function withAccount(b: Bookmark, source: Source, account: string | undefined): Bookmark['savedBy'] {
  const known = accountsOf(b, source);
  return !account || known.includes(account) ? b.savedBy : { ...b.savedBy, [source]: [...known, account] };
}

/**
 * Timeline pages arrive newest → oldest. When X doesn't expose a bookmark
 * time, we hand out descending timestamps so library order matches X.
 */
const orderCursor: Record<Source, { t: number; at: number }> = {
  bookmark: { t: 0, at: 0 },
  like: { t: 0, at: 0 },
};

export function resetOrderCursor(source: Source) {
  orderCursor[source] = { t: Date.now(), at: Date.now() };
}

/** The browser ends the background worker when it likes, also in the middle of a sync: the next one goes on in the same order. Gone when the browser closes. */
const cursorItem = storage.defineItem<typeof orderCursor | null>('session:orderCursor', { fallback: null });
export async function recallOrder(): Promise<void> {
  if (orderCursor.bookmark.t || orderCursor.like.t) return;
  const kept = await cursorItem.getValue().catch(() => null);
  for (const source of ['bookmark', 'like'] as const) if (!orderCursor[source].t && kept?.[source]?.t) orderCursor[source] = kept[source];
}
export const keepOrder = (): Promise<void> => cursorItem.setValue(orderCursor).catch(() => undefined);

function cursorFor(source: Source) {
  const c = orderCursor[source];
  // A cursor older than 10 minutes belongs to a previous browsing session.
  if (!c.t || Date.now() - c.at > 10 * 60_000) resetOrderCursor(source);
  return orderCursor[source];
}

/**
 * Next timestamp in timeline order: the known bookmark time when X exposes
 * one, but always strictly below the previous post so X's order wins ties.
 */
function nextOrderTime(source: Source, known?: number): number {
  const c = cursorFor(source);
  c.t = Math.min(known ?? c.t - 1, c.t - 1);
  c.at = Date.now();
  return c.t;
}

/** An already-saved post was seen in the timeline: later posts sort below it. */
function observeOrderTime(source: Source, t: number) {
  // A row restored by an older version may hold an impossible time: it must not drag every later post with it.
  if (!isXTime(t)) return;
  const c = cursorFor(source);
  c.t = Math.min(c.t, t);
  c.at = Date.now();
}

/** Categories are read where posts are written now, so nothing is left to forget. Kept for its callers. */
export function invalidateCategories() {}

function tweetFields(t: TweetData): TweetData {
  return {
    id: t.id,
    url: t.url,
    text: t.text,
    lang: t.lang,
    createdAt: t.createdAt,
    author: t.author,
    media: t.media,
    links: t.links,
    hashtags: t.hashtags,
    mentions: t.mentions,
    card: t.card,
    poll: t.poll,
    quoted: t.quoted,
    article: t.article,
    metrics: t.metrics,
    isReply: t.isReply,
    replyTo: t.replyTo,
    conversationId: t.conversationId,
    isNote: t.isNote,
  };
}

/** The same picture or video as before, without losing what the new answer leaves out. */
function mergeMedia(prev: Media[], next: Media[]): Media[] {
  if (!next.length) return prev;
  const before = new Map(prev.map((m) => [m.url, m]));
  return next.map((m) => {
    const old = before.get(m.url);
    return old ? { ...m, width: m.width ?? old.width, height: m.height ?? old.height, alt: m.alt ?? old.alt, videoUrl: m.videoUrl ?? old.videoUrl, durationMs: m.durationMs ?? old.durationMs } : m;
  });
}

const mergeAuthor = (prev: Author, next: Author): Author =>
  next.handle ? { ...next, id: next.id || prev.id, name: next.name || prev.name, avatar: next.avatar || prev.avatar, followers: next.followers ?? prev.followers } : prev;

/** The same card or article, with what the new answer leaves out of it. */
function mergeFields<T extends object>(prev: T | undefined, next: T | undefined, key: keyof T): T | undefined {
  if (!prev || !next) return next ?? prev;
  if (prev[key] !== next[key]) return next;
  return { ...prev, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined && v !== '')) };
}

function mergeQuoted(prev: QuotedTweet | undefined, next: QuotedTweet | undefined): QuotedTweet | undefined {
  if (!prev || !next) return next ?? prev;
  if (prev.id !== next.id) return next;
  return { ...next, url: next.author.handle ? next.url : prev.url, text: next.text.trim() ? next.text : prev.text, author: mergeAuthor(prev.author, next.author), media: mergeMedia(prev.media, next.media) };
}

/**
 * A post read from X again. What X sends now wins, but never by being empty: the library is the user's copy, and an
 * empty field much more often means that X has moved it (or that the list leaves it out) than that it is gone.
 */
export function keepFilled(prev: TweetData, next: TweetData): TweetData {
  // Without its text, or with a long post cut short, the new copy tells nothing about the text or what is in it.
  const cut = !!prev.isNote && !next.isNote && next.text.length < prev.text.length;
  // Withheld by X since: the words saved before stay.
  const withheld = isWithheldNotice(next.text) && !isWithheldNotice(prev.text) && !!prev.text.trim();
  const told = !!next.text.trim() && !cut && !withheld;
  const same = !told || next.text === prev.text;
  const list = <T>(a: T[], b: T[]): T[] => (b.length || !same ? b : a);
  const metrics = { ...next.metrics };
  // A missing count reads as 0.
  for (const k of Object.keys(prev.metrics) as Array<keyof Metrics>) metrics[k] = next.metrics[k] || prev.metrics[k];
  return {
    ...next,
    url: next.author.handle ? next.url : prev.url,
    text: told ? next.text : prev.text,
    isNote: told ? next.isNote : prev.isNote,
    lang: next.lang === 'und' ? prev.lang : next.lang,
    author: mergeAuthor(prev.author, next.author),
    media: mergeMedia(prev.media, next.media),
    links: list(prev.links, next.links),
    hashtags: list(prev.hashtags, next.hashtags),
    mentions: list(prev.mentions, next.mentions),
    card: mergeFields(prev.card, next.card, 'url'),
    poll: next.poll ?? prev.poll,
    quoted: mergeQuoted(prev.quoted, next.quoted),
    article: mergeFields(prev.article, next.article, 'title'),
    metrics,
    isReply: next.isReply || prev.isReply,
    replyTo: next.replyTo ?? prev.replyTo,
    conversationId: next.conversationId ?? prev.conversationId,
  };
}

/** Same stored data, ignoring `updatedAt` (a field set to `undefined` counts as absent). */
function sameData(a: unknown, b: unknown, top = true): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined && !(top && k === 'updatedAt'));
  const kx = keys(x);
  return kx.length === keys(y).length && kx.every((k) => sameData(x[k], y[k], false));
}

interface IngestOptions {
  source: Source;
  /** The X account it was read with. */
  account?: string;
  partial?: boolean;
  collectionId?: string;
  /** Read from an X bookmark folder, whose order says nothing about when a post was bookmarked. */
  fromFolder?: boolean;
  /** Real-time capture: the post was saved just now. */
  savedNow?: boolean;
  /** Also bring back posts the user had removed from twtdash (a Full resync they asked for). */
  restoreRemoved?: boolean;
  /** When that run started: a post removed after it was removed knowing of it, and stays away. */
  startedAt?: number;
  /**
   * Runs just before posts the library didn't have are stored, in the same transaction, so that no screen ever
   * shows the one change without the other. May only use the bookmarks table, and returns Dexie's own promise.
   */
  beforeAdding?: () => PromiseLike<unknown>;
}

export async function ingestTweets(items: TimelineTweet[], opts: IngestOptions): Promise<IngestSummary & { addedIds: string[] }> {
  // De-duplicate within the batch, keep first occurrence.
  const seen = new Set<string>();
  // One with nothing in it is a post that could not be read: it must not take a place in the library, or that of a good copy.
  const unique = items.filter((i) => (seen.has(i.tweet.id) || isBlankPost(i.tweet) ? false : (seen.add(i.tweet.id), true)));
  if (!unique.length) return { count: 0, added: 0, updated: 0, addedIds: [] };

  // One transaction from reading to the last write: the dashboard edits the same rows (stars, notes,
  // removals), and an edit that landed in between would be overwritten. The same goes for the categories: one
  // deleted there meanwhile must not get posts here. Only Dexie calls in here.
  return db.transaction('rw', db.bookmarks, db.dismissed, db.categories, async () => store(unique, opts, compileCategories(await db.categories.toArray())));
}

async function store(batch: TimelineTweet[], opts: IngestOptions, compiled: ReturnType<typeof compileCategories>): Promise<IngestSummary & { addedIds: string[] }> {
  const ids = batch.map((i) => i.tweet.id);
  const [rows, removedHere] = await Promise.all([db.bookmarks.bulkGet(ids), db.dismissed.bulkGet(ids)]);
  // Taken once the rows are locked: open dashboards look for changes by this time.
  const now = Date.now();
  const updatedAt = await changeTime();

  const back: string[] = [];
  const positions: Dismissed[] = [];
  const asked = (d: Dismissed) => !!opts.restoreRemoved && !(opts.startedAt !== undefined && d.at >= opts.startedAt && d.at <= now);
  const keep = batch.map((item, i) => {
    const d = removedHere[i];
    if (!d?.sources.includes(opts.source)) return true;
    const main = opts.source === 'bookmark' && !opts.collectionId && !opts.fromFolder;
    if (opts.savedNow || asked(d) || rows[i]?.sources.includes(opts.source) || (main && savedAgain(d, item))) {
      back.push(d.id);
      return true;
    }
    if (main && !usablePosition(d.sortIndex) && item.sortIndex) positions.push({ ...d, sortIndex: item.sortIndex });
    return false;
  });
  if (back.length) await undismiss(back, opts.source);
  if (positions.length) await db.dismissed.bulkPut(positions);
  const unique = batch.filter((_, i) => keep[i]);
  const existing = rows.filter((_, i) => keep[i]);

  const toPut: Bookmark[] = [];
  const addedIds: string[] = [];
  let updated = 0;

  const exactTimes = unique.map(({ tweet, sortIndex }) => (opts.source === 'bookmark' || opts.source === 'like' ? bookmarkTimeFromSortIndex(sortIndex, tweet.createdAt) : undefined));
  // Pages continue downwards, so a batch starting above the cursor is a fresh read
  // (X refetched the top, or another folder): restart, or known times would drift down.
  const newest = exactTimes.find((t) => t !== undefined);
  if (!opts.savedNow && newest !== undefined && newest >= cursorFor(opts.source).t) resetOrderCursor(opts.source);

  unique.forEach(({ tweet, sortIndex }, idx) => {
    const prev = existing[idx];
    const exactTime = exactTimes[idx];

    if (prev) {
      const fields = keepFilled(prev, tweetFields(tweet));
      const facets = computeFacets(fields);
      // Keep the stored copy when the incoming one is a lower-fidelity DOM scrape.
      const base = opts.partial && !prev.partial ? prev : { ...prev, ...fields };
      const hadSource = prev.sources.includes(opts.source);
      const sources = hadSource ? prev.sources : [...prev.sources, opts.source];
      // When a post is both, the library shows when it was bookmarked, not when it was liked.
      const bookmarked = opts.source === 'like' && prev.sources.includes('bookmark');
      let savedAt = prev.savedAt;
      let savedAtGuess = prev.savedAtGuess;
      if (bookmarked) {
        if (exactTime !== undefined && !opts.savedNow) nextOrderTime(opts.source, exactTime);
      } else if (opts.savedNow) {
        if (!hadSource) [savedAt, savedAtGuess] = [now, undefined];
      } else if (exactTime !== undefined) {
        [savedAt, savedAtGuess] = [nextOrderTime(opts.source, exactTime), undefined];
      } else if (hadSource) {
        observeOrderTime(opts.source, prev.savedAt);
      } else if (isFromFile(prev) && !prev.savedAtGuess) {
        // The day stood in the file it was imported from (lib/import-posts): better than a place in a list.
      } else {
        [savedAt, savedAtGuess] = [nextOrderTime(opts.source), 1];
      }
      const next: Bookmark = {
        ...base,
        sources,
        facets: opts.partial && !prev.partial ? prev.facets : facets,
        sortIndex: bookmarked ? prev.sortIndex : (sortIndex ?? (hadSource ? prev.sortIndex : undefined)),
        savedAt,
        savedAtGuess,
        partial: opts.partial ? prev.partial : undefined,
        collections: opts.collectionId && !prev.collections.includes(opts.collectionId) ? [...prev.collections, opts.collectionId] : prev.collections,
        // Saved on X again: no longer "removed from X".
        removedFromX: undefined,
        savedBy: withAccount(prev, opts.source, opts.account),
        updatedAt,
      };
      if ((prev.categorySource === 'rule' || prev.categorySource === 'author') && !opts.partial) {
        const c = classifyTweet(next, compiled);
        if (c.category !== FALLBACK_CATEGORY_ID || prev.categorySource === 'rule') {
          next.category = c.category;
          next.categorySource = 'rule';
        }
      }
      updated++;
      // A re-read with nothing new writes nothing, so live views and search caches stay put.
      if (!sameData(next, prev)) toPut.push(next);
      return;
    }

    const fields = tweetFields(tweet);
    const facets = computeFacets(tweet);
    const c = classifyTweet(tweet, compiled);
    const savedAt = opts.savedNow ? now : nextOrderTime(opts.source, exactTime);
    toPut.push({
      ...fields,
      sources: [opts.source],
      savedAt,
      capturedAt: now,
      updatedAt,
      sortIndex,
      category: c.category,
      categorySource: 'rule',
      tags: [],
      collections: opts.collectionId ? [opts.collectionId] : [],
      starred: 0,
      archived: 0,
      read: 0,
      note: '',
      facets,
      partial: opts.partial || undefined,
      ...(opts.account ? { savedBy: { [opts.source]: [opts.account] } } : {}),
    });
    addedIds.push(tweet.id);
  });

  // Never `await undefined` in here: that alone ends the transaction.
  if (addedIds.length && opts.beforeAdding) await opts.beforeAdding();
  await db.bookmarks.bulkPut(toPut);

  // Author affinity pass for anything still uncategorized.
  const uncategorized = toPut.filter((b) => b.category === FALLBACK_CATEGORY_ID && b.categorySource === 'rule');
  if (uncategorized.length) {
    const byAuthor = new Map<string, Bookmark[]>();
    for (const b of uncategorized) {
      const list = byAuthor.get(b.author.handle) ?? [];
      list.push(b);
      byAuthor.set(b.author.handle, list);
    }
    const changes: Bookmark[] = [];
    for (const [handle, list] of byAuthor) {
      if (!handle) continue;
      const others = await db.bookmarks.where('author.handle').equals(handle).toArray();
      for (const b of list) {
        const inferred = inferFromAuthor(others, b.id);
        if (inferred) changes.push({ ...b, category: inferred, categorySource: 'author', updatedAt });
      }
    }
    if (changes.length) await db.bookmarks.bulkPut(changes);
  }

  return { count: batch.length, added: addedIds.length, updated, addedIds, skipped: keep.filter((k, i) => !k && !rows[i]).length };
}

/**
 * Posts the user has organized here: a note, tags, a star, a category they picked, or one of their own
 * collections (X bookmark folders don't count — they mirror X, and neither do
 * tags only the AI added).
 */
export async function isCurated(b: Bookmark): Promise<boolean> {
  if (b.note?.trim() || b.tags.some((t) => !b.aiTags?.includes(t)) || b.starred === 1 || b.categorySource === 'user') return true;
  if (!b.collections.length) return false;
  const cols = await db.collections.bulkGet(b.collections);
  return cols.some((c) => !!c && !c.xFolderId);
}

/**
 * Remove a source from a post (un-bookmark / un-like on X, or Undo on the
 * save toast). With `mirrorDeletions`, a post left without sources is deleted —
 * unless the user curated it: then it stays, marked as removed from X.
 * `account`: the X account it was un-saved with. A post that another account still has saved stays.
 * `stillOnX`: Undo removes it here only, so syncing must not add it again.
 */
export function removeSource(tweetId: string, source: Source, mirrorDeletions: boolean, { stillOnX = false, account }: { stillOnX?: boolean; account?: string } = {}): Promise<RemoveResult> {
  return db.transaction('rw', db.bookmarks, db.collections, db.dismissed, db.journal, () => dropSource(tweetId, source, mirrorDeletions, stillOnX, account));
}

async function dropSource(tweetId: string, source: Source, mirrorDeletions: boolean, stillOnX: boolean, account?: string): Promise<RemoveResult> {
  // Gone from X: saving it there again later is a new save.
  if (!stillOnX) await undismiss([tweetId], source);
  const waiting = await pending();
  const b = await db.bookmarks.get(tweetId);
  if (!b || !b.sources.includes(source)) return 'unchanged';
  const now = Date.now();
  const updatedAt = await changeTime();
  const known = accountsOf(b, source);
  const others = known.filter((a) => a !== account);
  if (account && others.length) {
    if (others.length < known.length) await db.bookmarks.update(tweetId, { savedBy: { ...b.savedBy, [source]: others }, updatedAt });
    return 'unchanged';
  }
  const savedBy = b.savedBy && { ...b.savedBy, [source]: undefined };
  const sources = b.sources.filter((s) => s !== source);
  if (sources.length) {
    await db.bookmarks.update(tweetId, { sources, savedBy, updatedAt });
    return 'unchanged';
  }
  // A star or a tag may still be on its way to it.
  if (mirrorDeletions && !(await isCurated(promised([b], waiting)[0]!))) {
    await db.bookmarks.delete(tweetId);
    if (stillOnX) await dismiss([{ ...b, sources: [source] }]);
    return 'removed';
  }
  await db.bookmarks.update(tweetId, { sources, removedFromX: now, savedBy, updatedAt });
  return mirrorDeletions ? 'kept' : 'unchanged';
}

/** Re-run the rule engine over the library (after editing categories). */
export async function recategorizeAll(keepAi: boolean): Promise<number> {
  const compiled = compileCategories(await db.categories.toArray());
  const all = await db.bookmarks.toArray();
  const changes: Bookmark[] = [];
  const now = Date.now();
  for (const b of all) {
    if (b.categorySource === 'user') continue;
    if (keepAi && b.categorySource === 'ai') continue;
    const c = classifyTweet(b, compiled);
    if (c.category !== b.category || b.categorySource !== 'rule') changes.push({ ...b, category: c.category, categorySource: 'rule', updatedAt: now });
  }
  // Second pass: author affinity using the updated picture.
  const merged = new Map(all.map((b) => [b.id, b]));
  for (const c of changes) merged.set(c.id, c);
  const byAuthor = new Map<string, Bookmark[]>();
  for (const b of merged.values()) {
    const list = byAuthor.get(b.author.handle) ?? [];
    list.push(b);
    byAuthor.set(b.author.handle, list);
  }
  const final = new Map(changes.map((c) => [c.id, c]));
  for (const b of merged.values()) {
    if (b.category !== FALLBACK_CATEGORY_ID || b.categorySource !== 'rule') continue;
    const inferred = inferFromAuthor(byAuthor.get(b.author.handle) ?? [], b.id);
    if (inferred) final.set(b.id, { ...b, category: inferred, categorySource: 'author', updatedAt: now });
  }
  // The library may have changed since it was read: touch only the category, only on rows that still
  // exist, and never one the user (or, when kept, the AI) has sorted in the meantime.
  const ids = [...final.keys()];
  let updated = 0;
  for (let i = 0; i < ids.length; i += 500) {
    await db.transaction('rw', db.bookmarks, db.categories, async () => {
      const there = new Set(await db.categories.toCollection().primaryKeys());
      const updatedAt = await changeTime();
      await db.bookmarks
        .where('id')
        .anyOf(ids.slice(i, i + 500))
        .modify((b) => {
          // `false` leaves the stored post as it is: no write, no new change time.
          if (b.categorySource === 'user' || (keepAi && b.categorySource === 'ai')) return false;
          const { category, categorySource } = final.get(b.id)!;
          // Deleted meanwhile, and its posts with it moved to Other.
          if (!there.has(category)) return false;
          if (b.category === category && b.categorySource === categorySource) return false;
          b.category = category;
          b.categorySource = categorySource;
          b.updatedAt = updatedAt;
          updated++;
        });
    });
  }
  return updated;
}
