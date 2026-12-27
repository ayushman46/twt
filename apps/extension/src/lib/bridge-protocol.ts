import { isFolderId, isPostId, readFolders, readTimelineTweets, readTweet } from './captured';
import type { TimelineTweet, XFolder } from './parse';
import type { Source, TweetData } from './types';
import { isShapeLine, safeName } from './x-shape';

/** Tag on window.postMessage payloads from the main-world interceptor. */
export const MAIN_SOURCE = 'twtdash:main';

export type MainMessage =
  | {
      kind: 'timeline';
      source: Source;
      op: string;
      /** What X itself calls this request, and whether the answer came as part of the page: for a report. */
      asked?: string;
      embedded?: boolean;
      tweets: TimelineTweet[];
      entryCount: number;
      folderId?: string;
      /** Cursor of this request (none for the top, '' if unknown) and of the next page. */
      cursor?: string;
      bottom?: string;
      /** Cursor for newer posts. */
      top?: string;
      /** X says that nothing older follows. */
      last?: boolean;
      /** The list is there, with nothing in it. */
      empty?: boolean;
      unreadable?: number;
      /** Entries of posts that X no longer shows: deleted, protected, withheld. */
      gone?: number;
      /** With posts that could not be read: the names of the fields X sent, for a report. Never what was in them. */
      shape?: string[];
    }
  /** X has asked for a page of a list and has no answer yet; `cancelled`: it does not wait for one any more. */
  | { kind: 'asked'; source: Source; op: string; asked?: string; folderId?: string; cancelled?: boolean }
  | {
      /** X answered a timeline request with an error, or not at all. */
      kind: 'failed';
      source: Source;
      op: string;
      asked?: string;
      folderId?: string;
      /** HTTP status; 0 when there was no answer. */
      status: number;
      /** How long X asks to wait (rate limits). */
      retryAfterMs?: number;
      /** X showed the page but we couldn't read it: it won't be asked for again. */
      lost?: boolean;
      /** X answered, but not with a list we know: it has changed its format. `shape` as above. */
      changed?: boolean;
      shape?: string[];
      /** X says that the account is locked until its owner has confirmed something. */
      locked?: boolean;
    }
  | { kind: 'saved'; source: Source; tweetId: string; tweet?: TweetData; folderId?: string }
  | { kind: 'removed'; source: Source; tweetId: string }
  | { kind: 'folders'; folders: XFolder[] }
  /** X asked for something that is none of the user's lists, as far as we can tell: its name and the status, for a report. */
  | { kind: 'heard'; op: string; status: number };

/** Where a capture comes from; sent along with the capture/* messages. */
export interface CaptureStamp {
  /** When X was asked. An answer to a request from before "Delete everything" must not be stored. */
  at?: number;
  /** The X account (its numeric id) that was logged in. */
  account?: string;
}

export interface MainEnvelope extends CaptureStamp {
  source: typeof MAIN_SOURCE;
  msg: MainMessage;
}

declare module './messages' {
  interface SyncTask {
    /** Logins in this tab have started it so often, without help, that it does not wait for another. */
    resumed?: boolean;
  }
  interface MessageMap {
    /** "Delete everything" starts: stops the sync and answers once nothing captured before now can still be stored. */
    'wipe/begin': { req: Record<string, never>; res: { ok: boolean } };
    /** Undo on the "Removed from twtdash" toast: keep the post here, though it is no longer bookmarked on X. */
    'capture/restore': { req: { source: Source; tweetId: string }; res: { ok: boolean } };
  }
}

/** The other way: our script on X tells the one in the page whether it may read anything (see ./consent). */
export const BRIDGE_SOURCE = 'twtdash:bridge';
interface BridgeEnvelope {
  source: typeof BRIDGE_SOURCE;
  consent: boolean;
}
interface HelloEnvelope {
  source: typeof MAIN_SOURCE;
  hello: true;
}

export const consentEnvelope = (consent: boolean): BridgeEnvelope => ({ source: BRIDGE_SOURCE, consent });
/** What the page's script was told; undefined for any other message. */
export function readConsentEnvelope(data: unknown): boolean | undefined {
  const e = data as BridgeEnvelope | null;
  return e && typeof e === 'object' && e.source === BRIDGE_SOURCE && typeof e.consent === 'boolean' ? e.consent : undefined;
}

/** Either script can be there first: the page's asks once, in case it missed the answer. */
export const HELLO: HelloEnvelope = { source: MAIN_SOURCE, hello: true };
export function isHello(data: unknown): boolean {
  const e = data as HelloEnvelope | null;
  return !!e && typeof e === 'object' && e.source === MAIN_SOURCE && e.hello === true;
}

const isSource = (v: unknown): v is Source => v === 'bookmark' || v === 'like';
const count = (v: unknown) => (typeof v === 'number' && v >= 0 && v < 1e9 ? v : 0);
/** Things on one page of a list. Kept small also so that no number of anybody's can pass for one in a report. */
const few = (v: unknown) => Math.min(1000, Math.floor(count(v)));
const httpStatus = (v: unknown) => (count(v) < 1000 ? count(v) : 0);
const name = (v: unknown) => (typeof v === 'string' ? safeName(v) : undefined);
const shape = (v: unknown) => (Array.isArray(v) ? v.slice(0, 300).filter(isShapeLine) : undefined);
const text = (v: unknown) => (typeof v === 'string' && v.length <= 5_000 ? v : undefined);

/** A message from our script in the page, checked: other scripts there can post the same (see ./captured). */
export function readMainEnvelope(data: unknown): (CaptureStamp & { msg: MainMessage }) | null {
  const e = data as MainEnvelope | null;
  if (!e || typeof e !== 'object' || e.source !== MAIN_SOURCE || !e.msg || typeof e.msg !== 'object') return null;
  const msg = readMessage(e.msg);
  return msg && { msg, at: typeof e.at === 'number' ? e.at : Date.now(), account: isPostId(e.account) ? e.account : undefined };
}

function readMessage(m: MainMessage): MainMessage | null {
  if (m.kind === 'heard') return typeof m.op === 'string' ? { kind: 'heard', op: safeName(m.op), status: httpStatus(m.status) } : null;
  if (m.kind === 'folders') return { kind: 'folders', folders: readFolders(m.folders) };
  if (!isSource(m.source)) return null;
  const { source } = m;
  const folderId = 'folderId' in m && isFolderId(m.folderId) ? m.folderId : undefined;
  switch (m.kind) {
    case 'saved':
      return isPostId(m.tweetId) ? { kind: 'saved', source, tweetId: m.tweetId, tweet: m.tweet?.id === m.tweetId ? readTweet(m.tweet) : undefined, folderId } : null;
    case 'asked':
      return typeof m.op === 'string' ? { kind: 'asked', source, op: m.op, asked: name(m.asked), folderId, cancelled: m.cancelled === true || undefined } : null;
    case 'removed':
      return isPostId(m.tweetId) ? { kind: 'removed', source, tweetId: m.tweetId } : null;
    case 'failed':
      return typeof m.op === 'string' ? { kind: 'failed', source, op: m.op, asked: name(m.asked), folderId, status: httpStatus(m.status), retryAfterMs: m.retryAfterMs === undefined ? undefined : count(m.retryAfterMs), lost: m.lost === true || undefined, changed: m.changed === true || undefined, locked: m.locked === true || undefined, shape: shape(m.shape) } : null;
    case 'timeline': {
      if (typeof m.op !== 'string' || !Array.isArray(m.tweets)) return null;
      const tweets = readTimelineTweets(m.tweets);
      return {
        kind: 'timeline',
        source,
        op: m.op,
        asked: name(m.asked),
        embedded: m.embedded === true || undefined,
        tweets,
        entryCount: few(m.entryCount),
        folderId,
        // Left out means the top of the list, so one that can't be read must not look like that.
        cursor: m.cursor === undefined ? undefined : (text(m.cursor) ?? ''),
        bottom: text(m.bottom),
        top: text(m.top),
        last: m.last === true || undefined,
        empty: m.empty === true || undefined,
        gone: few(m.gone) || undefined,
        shape: shape(m.shape),
        // A post left out is one the sync could not read.
        unreadable: few(few(m.unreadable) + m.tweets.length - tweets.length),
      };
    }
    default:
      return null;
  }
}
