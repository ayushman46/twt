/**
 * "Delete everything" (Settings → Data). Removes every piece of library data
 * twtdash keeps in this browser; settings, the NVIDIA key and the license go
 * too only when asked. Nothing on X is touched.
 */
import { browser } from 'wxt/browser';
import { db, defaultCategories } from './db';
import { invalidateCategories } from './ingest';
import { recallPrefsItem, recallSessionItem, recallStatsItem } from './recall';
import { overlayStringsItem } from '@/i18n/overlay-en';
import { backfillItem, isSyncActive, lastSyncItem, settingsItem, syncStateItem, unseenItem, viewerItem } from './storage';
import { updateStateItem } from './update-check';
import { announceWipe, sweep } from './wipe-signal';

/** sessionStorage key for a one-off message the dashboard shows after it reloads (set once the wipe is done). */
export const FLASH_KEY = 'twtdash:flash';

export interface WipeOptions {
  /** Also remove settings (incl. the NVIDIA key and the Pro license) and on-device preferences. */
  includeSettings?: boolean;
}

/** Every twtdash key (preferences like the sidebar layout or voice language). */
const ANY_KEY = /^twtdash:/;

export async function wipeEverything(opts: WipeOptions = {}): Promise<void> {
  // A running sync would write posts straight back: stop it first.
  if (isSyncActive(await syncStateItem.getValue())) {
    try {
      await browser.runtime.sendMessage({ type: 'sync/stop' });
    } catch {
      /* no background to tell: the state is cleared below either way */
    }
  }
  await db.transaction('rw', [db.bookmarks, db.collections, db.syncRuns, db.recall, db.categories, db.dismissed], async () => {
    await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.syncRuns.clear(), db.recall.clear(), db.categories.clear(), db.dismissed.clear()]);
    // Built-in categories come back with their default names and order.
    await db.categories.bulkAdd(defaultCategories());
  });
  invalidateCategories();
  // Undo, the Ask conversation and saved answers, here and in other open tabs.
  announceWipe();

  await Promise.all([
    recallSessionItem.removeValue(),
    recallStatsItem.removeValue(),
    lastSyncItem.removeValue(),
    viewerItem.removeValue(),
    unseenItem.removeValue(),
    syncStateItem.removeValue(),
    backfillItem.removeValue(),
  ]);

  if (opts.includeSettings) {
    sweep(globalThis.localStorage, ANY_KEY);
    sweep(globalThis.sessionStorage, ANY_KEY);
    await Promise.all([settingsItem.removeValue(), recallPrefsItem.removeValue(), updateStateItem.removeValue(), overlayStringsItem.removeValue()]);
    // The NVIDIA permission was granted for the key; give it back too.
    try {
      await browser.permissions?.remove?.({ origins: ['https://integrate.api.nvidia.com/*'] });
    } catch {
      /* not granted, or not supported here */
    }
  }
}

/** Counts shown in the confirmation dialog. */
export async function wipeSummary(): Promise<{ posts: number; collections: number; customCategories: number; recallCards: number; syncRuns: number }> {
  const [posts, collections, customCategories, recallCards, syncRuns] = await Promise.all([
    db.bookmarks.count(),
    db.collections.count(),
    db.categories.filter((c) => !c.builtin).count(),
    db.recall.count(),
    db.syncRuns.count(),
  ]);
  return { posts, collections, customCategories, recallCards, syncRuns };
}
