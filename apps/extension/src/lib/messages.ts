import { browser } from 'wxt/browser';
import type { TimelineTweet, XFolder } from './parse';
import type { SyncMode } from './storage';
import type { Frontier } from './sync-frontier';
import type { Source, SyncReason, TweetData } from './types';

/** Messages sent to the background service worker, with their response types. */
export interface MessageMap {
  'capture/timeline': {
    req: { source: Source; op: string; tweets: TimelineTweet[]; entryCount: number; folderId?: string; /** Posts in it that could not be read. */ unreadable?: number; /** Posts this page of X had shown before, and how many of these were among them. */ before?: number; repeated?: number };
    res: IngestSummary;
  };
  'capture/saved': {
    req: { source: Source; tweetId: string; tweet?: TweetData; partial?: boolean; folderId?: string };
    res: { ok: boolean; isNew: boolean; category?: SavedCategory };
  };
  'capture/removed': { req: { source: Source; tweetId: string }; res: { ok: boolean; result?: RemoveResult } };
  /** Undo a save from the on-X toast: removes it from twtdash only, never from X. */
  'capture/undo': { req: { source: Source; tweetId: string }; res: { ok: boolean } };
  'capture/folders': { req: { folders: XFolder[] }; res: { ok: boolean } };
  /** Somebody is logged in to X. null: the page does not say who. */
  'capture/viewer': { req: { handle: string | null }; res: { ok: boolean } };
  'sync/start': { req: { source: Source; mode: SyncMode }; res: { ok: boolean; reason?: SyncReason; mode?: SyncMode; /** Nothing was started: the user has not agreed to it yet (see ./consent). */ needsConsent?: boolean; /** Nothing was started: the browser keeps twtdash off x.com (see ./x-access). */ noAccess?: boolean } };
  'sync/claim': { req: Record<string, never>; res: { task: SyncTask | null } };
  /** The sync page is going away: if no page of the tab takes the run over, it has stopped. */
  'sync/leaving': { req: { runId: string }; res: { ok: boolean } };
  /** The sync tab went to the background (X stops loading there) or came back. */
  'sync/progress': { req: { runId: string; paused: boolean }; res: { ok: boolean } };
  'sync/finish': { req: { runId: string; status: 'done' | 'stopped' | 'error'; reason?: SyncReason; ended?: boolean; quiet?: boolean; doubt?: boolean; frontier?: Frontier; /** The run met posts that an earlier complete one covered; undefined: there is nothing to compare with. */ joined?: boolean; skipped?: number; unread?: number; report?: string }; res: { /** It is recorded as ending so. */ ok: boolean; /** Earlier runs saw more: it does not count as the end. */ early?: boolean; /** It counts, but posts are known to be missing. */ doubt?: boolean } };
  'sync/stop': { req: Record<string, never>; res: { ok: boolean } };
  /** Bring the running sync's X tab to the front. */
  'sync/focus': { req: Record<string, never>; res: { ok: boolean } };
  /** Close the sender's tab, only if twtdash opened it for a sync. */
  'sync/closeTab': { req: Record<string, never>; res: { ok: boolean } };
  'open/dashboard': { req: { hash?: string }; res: { ok: boolean } };
  'stats/get': { req: Record<string, never>; res: { total: number; unread: number; categories: Array<{ id: string; count: number }> } };
  /** Go on with a large change (see ./journal) if the page that began it is closed. */
  'library/finish': { req: Record<string, never>; res: { ok: boolean } };
  'library/recategorize': { req: { keepAi: boolean }; res: { updated: number } };
}

export interface SavedCategory {
  id: string;
  name: string;
  builtin: boolean;
}

/** What happened to a post un-bookmarked on X. */
export type RemoveResult = 'removed' | 'kept' | 'unchanged';

export interface IngestSummary {
  count: number;
  added: number;
  updated: number;
  /** Ids the library didn't have. */
  addedIds?: string[];
}

export interface SyncTask {
  runId: string;
  source: Source;
  mode: SyncMode;
  viewerHandle?: string;
  /** A full import of this source has reached the end before. */
  backfillComplete?: boolean;
  /** twtdash opened this tab for the sync. */
  ownTab?: boolean;
  /** Where a quick sync may stop. Without it, it reads to the end. */
  frontier?: Frontier;
}

/** Name of the line a syncing page keeps open to the background, before the id of its run. */
export const SYNC_LINE = 'sync-line/';

/** Sent to the sync tab: is a page there (still) running this sync? */
export interface SyncPing {
  type: 'sync/ping';
}
export interface SyncPong {
  runId?: string;
  /** The page has only just opened and hasn't asked for the run yet. */
  loading?: boolean;
}

/** Where "See new bookmarks" lands: the whole library, no leftover search, newest saves first. */
export const LIBRARY_NEW_HASH = '#/library/all?q=&sort=saved';

export type MessageType = keyof MessageMap;
export type Message<T extends MessageType = MessageType> = { type: T } & MessageMap[T]['req'];

/**
 * A message that got no usable answer. `code` says why; the text is for logs
 * only — show people a translated message instead.
 *   unavailable: the extension context is gone or the background didn't run
 *   no-response: the background answered with nothing
 *   failed:      the background reported an error
 */
export class MessageError extends Error {
  constructor(
    readonly code: 'unavailable' | 'no-response' | 'failed',
    readonly type: MessageType,
    detail?: string,
  ) {
    super(`[twtdash] ${type}: ${code}${detail ? ` (${detail})` : ''}`);
    this.name = 'MessageError';
  }
}

export async function send<T extends MessageType>(type: T, payload: MessageMap[T]['req']): Promise<MessageMap[T]['res']> {
  let res: unknown;
  try {
    res = await browser.runtime.sendMessage({ type, ...payload });
  } catch (err) {
    throw new MessageError('unavailable', type, err instanceof Error ? err.message : String(err));
  }
  if (res === undefined || res === null || typeof res !== 'object') throw new MessageError('no-response', type);
  if ('error' in res && Object.keys(res).length === 1) throw new MessageError('failed', type, String((res as { error: unknown }).error));
  return res as MessageMap[T]['res'];
}
