/**
 * May twtdash read x.com? The manifest asks for it, but people can take it away: "Site access: on click" in Chrome, the
 * switch behind the toolbar button in Firefox. Then X opens as usual and nothing of twtdash runs in it.
 */
import { browser } from 'wxt/browser';
import { wantedSyncItem, type SyncMode } from './storage';
import type { Source } from './types';

const X_SITE = { origins: ['https://x.com/*'] };

export async function hasXAccess(): Promise<boolean> {
  try {
    return await browser.permissions.contains(X_SITE);
  } catch {
    return true; // No permissions API here (the preview): the sync itself reports any problem.
  }
}

/**
 * Ask for it. Call this first thing in a click: browsers show the question only then, and not when it is granted already.
 * `wanted`: from the popup, which the question closes; the background starts this sync then (see permissions.onAdded there).
 */
export async function requestXAccess(wanted?: { source: Source; mode: SyncMode }): Promise<void> {
  try {
    // Asked before anything is waited for: Firefox forgets the click then.
    const asked = browser.permissions.request(X_SITE);
    // Without one, a sync the popup wanted before (and was refused) is not wanted any more.
    await (wanted ? wantedSyncItem.setValue({ ...wanted, at: Date.now() }) : wantedSyncItem.removeValue()).catch(() => undefined);
    await asked;
  } catch {
    /* not in a click, or no permissions API: the background looks again before it opens X */
  }
  // Still here: whoever asked goes on.
  if (wanted) await wantedSyncItem.removeValue().catch(() => undefined);
}
