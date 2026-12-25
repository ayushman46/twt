/**
 * What the dashboard and popup say about syncing. Pure, so the rules are
 * unit-tested: never claim "synced" or "up to date" for a run that stopped,
 * failed, or for a first import that never reached the end.
 */
import { isSyncActive, type Backfill, type SyncMode, type SyncState } from './storage';
import type { Source, SyncReason } from './types';

export type LastSync = Record<Source, number | null>;

export type SyncView =
  | { kind: 'syncing'; source: Source; mode: SyncMode; found: number; added: number }
  /** The X tab is in the background: X stops loading posts there. */
  | { kind: 'paused'; source: Source; mode: SyncMode; found: number; added: number }
  | { kind: 'failed'; source: Source; mode: SyncMode; reason?: SyncReason; at?: number }
  | { kind: 'stopped'; source: Source; mode: SyncMode; reason?: SyncReason; found: number; at?: number }
  /** A first import started but never reached the end of the timeline. */
  | { kind: 'interrupted'; source: Source; reason?: SyncReason }
  | { kind: 'synced'; at: number }
  | { kind: 'never' };

/** A full import of `source` has reached the end of the timeline at least once. */
export function backfillComplete(b: Backfill | null | undefined, source: Source): boolean {
  return !!b?.[source]?.completedAt;
}

/** A first import of `source` was started and has not finished yet. */
export function importInterrupted(b: Backfill | null | undefined, source: Source): boolean {
  const x = b?.[source];
  return !!x?.startedAt && !x.completedAt;
}

/**
 * The bookmarks have never been read to the end, so the next sync copies all of them (startSyncNow in the
 * background makes it a full one). Goes by what was synced, never by what is in the library: sample posts,
 * a restored backup or an import of likes put posts there without any bookmark sync.
 * Libraries synced before imports were tracked have a last sync and no record: not a first import.
 */
export function needsFirstImport(last: LastSync, backfill: Backfill | null | undefined): boolean {
  return importInterrupted(backfill, 'bookmark') || (!last.bookmark && !backfillComplete(backfill, 'bookmark'));
}

export function syncView(state: SyncState, last: LastSync, backfill: Backfill | null | undefined): SyncView {
  const { source, mode } = state;
  if (isSyncActive(state)) return { kind: state.status === 'paused' ? 'paused' : 'syncing', source, mode, found: state.found, added: state.added };
  if (state.status === 'error') return { kind: 'failed', source, mode, reason: state.reason, at: state.finishedAt };
  if (state.status === 'stopped') {
    if (importInterrupted(backfill, source)) return { kind: 'interrupted', source, reason: state.reason };
    return { kind: 'stopped', source, mode, reason: state.reason, found: state.found, at: state.finishedAt };
  }
  if (importInterrupted(backfill, 'bookmark')) return { kind: 'interrupted', source: 'bookmark' };
  const at = last.bookmark ?? last.like;
  return at ? { kind: 'synced', at } : { kind: 'never' };
}

/** What the main Sync button does for a given status. */
export type SyncAction = 'focus' | 'firstSync' | 'resumeImport' | 'retry' | 'resume' | 'sync';

/** `loaded: false`: storage has not been read yet, so a first import is not offered to someone who synced long ago. */
export function primaryAction(v: SyncView & { loaded?: boolean; firstImport?: boolean }): { action: SyncAction; source: Source; mode: SyncMode } {
  switch (v.kind) {
    case 'syncing':
    case 'paused':
      return { action: 'focus', source: v.source, mode: v.mode };
    case 'interrupted':
      return { action: 'resumeImport', source: v.source, mode: 'full' };
    case 'failed':
      return { action: 'retry', source: v.source, mode: v.mode };
    case 'stopped':
      return { action: 'resume', source: v.source, mode: v.mode };
    case 'synced':
    case 'never':
      return v.loaded !== false && (v.firstImport || v.kind === 'never') ? { action: 'firstSync', source: 'bookmark', mode: 'full' } : { action: 'sync', source: 'bookmark', mode: 'quick' };
  }
}

/**
 * The X account looks logged out: the last sync failed for that reason and
 * X hasn't shown us a logged-in page since.
 */
export function loggedOutOfX(state: SyncState, viewer: { seenAt: number } | null | undefined): boolean {
  if (state.status !== 'error' || state.reason !== 'loggedOut') return false;
  return !viewer || viewer.seenAt <= (state.finishedAt ?? 0);
}
