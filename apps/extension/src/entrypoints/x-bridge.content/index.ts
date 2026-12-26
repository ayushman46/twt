/**
 * Isolated-world bridge on x.com: forwards captured data to the background,
 * runs auto-scroll syncs, and shows the on-page twtdash UI.
 */
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { consentEnvelope, isHello, readMainEnvelope, type CaptureStamp, type MainMessage } from '@/lib/bridge-protocol';
import { consentGivenAt, consentItem } from '@/lib/consent';
import { LIBRARY_NEW_HASH, send, type SyncPong, type SyncTask } from '@/lib/messages';
import { getSettings, LOGIN_WAIT_MS } from '@/lib/storage';
import { belongsToRun, endedQuietly, frontierOf, mostlyUnreadable, pageMissing, reachedEnd, reachedFrontier, type Reader } from '@/lib/sync-frontier';
import { browserName, syncReport } from '@/lib/sync-report';
import type { Source, SyncReason } from '@/lib/types';
import { LIKES_PATH, listPath, loginPath, profileLikesPath, routeKind, routePattern } from '@/lib/x-route';
import { forgetHeard, heard, type LoadedPage } from './heard';
import { findRetryButton, findViewerHandle, isHeldUp, isLoggedOut, scrapeTweet, siteVersion } from './scrape';
import { categoryLabel, ot, Overlay, type ToastHandle } from './overlay';
import { isFirstFind, progressCard, resultCard } from './views';

export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*'],
  runAt: 'document_start',
  noScriptStartedPostMessage: true,
  main(ctx) {
    void start(ctx);
  },
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The user has agreed that twtdash reads X (see lib/consent). Unknown until it has been read. */
let consent: boolean | undefined;

function setConsent(yes: boolean) {
  const before = consent;
  consent = yes;
  window.postMessage(consentEnvelope(yes), location.origin);
  if (yes) {
    if (before === false) void reportViewer();
    return;
  }
  viewerFound = false;
  // Without the background nobody can be told how it ended.
  if (contextAlive()) runner?.abort();
  else runner?.abandon();
  forget();
}

/** Consent has ended: what this page remembers of X goes too, once a run has told how it ended. */
function forget() {
  if (consent !== false || runner?.active) return;
  forgetHeard();
}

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
  const { source, op, folderId, tweets, entryCount, cursor, bottom, top, last, empty, unreadable = 0, shape } = msg;
  if (shape?.length && !heard.shape.length) heard.shape = shape;
  const page: LoadedPage = { source, op, folderId, account: stamp.account, cursor, bottom, top, last, empty, entryCount, unreadable, posts: tweets.map((t) => ({ id: t.tweet.id, sortIndex: t.sortIndex })) };
  heard.pages.push(page);
  lastPageAt = Date.now();
  heard.failures = heard.failures.filter((f) => !sameTimeline(f, msg));
  try {
    const res = await insist(() => send('capture/timeline', { source, op, tweets, entryCount, folderId, unreadable, ...stamp }));
    page.added = res.addedIds ?? [];
    page.skipped = res.skipped;
  } catch (err) {
    page.failed = true;
    throw err;
  }
  runner?.render();
  if (overlay?.pillVisible) void refreshPill();
}

/** Remember X's name for a request, once. */
function note(op: string | undefined, status: number, list?: string, embedded?: boolean) {
  if (!op || heard.requests.length >= 100 || heard.requests.some((r) => r.op === op && r.status === status && r.list === list)) return;
  heard.requests.push({ op, status, list, embedded });
}
const listName = (m: { source: Source; op: string }) => (m.op === 'BookmarkFolderTimeline' ? 'folder' : m.source);

async function forward(msg: MainMessage, stamp: CaptureStamp) {
  if (!consent) return;
  // The extension was updated or removed, and nothing on the page says so: the script in it has to stop as well.
  if (!contextAlive()) return setConsent(false);
  try {
    switch (msg.kind) {
      case 'timeline': {
        note(msg.asked, 200, listName(msg), msg.embedded);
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
        note(msg.asked, msg.status, listName(msg));
        if (msg.locked) heard.locked = true;
        if (msg.shape?.length && !heard.shape.length) heard.shape = msg.shape;
        // Shown to the user but not to us, and not asked for again: a hole, not something to retry.
        if (msg.lost) heard.pages.push({ source: msg.source, op: msg.op, folderId: msg.folderId, entryCount: 0, unreadable: 0, cursor: '', posts: [], failed: true, lost: true });
        else heard.failures = [...heard.failures.filter((f) => !sameTimeline(f, msg)), msg];
        return;
      case 'saved':
        return await onSaved(msg, stamp);
      case 'removed':
        return await onRemoved(msg.source, msg.tweetId, stamp);
      case 'heard':
        note(msg.op, msg.status);
        return;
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
    if (e.source === window && isHello(e.data) && consent !== undefined) window.postMessage(consentEnvelope(consent), location.origin);
    const data = e.source === window ? readMainEnvelope(e.data) : null;
    if (!data) return;
    const { msg, ...stamp } = data;
    void forward(msg, stamp);
  };
  window.addEventListener('message', listener);
  const unwatchConsent = consentItem.watch((at) => setConsent(at > 0));
  ctx.onInvalidated(() => {
    setConsent(false);
    window.removeEventListener('message', listener);
    unwatchConsent();
  });
  const known = consentGivenAt().then((at) => {
    if (consent === undefined) setConsent(at > 0);
  });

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
  // Back again from the browser's page cache, where no change of storage is heard: consent may have ended meanwhile, and the run too.
  ctx.addEventListener(window, 'pageshow', async (e) => {
    if (!e.persisted) return;
    setConsent((await consentGivenAt()) > 0);
    const r = runner;
    if (!r?.active) return;
    void send('sync/claim', {})
      .then(({ task }) => task?.runId !== r.runId && r.abandon())
      .catch(() => undefined);
  });

  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));

  await known;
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
  if (!consent) return;
  // X can log out and in again without loading a page: the next login is news.
  if (isLoggedOut()) viewerFound = false;
  if (viewerFound) return;
  const search = ++viewerSearch;
  const stamp: CaptureStamp = { at: Date.now() };
  for (let i = 0; i < 20 && consent && search === viewerSearch && contextAlive(); i++) {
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
  const place = routeKind(location.pathname);
  const onBookmarks = place === 'bookmark' || place === 'folder';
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

/** Pages can take long on a slow line; the rebuilt site has been seen to need more than 15 seconds. */
const FIRST_PAGE_MS = 30_000;
const SAY_WAITING_MS = 6000;
/** Endings that X caused by being different from what we know. */
const REPORTED: SyncReason[] = ['xChanged', 'pageMissing', 'noList', 'loadFailed'];

class SyncRunner {
  private stopped = false;
  private finished = false;
  private paused = false;
  private message = '';
  private retries = 0;
  private longWaits = 0;
  /** X stopped asking for more after a page that was not full. */
  private endedQuietly = false;
  private report?: string;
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
    return heard.pages.filter((p) => belongsToRun(this.task.source, p));
  }

  private get failure() {
    return heard.failures.find((f) => belongsToRun(this.task.source, f));
  }

  private get stats() {
    const stored = this.pages.filter((p) => p.added);
    return {
      found: stored.reduce((n, p) => n + p.posts.length, 0),
      added: stored.reduce((n, p) => n + p.added!.length, 0),
      skipped: stored.reduce((n, p) => n + (p.skipped ?? 0), 0),
      unread: this.pages.reduce((n, p) => n + p.unreadable, 0),
    };
  }

  /** Whose list this is, as far as the page tells. */
  private get reader(): Reader {
    return { handle: findViewerHandle(), account: this.pages.find((p) => p.account)?.account };
  }

  private onTimeline() {
    return routeKind(location.pathname) === this.task.source;
  }

  /** X has put something in the way that only its user can or may deal with. Ends the run at once, without another scroll. */
  private stopIfHeldUp(): boolean {
    if (heard.locked || isHeldUp()) this.stop('error', 'locked');
    else if (isLoggedOut()) this.stop('error', 'loggedOut');
    return this.stopped;
  }

  /** The run no longer exists (ended elsewhere, or the extension was updated): leave quietly. */
  abandon() {
    this.stopped = true;
    this.finished = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    overlay?.hideSync();
    forget();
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
    // A page X showed and we did not get: what came is kept, and the posts in the gap are not taken for read.
    if (status === 'done' && (run.some((p) => p.lost) || pageMissing(run))) {
      status = 'stopped';
      reason = 'pageMissing';
    }
    // Every page has to be in the library before a run may count as complete: a later quick sync
    // would never go back for one that is missing.
    if (status === 'done' && run.some((p) => !p.added)) status = 'error';
    const done = status === 'done';
    const ended = done && (this.endedQuietly || reachedEnd(run));
    const frontier = done ? frontierOf(run, this.reader) : undefined;
    try {
      this.report = this.makeReport(status, reason);
    } catch (err) {
      // The run must end, with a report or without.
      console.debug('[twtdash] no report', err);
    }
    await insist(() => send('sync/finish', { runId: this.task.runId, status, reason, ended, frontier, report: this.report })).catch(() => undefined);
    this.showResult(status, reason, ended);
    forget();
    window.scrollTo({ top: 0 });
  }

  /** Something could not be read, or X did not do what it always did: what a developer needs to know about it. */
  private makeReport(status: FinishStatus, reason?: SyncReason): string | undefined {
    const run = this.pages;
    const { found, unread } = this.stats;
    if (!unread && !(reason && REPORTED.includes(reason))) return undefined;
    const top = run.find((p) => p.cursor === undefined);
    return syncReport({
      version: browser.runtime.getManifest().version,
      browser: browserName(navigator.userAgent),
      site: siteVersion(),
      place: routePattern(location.pathname),
      source: this.task.source,
      mode: this.task.mode,
      status,
      reason,
      firstPage: !run.length ? 'none' : !top ? 'missing' : heard.requests.some((r) => r.embedded && r.list === this.task.source) ? 'in the page' : 'read',
      pages: run.length,
      entries: run.reduce((n, p) => n + p.entryCount, 0),
      read: found,
      unread,
      failedPages: run.filter((p) => p.failed).length,
      requests: heard.requests,
      shape: heard.shape,
    });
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
        { status, reason, ended, stats: this.stats, atLogin: routeKind(location.pathname) === 'signedOut', report: !!this.report },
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
          // The library, search cleared, newest saves first; after the first import Home, which helps with a first search.
          open: () => void send('open/dashboard', { hash: isFirstFind(this.task, { status, ended, stats: this.stats }) ? '#/home' : this.likes ? LIBRARY_NEW_HASH.replace('/all', '/likes') : LIBRARY_NEW_HASH }).catch(() => undefined),
          openReport: () => void send('open/dashboard', { hash: '#/settings/sync?at=recent-syncs' }).catch(() => undefined),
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
    location.assign(loginPath(listPath(this.task.source)));
  }

  async run() {
    this.paused = document.hidden;
    this.render();
    document.addEventListener('visibilitychange', this.onVisibility);
    if (this.paused) void send('sync/progress', { runId: this.task.runId, paused: true }).catch(() => undefined);

    if (this.stopIfHeldUp()) return;

    // The old site has likes on the profile, the rebuilt one next to the bookmarks. Which one this is, the page itself says.
    if (this.likes && !this.onTimeline() && siteVersion() === 'rebuilt') {
      this.moveTo(LIKES_PATH);
      return;
    }
    if (this.likes && (!this.onTimeline() || (location.pathname.startsWith(LIKES_PATH) && (await this.onOldSite())))) {
      if (this.stopped) return;
      let handle = this.task.viewerHandle ?? null;
      for (let i = 0; !handle && i < 20; i++) {
        await sleep(500);
        handle = findViewerHandle();
      }
      if (!handle) {
        if (!this.stopIfHeldUp()) this.stop('error', 'noProfile');
        return;
      }
      this.moveTo(profileLikesPath(handle));
      return;
    }

    // If X itself sent the tab elsewhere, there is no address to hold it to.
    const onTimeline = this.onTimeline();

    // Give the first page time to load (time in the background doesn't count: X waits too).
    let waited = 0;
    while (!this.pages.length && !this.failure && waited < FIRST_PAGE_MS && !this.stopped) {
      await sleep(300);
      if (!document.hidden) waited += 300;
      if (this.stopIfHeldUp()) return;
      if (waited >= SAY_WAITING_MS && !this.message) {
        this.message = ot('overlay.waiting');
        this.render();
      }
    }
    this.message = '';
    if (!this.stopped) this.render();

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
      if (this.stopIfHeldUp()) return;
      if (onTimeline && !this.onTimeline()) {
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
      if (mostlyUnreadable(run)) return this.stop('error', 'xChanged');
      if (reachedEnd(run)) return this.stop('done');
      if (this.task.mode === 'quick' && reachedFrontier(run, this.task.frontier, this.reader)) return this.stop('done');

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
    if (endedQuietly(this.pages)) {
      this.endedQuietly = true;
      return this.stop('done');
    }
    if (this.pages.length) this.stop('stopped', 'loadFailed');
    // Nobody was refused anything: X opened, and never asked for the list, or not in a way we know.
    else if (!this.stopIfHeldUp()) this.stop('error', 'noList');
  }

  /** This page goes away; the next one claims the run. */
  private moveTo(path: string) {
    this.finished = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    location.assign(path);
  }

  /** The old site has no list at the rebuilt one's address. Its column shows up within a second or two. */
  private async onOldSite(): Promise<boolean> {
    for (let i = 0; i < 20 && !this.stopped && !this.pages.length; i++) {
      const site = siteVersion();
      if (site !== 'unknown') return site === 'classic';
      if (this.stopIfHeldUp()) return false;
      await sleep(500);
    }
    return false;
  }

  /** X refused a page: wait as long as it asks (or a little longer each time), then have it try again. */
  private async backOff() {
    const f = this.failure;
    // Asking again would bring the same.
    if (f?.changed) return this.stop('error', 'xChanged');
    const limited = !f || f.status === 429;
    const wait =
      limited && f?.retryAfterMs !== undefined
        ? Math.min(MAX_WAIT_MS, Math.max(5000, f.retryAfterMs + 2000))
        : f?.status === 429
          ? // It limits us and does not say for how long: the rebuilt site's answers come from an address that hides it.
            Math.min(MAX_WAIT_MS, 60_000 * 2 ** this.retries)
          : Math.min(60, 5 * (this.retries + 1)) * 1000;
    if (++this.retries > MAX_RETRIES || (wait > 60_000 && ++this.longWaits > MAX_LONG_WAITS)) {
      if (!this.stopIfHeldUp()) this.stop('error', limited ? 'rateLimited' : 'loadFailed');
      return;
    }
    const until = Date.now() + wait;
    let shown = -1;
    while (!this.stopped && this.failure === f && contextAlive()) {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) break;
      if (this.stopIfHeldUp()) return;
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
    heard.failures = heard.failures.filter((x) => x !== f);
    if (button) button.click();
    else window.scrollBy({ top: -900 });
    lastPageAt = Date.now();
  }
}
