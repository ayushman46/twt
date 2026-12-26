/**
 * Runs in X's page context (MAIN world) at document_start and observes the
 * responses of X's own GraphQL requests. Nothing is modified or re-sent: we
 * read the data X already loaded for the user and hand it to the extension.
 */
import { defineContentScript } from 'wxt/utils/define-content-script';
import { MAIN_SOURCE, type MainEnvelope, type MainMessage } from '@/lib/bridge-protocol';
import { collectTweets, hasTimeline, parseBookmarkFolders, parseTimeline } from '@/lib/parse';
import type { Source, TweetData } from '@/lib/types';

export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  noScriptStartedPostMessage: true,
  main() {
    install();
  },
});

const GQL_RE = /\/i\/api\/graphql\/[^/?#]+\/([A-Za-z0-9_]+)/;
const TIMELINES: Record<string, Source> = { Bookmarks: 'bookmark', BookmarkFolderTimeline: 'bookmark', Likes: 'like' };
const MUTATION_RE = /^(Create|Delete|Favorite|Unfavorite|bookmark|Remove|Update|Pin|Unpin|Mute|Unmute|Block|Follow|Unfollow)/;
const CACHE_LIMIT = 2000;

const cache = new Map<string, TweetData>();

function remember(t: TweetData) {
  if (cache.has(t.id)) cache.delete(t.id);
  cache.set(t.id, t);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/** One of X's own requests, with the time and the account it was sent with. */
interface XRequest {
  op: string;
  url: string;
  body: unknown;
  at: number;
  account?: string;
}

const xRequest = (op: string, url: string, body?: unknown): XRequest => ({ op, url, body, at: Date.now(), account: viewerId() ?? undefined });

function post({ at, account }: XRequest, msg: MainMessage) {
  const envelope: MainEnvelope = { source: MAIN_SOURCE, msg, at, account };
  window.postMessage(envelope, location.origin);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function variablesOf(url: string, body: unknown): Record<string, any> {
  try {
    if (typeof body === 'string' && body.startsWith('{')) {
      const j = JSON.parse(body);
      if (j?.variables) return typeof j.variables === 'string' ? JSON.parse(j.variables) : j.variables;
    }
  } catch {
    /* ignore */
  }
  try {
    const v = new URL(url, location.origin).searchParams.get('variables');
    if (v) return JSON.parse(v);
  } catch {
    /* ignore */
  }
  return {};
}

function viewerId(): string | null {
  // Read while X sends its own request: must not throw, whatever the cookie holds.
  return document.cookie.match(/(?:^|;\s*)twid=(?:"|%22)?u(?:=|%3D)(\d+)/i)?.[1] ?? null;
}

/** Someone else's likes are not the user's library. */
function isOthersLikes(op: string, vars: Record<string, unknown>): boolean {
  if (op !== 'Likes') return false;
  const me = viewerId();
  return !!me && !!vars.userId && String(vars.userId) !== me;
}

const folderOf = (op: string, vars: Record<string, unknown>) => (op === 'BookmarkFolderTimeline' ? String(vars.bookmark_collection_id ?? '') : undefined);

/** How long X asks to wait, by its own clock. */
function retryAfterMs(header: (name: string) => string | null): number | undefined {
  const reset = Number(header('x-rate-limit-reset')) * 1000;
  if (!reset) return undefined;
  return Math.max(0, reset - (Date.parse(header('date') ?? '') || Date.now()));
}

/**
 * A timeline page didn't load. The page only shows a button for it, in the user's language, so a
 * running sync is told here: it must wait and retry, not take the silence for the end of the list.
 */
function onFailure(req: XRequest, status: number, extra: { retryAfterMs?: number; lost?: boolean } = {}) {
  const { op } = req;
  const source = TIMELINES[op];
  if (!source) return;
  const vars = variablesOf(req.url, req.body);
  if (isOthersLikes(op, vars)) return;
  post(req, { kind: 'failed', source, op, folderId: folderOf(op, vars), status, ...extra });
}

/** What the user did to one post. */
const ACTIONS = new Set(['CreateBookmark', 'DeleteBookmark', 'bookmarkTweetToFolder', 'FavoriteTweet', 'UnfavoriteTweet']);

/** X can refuse an action with status 200: an error, and `data` with nothing in it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const accepted = (json: any) => !json.errors?.length && Object.values(json.data ?? {}).some((v) => v !== null && v !== undefined);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function onResponse(req: XRequest, data: any, status: number) {
  if (!data || typeof data !== 'object' || (data.errors && !data.data)) return onFailure(req, status);
  const { op } = req;
  if (ACTIONS.has(op) && !accepted(data)) return;
  const vars = variablesOf(req.url, req.body);
  const tweetId = vars.tweet_id ? String(vars.tweet_id) : '';

  switch (op) {
    case 'CreateBookmark':
      if (tweetId) post(req, { kind: 'saved', source: 'bookmark', tweetId, tweet: cache.get(tweetId) });
      return;
    case 'bookmarkTweetToFolder':
      if (tweetId) post(req, { kind: 'saved', source: 'bookmark', tweetId, tweet: cache.get(tweetId), folderId: String(vars.bookmark_collection_id ?? '') });
      return;
    case 'DeleteBookmark':
      if (tweetId) post(req, { kind: 'removed', source: 'bookmark', tweetId });
      return;
    case 'FavoriteTweet':
      if (tweetId) post(req, { kind: 'saved', source: 'like', tweetId, tweet: cache.get(tweetId) });
      return;
    case 'UnfavoriteTweet':
      if (tweetId) post(req, { kind: 'removed', source: 'like', tweetId });
      return;
    case 'BookmarkFoldersSlice': {
      const folders = parseBookmarkFolders(data);
      if (folders.length) post(req, { kind: 'folders', folders });
      return;
    }
  }

  const source = TIMELINES[op];
  if (source) {
    // Errors next to posts are X's business; errors instead of a timeline mean the page did not load.
    if (data.errors?.length && !hasTimeline(data)) return onFailure(req, status);
    const parsed = parseTimeline(data);
    for (const t of parsed.tweets) remember(t.tweet);
    if (isOthersLikes(op, vars)) return;
    post(req, {
      kind: 'timeline',
      source,
      op,
      tweets: parsed.tweets,
      entryCount: parsed.entryCount,
      folderId: folderOf(op, vars),
      cursor: vars.cursor ? String(vars.cursor) : Object.keys(vars).length ? undefined : '',
      bottom: parsed.cursorBottom,
      unreadable: parsed.unreadable,
    });
    return;
  }

  // Any other read: remember posts so real-time bookmark captures have full data.
  if (!MUTATION_RE.test(op)) for (const t of collectTweets(data)) remember(t);
}

function safely(fn: () => void, onError?: () => void) {
  try {
    fn();
  } catch (err) {
    console.debug('[twtdash] could not read response', err);
    onError?.();
  }
}

function install() {
  const w = window as Window & { __twtdashInstalled?: boolean };
  if (w.__twtdashInstalled) return;
  w.__twtdashInstalled = true;

  // XMLHttpRequest (X's primary transport)
  const XHR = XMLHttpRequest.prototype;
  const origOpen = XHR.open;
  const origSend = XHR.send;
  type TaggedXHR = XMLHttpRequest & { __smUrl?: string };

  XHR.open = function (this: TaggedXHR, ...args: unknown[]) {
    this.__smUrl = String(args[1] ?? '');
    return (origOpen as (...a: unknown[]) => void).apply(this, args);
  } as typeof XHR.open;

  XHR.send = function (this: TaggedXHR, body?: Document | XMLHttpRequestBodyInit | null) {
    const url = this.__smUrl ?? '';
    const m = url.match(GQL_RE);
    if (m) {
      const req = xRequest(m[1]!, url, body);
      this.addEventListener('load', () => {
        if (this.status < 200 || this.status >= 300) {
          safely(() => onFailure(req, this.status, { retryAfterMs: retryAfterMs((n) => this.getResponseHeader(n)) }));
          return;
        }
        safely(
          () => {
            let data: unknown = null;
            if (this.responseType === 'json') data = this.response;
            else if (this.responseType === '' || this.responseType === 'text') data = JSON.parse(this.responseText);
            onResponse(req, data, this.status);
          },
          () => onFailure(req, this.status, { lost: true }),
        );
      });
      // No answer at all. (Not `abort`: X cancels requests itself when the user moves on.)
      for (const type of ['error', 'timeout']) this.addEventListener(type, () => safely(() => onFailure(req, 0)));
    }
    return origSend.call(this, body);
  };

  // fetch
  const origFetch = window.fetch;
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const m = url.match(GQL_RE);
    const req = m ? xRequest(m[1]!, url) : null;
    let bodyPromise: Promise<unknown> | null = null;
    if (req) {
      if (typeof init?.body === 'string') bodyPromise = Promise.resolve(init.body);
      else if (input instanceof Request && !init?.body) bodyPromise = input.clone().text().catch(() => '');
      else bodyPromise = Promise.resolve('');
      void bodyPromise.then((body) => (req.body = body));
    }
    let res: Response;
    try {
      res = await origFetch.call(this, input, init);
    } catch (err) {
      if (req && (err as Error | null)?.name !== 'AbortError') void bodyPromise?.then(() => safely(() => onFailure(req, 0)));
      throw err;
    }
    if (req && !res.ok) {
      void bodyPromise?.then(() => safely(() => onFailure(req, res.status, { retryAfterMs: retryAfterMs((n) => res.headers.get(n)) })));
    }
    if (req && res.ok) {
      res
        .clone()
        .json()
        .then(async (data) => {
          await bodyPromise;
          safely(
            () => onResponse(req, data, res.status),
            () => onFailure(req, res.status, { lost: true }),
          );
        })
        .catch((err: unknown) => {
          // The answer broke off or wasn't JSON. X reads the same bytes, so it can't show the page either.
          if ((err as Error | null)?.name !== 'AbortError') void bodyPromise?.then(() => safely(() => onFailure(req, res.status)));
        });
    }
    return res;
  };
}
