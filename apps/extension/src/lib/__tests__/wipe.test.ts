import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { overlayStringsItem } from '@/i18n/overlay-en';
import { libraryMarkItem, updatedItem } from '../after-update';
import { db, ensureCategories } from '../db';
import { ingestTweets } from '../ingest';
import { MessageError, send } from '../messages';
import { normalizeTweet } from '../parse';
import { recallPrefsItem, recallSessionItem, recallStatsItem } from '../recall';
import { DEFAULT_SETTINGS, IDLE_SYNC, backfillItem, getSettings, lastSyncItem, settingsItem, syncStateItem, unseenItem, updateSettings, viewerItem } from '../storage';
import { savedSearchesItem } from '../saved-searches';
import { wipeEverything, wipeSummary } from '../wipe';
import { cardTweet } from './fixtures';

/** A minimal Storage for node (the dashboard has the real one). */
class MemoryStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
}

async function fill() {
  const t = normalizeTweet(cardTweet)!;
  await ingestTweets([{ tweet: t }], { source: 'bookmark' });
  await db.bookmarks.update(t.id, { note: 'mine', tags: ['keep'], starred: 1 });
  await db.collections.add({ id: 'col_1', name: 'Reading', emoji: '', color: '#000', createdAt: 1, order: 0 });
  await db.categories.add({ id: 'cat_custom', name: 'Mine', emoji: '', color: '#000', description: '', keywords: '', builtin: false, enabled: true, order: 99 });
  await db.categories.update('ai', { name: 'Renamed' });
  await db.syncRuns.add({ id: 'run_1', source: 'bookmark', mode: 'full', startedAt: 1, found: 1, added: 1, status: 'done' });
  await db.recall.add({ id: t.id, due: 1, state: 0 } as never);
  await db.linkMarks.put({ id: 'arxiv:1706.03762', read: 1, at: 1 });
  await db.papers.put({ id: '10.48550/arxiv.1706.03762', at: 1, kind: 'preprint', authors: [{ name: 'A' }] });
  await lastSyncItem.setValue({ bookmark: 5, like: null });
  await backfillItem.setValue({ bookmark: { startedAt: 1, completedAt: 5 } });
  await syncStateItem.setValue({ ...IDLE_SYNC, status: 'done', runId: 'run_1' });
  await viewerItem.setValue({ handle: 'me', seenAt: 1 });
  await unseenItem.setValue(3);
  await updatedItem.setValue({ from: '1.4.0', to: '1.5.0' } as never);
  await libraryMarkItem.setValue({ n: 1 } as never);
  await savedSearchesItem.setValue([{ id: 's1', name: 'Mine', q: 'maya' }] as never);
  await recallSessionItem.setValue({} as never);
  await recallStatsItem.setValue({ ...(await recallStatsItem.getValue()), totalReviews: 4 });
  await updateSettings({ theme: 'dark', ai: { ...DEFAULT_SETTINGS.ai, provider: 'byok', apiKey: 'nvapi-test' } });
  await overlayStringsItem.setValue({ locale: 'hi-IN', strings: {} });
  localStorage.setItem('twtdash:ask:history', '[1]');
  localStorage.setItem('twtdash:tr:123', 'x');
  localStorage.setItem('twtdash:ai-run', '{}');
  localStorage.setItem('twtdash:home', '{}');
  localStorage.setItem('twtdash:popup-stats', '{}');
  localStorage.setItem('twtdash:sidebar-collapsed', '{}');
  localStorage.setItem('twtdash:recent-searches', '["maya"]');
  localStorage.setItem('twtdash.shelf.sort', 'az');
  localStorage.setItem('other-app', 'stay');
  sessionStorage.setItem('twtdash:ask:session', '[1]');
}

beforeEach(async () => {
  fakeBrowser.reset();
  Object.assign(globalThis, { localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage() });
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.syncRuns.clear(), db.recall.clear()]);
  await ensureCategories();
});

describe('Delete everything', () => {
  it('the summary counts what will go', async () => {
    await fill();
    expect(await wipeSummary()).toEqual({ posts: 1, collections: 1, customCategories: 1, recallCards: 1, syncRuns: 1 });
  });

  it('removes every piece of library data, and keeps settings unless asked', async () => {
    await fill();
    await wipeEverything();
    expect(await wipeSummary()).toEqual({ posts: 0, collections: 0, customCategories: 0, recallCards: 0, syncRuns: 0 });
    expect(await db.linkMarks.count()).toBe(0);
    expect(await db.papers.count()).toBe(0);
    expect(await updatedItem.getValue()).toBeNull();
    expect(await libraryMarkItem.getValue()).toBeNull();
    expect(await savedSearchesItem.getValue()).toEqual([]);
    // Built-in categories are back to their defaults.
    expect((await db.categories.get('ai'))!.name).not.toBe('Renamed');
    expect(await db.categories.count()).toBeGreaterThan(5);
    // No trace of the old library in sync state: the next sync is a first import again.
    expect(await lastSyncItem.getValue()).toEqual({ bookmark: null, like: null });
    expect(await backfillItem.getValue()).toEqual({});
    expect(await syncStateItem.getValue()).toEqual(IDLE_SYNC);
    expect(await viewerItem.getValue()).toBeNull();
    expect(await unseenItem.getValue()).toBe(0);
    expect(await recallSessionItem.getValue()).toBeNull();
    expect((await recallStatsItem.getValue()).totalReviews).toBe(0);
    // Answers and translations derived from the posts go; preferences stay.
    expect(localStorage.getItem('twtdash:ask:history')).toBeNull();
    expect(localStorage.getItem('twtdash:tr:123')).toBeNull();
    expect(localStorage.getItem('twtdash:ai-run')).toBeNull();
    expect(localStorage.getItem('twtdash:home')).toBeNull();
    expect(localStorage.getItem('twtdash:popup-stats')).toBeNull();
    expect(sessionStorage.getItem('twtdash:ask:session')).toBeNull();
    // Past searches say what was in the library; how Shelf is sorted does not.
    expect(localStorage.getItem('twtdash:recent-searches')).toBeNull();
    expect(localStorage.getItem('twtdash.shelf.sort')).toBe('az');
    expect(localStorage.getItem('twtdash:sidebar-collapsed')).toBe('{}');
    expect(localStorage.getItem('other-app')).toBe('stay');
    const s = await getSettings();
    expect(s.theme).toBe('dark');
    expect(s.ai.apiKey).toBe('nvapi-test');
  });

  it('with "also reset settings", the key, licence and preferences go too', async () => {
    await fill();
    await wipeEverything({ includeSettings: true });
    expect(await settingsItem.getValue()).toEqual(DEFAULT_SETTINGS);
    expect((await getSettings()).ai.apiKey).toBe('');
    expect(await recallPrefsItem.getValue()).toEqual(recallPrefsItem.fallback);
    expect(await overlayStringsItem.getValue()).toBeNull();
    expect(localStorage.getItem('twtdash:sidebar-collapsed')).toBeNull();
    expect(localStorage.getItem('twtdash.shelf.sort')).toBeNull();
    expect(localStorage.getItem('other-app')).toBe('stay');
    // Nothing of ours is left in extension storage.
    expect(Object.keys(await fakeBrowser.storage.local.get(null))).toEqual([]);
  });
});

describe('send()', () => {
  it('turns a missing or broken answer into a MessageError, never a raw exception', async () => {
    // Nobody is listening (the extension was reloaded, or the background never started).
    await expect(send('sync/stop', {})).rejects.toBeInstanceOf(MessageError);
    await expect(send('sync/stop', {})).rejects.toMatchObject({ code: 'unavailable', type: 'sync/stop' });

    let reply: unknown;
    fakeBrowser.runtime.onMessage.addListener(((_msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void) => {
      sendResponse(reply);
      return true;
    }) as never);
    reply = undefined;
    await expect(send('sync/stop', {})).rejects.toMatchObject({ code: 'no-response' });
    reply = { error: 'TypeError: boom' };
    await expect(send('sync/stop', {})).rejects.toMatchObject({ code: 'failed' });
    reply = { ok: true };
    await expect(send('sync/stop', {})).resolves.toEqual({ ok: true });
  });
});
