import type { TimelineTweet, XFolder } from './parse';
import type { Source, TweetData } from './types';

/** Tag on window.postMessage payloads from the main-world interceptor. */
export const MAIN_SOURCE = 'twtdash:main';

export type MainMessage =
  | {
      kind: 'timeline';
      source: Source;
      op: string;
      tweets: TimelineTweet[];
      entryCount: number;
      folderId?: string;
      /** Cursor of this request (none for the top, '' if unknown) and of the next page. */
      cursor?: string;
      bottom?: string;
      unreadable?: number;
    }
  | {
      /** X answered a timeline request with an error, or not at all. */
      kind: 'failed';
      source: Source;
      op: string;
      folderId?: string;
      /** HTTP status; 0 when there was no answer. */
      status: number;
      /** How long X asks to wait (rate limits). */
      retryAfterMs?: number;
      /** X showed the page but we couldn't read it: it won't be asked for again. */
      lost?: boolean;
    }
  | { kind: 'saved'; source: Source; tweetId: string; tweet?: TweetData; folderId?: string }
  | { kind: 'removed'; source: Source; tweetId: string }
  | { kind: 'folders'; folders: XFolder[] };

export interface MainEnvelope {
  source: typeof MAIN_SOURCE;
  msg: MainMessage;
}

export function isMainEnvelope(data: unknown): data is MainEnvelope {
  return !!data && typeof data === 'object' && (data as MainEnvelope).source === MAIN_SOURCE && !!(data as MainEnvelope).msg;
}
