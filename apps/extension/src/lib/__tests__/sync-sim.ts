/**
 * The real background and the real x.com content script, wired together over a stand-in X page and
 * fake-indexeddb. Time is simulated, so a sync with minutes of waiting runs in well under a second.
 */
import { vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { SyncState } from '../storage';
import type { Source, TweetData } from '../types';

vi.mock('@/entrypoints/x-bridge.content/overlay', () => ({
  ot: (k: string) => k,
  categoryLabel: () => '',
  Overlay: class {
    pillVisible = false;
    showSync(v: { title: string; subtitle: string; hint?: string }) {
      card.last = v;
      if (v.hint) card.hints?.add(v.hint);
      card.open = true;
    }
    hideSync() {
      card.open = false;
    }
    showPill() {}
    hidePill() {}
    toast() {
      return { update() {}, dismiss() {} };
    }
  },
}));

interface Shown {
  last?: { title: string; subtitle: string; hint?: string };
  /** Every line the card has shown below its title. */
  hints?: Set<string>;
  /** It is on the page right now. */
  open?: boolean;
}
const card: Shown = {};
const shown = (): Shown => card;

/** A place in X's list, as in every real sample whose date is known: Unix milliseconds times 2^20. */
export const position = (ms: number) => String(BigInt(ms) << 20n);
/** Saved on X `i` hours before this (larger i = older). */
const NOW = Date.UTC(2026, 9, 20, 12);
export const savedAt = (i: number) => NOW - i * 3_600_000;
export const idOf = (i: number) => String(1_810_000_000_000_000_000n + BigInt(i + 100_000));

export function tweet(i: number, patch: Partial<TweetData> = {}): TweetData {
  return {
    id: idOf(i),
    url: `https://x.com/a/status/${i}`,
    text: 'hello there',
    lang: 'en',
    createdAt: NOW - 400 * 86_400_000,
    author: { id: '1', name: 'a', handle: `h${i % 50}`, avatar: '', verified: false },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: 1, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false,
    isNote: false,
    ...patch,
  };
}
export const item = (i: number) => ({ tweet: tweet(i), sortIndex: position(savedAt(i)) });
export const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k);

type Handler = (msg: unknown, sender: unknown, respond: (r: unknown) => void) => unknown;
const TAB = 7;
const OWN = 'chrome-extension://x';
const realTick = () => new Promise<void>((r) => setImmediate(r));

/** X as the user sees it: what is on the page, and how the next request goes. */
export class FakeX {
  bookmarks: number[] = [];
  source: Source = 'bookmark';
  retryLabel = 'Retry';
  /** Tells how page `n` of the timeline fails (once per call), if it does. */
  fail: (page: number, attempt: number) => { status: number; retryAfterMs?: number } | null = () => null;
  /** X's posts in a shape we can't read. */
  unreadable = false;
  /** Runs after each page X delivered. */
  onPage: (n: number) => void = () => {};
  path = '/i/bookmarks';
  requests = 0;
  /** Stop answering after this many pages, without an error. */
  silentAfter = Infinity;
  /** The hook in the page reports failures; false: like a build without it. */
  reportsFailures = true;
  /** How long X takes for page `n`. */
  delay: (page: number) => number = () => 200;
  /** Page `n` arrives a second time. */
  twice: (page: number) => boolean = () => false;
  /** Posts X leaves out of its pages (deleted, protected): such a page is not full, and more may follow. */
  hidden: (i: number) => boolean = () => false;
  /** Before page `n` comes one with nothing in it but cursors, and X goes on after it. */
  emptyBefore = -1;
  /** Which of X's two sites this is. */
  site: 'classic' | 'rebuilt' = 'classic';
  /** The page shows posts: the rebuilt site does so only to somebody who is logged in. */
  posts = false;
  /** The rebuilt site stops asking after a page that was not full, without a last empty one. */
  endsQuietly = false;
  /** Something lies over the page (a dialog of X). */
  covered = false;
  clicks = 0;
  /** The answer for page `n` comes after the one that follows it. */
  swapped: (page: number) => boolean = () => false;
  private held: Array<Record<string, unknown>> = [];
  /** Where twtdash has sent the tab, and where X then opens it. */
  went: string[] = [];
  opens: (path: string) => string = (path) => path;

  private cursor?: string;
  private offset = 0;
  private attempts = 0;
  private broken = false;
  private loading = false;
  height = 1000;

  constructor(public post: (msg: unknown, at?: number, account?: string) => void) {}

  /** `at`: when X was asked for it, if that was not just now. */
  send(msg: Record<string, unknown>, at?: number) {
    this.post(msg, at);
  }

  load() {
    if (this.loading || this.broken || this.covered || this.offset > this.bookmarks.length + 20 || this.offset / 20 >= this.silentAfter) return;
    this.loading = true;
    this.requests++;
    const n = this.offset / 20;
    const about = { source: this.source, op: this.source === 'like' ? 'Likes' : 'Bookmarks' };
    if (this.reportsFailures) this.send({ kind: 'asked', ...about });
    setTimeout(() => {
      this.loading = false;
      const f = this.fail(n, this.attempts++);
      if (f) {
        this.broken = true;
        if (this.reportsFailures) this.send({ kind: 'failed', ...about, ...f });
        return;
      }
      this.attempts = 0;
      const blank = n === this.emptyBefore;
      const ids = blank ? [] : this.bookmarks.slice(this.offset, this.offset + 20).filter((i) => !this.hidden(i));
      const cursor = this.cursor;
      this.cursor = blank ? `e${this.offset}` : `c${this.offset + 20}`;
      const page = { kind: 'timeline', ...about, tweets: this.unreadable ? [] : ids.map(item), unreadable: this.unreadable ? ids.length : 0, entryCount: ids.length + 2, cursor, bottom: this.cursor };
      if (this.swapped(n)) this.held.push(page);
      else {
        this.send(page);
        this.held.splice(0).forEach((p) => this.send(p));
      }
      if (this.twice(n)) this.send(page);
      if (blank) this.emptyBefore = -1;
      else {
        this.offset += 20;
        if (ids.length) this.height += 2000;
        else this.offset = Infinity;
        if (this.endsQuietly && ids.length < 20) this.offset = Infinity;
      }
      this.onPage(n);
    }, this.delay(n));
  }

  document() {
    const x = this;
    const button = { textContent: '', closest: () => null, hasAttribute: () => false, click: () => (x.clicks++, (x.broken = false), x.load()) };
    const dialog = { getBoundingClientRect: () => ({ width: 600, height: 400 }) };
    const scope = {
      querySelectorAll: (q: string) => {
        button.textContent = x.retryLabel;
        return q.startsWith('button') && x.broken ? [button] : [];
      },
    };
    return {
      readyState: 'complete',
      hidden: false,
      documentElement: {
        get scrollHeight() {
          return x.height;
        },
        hasAttribute: () => x.site === 'rebuilt',
        lang: 'en',
      },
      addEventListener() {},
      removeEventListener() {},
      // The rebuilt site says nowhere on the page who is logged in; X's cookie does, by number.
      cookie: 'twid=u%3D900',
      querySelector: (q: string) => (q.includes('primaryColumn') ? scope : q.includes('Profile_Link') && x.site !== 'rebuilt' ? { getAttribute: () => '/me' } : q === 'article' && x.posts ? {} : null),
      querySelectorAll: (q: string) => (q.includes('aria-modal') ? (x.covered ? [dialog] : []) : scope.querySelectorAll(q)),
    };
  }
}

/** Import the background and return a way to send it messages. `consent: false`: the user has not agreed to anything yet. */
export async function startBackground({ consent = true } = {}) {
  if (consent) await (await import('../consent')).consentItem.setValue(1);
  let handler: Handler | undefined;
  const events: Record<string, (...a: unknown[]) => Promise<void>> = {};
  let connected: ((port: unknown) => void) | undefined;
  Object.assign(fakeBrowser.runtime, { onConnect: { addListener: (f: typeof connected) => void (connected = f) }, connect: () => ({ onDisconnect: { addListener() {} }, disconnect() {} }) });
  const b = fakeBrowser as unknown as Record<string, Record<string, unknown>>;
  b.commands = undefined as never;
  b.omnibox = undefined as never;
  b.action = { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} };
  vi.spyOn(fakeBrowser.runtime.onMessage, 'addListener').mockImplementation(((f: Handler) => void (handler ??= f)) as never);
  vi.spyOn(fakeBrowser.runtime.onInstalled, 'addListener').mockImplementation(((f: never) => void (events.installed = f)) as never);
  vi.spyOn(fakeBrowser.tabs.onUpdated, 'addListener').mockImplementation(((f: never) => void (events.updated = f)) as never);
  vi.spyOn(fakeBrowser.tabs.onRemoved, 'addListener').mockImplementation(((f: never) => void (events.removed = f)) as never);
  Object.assign(b, { permissions: { contains: async () => true, onAdded: { addListener: (f: never) => void (events.allowed = f) } } });
  fakeBrowser.runtime.getManifest = (() => ({ version: '1.2.5' })) as never;
  fakeBrowser.runtime.getURL = ((p: string) => OWN + p) as never;
  const bg = (await import('@/entrypoints/background')).default as unknown as { main(): void };
  bg.main();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = (msg: Record<string, unknown>, tab = TAB, url = 'https://x.com/i/bookmarks'): Promise<any> =>
    // `false`: the message is not for the background (or not from there), and nobody answers.
    new Promise((resolve) => handler!(structuredClone(msg), { tab: { id: tab }, url }, (r) => resolve(structuredClone(r))) === false && resolve(undefined));
  /** The same from the dashboard. */
  const callOwn = (msg: Record<string, unknown>) => call(msg, 1, `${OWN}/dashboard.html`);
  /** The process of a syncing page ends without a word. */
  const crash = async (runId: string) => {
    let gone: () => unknown = () => undefined;
    connected!({ name: `sync-line/${runId}`, sender: { tab: { id: TAB } }, onDisconnect: { addListener: (f: () => unknown) => (gone = f) } });
    await gone();
  };
  return { call, callOwn, events, crash };
}

type Background = Awaited<ReturnType<typeof startBackground>>;

export interface SyncRunOptions {
  mode?: 'quick' | 'full';
  source?: Source;
  setup?: (x: FakeX) => void;
  /** Intercept a message to the background (throw to make it fail). */
  intercept?: (msg: Record<string, unknown>) => void;
  /** Stop looking after this much simulated time. */
  minutes?: number;
  /** Leave the page open for so long after the run has ended. */
  stayMinutes?: number;
  /**
   * What happens in the open page after the run has ended. `goTo`: X changes the address without loading a page.
   * Both wait for a few (simulated) seconds after it.
   */
  after?: (page: { goTo: (path: string) => Promise<void>; wait: () => Promise<void>; card: () => { subtitle?: string; open: boolean }; /** What the script in X's page was last told: may it read? */ told: () => boolean | undefined; /** An event of the window. */ fire: (type: string, e: object) => Promise<void>; invalidate: () => void }) => Promise<void>;
}

/** Press Sync, and let it run until it has ended (or `minutes` have passed). */
export async function runSync(bg: Background, bookmarks: number[], o: SyncRunOptions = {}) {
  const { syncStateItem } = await import('../storage');
  const w = globalThis as unknown as Record<string, unknown>;
  const listeners: Array<(e: unknown) => void> = [];
  const onWindow: Record<string, Array<(e?: unknown) => void>> = {};
  const onInvalid: Array<() => void> = [];
  let told: boolean | undefined;
  const session = new Map<string, string>();
  const x = new FakeX((msg, at, account) => listeners.forEach((f) => f({ source: w, data: { source: 'twtdash:main', msg: structuredClone(msg), at, account } })));
  let reload = false;
  x.bookmarks = bookmarks;
  if (o.source === 'like') {
    x.source = 'like';
    x.path = '/me/likes';
  }
  o.setup?.(x);
  card.last = undefined;
  const hints = (card.hints = new Set<string>());

  const tabs = fakeBrowser.tabs as unknown as Record<string, unknown>;
  tabs.update = async () => ({ id: TAB });
  tabs.reload = async () => undefined;
  tabs.get = async () => ({ id: TAB, url: 'https://x.com/i/bookmarks' });
  let content: Handler | undefined;
  tabs.sendMessage = async (_id: number, msg: unknown) => {
    if (!content) throw new Error('Receiving end does not exist.');
    return new Promise((r) => (content!(msg, {}, r), r(undefined)));
  };
  const started = await bg.call({ type: 'sync/start', source: o.source ?? 'bookmark', mode: o.mode ?? 'quick' });

  // The page: a fresh content script for each load.
  let busy = 0;
  Object.assign(w, {
    window: w,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    sessionStorage: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v) },
    location: Object.defineProperty({ assign: (path: string) => (x.went.push(path), (x.path = x.opens(path)), (reload = true)) }, 'pathname', { get: () => x.path }),
    scrollTo: () => x.load(),
    scrollBy: () => {},
    postMessage: (m: { consent?: boolean }) => void (told = m.consent),
    addEventListener: (t: string, f: (e: unknown) => void) => t === 'message' && listeners.push(f),
    removeEventListener: () => {},
    document: x.document(),
  });
  (fakeBrowser.runtime as unknown as Record<string, unknown>).id = 'ext';
  (fakeBrowser.runtime as unknown as Record<string, unknown>).sendMessage = async (msg: Record<string, unknown>) => {
    busy++;
    try {
      o.intercept?.(msg);
      return await bg.call(msg);
    } finally {
      busy--;
    }
  };
  vi.mocked(fakeBrowser.runtime.onMessage.addListener).mockImplementation(((f: Handler) => void (content = f)) as never);

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.now() });
  const from = Date.now();
  let state: SyncState;
  try {
    const open = async () => {
      reload = false;
      listeners.length = 0;
      vi.resetModules();
      const cs = (await import('@/entrypoints/x-bridge.content/index')).default as unknown as { main(ctx: unknown): void };
      cs.main({ onInvalidated: (f: () => void) => onInvalid.push(f), addEventListener: (_: unknown, type: string, f: () => void) => void (onWindow[type] ??= []).push(f) });
    };
    await open();
    const until = from + (o.minutes ?? 60) * 60_000;
    do {
      await vi.advanceTimersByTimeAsync(100);
      // Storage works in real time: let it finish before simulated time goes on.
      do await realTick();
      while (busy);
      if (reload) await open();
      state = await syncStateItem.getValue();
    } while (['starting', 'running', 'paused'].includes(state.status) && Date.now() < until);
    // The card is updated right after the background was told.
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(1), await realTick();
    const wait = async () => {
      for (let i = 0; i < 40; i++) {
        await vi.advanceTimersByTimeAsync(100);
        do await realTick();
        while (busy);
      }
    };
    await o.after?.({
      wait,
      goTo: async (path) => {
        x.path = path;
        onWindow['wxt:locationchange']?.forEach((f) => f());
        await wait();
      },
      card: () => ({ subtitle: shown().last?.subtitle, open: !!shown().open }),
      told: () => told,
      fire: async (type, e) => {
        onWindow[type]?.forEach((f) => f(e));
        await wait();
      },
      invalidate: () => onInvalid.forEach((f) => f()),
    });
    if (o.stayMinutes) await vi.advanceTimersByTimeAsync(o.stayMinutes * 60_000);
  } finally {
    vi.useRealTimers();
  }
  return { state, started, x, card: { title: shown().last?.title, subtitle: shown().last?.subtitle, hint: shown().last?.hint }, hints, seconds: Math.round(((state.finishedAt ?? 0) - from) / 1000) };
}
