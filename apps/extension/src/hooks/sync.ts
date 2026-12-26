import { useMemo, useSyncExternalStore } from 'react';
import { consentItem, consentPutOffItem } from '@/lib/consent';
import { backfillItem, IDLE_SYNC, lastSyncItem, LOGIN_WAIT_MS, syncStateItem, viewerItem, waitsForLogin, type Backfill, type SyncState } from '@/lib/storage';
import { needsFirstImport, syncView, type LastSync, type SyncView } from '@/lib/sync-status';

/**
 * Everything the sync status is derived from, read once per page and shared.
 * A component that mounts later starts from the known values, so it never
 * flashes "Not synced yet" while storage is being read.
 */
export interface SyncSnapshot {
  state: SyncState;
  last: LastSync;
  backfill: Backfill;
  /** When X last showed a page of somebody logged in. */
  viewer: { seenAt: number } | null;
  /** When the user agreed that twtdash reads X (see lib/consent); 0: not yet. */
  consent: number;
  /** They pressed "Not now" on the notice about it. */
  consentPutOff: boolean;
  /** False until storage has been read: say nothing about syncing before that. */
  loaded: boolean;
}

let snap: SyncSnapshot = { state: IDLE_SYNC, last: { bookmark: null, like: null }, backfill: {}, viewer: null, consent: 0, consentPutOff: false, loaded: false };
const listeners = new Set<() => void>();
let started = false;
let expiry: ReturnType<typeof setTimeout> | undefined;

function set(patch: Partial<SyncSnapshot>) {
  snap = { ...snap, ...patch };
  // A login is waited for only so long: after that the screens must stop promising a sync that starts by itself.
  clearTimeout(expiry);
  if (waitsForLogin(snap.state)) expiry = setTimeout(() => set({}), snap.state.finishedAt! + LOGIN_WAIT_MS - Date.now() + 50);
  for (const l of listeners) l();
}

function start() {
  if (started) return;
  started = true;
  syncStateItem.watch((state) => set({ state }));
  lastSyncItem.watch((last) => set({ last }));
  backfillItem.watch((backfill) => set({ backfill }));
  viewerItem.watch((viewer) => set({ viewer }));
  consentItem.watch((consent) => set({ consent }));
  consentPutOffItem.watch((consentPutOff) => set({ consentPutOff }));
  void Promise.all([syncStateItem.getValue(), lastSyncItem.getValue(), backfillItem.getValue(), viewerItem.getValue(), consentItem.getValue(), consentPutOffItem.getValue()]).then(
    ([state, last, backfill, viewer, consent, consentPutOff]) => set({ state, last, backfill, viewer, consent, consentPutOff, loaded: true }),
    () => set({ loaded: true }),
  );
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useSyncSnapshot(): SyncSnapshot {
  return useSyncExternalStore(subscribe, () => snap);
}

/** Whether the user still has to agree before anything is read from X. Null until that is known. */
export function useNeedsConsent(): boolean | null {
  const s = useSyncSnapshot();
  return s.loaded ? !(s.consent > 0) : null;
}

/** The sync status to show, whether it is known yet, and whether the next bookmark sync is the first import. */
export function useSyncView(): SyncView & { loaded: boolean; firstImport: boolean } {
  const s = useSyncSnapshot();
  return useMemo(() => ({ ...syncView(s.state, s.last, s.backfill, s.viewer), loaded: s.loaded, firstImport: s.loaded && needsFirstImport(s.last, s.backfill) }), [s]);
}
