import { useMemo, useSyncExternalStore } from 'react';
import { backfillItem, IDLE_SYNC, lastSyncItem, syncStateItem, type Backfill, type SyncState } from '@/lib/storage';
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
  /** False until storage has been read: say nothing about syncing before that. */
  loaded: boolean;
}

let snap: SyncSnapshot = { state: IDLE_SYNC, last: { bookmark: null, like: null }, backfill: {}, loaded: false };
const listeners = new Set<() => void>();
let started = false;

function set(patch: Partial<SyncSnapshot>) {
  snap = { ...snap, ...patch };
  for (const l of listeners) l();
}

function start() {
  if (started) return;
  started = true;
  syncStateItem.watch((state) => set({ state }));
  lastSyncItem.watch((last) => set({ last }));
  backfillItem.watch((backfill) => set({ backfill }));
  void Promise.all([syncStateItem.getValue(), lastSyncItem.getValue(), backfillItem.getValue()]).then(
    ([state, last, backfill]) => set({ state, last, backfill, loaded: true }),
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

/** The sync status to show, whether it is known yet, and whether the next bookmark sync is the first import. */
export function useSyncView(): SyncView & { loaded: boolean; firstImport: boolean } {
  const s = useSyncSnapshot();
  return useMemo(() => ({ ...syncView(s.state, s.last, s.backfill), loaded: s.loaded, firstImport: s.loaded && needsFirstImport(s.last, s.backfill) }), [s]);
}
