/**
 * Isolated-world bridge on x.com: forwards captured data to the background,
 * runs auto-scroll syncs, and shows the on-page twtdash UI.
 */
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { readMainEnvelope, type CaptureStamp, type MainMessage } from '@/lib/bridge-protocol';
import { LIBRARY_NEW_HASH, send, type SyncPong, type SyncTask } from '@/lib/messages';
import { getSettings, LOGIN_WAIT_MS } from '@/lib/storage';
import { belongsToRun, frontierOf, mostlyUnreadable, reachedEnd, reachedFrontier, type SyncPage } from '@/lib/sync-frontier';
import type { Source, SyncReason } from '@/lib/types';
import { findRetryButton, findViewerHandle, isLoggedOut, scrapeTweet } from './scrape';
import { categoryLabel, ot, Overlay, type ToastHandle } from './overlay';
import { progressCard, resultCard } from './views';

export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*'],
  runAt: 'document_start',
  noScriptStartedPostMessage: true,
  main(ctx) {
    void start(ctx);
  },
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A timeline page X loaded in this tab. */
interface LoadedPage extends SyncPage {
  source: Source;
  op: string;
  folderId?: string;
  /** Posts left out because the user had removed them from twtdash. */
  skipped?: number;
}
type Failure = Extract<MainMessage, { kind: 'failed' }>;

/** Everything X loaded, from page load on, so pages that arrive before the run is claimed aren't missed. */
const pages: LoadedPage[] = [];
/** Timeline requests that failed and haven't been followed by a page of the same timeline. */
let failures: Failure[] = [];
let lastPageAt = 0;
/** The background has said whether this page is to run a sync. */
let claimed = false;

/** Timeline batches sent to the background and not answered yet. */
const pending = new Set<Promise<unknown>>();

/**
 * Wait (at most `ms`) until every batch sent so far is stored and counted, so
 * stop decisions and the final count never run ahead of a slow machine.
 */
async function settle(ms: number) {
  const until = Date.now() + ms;
  while (pending.size && Date.now() < until) await Promise.race([Promise.allSettled([...pending]), sleep(until - Date.now())]);
}

let overlay: Overlay | null = null;
const getOverlay = () => (overlay ??= new Overlay());
let runner: SyncRunner | null = null;

function contextAlive(): boolean {
  return Boolean(browser.runtime?.id);
}

/** Waits between attempts to hand something to the background (it may be restarting, or storage busy). */
const RETRY_MS = [500, 1500, 4000];

/** X won't load a page again just because storing it failed, so the data here is worth a few attempts. */
async function insist<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= RETRY_MS.length || !contextAlive()) throw err;
      await sleep(RETRY_MS[i]!);
    }
  }
}

const sameTimeline = (a: { source: Source; op: string; folderId?: string }, b: typeof a) => a.source === b.source && a.op === b.op && a.folderId === b.folderId;

/** Store a timeline page, and keep count of what it brought (or that it couldn't be stored). */
async function storePage(msg: Extract<MainMessage, { kind: 'timeline' }>, stamp: CaptureStamp) {
  const { source, op, folderId, tweets, entryCount, cursor, bottom, unreadable = 0 } = msg;
  const page: LoadedPage = { source, op, folderId, cursor, bottom, entryCount, unreadable, posts: tweets.map((t) => ({ id: t.tweet.id, sortIndex: t.sortIndex })) };
  pages.push(page);
  lastPageAt = Date.now();
  failures = failures.filter((f) => !sameTimeline(f, msg));
  try {
    const res = await insist(() => send('capture/timeline', { source, op, tweets, entryCount, folderId, ...stamp }));
    page.added = res.addedIds ?? [];
    page.skipped = res.skipped;
  } catch (err) {
    page.failed = true;
    throw err;
  }
  runner?.render();
  if (overlay?.pillVisible) void refreshPill();
}

async function forward(msg: MainMessage, stamp: CaptureStamp) {
  if (!contextAlive()) return;
  try {
    switch (msg.kind) {
      case 'timeline': {
        const stored = storePage(msg, stamp);
        pending.add(stored);
        try {
          await stored;
        } finally {
          pending.delete(stored);
        }
        return;
      }
      case 'failed':
        // Shown to the user but not to us, and not asked for again: a hole, not something to retry.
        if (msg.lost) pages.push({ source: msg.source, op: msg.op, folderId: msg.folderId, entryCount: 0, unreadable: 0, cursor: '', posts: [], failed: true });
        else failures = [...failures.filter((f) => !sameTimeline(f, msg)), msg];
        return;
      case 'saved':
        return await onSaved(msg, stamp);
      case 'removed':
        return await onRemoved(msg.source, msg.tweetId, stamp);
      case 'folders':
        await send('capture/folders', { folders: msg.folders, ...stamp });
        return;
    }
  } catch (err) {
    console.debug('[twtdash] capture failed', err);
  }
}

/** Bookmarked (or liked) on X: confirm right away, then say where it was sorted, with Undo. */
async function onSaved({ source, tweetId, tweet: cached, folderId }: Extract<MainMessage, { kind: 'saved' }>, stamp: CaptureStamp) {
  const tweet = cached ?? scrapeTweet(tweetId);
  const settings = await getSettings().catch(() => null);
  const wanted = source === 'bookmark' || !!settings?.captureLikes;
  const toast = tweet && wanted && settings?.toasts ? getOverlay().toast({ title: ot(source === 'like' ? 'overlay.likeSaved' : 'overlay.saved'), subtitle: ot('overlay.sorting') }) : null;
  const res = await send('capture/saved', { source, tweetId, tweet, partial: !cached, folderId, ...stamp }).catch(() => null);
  if (!toast) return;
  if (!res?.ok) return toast.dismiss();
  if (!res.isNew) return toast.update({ subtitle: ot('overlay.alreadySaved') });
  toast.update({
    subtitle: res.category ? ot('overlay.sortedInto', { category: categoryLabel(res.category) }) : ot('overlay.yourLibrary'),
    action: { label: ot('overlay.undo'), onClick: () => void undoSave(source, tweetId, toast) },
  });
}

/** Undo removes the post from twtdash only; the bookmark on X stays. */
async function undoSave(source: Source, tweetId: string, toast: ToastHandle) {
  toast.update({ action: undefined });
  const res = await send('capture/undo', { source, tweetId }).catch(() => null);
  if (!res?.ok) return toast.dismiss();
  toast.update({ title: ot('overlay.removed'), subtitle: ot('overlay.undoneSub'), duration: 3000 });
}

/** Un-bookmarking X can't be taken back here, but the post can stay in twtdash. */
async function undoRemoval(source: Source, tweetId: string, toast: ToastHandle) {
  toast.update({ action: undefined });
  const res = await send('capture/restore', { source, tweetId }).catch(() => null);
  if (!res?.ok) return toast.dismiss();
  toast.update({ title: ot('overlay.kept'), duration: 3000 });
}

async function onRemoved(source: Source, tweetId: string, stamp: CaptureStamp) {
  const res = await send('capture/removed', { source, tweetId, ...stamp });
  const settings = await getSettings().catch(() => null);
  if (!res.ok || !settings?.toasts) return;
  if (res.result === 'removed') {
    const toast = getOverlay().toast({ title: ot('overlay.removed'), duration: 8000 });
    toast.update({ action: { label: ot('overlay.undo'), onClick: () => void undoRemoval(source, tweetId, toast) } });
  } else if (res.result === 'kept') getOverlay().toast({ title: ot('overlay.kept'), subtitle: ot('overlay.keptSub') });
}

async function start(ctx: ContentScriptContext) {
  const listener = (e: MessageEvent) => {
    const data = e.source === window ? readMainEnvelope(e.data) : null;
    if (!data) return;
    const { msg, ...stamp } = data;
    void forward(msg, stamp);
  };
  window.addEventListener('message', listener);
  ctx.onInvalidated(() => window.removeEventListener('message', listener));

  browser.runtime.onMessage.addListener((msg: unknown, _sender: unknown, sendResponse: (r: SyncPong) => void) => {
    const type = (msg as { type?: string })?.type;
    if (type === 'sync/abort') runner?.abort();
    if (type === 'sync/ping') sendResponse({ runId: runner?.active ? runner.runId : undefined, loading: !claimed });
    return false;
  });

  // Leaving for another site (or closing) ends the run, unless the next page here takes it over.
  ctx.addEventListener(window, 'pagehide', () => {
    if (runner?.active && contextAlive()) void send('sync/leaving', { runId: runner.runId }).catch(() => undefined);
  });
  // Back again from the browser's page cache: the run may have been ended meanwhile.
  ctx.addEventListener(window, 'pageshow', (e) => {
    const r = runner;
    if (!e.persisted || !r?.active) return;
    void send('sync/claim', {})
      .then(({ task }) => task?.runId !== r.runId && r.abandon())
      .catch(() => undefined);
  });

  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));

  void reportViewer();

  const { task } = await insist(() => send('sync/claim', {})).catch(() => ({ task: null }));
  claimed = true;
  if (task) {
    runner = new SyncRunner(task);
    void runner.run();
  } else {
    void refreshPill();
  }

  ctx.addEventListener(window, 'wxt:locationchange', () => {
    if (!runner) void refreshPill();
    // X goes on from its login page without loading a new one.
    void reportViewer();
  });
}

let viewerSearch = 0;
let viewerFound = false;

/** Tell the background who is logged in, once per page and login: when it opens, or after a login in it. */
async function reportViewer() {
  // X can log out and in again without loading a page: the next login is news.
  if (isLoggedOut()) viewerFound = false;
  if (viewerFound) return;
  const search = ++viewerSearch;
  const stamp: CaptureStamp = { at: Date.now() };
  for (let i = 0; i < 20 && search === viewerSearch && contextAlive(); i++) {
    // On its way to the login page, X can still show the navigation bar of the account that was logged out.
    const handle = isLoggedOut() ? null : findViewerHandle();
    if (handle) {
      viewerFound = true;
      await send('capture/viewer', { handle, ...stamp }).catch(() => (viewerFound = false));
      return;
    }
    await sleep(750);
  }
}

const PILL_DISMISSED_KEY = 'twtdash:pill-dismissed';

async function refreshPill() {
  if (!contextAlive()) return;
  const onBookmarks = /^\/i\/bookmarks/.test(location.pathname);
  const settings = await getSettings().catch(() => null);
  if (!onBookmarks || !settings?.pageButton || sessionStorage.getItem(PILL_DISMISSED_KEY)) {
    overlay?.hidePill();
    return;
  }
  const stats = await send('stats/get', {}).catch(() => null);
  const total = stats?.total ?? 0;
  getOverlay().showPill({
    label: total ? ot('overlay.inTwtdash', { count: total }) : 'twtdash',
    // Syncs in this tab; the background picks quick or full (full until the first import is complete).
    onSync: () => void send('sync/start', { source: 'bookmark', mode: 'quick' }).catch(() => undefined),
    onOpen: () => void send('open/dashboard', {}).catch(() => undefined),
    onDismiss: () => {
      sessionStorage.setItem(PILL_DISMISSED_KEY, '1');
      overlay?.hidePill();
    },
  });
}

type FinishStatus = 'done' | 'stopped' | 'error';

/** Longest wait for a rate limit: X's windows are 15 minutes. */
const MAX_WAIT_MS = 16 * 60_000;
/** Give up after this many retries in a row without a new page. */
const MAX_RETRIES = 6;
/** The same for waits of more than a minute. */
const MAX_LONG_WAITS = 2;

class SyncRunner {
  private stopped = false;
  private finished = false;
  private paused = false;
  private message = '';
  private retries = 0;
  private longWaits = 0;
  /** Hides the card that says the sync starts by itself after a login, while it is there. */
  private closeLoginCard?: () => void;

  constructor(private task: SyncTask) {}

  get runId() {
    return this.task.runId;
  }

  get active() {
    return !this.finished;
  }

  /** The pages of the timeline being synced. A folder or another list opened in this tab says nothing about it. */
  private get pages() {
    return pages.filter((p) => belongsToRun(this.task.source, p));
  }

  private get failure() {
    return failures.find((f) => belongsToRun(this.task.source, f));
  }

  private get stats() {
    const stored = this.pages.filter((p) => p.added);
    return { found: stored.reduce((n, p) => n + p.posts.length, 0), added: stored.reduce((n, p) => n + p.added!.length, 0), skipped: stored.reduce((n, p) => n + (p.skipped ?? 0), 0) };
  }

  private onTimeline() {
    const p = location.pathname;
    return this.likes ? /\/likes\/?$/.test(p) : /^\/i\/bookmarks(?!\/\d)/.test(p);
  }

  /** The run no longer exists (ended elsewhere, or the extension was updated): leave quietly. */
  abandon() {
    this.stopped = true;
    this.finished = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    overlay?.hideSync();
  }

  private get likes() {
    return this.task.source === 'like';
  }

  /** The tab can't scroll X while it's in the background: say so, and tell the dashboard. */
  private onVisibility = () => {
    const paused = document.hidden;
    if (paused === this.paused || this.finished) return;
    this.paused = paused;
    this.render();
    void send('sync/progress', { runId: this.task.runId, paused }).catch(() => undefined);
  };

  render() {
    if (this.finished) return;
    getOverlay().showSync(
      progressCard(this.task, {
        paused: this.paused,
        stats: this.stats,
        message: this.message,
        onStop: () => this.stop('stopped', 'userStopped'),
      }),
    );
  }

  /** Stopped or cancelled from elsewhere. An ended run may still be waiting for a login: its card must not promise that any more. */
  abort() {
    if (this.finished) this.closeLoginCard?.();
    else this.stop('stopped', 'userStopped');
  }

  stop(status: FinishStatus, reason?: SyncReason) {
    if (this.stopped) return;
    this.stopped = true;
    void this.finish(status, reason);
  }

  private async finish(status: FinishStatus, reason?: SyncReason) {
    if (this.finished) return;
    await settle(15_000);
    if (this.finished) return;
    this.finished = true;
    // The logged-out notice can appear without a change of address: the next login is news then too.
    if (reason === 'loggedOut') viewerFound = false;
    document.removeEventListener('visibilitychange', this.onVisibility);
    const run = this.pages;
    // Every page has to be in the library before a run may count as complete: a later quick sync
    // would never go back for one that is missing.
    if (status === 'done' && run.some((p) => !p.added)) status = 'error';
    const done = status === 'done';
    const ended = done && reachedEnd(run);
    const frontier = done ? frontierOf(run, findViewerHandle()) : undefined;
    await insist(() => send('sync/finish', { runId: this.task.runId, status, reason, ended, frontier })).catch(() => undefined);
    this.showResult(status, reason, ended);
    window.scrollTo({ top: 0 });
  }

  private showResult(status: FinishStatus, reason: SyncReason | undefined, ended: boolean) {
    const o = getOverlay();
    let closed = false;
    const close = () => {
      closed = true;
      o.hideSync();
    };
    // After a while nobody waits for the login any more, and the card must not promise a sync that starts by itself.
    const waiting = reason === 'loggedOut' && !this.task.resumed;
    this.closeLoginCard = waiting ? close : undefined;
    if (waiting) {
      setTimeout(() => {
        if (closed || runner !== this || !contextAlive()) return;
        this.task.resumed = true;
        this.showResult(status, reason, ended);
      }, LOGIN_WAIT_MS);
    }
    o.showSync(
      resultCard(
        this.task,
        { status, reason, ended, stats: this.stats, atLogin: /^\/(i\/flow\/)?login/.test(location.pathname) },
        {
          restart: () => void this.restart(),
          logIn: () => this.logIn(),
          cancel: () => {
            close();
            void send('sync/stop', {}).catch(() => undefined);
          },
          importLikes: () => {
            o.hideSync();
            void send('sync/start', { source: 'like', mode: 'full' }).catch(() => undefined);
          },
          // The library, search cleared, newest saves first.
          open: () => void send('open/dashboard', { hash: this.likes ? LIBRARY_NEW_HASH.replace('/all', '/likes') : LIBRARY_NEW_HASH }).catch(() => undefined),
          closeTab: () => void send('sync/closeTab', {}).catch(() => undefined),
          close,
        },
      ),
    );
  }

  /** Start the same sync again in this tab. */
  private async restart() {
    getOverlay().hideSync();
    await send('sync/start', { source: this.task.source, mode: this.task.mode }).catch(() => undefined);
  }

  /** X's login page, coming back to the timeline afterwards. */
  private logIn() {
    const back = this.likes && this.task.viewerHandle ? `/${this.task.viewerHandle}/likes` : '/i/bookmarks';
    location.assign(`/i/flow/login?redirect_after_login=${encodeURIComponent(back)}`);
  }

  async run() {
    this.paused = document.hidden;
    this.render();
    document.addEventListener('visibilitychange', this.onVisibility);
    if (this.paused) void send('sync/progress', { runId: this.task.runId, paused: true }).catch(() => undefined);

    if (isLoggedOut()) {
      this.stop('error', 'loggedOut');
      return;
    }

    // Likes live on the profile — navigate there first if needed.
    if (this.likes && !/\/likes\/?$/.test(location.pathname)) {
      let handle = this.task.viewerHandle ?? null;
      for (let i = 0; !handle && i < 20; i++) {
        await sleep(500);
        handle = findViewerHandle();
      }
      if (!handle) {
        this.stop('error', isLoggedOut() ? 'loggedOut' : 'noProfile');
        return;
      }
      this.finished = true; // this page goes away; the next one claims the run
      document.removeEventListener('visibilitychange', this.onVisibility);
      location.assign(`/${handle}/likes`);
      return;
    }

    // If X itself sent the tab elsewhere, there is no address to hold it to.
    const onTimeline = this.onTimeline();

    // Give the first page time to load (time in the background doesn't count: X waits too).
    let waited = 0;
    while (!this.pages.length && !this.failure && waited < 12_000 && !this.stopped) {
      await sleep(300);
      if (!document.hidden) waited += 300;
      if (isLoggedOut()) {
        this.stop('error', 'loggedOut');
        return;
      }
    }

    let lastHeight = 0;
    let idleRounds = 0;
    let awayRounds = 0;
    let seen = 0;
    const delay = this.task.mode === 'quick' ? 650 : 850;

    while (!this.stopped) {
      if (!contextAlive()) return this.abandon();
      if (document.hidden) {
        await sleep(500);
        continue;
      }
      if (onTimeline && !this.onTimeline()) {
        if (isLoggedOut()) return this.stop('error', 'loggedOut');
        // The user opened something else in this tab: don't scroll that.
        if (++awayRounds > 2) return this.stop('stopped', 'userStopped');
        await sleep(500);
        continue;
      }
      awayRounds = 0;
      if (this.failure) {
        await this.backOff();
        idleRounds = 0;
        continue;
      }
      const articles = document.querySelectorAll('article');
      articles[articles.length - 1]?.scrollIntoView({ block: 'end' });
      window.scrollTo({ top: document.documentElement.scrollHeight });
      await sleep(delay + Math.random() * 300);
      await settle(10_000);
      if (this.stopped) return;

      const run = this.pages;
      if (run.length > seen) {
        // X is answering again: earlier hiccups don't count against the rest of a long import.
        seen = run.length;
        this.retries = 0;
        this.longWaits = 0;
      }
      if (mostlyUnreadable(run)) return this.stop('error', 'loadFailed');
      if (reachedEnd(run)) return this.stop('done');
      if (this.task.mode === 'quick' && reachedFrontier(run, this.task.frontier, findViewerHandle())) return this.stop('done');

      const height = document.documentElement.scrollHeight;
      const quietFor = Date.now() - lastPageAt;
      if (height === lastHeight && quietFor > 2500) {
        if (this.failure || findRetryButton()) {
          await this.backOff();
          idleRounds = 0;
          continue;
        }
        idleRounds++;
        // Nudge X's infinite scroll.
        window.scrollBy({ top: -900 });
        await sleep(350);
        if (idleRounds >= (run.length ? 15 : 4)) break;
      } else {
        idleRounds = 0;
      }
      lastHeight = height;
    }

    // X went quiet before the end, or before the posts an earlier sync covered: not a finished sync.
    if (this.stopped) return;
    if (this.pages.length) this.stop('stopped', 'loadFailed');
    else this.stop('error', isLoggedOut() ? 'loggedOut' : 'loadFailed');
  }

  /** X refused a page: wait as long as it asks (or a little longer each time), then have it try again. */
  private async backOff() {
    const f = this.failure;
    const limited = !f || f.status === 429;
    const wait = limited && f?.retryAfterMs !== undefined ? Math.min(MAX_WAIT_MS, Math.max(5000, f.retryAfterMs + 2000)) : Math.min(60, 5 * (this.retries + 1)) * 1000;
    if (++this.retries > MAX_RETRIES || (wait > 60_000 && ++this.longWaits > MAX_LONG_WAITS)) {
      this.stop('error', limited ? 'rateLimited' : isLoggedOut() ? 'loggedOut' : 'loadFailed');
      return;
    }
    const until = Date.now() + wait;
    let shown = -1;
    while (!this.stopped && this.failure === f && contextAlive()) {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) break;
      // Every change is read out by screen readers, so count down in steps.
      const step = left > 60 ? 15 : 5;
      const seconds = Math.ceil(left / step) * step;
      if (seconds !== shown) {
        shown = seconds;
        this.message = ot('overlay.slowDown', { seconds });
        this.render();
      }
      await sleep(Math.min(1000, until - Date.now()));
    }
    this.message = '';
    if (this.stopped) return;
    this.render();
    const button = findRetryButton(!!f);
    failures = failures.filter((x) => x !== f);
    if (button) button.click();
    else window.scrollBy({ top: -900 });
    lastPageAt = Date.now();
  }
}
