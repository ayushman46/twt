import { browser, type Browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { db, ensureCategories, uid } from '@/lib/db';
import { ingestTweets, recategorizeAll, removeSource, resetOrderCursor } from '@/lib/ingest';
import type { Message, MessageMap, MessageType, SyncTask } from '@/lib/messages';
import {
  backfillItem,
  getSettings,
  IDLE_SYNC,
  isSyncActive,
  lastSyncItem,
  syncStateItem,
  unseenItem,
  viewerItem,
  type SyncMode,
  type SyncState,
} from '@/lib/storage';
import type { Collection, Source, SyncReason } from '@/lib/types';

const DASHBOARD_PATH = '/dashboard.html';
const X_PAGE = /^https:\/\/(x|twitter)\.com\//;

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(async ({ reason }) => {
    await ensureCategories();
    if (reason === 'install') await openDashboard('#/welcome');
  });

  browser.runtime.onStartup.addListener(async () => {
    await ensureCategories();
    const s = await syncStateItem.getValue();
    if (isSyncActive(s) && s.runId) await finishSync(s.runId, 'stopped', { reason: 'browserClosed' });
    await refreshBadge();
  });

  browser.commands?.onCommand.addListener((command) => {
    if (command === 'open-dashboard') void openDashboard();
  });

  browser.tabs.onRemoved.addListener(async (tabId) => {
    const s = await syncStateItem.getValue();
    if (isSyncActive(s) && s.tabId === tabId) await finishSync(s.runId!, 'stopped', { reason: 'tabClosed' });
  });

  browser.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    const msg = raw as Message;
    // Messages meant for extension pages (e.g. dashboard/focus) are not ours.
    if (!msg || typeof msg.type !== 'string' || !(msg.type in handlers)) return false;
    handle(msg, sender).then(sendResponse, (err: unknown) => {
      console.error('[twtdash]', msg.type, err);
      sendResponse({ error: err instanceof Error ? err.message : String(err) });
    });
    return true;
  });

  unseenItem.watch(() => void refreshBadge());
  syncStateItem.watch(() => void refreshBadge());
  void refreshBadge();
});

type Handler<T extends MessageType> = (msg: Message<T>, sender: Browser.runtime.MessageSender) => Promise<MessageMap[T]['res']>;
type Handlers = { [T in MessageType]: Handler<T> };

/** Serializes read-modify-write updates of the sync state (batches can arrive concurrently). */
let syncStateLock: Promise<unknown> = Promise.resolve();
function withSyncState<T>(fn: () => Promise<T>): Promise<T> {
  const run = syncStateLock.then(fn, fn);
  syncStateLock = run.catch(() => undefined);
  return run;
}

const handlers: Handlers = {
  async 'capture/timeline'(msg, sender) {
    const state = await syncStateItem.getValue();
    const isSyncTab = isSyncActive(state) && sender.tab?.id === state.tabId;
    let collectionId: string | undefined;
    if (msg.folderId) collectionId = (await ensureFolderCollection(msg.folderId))?.id;
    const res = await ingestTweets(msg.tweets, { source: msg.source, collectionId });
    if (res.added) await unseenItem.setValue((await unseenItem.getValue()) + res.added);
    if (isSyncTab) {
      await withSyncState(async () => {
        const latest = await syncStateItem.getValue();
        if (latest.runId !== state.runId || !isSyncActive(latest)) return;
        // A batch doesn't un-pause the run: only the page knows whether it's in front.
        const status = latest.status === 'starting' ? 'running' : latest.status;
        await syncStateItem.setValue({ ...latest, status, found: latest.found + res.count, added: latest.added + res.added });
      });
    }
    return { count: res.count, added: res.added, updated: res.updated };
  },

  async 'capture/saved'(msg) {
    const settings = await getSettings();
    if (msg.source === 'like' && !settings.captureLikes) return { ok: false, isNew: false };
    let collectionId: string | undefined;
    if (msg.folderId) collectionId = (await ensureFolderCollection(msg.folderId))?.id;
    if (!msg.tweet) {
      // Nothing to store yet — keep the id so the next sync fills it in.
      return { ok: false, isNew: false };
    }
    const res = await ingestTweets([{ tweet: msg.tweet }], { source: msg.source, partial: msg.partial, collectionId, savedNow: true });
    if (res.added) await unseenItem.setValue((await unseenItem.getValue()) + res.added);
    const saved = await db.bookmarks.get(msg.tweet.id);
    const cat = saved ? await db.categories.get(saved.category) : undefined;
    return { ok: true, isNew: res.added > 0, category: cat ? { id: cat.id, name: cat.name, builtin: cat.builtin } : undefined };
  },

  async 'capture/removed'(msg) {
    const settings = await getSettings();
    if (msg.source === 'like' && !settings.captureLikes) return { ok: false };
    const result = await removeSource(msg.tweetId, msg.source, settings.mirrorDeletions);
    return { ok: true, result };
  },

  async 'capture/undo'(msg) {
    // Same rule as un-bookmarking on X: a post the user had already organized stays.
    const result = await removeSource(msg.tweetId, msg.source, true);
    if (result === 'removed') await unseenItem.setValue(Math.max(0, (await unseenItem.getValue()) - 1));
    return { ok: true };
  },

  async 'capture/folders'(msg) {
    for (const f of msg.folders) await ensureFolderCollection(f.id, f.name);
    return { ok: true };
  },

  async 'capture/viewer'(msg) {
    if (msg.handle) await viewerItem.setValue({ handle: msg.handle, seenAt: Date.now() });
    return { ok: true };
  },

  async 'sync/start'(msg, sender) {
    return startSync(msg.source, msg.mode, sender);
  },

  async 'sync/claim'(_msg, sender) {
    const s = await syncStateItem.getValue();
    if (!isSyncActive(s) || !s.runId || sender.tab?.id !== s.tabId) return { task: null };
    const viewer = await viewerItem.getValue();
    const task: SyncTask = {
      runId: s.runId,
      source: s.source,
      mode: s.mode,
      viewerHandle: viewer?.handle,
      backfillComplete: await isBackfillComplete(s.source),
      ownTab: !!s.ownTab,
    };
    if (s.status === 'starting') await syncStateItem.setValue({ ...s, status: 'running' });
    return { task };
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
    await finishSync(msg.runId, msg.status, { reason: msg.reason, ended: msg.ended });
    return { ok: true };
  },

  async 'sync/stop'() {
    const s = await syncStateItem.getValue();
    if (isSyncActive(s) && s.runId) {
      if (s.tabId !== undefined) {
        // Tell the page to stop scrolling; it reports back via sync/finish.
        await browser.tabs.sendMessage(s.tabId, { type: 'sync/abort' }).catch(() => undefined);
      }
      await finishSync(s.runId, 'stopped', { reason: 'userStopped' });
    }
    return { ok: true };
  },

  async 'sync/focus'() {
    const s = await syncStateItem.getValue();
    if (!isSyncActive(s) || s.tabId === undefined) return { ok: false };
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
    await openDashboard(msg.hash);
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

  async 'library/recategorize'(msg) {
    return { updated: await recategorizeAll(msg.keepAi) };
  },
};

function handle(msg: Message, sender: Browser.runtime.MessageSender): Promise<unknown> {
  const fn = handlers[msg.type] as Handler<MessageType>;
  return fn(msg as never, sender);
}

async function ensureFolderCollection(folderId: string, name?: string): Promise<Collection | undefined> {
  if (!folderId) return undefined;
  const existing = await db.collections.where('xFolderId').equals(folderId).first();
  if (existing) {
    if (name && existing.name !== name) await db.collections.update(existing.id, { name });
    return existing;
  }
  const count = await db.collections.count();
  const col: Collection = {
    id: uid('col_'),
    name: name ?? 'X folder',
    emoji: '',
    icon: 'folder',
    color: '#7C5CFF',
    description: 'Imported from your X bookmark folders',
    xFolderId: folderId,
    createdAt: Date.now(),
    order: count,
  };
  await db.collections.add(col);
  return col;
}

/**
 * A full import of `source` has reached the end of the timeline. Runs recorded
 * before this was tracked have no `ended` flag: a finished full sync counts.
 */
async function isBackfillComplete(source: Source): Promise<boolean> {
  const b = await backfillItem.getValue();
  if (b[source]?.completedAt) return true;
  const legacy = await db.syncRuns.filter((r) => r.source === source && r.mode === 'full' && r.status === 'done' && r.ended === undefined).first();
  if (!legacy) return false;
  await backfillItem.setValue({ ...b, [source]: { ...b[source], completedAt: legacy.finishedAt ?? legacy.startedAt } });
  return true;
}

async function focusTab(tabId: number): Promise<boolean> {
  const tab = await browser.tabs.update(tabId, { active: true }).catch(() => null);
  if (!tab) return false;
  if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  return true;
}

function syncUrl(source: Source, handle?: string): string {
  if (source === 'bookmark') return 'https://x.com/i/bookmarks';
  return handle ? `https://x.com/${handle}/likes` : 'https://x.com/home';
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

async function startSync(source: Source, requested: SyncMode, sender?: Browser.runtime.MessageSender): Promise<MessageMap['sync/start']['res']> {
  const current = await syncStateItem.getValue();
  if (isSyncActive(current) && current.tabId !== undefined && (await focusTab(current.tabId))) return { ok: true, mode: current.mode };

  // Until a full import has reached the end, every sync is a full one: a quick
  // sync would stop at the posts already imported and miss everything older.
  const complete = await isBackfillComplete(source);
  const mode: SyncMode = complete ? requested : 'full';

  const viewer = await viewerItem.getValue();
  const url = syncUrl(source, viewer?.handle);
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
  };
  await syncStateItem.setValue(state);
  if (!complete) {
    const b = await backfillItem.getValue();
    if (!b[source]?.startedAt) await backfillItem.setValue({ ...b, [source]: { ...b[source], startedAt: now } });
  }
  // Same address: reload, so the page starts fresh and claims the run.
  if (tab.url === url) await browser.tabs.reload(tab.id).catch(() => undefined);
  else await browser.tabs.update(tab.id, { url }).catch(() => undefined);
  await focusTab(tab.id);
  return { ok: true, mode };
}

type FinishInfo = { reason?: SyncReason; ended?: boolean };

function finishSync(runId: string, status: 'done' | 'stopped' | 'error', info: FinishInfo = {}) {
  return withSyncState(() => finishSyncNow(runId, status, info));
}

async function finishSyncNow(runId: string, status: 'done' | 'stopped' | 'error', { reason, ended }: FinishInfo) {
  const s = await syncStateItem.getValue();
  if (s.runId !== runId || !isSyncActive(s)) return;
  const finishedAt = Date.now();
  const done = status === 'done';
  const why = done ? undefined : reason;
  const reachedEnd = done && !!ended;
  await db.syncRuns.put({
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
  });
  // Only a finished run counts as "synced"; a stopped or failed one never does.
  // Written before the state, so no screen ever sees "done" without its facts.
  if (done) {
    const last = await lastSyncItem.getValue();
    await lastSyncItem.setValue({ ...last, [s.source]: finishedAt });
    if (reachedEnd) {
      const b = await backfillItem.getValue();
      await backfillItem.setValue({ ...b, [s.source]: { startedAt: b[s.source]?.startedAt ?? s.startedAt, completedAt: finishedAt } });
    }
  }
  await syncStateItem.setValue({ ...s, status, finishedAt, reason: why, ended: reachedEnd, message: undefined });
}

/**
 * Focus an open dashboard tab (it answers `dashboard/focus` with its tab id —
 * this avoids needing the broad "tabs" permission) or open a new one.
 */
async function openDashboard(hash = '') {
  const reply = (await browser.runtime.sendMessage({ type: 'dashboard/focus', hash }).catch(() => null)) as
    | { tabId?: number; windowId?: number }
    | null
    | undefined;
  if (reply?.tabId !== undefined) {
    await browser.tabs.update(reply.tabId, { active: true });
    if (reply.windowId !== undefined) await browser.windows.update(reply.windowId, { focused: true }).catch(() => undefined);
    return;
  }
  await browser.tabs.create({ url: browser.runtime.getURL(DASHBOARD_PATH) + hash });
}

async function refreshBadge() {
  const [s, unseen] = await Promise.all([syncStateItem.getValue().catch(() => IDLE_SYNC), unseenItem.getValue().catch(() => 0)]);
  const action = browser.action ?? (browser as unknown as { browserAction: typeof browser.action }).browserAction;
  if (!action) return;
  if (isSyncActive(s)) {
    await action.setBadgeBackgroundColor({ color: '#7C5CFF' });
    await action.setBadgeText({ text: s.found > 999 ? `${Math.floor(s.found / 1000)}k` : s.found ? String(s.found) : '…' });
    return;
  }
  await action.setBadgeBackgroundColor({ color: '#7C5CFF' });
  await action.setBadgeText({ text: unseen > 0 ? (unseen > 99 ? '99+' : String(unseen)) : '' });
}
