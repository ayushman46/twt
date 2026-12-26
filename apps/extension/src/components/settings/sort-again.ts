/** "Sort again" (Settings → Categories): whether the library still has to be sorted after a change, and what to say when nothing moved. */
import { useSyncExternalStore } from 'react';
import { t } from '@/i18n/core';
import { HAS_AI } from '@/lib/build';
import { readLocal, writeLocal } from '@/lib/ai-config';
import type { Bookmark } from '@/lib/types';
import { onWipe } from '@/lib/wipe-signal';

/** Kept on the device, so that the reminder is still there after leaving the section or closing the tab. */
const KEY = 'twtdash:sort-needed';
const listeners = new Set<() => void>();

export const sortNeeded = (): boolean => readLocal<{ at: number }>(KEY).at !== undefined;

export function setSortNeeded(needed: boolean): void {
  writeLocal(KEY, needed ? { at: Date.now() } : null);
  for (const l of listeners) l();
}
// The categories go with the library.
onWipe(() => setSortNeeded(false));

function subscribe(fn: () => void) {
  listeners.add(fn);
  // Changed or sorted in another tab.
  window.addEventListener('storage', fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', fn);
  };
}
export const useSortNeeded = (): boolean => useSyncExternalStore(subscribe, sortNeeded, sortNeeded);

/** Nothing moved: because everything is in place, or because posts sorted by AI were left out. */
export function nothingMoved(posts: readonly Pick<Bookmark, 'categorySource'>[], keepAi: boolean): { text: string; done: boolean } {
  if (HAS_AI && keepAi) {
    const count = posts.filter((b) => b.categorySource === 'ai').length;
    if (count) return { text: t('settings.alreadySortedKeepAi', { count }), done: false };
  }
  return { text: t('settings.alreadySorted'), done: true };
}
