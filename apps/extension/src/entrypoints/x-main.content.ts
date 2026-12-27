/**
 * Runs in X's page context (MAIN world) at document_start and observes the
 * responses of X's own GraphQL requests. Nothing is modified or re-sent: we
 * read the data X already loaded for the user and hand it to the extension.
 * Without the user's consent to that (lib/consent) no answer of X is read. Whether there is consent is known only a moment after
 * the page has started. Until then the requests X makes are noted (address, body, time, and the account number in X's `twid`
 * cookie) and their answers held unread: at most UNDECIDED_LIMIT of them, for at most DECIDE_MS. If the answer is no, or
 * nobody gives one, all of that is let go.
 * The rebuilt site brings the first posts of a list with the page itself, in scripts that remove themselves. Those are noted
 * the same way: until there is consent only the script elements are kept, and their text is not read. It is never run.
 */
import { defineContentScript } from 'wxt/utils/define-content-script';
import { HELLO, MAIN_SOURCE, readConsentEnvelope, type MainEnvelope, type MainMessage } from '@/lib/bridge-protocol';
import { collectTweets, hasTimeline, parseBookmarkFolders, parseTimeline } from '@/lib/parse';
import type { Source, TweetData } from '@/lib/types';
import { folderOfRoute } from '@/lib/x-route';
import { embeddedAnswers, isEmptyList, listOfOp, otherRequest, readAnswer, saysEnd, shapeOf, timelineKind, xOperation, type ListKind } from '@/lib/x-shape';

export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  noScriptStartedPostMessage: true,
  main() {
    install();
  },
});

/** One name for each list, whatever X calls the request for it this month: the rest of twtdash knows only these. */
const LISTS: Record<ListKind, { source: Source; op: string }> = {
  bookmark: { source: 'bookmark', op: 'Bookmarks' },
  folder: { source: 'bookmark', op: 'BookmarkFolderTimeline' },
  like: { source: 'like', op: 'Likes' },
};
/** Names X used on this page for requests that brought a list. When one fails, there is no answer to tell by. */
const learned = new Map<string, ListKind>();
const FOLDER_LISTS = /^bookmarkFolders/i;
const MUTATION_RE = /^(Create|Delete|Favorite|Unfavorite|Remove|Update|Pin|Unpin|Mute|Unmute|Block|Follow(?!ing|er)|Unfollow)|^[bB]ookmark(Add|Delete|TweetTo)|Mutation$/;
const CACHE_LIMIT = 2000;

const cache = new Map<string, TweetData>();

/** Whether the user has agreed; unknown until our other script on the page has said so. */
let allowed: boolean | undefined;
/** Answers of X that came in before that is known. Held unread: they are read, or let go, once it is. */
let undecided: Array<{ read: () => void; drop: () => void }> = [];
const UNDECIDED_LIMIT = 200;
/** No word by then: nobody is there to hand anything to. */
const DECIDE_MS = 10_000;
/** Reads, or lets go of, the scripts of the page noted so far (see watchScripts). */
let readScripts = () => {};

function decide(yes: boolean) {
  allowed = yes;
  const held = undecided;
  undecided = [];
  // First what came with the page: it is the top of the list.
  readScripts();
  for (const h of held) (yes ? h.read : h.drop)();
  if (!yes) cache.clear();
}

function ifAllowed(read: () => void, drop: () => void = () => {}) {
  if (allowed) return read();
  if (allowed === false) return drop();
  undecided.push({ read, drop });
  if (undecided.length > UNDECIDED_LIMIT) undecided.shift()!.drop();
}

function askConsent() {
  window.addEventListener('message', (e) => {
    const yes = e.source === window ? readConsentEnvelope(e.data) : undefined;
    if (yes !== undefined) decide(yes);
  });
  window.postMessage(HELLO, location.origin);
  setTimeout(() => {
    if (allowed === undefined) decide(false);
  }, DECIDE_MS);
}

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
  /** Part of the page, not asked for. */
  embedded?: boolean;
}

const xRequest = (op: string, url: string, body?: unknown): XRequest => ({ op, url, body, at: Date.now(), account: viewerId() ?? undefined });

function post({ at, account }: XRequest, msg: MainMessage) {
  const envelope: MainEnvelope = { source: MAIN_SOURCE, msg, at, account: account ?? pageViewer() };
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

/** The same from the rebuilt site's own data, where the cookie may be missing. Only looked at to send something on, so with consent. */
function pageViewer(): string | undefined {
  try {
    const id = String((window as unknown as { __INITIAL_DATA__?: { viewerId?: unknown } }).__INITIAL_DATA__?.viewerId ?? '');
    return /^\d{1,20}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Someone else's likes are not the user's library. */
function isOthersLikes(list: ListKind, vars: Record<string, unknown>): boolean {
  if (list !== 'like') return false;
  const me = viewerId() ?? pageViewer();
  const whose = vars.userId ?? vars.user_id ?? vars.rest_id;
  return !!me && !!whose && String(whose) !== me;
}

const folderOf = (list: ListKind, vars: Record<string, unknown>) =>
  list === 'folder' ? String(vars.bookmark_collection_id ?? vars.bookmarkCollectionId ?? vars.collection_id ?? folderOfRoute(location.pathname) ?? '') : undefined;

const told = new Set<string>();
/** What else X asks for on this page, by name: a report needs it when X has renamed something. */
function hear(req: XRequest, status: number) {
  const { op } = req;
  const key = `${op} ${status}`;
  if (told.size >= 60 || told.has(key)) return;
  told.add(key);
  post(req, { kind: 'heard', op, status });
}

/** A list X may have moved to another kind of address. Its answer is not looked at: there is only the name, for a report. */
function noteOther(op: string | undefined, url: string) {
  const name = !op && allowed !== false ? otherRequest(url, location.origin) : undefined;
  if (name) ifAllowed(() => hear(xRequest(name, url), 0));
}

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
function onFailure(req: XRequest, status: number, extra: { retryAfterMs?: number; lost?: boolean; changed?: boolean; shape?: string[]; list?: ListKind; answer?: string } = {}) {
  const { list = learned.get(req.op) ?? listOfOp(req.op), answer, ...rest } = extra;
  // Whatever was asked for: X has stopped the whole account.
  if (answer && isLocked(answer)) post(req, { kind: 'failed', ...LISTS[list ?? 'bookmark'], status, locked: true });
  if (!list) return hear(req, status);
  const vars = variablesOf(req.url, req.body);
  if (isOthersLikes(list, vars)) return;
  post(req, { kind: 'failed', ...LISTS[list], asked: req.op, folderId: folderOf(list, vars), status, ...rest });
}

/** "To protect our users ... this account is temporarily locked." X gives this error a number, whatever the language. */
function isLocked(answer: string): boolean {
  if (answer.length > 100_000 || !answer.includes('326')) return false;
  try {
    return !!JSON.parse(answer).errors?.some((e: { code?: unknown } | null) => e?.code === 326);
  } catch {
    return false;
  }
}

/** X can limit us with status 200 as well, and an error in place of the list. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const statusOf = (data: any, status: number): number => (Array.isArray(data?.errors) && data.errors.some((e: { code?: unknown } | null) => e?.code === 88) ? 429 : status);

/** Cursors that X's answers have named. */
const cursors = new Set<string>();
/** The cursor of a request: under its usual name, or whichever value an answer has given as one, if X renames it. */
function cursorOf(vars: Record<string, unknown>): string | undefined {
  const v = vars.cursor ?? Object.values(vars).find((x) => typeof x === 'string' && cursors.has(x));
  return v ? String(v) : undefined;
}

/** X has asked for a page of a list, or no longer wants it: until the answer is here, silence says nothing. */
function onAsked(req: XRequest, cancelled?: boolean) {
  const list = learned.get(req.op) ?? listOfOp(req.op);
  if (!list) return;
  const vars = variablesOf(req.url, req.body);
  if (!isOthersLikes(list, vars)) post(req, { kind: 'asked', ...LISTS[list], asked: req.op, folderId: folderOf(list, vars), cancelled });
}

/** What the user did to one post. */
const ACTIONS: Record<string, { kind: 'saved' | 'removed'; source: Source }> = {
  CreateBookmark: { kind: 'saved', source: 'bookmark' },
  BookmarkAdd: { kind: 'saved', source: 'bookmark' },
  bookmarkTweetToFolder: { kind: 'saved', source: 'bookmark' },
  DeleteBookmark: { kind: 'removed', source: 'bookmark' },
  BookmarkDelete: { kind: 'removed', source: 'bookmark' },
  FavoriteTweet: { kind: 'saved', source: 'like' },
  UnfavoriteTweet: { kind: 'removed', source: 'like' },
  likeButtonControlUnfavoriteMutation: { kind: 'removed', source: 'like' },
};

/** X can refuse an action with status 200: an error, and `data` with nothing in it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const accepted = (json: any) => !json.errors?.length && Object.values(json.data ?? {}).some((v) => v !== null && v !== undefined);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function onResponse(req: XRequest, data: any, status: number) {
  if (!data || typeof data !== 'object' || (data.errors && !data.data)) return onFailure(req, statusOf(data, status), { answer: data?.errors ? JSON.stringify(data) : undefined });
  const { op } = req;
  const action = Object.hasOwn(ACTIONS, op) ? ACTIONS[op] : undefined;
  if (action) {
    if (!accepted(data)) return;
    const vars = variablesOf(req.url, req.body);
    const tweetId = String(vars.tweet_id ?? vars.tweetId ?? vars.input?.tweet_id ?? '');
    if (!tweetId) return;
    if (action.kind === 'removed') return post(req, { ...action, kind: 'removed', tweetId });
    const folder = vars.bookmark_collection_id;
    return post(req, { ...action, kind: 'saved', tweetId, tweet: cache.get(tweetId), ...(folder ? { folderId: String(folder) } : {}) });
  }

  if (FOLDER_LISTS.test(op) || req.embedded) {
    const folders = parseBookmarkFolders(data);
    if (folders.length) post(req, { kind: 'folders', folders });
    if (!req.embedded) return;
  }

  const list = timelineKind(data, op);
  if (list) {
    learned.set(op, list);
    // Errors next to posts are X's business; errors instead of a timeline mean the page did not load.
    if (data.errors?.length && !hasTimeline(data)) return onFailure(req, statusOf(data, status), { list });
    const parsed = parseTimeline(data);
    for (const t of parsed.tweets) remember(t.tweet);
    const vars = req.embedded ? {} : variablesOf(req.url, req.body);
    const cursor = cursorOf(vars);
    if (parsed.cursorBottom && cursors.size < 5000) cursors.add(parsed.cursorBottom);
    if (isOthersLikes(list, vars)) return;
    const empty = isEmptyList(data);
    // The list's own name is there and what was in it is not: not an empty list.
    if (!parsed.entryCount && !empty) return onFailure(req, status, { list, changed: true, shape: shapeOf(data) });
    post(req, {
      kind: 'timeline',
      ...LISTS[list],
      asked: op,
      embedded: req.embedded,
      tweets: parsed.tweets,
      entryCount: parsed.entryCount,
      folderId: folderOf(list, vars),
      cursor: cursor ? cursor : req.embedded || Object.keys(vars).length ? undefined : '',
      bottom: parsed.cursorBottom,
      top: parsed.cursorTop,
      last: saysEnd(data) || undefined,
      empty: empty || undefined,
      unreadable: parsed.unreadable,
      gone: parsed.gone || undefined,
      ...(parsed.unreadable ? { shape: shapeOf(data) } : {}),
    });
    return;
  }
  // By its name this was one of the lists, and nothing in it looks like one.
  if (listOfOp(op)) return onFailure(req, statusOf(data, status), data.errors?.length ? {} : { changed: true, shape: shapeOf(data) });
  hear(req, status);

  // Any other read: remember posts so real-time bookmark captures have full data.
  if (!MUTATION_RE.test(op)) for (const t of collectTweets(data)) remember(t);
}

/** Scripts of the page that may hold posts. Kept as elements, unread, until it is known whether they may be read. */
let scripts: Array<{ script: HTMLScriptElement; at: number; account?: string }> = [];
const SCRIPTS_LIMIT = 1000;
/** X's own page has about a tenth of this. */
const SCRIPT_TEXT_LIMIT = 8_000_000;
/** After the page has loaded, X asks for everything else. */
const WATCH_MS = 10_000;

/**
 * Watch X write the first posts into its page. Its scripts take themselves out again as soon as they have run, and what they
 * set up is thrown away once the page is ready: only somebody who looks from the start sees them. Nothing is changed.
 */
function watchScripts() {
  let left = SCRIPT_TEXT_LIMIT;
  const seen = new Set<string>();

  const read = ({ script, at, account }: (typeof scripts)[number]) => {
    const text = script.textContent ?? '';
    if (left <= 0 || !text) return;
    left -= text.length;
    for (const answer of embeddedAnswers(text)) {
      // The page can hold the same answer in two places.
      if (seen.has(answer.text)) continue;
      seen.add(answer.text);
      const req: XRequest = { op: 'embedded', url: location.href, body: undefined, at, account, embedded: true };
      if (answer.json) safely(() => onResponse(req, answer.json, 200), () => undefined);
      else if (answer.list) onFailure(req, 200, { list: answer.list, lost: true });
    }
  };
  /** The parser can put an element there before all of its text has arrived. It is complete once it has run or something follows it. */
  const complete = (s: HTMLScriptElement) => document.readyState !== 'loading' || !s.isConnected || !!s.nextSibling || !!s.parentNode?.nextSibling;
  const flush = () => {
    if (allowed === undefined) return;
    if (!allowed) return stop();
    const ready = scripts.filter((x) => complete(x.script));
    scripts = scripts.filter((x) => !ready.includes(x));
    ready.forEach(read);
  };
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        const found = node.nodeName === 'SCRIPT' ? [node as HTMLScriptElement] : node.nodeType === 1 && node.firstChild ? [...(node as Element).querySelectorAll('script')] : [];
        for (const script of found) {
          if (!script.src && scripts.length < SCRIPTS_LIMIT && !scripts.some((x) => x.script === script)) scripts.push({ script, at: Date.now(), account: viewerId() ?? undefined });
        }
      }
    }
    flush();
  });
  const stop = () => {
    observer.disconnect();
    scripts = [];
  };
  readScripts = flush;
  observer.observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', flush, { once: true });
  window.addEventListener('load', () => setTimeout(() => (flush(), stop()), WATCH_MS), { once: true });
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
  askConsent();
  safely(watchScripts);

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
    const op = xOperation(url, location.origin);
    // Asked for while the answer is no: it stays unread, also when that changes meanwhile.
    if (op && allowed !== false) {
      const req = xRequest(op, url, body);
      ifAllowed(() => safely(() => onAsked(req)));
      const onLoad = () => {
        if (this.status < 200 || this.status >= 300) {
          safely(() => {
            const answer = this.responseType === '' || this.responseType === 'text' ? this.responseText : this.responseType === 'json' ? JSON.stringify(this.response) : '';
            onFailure(req, this.status, { retryAfterMs: retryAfterMs((n) => this.getResponseHeader(n)), answer });
          });
          return;
        }
        safely(
          () => {
            let data: unknown = null;
            if (this.responseType === 'json') data = this.response;
            else if (this.responseType === '' || this.responseType === 'text') data = readAnswer(this.responseText);
            onResponse(req, data, this.status);
          },
          () => onFailure(req, this.status, { lost: true }),
        );
      };
      // One object can be used for several requests: what is said about this one ends with it.
      const over = new AbortController();
      const once = { signal: over.signal };
      this.addEventListener('loadend', () => over.abort(), once);
      this.addEventListener('load', () => ifAllowed(onLoad), once);
      // X cancels requests itself when the user moves on.
      this.addEventListener('abort', () => ifAllowed(() => safely(() => onAsked(req, true))), once);
      // No answer at all.
      for (const type of ['error', 'timeout']) this.addEventListener(type, () => ifAllowed(() => safely(() => onFailure(req, 0))), once);
    } else noteOther(op, url);
    return origSend.call(this, body);
  };

  // fetch
  const origFetch = window.fetch;
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const op = xOperation(url, location.origin);
    const req = op && allowed !== false ? xRequest(op, url) : null;
    let bodyPromise: Promise<unknown> | null = null;
    if (req) {
      if (typeof init?.body === 'string') bodyPromise = Promise.resolve(init.body);
      else if (input instanceof Request && !init?.body) bodyPromise = input.clone().text().catch(() => '');
      else bodyPromise = Promise.resolve('');
      void bodyPromise.then((body) => {
        req.body = body;
        ifAllowed(() => safely(() => onAsked(req)));
      });
    } else noteOther(op, url);
    let res: Response;
    try {
      res = await origFetch.call(this, input, init);
    } catch (err) {
      if (req) void bodyPromise?.then(() => ifAllowed(() => safely(() => ((err as Error | null)?.name === 'AbortError' ? onAsked(req, true) : onFailure(req, 0)))));
      throw err;
    }
    if (req && !res.ok) {
      const copy = res.clone();
      const refused = async () => {
        const answer = await copy.text().catch(() => '');
        await bodyPromise;
        if (allowed) safely(() => onFailure(req, res.status, { retryAfterMs: retryAfterMs((n) => res.headers.get(n)), answer }));
      };
      ifAllowed(
        () => void refused(),
        () => void copy.body?.cancel().catch(() => undefined),
      );
    }
    if (req && res.ok) {
      const copy = res.clone();
      ifAllowed(
        () =>
          void copy
            .text()
            .then(async (text) => {
              const data = readAnswer(text);
              await bodyPromise;
              // The answer became no while it was coming in.
              if (!allowed) return;
              safely(
                () => onResponse(req, data, res.status),
                () => onFailure(req, res.status, { lost: true }),
              );
            })
            .catch((err: unknown) => {
              // The answer broke off or wasn't JSON. X reads the same bytes, so it can't show the page either.
              void bodyPromise?.then(() => safely(() => ((err as Error | null)?.name === 'AbortError' ? onAsked(req, true) : onFailure(req, res.status))));
            }),
        () => void copy.body?.cancel().catch(() => undefined),
      );
    }
    return res;
  };
}
