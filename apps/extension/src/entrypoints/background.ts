import { browser, type Browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { restoreBookmarks } from '@/lib/actions';
import { listenToAddressBar } from '@/lib/address-bar';
import type { CaptureStamp } from '@/lib/bridge-protocol';
import { HAS_AI } from '@/lib/build';
import { isFolderId, isPostId, readFolders, readTimelineTweets, readTweet } from '@/lib/captured';
import { consentGivenAt, consentItem, consentPutOffItem } from '@/lib/consent';
import { db, ensureCategories, uid } from '@/lib/db';
import { clearUntouchedDemo } from '@/lib/demo';
import { localizeDemoPictures } from '@/lib/demo-images';
import { undismissFolders } from '@/lib/dismissed';
import { ensureFolderCollection, mergeDuplicateFolders } from '@/lib/folders';
import { settled } from '@/lib/journal';
import { ingestTweets, recategorizeAll, removeSource, resetOrderCursor } from '@/lib/ingest';
import { fixSavedDates } from '@/lib/old-dates';
import type { Message, MessageMap, MessageType, SyncPing, SyncPong, SyncTask } from '@/lib/messages';
import {
  backfillItem,
  getSettings,
  IDLE_SYNC,
  isSyncActive,
  lastSyncItem,
  syncStateItem,
  unseenItem,
  updateSettings,
  viewerItem,
  waitsForLogin,
  type BackfillInfo,
  type SyncMode,
  type SyncState,
} from '@/lib/storage';
import { advanceFrontier, belongsToRun, frontierFromHistory, type Frontier } from '@/lib/sync-frontier';
import { readReport } from '@/lib/sync-report';
import type { Bookmark, Source, SyncReason, SyncRun } from '@/lib/types';
import { wipedAtItem } from '@/lib/wiped-at';
import { listPath, loginPath, routeKind, X_ORIGIN } from '@/lib/x-route';

const DASHBOARD_PATH = '/dashboard.html';
const X_PAGE = /^https:\/\/(x|twitter)\.com\//;
/** The accent, with white numbers: 5.9:1. */
const BADGE = { color: '#3D5BD9', text: '#FFFFFF' };

/**
 * Store what is left of a large change. Chrome ends the background after 30 seconds in which it called nothing of
 * Chrome's, whatever it is writing: 20,000 posts take longer, and with the page closed the rest would wait for the next start.
 */
async function finishChange() {
  const awake = setInterval(() => void browser.runtime.getPlatformInfo(), 20_000);
  try {
    await settled();
  } finally {
    clearInterval(awake);
  }
}

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(async ({ reason }) => {
    await ensureCategories();
    if (reason === 'install') return openDashboard('#/welcome');
    // An AI key stored by a build with AI (see mergeSettings).
    if (!HAS_AI) await updateSettings({}).catch(() => undefined);
    // Pages opened before an update can't talk to this version any more, so a run in one is over.
    const s = await syncStateItem.getValue();
    if (isSyncActive(s) && s.runId) await finishSync(s.runId, 'stopped');
    await stopWaitingForLogin();
    await mergeDuplicateFolders();
    await localizeDemoPictures();
  });

  browser.runtime.onStartup.addListener(async () => {
    await ensureCategories();
    const s = await syncStateItem.getValue();
    if (isSyncActive(s) && s.runId) await finishSync(s.runId, 'stopped', { reason: 'browserClosed' });
    await stopWaitingForLogin();
    await refreshBadge();
  });

  browser.commands?.onCommand.addListener((command) => {
    if (command === 'open-dashboard') void openDashboard();
  });

  listenToAddressBar(openFromBar);

  browser.tabs.onRemoved.addListener(async (tabId) => {
    const s = await syncStateItem.getValue();
    if (isSyncActive(s) && s.tabId === tabId) await finishSync(s.runId!, 'stopped', { reason: 'tabClosed' });
    else if (s.tabId === tabId) await stopWaitingForLogin();
  });

  browser.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    const msg = raw as Message;
    // Messages meant for extension pages (e.g. dashboard/focus) are not ours.
    if (!msg || typeof msg.type !== 'string' || !Object.hasOwn(handlers, msg.type) || !acceptable(msg, sender)) return false;
    handle(msg, sender).then(sendResponse, (err: unknown) => {
      console.error('[twtdash]', msg.type, err);
      sendResponse({ error: err instanceof Error ? err.message : String(err) });
    });
    return true;
  });

  unseenItem.watch(() => void refreshBadge());
  syncStateItem.watch(() => void refreshBadge());
  consentItem.watch(() => void refreshBadge());
  consentPutOffItem.watch(() => void refreshBadge());
  void refreshBadge();
  // A large change that was not finished when the browser was closed.
  void finishChange().catch((err: unknown) => console.error('[twtdash] unfinished change', err));
  // Once for a library from version 1.2.4 or older. Here, so that it goes on after the browser has ended the background halfway.
  void fixSavedDates().catch((err: unknown) => console.error('[twtdash] saved dates', err));
});

const SOURCES: unknown[] = ['bookmark', 'like'] satisfies Source[];
const MODES: unknown[] = ['quick', 'full'] satisfies SyncMode[];
const HAS_SOURCE: unknown[] = ['capture/timeline', 'capture/saved', 'capture/removed', 'capture/restore', 'capture/undo', 'sync/start'] satisfies MessageType[];
/** For twtdash's own pages. The script on X never sends these, so neither may anything that has got hold of an X page. */
const OWN_PAGES_ONLY: unknown[] = ['wipe/begin', 'library/recategorize', 'library/finish'] satisfies MessageType[];

/** Messages also come from pages of X: only what those can really send is taken from there, with values that exist. */
function acceptable(msg: Message, sender: Browser.runtime.MessageSender): boolean {
  const m = msg as unknown as Record<string, unknown>;
  if (OWN_PAGES_ONLY.includes(m.type) && !sender.url?.startsWith(browser.runtime.getURL('/'))) return false;
  if (HAS_SOURCE.includes(m.type) && !SOURCES.includes(m.source)) return false;
  if (m.type === 'sync/start' && !MODES.includes(m.mode)) return false;
  return true;
}

type Handler<T extends MessageType> = (msg: Message<T> & CaptureStamp, sender: Browser.runtime.MessageSender) => Promise<MessageMap[T]['res']>;
type Handlers = { [T in MessageType]: Handler<T> };

/** Serializes read-modify-write updates of the sync state (batches can arrive concurrently). */
let syncStateLock: Promise<unknown> = Promise.resolve();
function withSyncState<T>(fn: () => Promise<T>): Promise<T> {
  const run = syncStateLock.then(fn, fn);
  syncStateLock = run.catch(() => undefined);
  return run;
}

/** Posts just deleted because they were un-bookmarked on X, for Undo on the toast there. */
const justRemoved = new Map<string, Bookmark>();
const REMOVED_LIMIT = 50;

/** A number a page sent along: never more than a page can hold. */
const unreadIn = (n: unknown) => (typeof n === 'number' && n > 0 && n < 1000 ? Math.floor(n) : 0);

const handlers: Handlers = {
  async 'capture/timeline'(msg, sender) {
    const state = await syncStateItem.getValue();
    // Other lists opened in the sync tab (a folder, say) are saved, but aren't part of the run.
    // Neither is an answer the page before the run was still waiting for: X is asked for those posts again.
    const early = msg.at !== undefined && msg.at < (state.startedAt ?? 0);
    const inRun = isSyncActive(state) && sender.tab?.id === state.tabId && !early && belongsToRun(state.source, msg);
    // Just looking at one's likes on X doesn't import them.
    if (msg.source === 'like' && !inRun && !(await getSettings()).captureLikes) return { count: 0, added: 0, updated: 0 };
    let collectionId: string | undefined;
    if (isFolderId(msg.folderId)) collectionId = (await ensureFolderCollection(msg.folderId))?.id;
    let samplesGone = false;
    const makeRoom = () => clearUntouchedDemo().then((samples) => (samplesGone = samples.removed > 0 && !samples.kept));
    const res = await ingestTweets(readTimelineTweets(msg.tweets), { source: msg.source, account: msg.account, collectionId, fromFolder: !!msg.folderId, restoreRemoved: inRun && state.restoreRemoved, beforeAdding: makeRoom });
    if (res.added) await unseenItem.setValue((await unseenItem.getValue()) + res.added);
    if (inRun) {
      await withSyncState(async () => {
        const latest = await syncStateItem.getValue();
        if (latest.runId !== state.runId || !isSyncActive(latest)) return;
        // A batch doesn't un-pause the run: only the page knows whether it's in front.
        const status = latest.status === 'starting' ? 'running' : latest.status;
        await syncStateItem.setValue({ ...latest, status, found: latest.found + res.count, added: latest.added + res.added, skipped: (latest.skipped ?? 0) + (res.skipped ?? 0), unread: (latest.unread ?? 0) + unreadIn(msg.unreadable), samplesGone: latest.samplesGone || samplesGone });
      });
    }
    return { count: res.count, added: res.added, updated: res.updated, addedIds: res.addedIds, skipped: res.skipped };
  },

  async 'capture/saved'(msg) {
    const settings = await getSettings();
    if (msg.source === 'like' && !settings.captureLikes) return { ok: false, isNew: false };
    let collectionId: string | undefined;
    if (isFolderId(msg.folderId)) collectionId = (await ensureFolderCollection(msg.folderId))?.id;
    const tweet = readTweet(msg.tweet);
    // Nothing to store yet: the next sync brings it.
    if (!tweet) return { ok: false, isNew: false };
    const res = await ingestTweets([{ tweet }], { source: msg.source, account: msg.account, partial: msg.partial, collectionId, savedNow: true, beforeAdding: clearUntouchedDemo });
    if (res.added) await unseenItem.setValue((await unseenItem.getValue()) + res.added);
    const saved = await db.bookmarks.get(tweet.id);
    const cat = saved ? await db.categories.get(saved.category) : undefined;
    return { ok: true, isNew: res.added > 0, category: cat ? { id: cat.id, name: cat.name, builtin: cat.builtin } : undefined };
  },

  async 'capture/removed'(msg) {
    const settings = await getSettings();
    if (msg.source === 'like' && !settings.captureLikes) return { ok: false };
    if (!isPostId(msg.tweetId)) return { ok: false };
    const row = await db.bookmarks.get(msg.tweetId);
    const result = await removeSource(msg.tweetId, msg.source, settings.mirrorDeletions, { account: msg.account });
    if (result === 'removed' && row) {
      justRemoved.set(row.id, row);
      if (justRemoved.size > REMOVED_LIMIT) justRemoved.delete(justRemoved.keys().next().value!);
    }
    return { ok: true, result };
  },

  async 'capture/restore'(msg) {
    const row = justRemoved.get(msg.tweetId);
    if (!row) return { ok: false };
    justRemoved.delete(row.id);
    await restoreBookmarks([{ ...row, sources: row.sources.filter((s) => s !== msg.source), savedBy: { ...row.savedBy, [msg.source]: undefined }, removedFromX: Date.now(), updatedAt: Date.now() }]);
    return { ok: true };
  },

  async 'capture/undo'(msg) {
    if (!isPostId(msg.tweetId)) return { ok: false };
    // Same rule as un-bookmarking on X: a post the user had already organized stays.
    const result = await removeSource(msg.tweetId, msg.source, true, { stillOnX: true });
    if (result === 'removed') await unseenItem.setValue(Math.max(0, (await unseenItem.getValue()) - 1));
    return { ok: true };
  },

  async 'capture/folders'(msg) {
    for (const f of readFolders(msg.folders)) await ensureFolderCollection(f.id, f.name);
    return { ok: true };
  },

  async 'capture/viewer'(msg, sender) {
    if (typeof msg.handle !== 'string' || !/^\w{1,20}$/.test(msg.handle)) return { ok: true };
    const s = await syncStateItem.getValue();
    // The login the last sync was waiting for, in its own tab: go on with it. Started before the login is recorded,
    // so that no screen offers to start it in between.
    if (sender.tab?.id !== undefined && sender.tab.id === s.tabId && waitsForLogin(s)) await startSync(s.source, s.mode, sender, msg.handle);
    await viewerItem.setValue({ handle: msg.handle, seenAt: Date.now() });
    return { ok: true };
  },

  async 'sync/start'(msg, sender) {
    const res = await startSync(msg.source, msg.mode, sender);
    // The button on X: what twtdash reads is explained on its own page. (That page and the popup go there themselves.)
    if (res.needsConsent && sender?.url && X_PAGE.test(sender.url)) await openDashboard('#/welcome');
    return res;
  },

  async 'sync/claim'(_msg, sender) {
    const s = await syncStateItem.getValue();
    if (!isSyncActive(s) || !s.runId || sender.tab?.id !== s.tabId || !(await consentGivenAt())) return { task: null };
    const viewer = await viewerItem.getValue();
    const { complete, frontier } = await firstImport(s.source);
    const task: SyncTask = {
      runId: s.runId,
      source: s.source,
      mode: s.mode,
      viewerHandle: viewer?.handle,
      backfillComplete: complete,
      frontier,
      ownTab: !!s.ownTab,
      resumed: s.resumed,
    };
    await withSyncState(async () => {
      const now = await syncStateItem.getValue();
      if (now.runId === s.runId && now.status === 'starting') await syncStateItem.setValue({ ...now, status: 'running' });
    });
    return { task };
  },

  async 'sync/leaving'(msg, sender) {
    // A reload, or X moving to another address, brings a page that claims the run again.
    await sleep(LEAVE_GRACE_MS);
    const s = await syncStateItem.getValue();
    if (s.runId === msg.runId && isSyncActive(s) && sender.tab?.id === s.tabId && !(await isRunAlive(s))) await finishSync(msg.runId, 'stopped');
    return { ok: true };
  },

  async 'sync/progress'(msg) {
    await withSyncState(async () => {
      const s = await syncStateItem.getValue();
      if (s.runId !== msg.runId || !isSyncActive(s)) return;
      const status = msg.paused ? 'paused' : 'running';
      if (s.status !== status) await syncStateItem.setValue({ ...s, status });
    });
    return { ok: true };
  },

  async 'sync/finish'(msg) {
    await finishSync(msg.runId, msg.status, { reason: msg.reason, ended: msg.ended, frontier: msg.frontier, report: readReport(msg.report) });
    return { ok: true };
  },

  async 'sync/stop'(_msg, sender) {
    // The card on X speaks for its own tab only, not for a sync that has since started in another one.
    if (sender?.url && X_PAGE.test(sender.url) && sender.tab?.id !== (await syncStateItem.getValue()).tabId) return { ok: false };
    await stopSync();
    return { ok: true };
  },

  async 'wipe/begin'() {
    await stopSync();
    lastWipe = Date.now();
    justRemoved.clear();
    // Only for a background that is started again: this one knows.
    await wipedAtItem.setValue(lastWipe).catch(() => undefined);
    // What was being stored when the mark was set is deleted with the rest, once it is there.
    await Promise.allSettled([...storing]);
    // A login seen just before the first stop may have started the sync it was for.
    await stopSync();
    justRemoved.clear();
    return { ok: true };
  },

  async 'sync/focus'() {
    const s = await syncStateItem.getValue();
    if (s.tabId !== undefined && waitsForLogin(s)) return { ok: await showLogin(s) };
    if (!isSyncActive(s) || s.tabId === undefined) return { ok: false };
    if (!(await isRunAlive(s))) {
      await finishSync(s.runId!, 'stopped');
      return { ok: false };
    }
    return { ok: await focusTab(s.tabId) };
  },

  async 'sync/closeTab'(_msg, sender) {
    const s = await syncStateItem.getValue();
    const id = sender.tab?.id;
    if (id === undefined || id !== s.tabId || !s.ownTab || isSyncActive(s)) return { ok: false };
    await browser.tabs.remove(id).catch(() => undefined);
    return { ok: true };
  },

  async 'open/dashboard'(msg) {
    await openDashboard(typeof msg.hash === 'string' && /^#\//.test(msg.hash) ? msg.hash : '');
    return { ok: true };
  },

  async 'stats/get'() {
    const total = await db.bookmarks.count();
    const unread = await db.bookmarks.where('read').equals(0).count();
    // Index-only counts: no records are read or deserialized.
    const cats = await db.categories.toArray();
    const counts = await Promise.all(cats.map((c) => db.bookmarks.where('[archived+category]').equals([0, c.id]).count()));
    return {
      total,
      unread,
      categories: cats
        .map((c, i) => ({ id: c.id, count: counts[i]! }))
        .filter((x) => x.count > 0)
        .sort((a, b) => b.count - a.count),
    };
  },

  async 'library/finish'() {
    await finishChange();
    return { ok: true };
  },

  async 'library/recategorize'(msg) {
    await settled();
    return { updated: await recategorizeAll(msg.keepAi) };
  },
};

function handle(msg: Message, sender: Browser.runtime.MessageSender): Promise<unknown> {
  const fn = handlers[msg.type] as Handler<MessageType>;
  if (!Object.hasOwn(NOT_STORED, msg.type)) return fn(msg as never, sender);
  const job = notToBeStored(msg, sender).then((refused) => (refused ? NOT_STORED[msg.type as keyof typeof NOT_STORED] : fn(msg as never, sender)));
  storing.add(job);
  const done = () => void storing.delete(job);
  job.then(done, done);
  return job;
}

/** The messages that store something from X (or keep it for Undo), and the answer when it must not be stored. */
const NOT_STORED = {
  'capture/timeline': { count: 0, added: 0, updated: 0 },
  'capture/saved': { ok: false, isNew: false },
  'capture/removed': { ok: false },
  'capture/restore': { ok: false },
  'capture/folders': { ok: false },
  'capture/viewer': { ok: false },
};
/** Such messages being handled right now. */
const storing = new Set<Promise<unknown>>();
let lastWipe = 0;
/** The last scroll of a sync that was just stopped can still make X ask for one more page. */
const WIPE_GRACE_MS = 2500;

/** Not agreed to, or X was asked for it before that; or it is from before "Delete everything". */
async function notToBeStored(msg: Message & CaptureStamp, sender: Browser.runtime.MessageSender): Promise<boolean> {
  const consentAt = await consentGivenAt();
  if (!consentAt) return true;
  // A time in the future: the clock was set back since, and the two can't be compared.
  if (consentAt <= Date.now() && typeof msg.at === 'number' && msg.at < consentAt) return true;
  return fromBeforeWipe(msg, sender);
}

/** X was asked for this before the library was deleted: storing the answer would bring posts back. */
async function fromBeforeWipe(msg: Message & CaptureStamp, sender: Browser.runtime.MessageSender): Promise<boolean> {
  const wipedAt = Math.max(lastWipe, await wipedAtItem.getValue());
  // A mark in the future: the clock was set back since, and it says nothing any more.
  if (!wipedAt || wipedAt > Date.now() || typeof msg.at !== 'number') return false;
  if (msg.at <= wipedAt) return true;
  if (msg.type !== 'capture/timeline' || msg.at > wipedAt + WIPE_GRACE_MS) return false;
  const s = await syncStateItem.getValue();
  return !(isSyncActive(s) && sender.tab?.id === s.tabId);
}

/**
 * The first import of `source`: whether it has reached the end of the timeline, and how far down a
 * quick sync has to read. Runs recorded before this was tracked have no `ended` flag: a finished full
 * sync counts. Libraries from before frontiers get one worked out from their sync history, once.
 */
async function firstImport(source: Source): Promise<{ complete: boolean; frontier?: Frontier }> {
  const info = (await backfillItem.getValue())[source];
  if (info?.completedAt && info.frontier) return { complete: true, frontier: info.frontier };
  const runs = await db.syncRuns.toArray();
  const legacy = runs.find((r) => r.source === source && r.mode === 'full' && r.status === 'done' && r.ended === undefined);
  const completedAt = info?.completedAt ?? (legacy && (legacy.finishedAt ?? legacy.startedAt));
  if (!completedAt) return { complete: false };
  const saves: Array<{ id: string; savedAt: number; capturedAt: number }> = [];
  await db.bookmarks
    .where('sources')
    .equals(source)
    .each((b) => void saves.push({ id: b.id, savedAt: b.savedAt, capturedAt: b.capturedAt }));
  const frontier = frontierFromHistory(runs, source, info?.startedAt ?? completedAt, saves);
  await patchBackfill(source, { completedAt, frontier });
  return { complete: true, frontier };
}

async function patchBackfill(source: Source, patch: BackfillInfo) {
  const b = await backfillItem.getValue();
  await backfillItem.setValue({ ...b, [source]: { ...b[source], ...patch } });
}

async function focusTab(tabId: number): Promise<boolean> {
  const tab = await browser.tabs.update(tabId, { active: true }).catch(() => null);
  if (!tab) return false;
  if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  return true;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const LEAVE_GRACE_MS = 4000;
/** A tab that was just told to open X may take this long before its page can answer. */
const START_GRACE_MS = 30_000;
const PING_TIMEOUT_MS = 1500;

/**
 * Is a page still running this sync? The tab may have moved to another site, or its page may belong to
 * an earlier version of the extension: then nobody will ever report the end of the run.
 */
async function isRunAlive(s: SyncState): Promise<boolean> {
  if (s.tabId === undefined) return false;
  if (s.status === 'starting' && Date.now() - (s.startedAt ?? 0) < START_GRACE_MS) return true;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(700); // between two pages of the tab, nobody answers for a moment
    const tab = await browser.tabs.get(s.tabId).catch(() => null);
    if (!tab) return false;
    // Put to sleep by the browser: bringing it to the front loads it again, and it claims the run.
    if (tab.discarded) return true;
    const ping: SyncPing = { type: 'sync/ping' };
    const answer = await Promise.race([
      (browser.tabs.sendMessage(s.tabId, ping) as Promise<SyncPong | undefined>).catch(() => undefined),
      // A frozen page doesn't answer, but it is there.
      sleep(PING_TIMEOUT_MS).then((): SyncPong => ({ runId: s.runId })),
    ]);
    if (answer?.loading || (answer?.runId && answer.runId === s.runId)) return true;
  }
  return false;
}

/** Nobody waits for a login any more: it was cancelled, or its tab is gone. */
function stopWaitingForLogin() {
  return withSyncState(async () => {
    const s = await syncStateItem.getValue();
    if (!s.awaitingLogin) return;
    await syncStateItem.setValue({ ...s, awaitingLogin: undefined });
    // The card on X says that the sync starts by itself: not any more.
    if (s.tabId !== undefined) void browser.tabs.sendMessage(s.tabId, { type: 'sync/abort' }).catch(() => undefined);
  });
}

/** Bring the tab a sync waits in to the front, on X's login page. False when that tab is gone, or shows another site. */
async function showLogin(s: SyncState): Promise<boolean> {
  const tab = await browser.tabs.get(s.tabId!).catch(() => null);
  // Without the tabs permission, the address of any other site is missing. That page is the user's: never replace it.
  if (!tab?.url || !X_PAGE.test(tab.url)) return false;
  // Already there, perhaps with a name half typed: leave it alone.
  if (routeKind(new URL(tab.url).pathname) !== 'signedOut') {
    await browser.tabs.update(s.tabId!, { url: X_ORIGIN + loginPath(listPath(s.source)) }).catch(() => undefined);
  }
  return focusTab(s.tabId!);
}

/**
 * The tab to sync in. Reused instead of opening yet another X tab: the X tab
 * the request came from (the on-page Sync button, "Try again" on the card), or
 * the X tab an earlier sync opened, if it's still on X. Otherwise a new tab.
 */
async function pickSyncTab(previous: SyncState, sender?: Browser.runtime.MessageSender): Promise<{ id: number; own: boolean; url?: string } | null> {
  const from = sender?.tab;
  if (from?.id !== undefined && sender?.url && X_PAGE.test(sender.url)) {
    return { id: from.id, own: from.id === previous.tabId && !!previous.ownTab, url: sender.url };
  }
  if (previous.tabId !== undefined && previous.ownTab) {
    const tab = await browser.tabs.get(previous.tabId).catch(() => null);
    if (tab?.id !== undefined && tab.url && X_PAGE.test(tab.url)) return { id: tab.id, own: true, url: tab.url };
  }
  // A blank tab first, recorded as the sync tab before X loads: a fast page could
  // otherwise claim the run (or send its first page) before the state existed.
  const tab = await browser.tabs.create({ url: 'about:blank', active: true }).catch(() => null);
  return tab?.id === undefined ? null : { id: tab.id, own: true };
}

/** One start at a time: two quick presses must not open two runs. */
let starting: Promise<unknown> = Promise.resolve();
function startSync(source: Source, requested: SyncMode, sender?: Browser.runtime.MessageSender, loggedInAs?: string): Promise<MessageMap['sync/start']['res']> {
  const run = starting.then(() => startSyncNow(source, requested, sender, loggedInAs));
  starting = run.catch(() => undefined);
  return run;
}

/** `loggedInAs`: started by the login it was waiting for, not by a press. */
async function startSyncNow(source: Source, requested: SyncMode, sender?: Browser.runtime.MessageSender, loggedInAs?: string): Promise<MessageMap['sync/start']['res']> {
  if (!(await consentGivenAt())) return { ok: false, needsConsent: true };
  const current = await syncStateItem.getValue();
  // Cancelled, or started by a press, while this one was waiting its turn.
  if (loggedInAs && !waitsForLogin(current)) return { ok: false };
  if (isSyncActive(current)) {
    if ((await isRunAlive(current)) && (await focusTab(current.tabId!))) return { ok: true, mode: current.mode };
    if (current.runId) await finishSync(current.runId, 'stopped');
  }

  // Until a full import has reached the end, every sync is a full one: a quick
  // sync would stop at the posts already imported and miss everything older.
  const { complete } = await firstImport(source);
  const mode: SyncMode = complete ? requested : 'full';

  // Whichever of its sites X shows, the page there finds its own way (see the likes in x-bridge.content).
  const url = X_ORIGIN + listPath(source);
  const tab = await pickSyncTab(current, sender);
  if (!tab) return { ok: false, reason: 'couldNotOpen' };

  resetOrderCursor(source);
  const now = Date.now();
  const state: SyncState = {
    status: 'starting',
    runId: uid('run_'),
    source,
    mode,
    tabId: tab.id,
    ownTab: tab.own,
    startedAt: now,
    found: 0,
    added: 0,
    // Full resync, chosen from the menu: the way to get back posts removed from twtdash. An import that
    // is only being finished, or repeated for likes, leaves them out.
    restoreRemoved: complete && requested === 'full' && source === 'bookmark',
    resumed: loggedInAs ? true : undefined,
  };
  await syncStateItem.setValue(state);
  if (state.restoreRemoved) await undismissFolders();
  if (!complete) {
    const b = await backfillItem.getValue();
    if (!b[source]?.startedAt) await patchBackfill(source, { startedAt: now });
  }
  // Same address: reload, so the page starts fresh and claims the run.
  if (tab.url === url) await browser.tabs.reload(tab.id).catch(() => undefined);
  else await browser.tabs.update(tab.id, { url }).catch(() => undefined);
  await focusTab(tab.id);
  return { ok: true, mode };
}

async function stopSync() {
  const s = await syncStateItem.getValue();
  if (!isSyncActive(s) || !s.runId) return stopWaitingForLogin();
  // Tell the page to stop scrolling. Not waited for: a tab the browser has frozen never answers.
  if (s.tabId !== undefined) void browser.tabs.sendMessage(s.tabId, { type: 'sync/abort' }).catch(() => undefined);
  await finishSync(s.runId, 'stopped', { reason: 'userStopped' });
}

type FinishInfo = { reason?: SyncReason; ended?: boolean; frontier?: Frontier; report?: string };

function finishSync(runId: string, status: 'done' | 'stopped' | 'error', info: FinishInfo = {}) {
  return withSyncState(() => finishSyncNow(runId, status, info));
}

async function finishSyncNow(runId: string, status: 'done' | 'stopped' | 'error', { reason, ended, frontier, report }: FinishInfo) {
  const s = await syncStateItem.getValue();
  if (s.runId !== runId || !isSyncActive(s)) return;
  const finishedAt = Date.now();
  const done = status === 'done';
  const why = done ? undefined : reason;
  const reachedEnd = done && !!ended;
  // The history is nice to have; without it the run must still end, or no sync could start again.
  const record: SyncRun = {
    id: runId,
    source: s.source,
    mode: s.mode,
    startedAt: s.startedAt ?? finishedAt,
    finishedAt,
    found: s.found,
    added: s.added,
    status,
    reason: why,
    ended: reachedEnd,
    ...(s.skipped && { skipped: s.skipped }),
    ...(s.unread && { unread: s.unread }),
    ...(report && { report }),
  };
  await db.syncRuns.put(record).catch((err: unknown) => console.error('[twtdash] sync history', err));
  // Only a finished run counts as "synced"; a stopped or failed one never does.
  // Written before the state, so no screen ever sees "done" without its facts.
  if (done) {
    const last = await lastSyncItem.getValue();
    await lastSyncItem.setValue({ ...last, [s.source]: finishedAt });
    const info = (await backfillItem.getValue())[s.source];
    // Only a run that joined up with older coverage, or read everything, moves the frontier.
    const patch: BackfillInfo = { frontier: advanceFrontier(info?.frontier, frontier) };
    if (reachedEnd) Object.assign(patch, { startedAt: info?.startedAt ?? info?.completedAt ?? s.startedAt, completedAt: finishedAt });
    if (reachedEnd || info?.completedAt) await patchBackfill(s.source, patch);
  }
  // Only for the failure that every screen explains, with a way to cancel; a missing profile link is not one.
  // Once: a login that did not help must not start the same sync over and over.
  const awaitingLogin = why === 'loggedOut' && status === 'error' && !s.resumed ? true : undefined;
  await syncStateItem.setValue({ ...s, status, finishedAt, reason: why, ended: reachedEnd, report: report ? true : undefined, awaitingLogin, message: undefined });
}

/**
 * Focus an open dashboard tab (it answers `dashboard/focus` with its tab id —
 * this avoids needing the broad "tabs" permission) or open a new one.
 * Every open dashboard hears the question, so it names no address: only the tab that is then
 * brought to the front is sent to `hash`, and the others stay where they are.
 */
async function openDashboard(hash = '') {
  const url = browser.runtime.getURL(DASHBOARD_PATH) + hash;
  const reply = (await browser.runtime.sendMessage({ type: 'dashboard/focus' }).catch(() => null)) as { tabId?: number } | null | undefined;
  const tabId = reply?.tabId;
  if (tabId !== undefined) {
    // Asked in the page, a link that is already open applies again without loading everything anew.
    const went = !hash || (await browser.tabs.sendMessage(tabId, { type: 'dashboard/focus', hash }).catch(() => null));
    if (!went) await browser.tabs.update(tabId, { url }).catch(() => undefined);
    if (await focusTab(tabId)) return;
  }
  await browser.tabs.create({ url });
}

/** From the address bar: in this tab, or as the keys pressed with Enter ask, in another one. */
async function openFromBar(hash: string, where: 'here' | 'newTab' | 'behind') {
  const url = browser.runtime.getURL(DASHBOARD_PATH) + hash;
  if (where === 'here' && (await browser.tabs.update({ url }).catch(() => null))) return;
  await browser.tabs.create({ url, active: where !== 'behind' });
}

async function refreshBadge() {
  const [s, unseen] = await Promise.all([syncStateItem.getValue().catch(() => IDLE_SYNC), unseenItem.getValue().catch(() => 0)]);
  const action = browser.action ?? (browser as unknown as { browserAction: typeof browser.action }).browserAction;
  if (!action) return;
  await action.setBadgeBackgroundColor({ color: BADGE.color });
  // Not in every browser; those without it pick a readable colour themselves.
  await action.setBadgeTextColor?.({ color: BADGE.text });
  if (isSyncActive(s)) {
    await action.setBadgeText({ text: s.found > 999 ? `${Math.floor(s.found / 1000)}k` : s.found ? String(s.found) : '…' });
    return;
  }
  // It used to save from X, and waits for a yes before it goes on.
  const paused = !(await consentGivenAt()) && !!(await viewerItem.getValue().catch(() => null)) && !(await consentPutOffItem.getValue().catch(() => false));
  if (paused) {
    await action.setBadgeText({ text: '!' });
    return;
  }
  await action.setBadgeText({ text: unseen > 0 ? (unseen > 99 ? '99+' : String(unseen)) : '' });
}
