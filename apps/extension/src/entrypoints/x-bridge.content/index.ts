/**
 * Isolated-world bridge on x.com: forwards captured data to the background,
 * runs auto-scroll syncs, and shows the on-page twtdash UI.
 */
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { isMainEnvelope, type MainMessage } from '@/lib/bridge-protocol';
import { LIBRARY_NEW_HASH, send, type IngestSummary, type SyncTask } from '@/lib/messages';
import { getSettings } from '@/lib/storage';
import type { Source, SyncReason, TweetData } from '@/lib/types';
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

/** Page-level timeline stats, counted from page load so early batches aren't missed. */
const pageStats = {
  found: 0,
  added: 0,
  batches: 0,
  lastBatchAt: 0,
  ended: false,
  zeroNewStreak: 0,
};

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

async function forward(msg: MainMessage) {
  if (!contextAlive()) return;
  try {
    switch (msg.kind) {
      case 'timeline': {
        const req = send('capture/timeline', {
          source: msg.source,
          op: msg.op,
          tweets: msg.tweets,
          entryCount: msg.entryCount,
          folderId: msg.folderId,
        });
        pending.add(req);
        try {
          onBatch(await req, msg.tweets.length, msg.entryCount);
        } finally {
          pending.delete(req);
        }
        return;
      }
      case 'saved':
        return await onSaved(msg.source, msg.tweetId, msg.tweet, msg.folderId);
      case 'removed':
        return await onRemoved(msg.source, msg.tweetId);
      case 'folders':
        await send('capture/folders', { folders: msg.folders });
        return;
    }
  } catch (err) {
    console.debug('[twtdash] capture failed', err);
  }
}

/** Bookmarked (or liked) on X: confirm right away, then say where it was sorted, with Undo. */
async function onSaved(source: Source, tweetId: string, cached: TweetData | undefined, folderId?: string) {
  const tweet = cached ?? scrapeTweet(tweetId);
  const settings = await getSettings().catch(() => null);
  const wanted = source === 'bookmark' || !!settings?.captureLikes;
  const toast = tweet && wanted && settings?.toasts ? getOverlay().toast({ title: ot(source === 'like' ? 'overlay.likeSaved' : 'overlay.saved'), subtitle: ot('overlay.sorting') }) : null;
  const res = await send('capture/saved', { source, tweetId, tweet, partial: !cached, folderId }).catch(() => null);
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

async function onRemoved(source: Source, tweetId: string) {
  const res = await send('capture/removed', { source, tweetId });
  const settings = await getSettings().catch(() => null);
  if (!res.ok || !settings?.toasts) return;
  if (res.result === 'removed') getOverlay().toast({ title: ot('overlay.removed'), duration: 3000 });
  else if (res.result === 'kept') getOverlay().toast({ title: ot('overlay.kept'), subtitle: ot('overlay.keptSub') });
}

function onBatch(res: IngestSummary, tweetCount: number, entryCount: number) {
  pageStats.batches++;
  pageStats.found += res.count;
  pageStats.added += res.added;
  pageStats.lastBatchAt = Date.now();
  // The last page of a timeline only contains cursor entries.
  if (tweetCount === 0 && entryCount > 0 && entryCount <= 3) pageStats.ended = true;
  if (res.count > 0 && res.added === 0) pageStats.zeroNewStreak++;
  else if (res.added > 0) pageStats.zeroNewStreak = 0;
  runner?.render();
  if (overlay?.pillVisible) void refreshPill();
}

async function start(ctx: ContentScriptContext) {
  const listener = (e: MessageEvent) => {
    if (e.source !== window || !isMainEnvelope(e.data)) return;
    void forward(e.data.msg);
  };
  window.addEventListener('message', listener);
  ctx.onInvalidated(() => window.removeEventListener('message', listener));

  browser.runtime.onMessage.addListener((msg: unknown) => {
    if ((msg as { type?: string })?.type === 'sync/abort') runner?.stop('stopped', 'userStopped');
    return false;
  });

  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));

  void reportViewer();

  const { task } = await send('sync/claim', {}).catch(() => ({ task: null }));
  if (task) {
    runner = new SyncRunner(task);
    void runner.run();
  } else {
    void refreshPill();
  }

  ctx.addEventListener(window, 'wxt:locationchange', () => {
    if (!runner) void refreshPill();
  });
}

async function reportViewer() {
  for (let i = 0; i < 20; i++) {
    const handle = findViewerHandle();
    if (handle) {
      await send('capture/viewer', { handle }).catch(() => undefined);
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

class SyncRunner {
  private stopped = false;
  private finished = false;
  private paused = false;
  private message = '';

  constructor(private task: SyncTask) {}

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
        stats: { found: pageStats.found, added: pageStats.added },
        message: this.message,
        onStop: () => this.stop('stopped', 'userStopped'),
      }),
    );
  }

  stop(status: FinishStatus, reason?: SyncReason) {
    if (this.stopped) return;
    this.stopped = true;
    void this.finish(status, reason);
  }

  private async finish(status: FinishStatus, reason?: SyncReason) {
    if (this.finished) return;
    this.finished = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    await settle(15_000);
    const ended = pageStats.ended;
    await send('sync/finish', { runId: this.task.runId, status, reason, ended }).catch(() => undefined);
    this.showResult(status, reason, ended);
    window.scrollTo({ top: 0 });
  }

  private showResult(status: FinishStatus, reason: SyncReason | undefined, ended: boolean) {
    const o = getOverlay();
    o.showSync(
      resultCard(
        this.task,
        { status, reason, ended, stats: { found: pageStats.found, added: pageStats.added } },
        {
          restart: () => void this.restart(),
          logIn: () => this.logIn(),
          // The library, search cleared, newest saves first.
          open: () => void send('open/dashboard', { hash: this.likes ? LIBRARY_NEW_HASH.replace('/all', '/likes') : LIBRARY_NEW_HASH }).catch(() => undefined),
          closeTab: () => void send('sync/closeTab', {}).catch(() => undefined),
          close: () => o.hideSync(),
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

    // Give the first page time to load (time in the background doesn't count: X waits too).
    let waited = 0;
    while (!pageStats.batches && waited < 12_000 && !this.stopped) {
      await sleep(300);
      if (!document.hidden) waited += 300;
      if (isLoggedOut()) {
        this.stop('error', 'loggedOut');
        return;
      }
    }

    let lastHeight = 0;
    let idleRounds = 0;
    let retries = 0;
    const delay = this.task.mode === 'quick' ? 650 : 850;

    while (!this.stopped) {
      if (document.hidden) {
        await sleep(500);
        continue;
      }
      const articles = document.querySelectorAll('article');
      articles[articles.length - 1]?.scrollIntoView({ block: 'end' });
      window.scrollTo({ top: document.documentElement.scrollHeight });
      await sleep(delay + Math.random() * 300);
      await settle(10_000);

      if (pageStats.ended) break;
      if (this.task.mode === 'quick' && pageStats.zeroNewStreak >= 2) break;

      const height = document.documentElement.scrollHeight;
      const quietFor = Date.now() - pageStats.lastBatchAt;
      if (height === lastHeight && quietFor > 2500) {
        idleRounds++;
        const retry = findRetryButton();
        if (retry) {
          retries++;
          if (retries > 6) {
            this.stop('error', 'rateLimited');
            return;
          }
          const seconds = Math.min(60, 5 * retries);
          this.message = ot('overlay.slowDown', { seconds });
          this.render();
          await sleep(seconds * 1000);
          retry.click();
          this.message = '';
          idleRounds = 0;
          continue;
        }
        // Nudge X's infinite scroll.
        window.scrollBy({ top: -900 });
        await sleep(350);
        if (idleRounds >= (pageStats.batches ? 8 : 4)) break;
      } else {
        idleRounds = 0;
      }
      lastHeight = height;
    }

    if (!this.stopped) {
      this.stopped = true;
      await this.finish(pageStats.batches ? 'done' : 'error', pageStats.batches ? undefined : isLoggedOut() ? 'loggedOut' : 'loadFailed');
    }
  }
}
