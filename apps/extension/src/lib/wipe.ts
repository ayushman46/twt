/**
 * "Delete everything" (Settings → Data). Removes every piece of library data
 * twtdash keeps in this browser; settings, the NVIDIA key and the license go
 * too only when asked. Nothing on X is touched.
 */
import { libraryMarkItem, updatedItem } from './after-update';
import { aiPermissions } from './ai-config';
import { browser } from 'wxt/browser';
import { withdrawConsent } from './consent';
import { db, defaultCategories } from './db';
import { invalidateCategories } from './ingest';
import { send } from './messages';
import { recallPrefsItem, recallSessionItem, recallStatsItem } from './recall';
import { overlayStringsItem } from '@/i18n/overlay-en';
import { backfillItem, lastSyncItem, settingsItem, syncStateItem, unseenItem, viewerItem } from './storage';
import { updateStateItem } from './update-check';
import { savedSearchesItem } from './saved-searches';
import { announceWipe, sweep } from './wipe-signal';
import { wipedAtItem } from './wiped-at';

/** sessionStorage key for a one-off message the dashboard shows after it reloads (set once the wipe is done). */
export const FLASH_KEY = 'twtdash:flash';

export interface WipeOptions {
  /** Also remove settings (incl. the NVIDIA key and the Pro license) and on-device preferences. */
  includeSettings?: boolean;
}

/** Every twtdash key (preferences like the sidebar layout or voice language). Shelf's own are written with a dot. */
const ANY_KEY = /^twtdash[:.]/;

export async function wipeEverything(opts: WipeOptions = {}): Promise<void> {
  // First, so that nothing more comes in from X; it is asked again before the next sync.
  await withdrawConsent().catch(() => undefined);
  // A running sync, or a page X is still loading, would write posts straight back.
  await send('wipe/begin', {}).catch(() => wipedAtItem.setValue(Date.now())).catch(() => undefined);
  await db.transaction('rw', [db.bookmarks, db.collections, db.syncRuns, db.recall, db.categories, db.dismissed, db.linkMarks, db.papers, db.journal], async () => {
    await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.syncRuns.clear(), db.recall.clear(), db.categories.clear(), db.dismissed.clear(), db.linkMarks.clear(), db.papers.clear(), db.journal.clear()]);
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
    libraryMarkItem.removeValue(),
    updatedItem.removeValue(),
    savedSearchesItem.removeValue(),
  ]);

  if (opts.includeSettings) {
    sweep(globalThis.localStorage, ANY_KEY);
    sweep(globalThis.sessionStorage, ANY_KEY);
    await Promise.all([settingsItem.removeValue(), recallPrefsItem.removeValue(), updateStateItem.removeValue(), overlayStringsItem.removeValue()]);
    // What was granted for AI (NVIDIA's address, and in Firefox the consent to send posts): give it back too.
    try {
      const granted = aiPermissions('byok');
      if (granted) await browser.permissions?.remove?.(granted);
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
