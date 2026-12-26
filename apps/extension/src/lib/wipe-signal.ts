/**
 * "Delete everything" happens in one tab; other dashboard tabs hold copies of the library too (Undo, the
 * Ask conversation, translations). Whoever keeps such a copy registers here to drop it: called in the tab
 * that wiped, and in every other open one.
 */

/** localStorage/sessionStorage keys that hold library-derived data (Ask answers, translations, unsaved words, past searches, AI sorting progress, which lists the sidebar had). */
export const DATA_KEY = /^twtdash:(ask:|tr:|draft:|ai-run$|sidebar-shape$|home$|popup-stats$|recent-searches$)/;

export function sweep(store: Storage | undefined, re: RegExp) {
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && re.test(k)) keys.push(k);
    }
    for (const k of keys) store.removeItem(k);
  } catch {
    /* storage blocked: nothing to remove */
  }
}

const listeners = new Set<() => void>();

/** Forget something when the library is deleted. Returns a function that stops listening. */
export function onWipe(forget: () => void): () => void {
  listeners.add(forget);
  return () => void listeners.delete(forget);
}

function forgetAll() {
  for (const forget of [...listeners]) {
    try {
      forget();
    } catch {
      /* one that fails must not keep the others from forgetting */
    }
  }
  // After the listeners: they stop work that could still write.
  sweep(globalThis.localStorage, DATA_KEY);
  sweep(globalThis.sessionStorage, DATA_KEY);
}

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('twtdash:wipe');
if (channel) {
  channel.onmessage = forgetAll;
  // Node (tests): don't keep the process alive.
  (channel as { unref?: () => void }).unref?.();
}

export function announceWipe() {
  forgetAll();
  channel?.postMessage('wiped');
}
