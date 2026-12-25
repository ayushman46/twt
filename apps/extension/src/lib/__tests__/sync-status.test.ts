import { describe, expect, it } from 'vitest';
import { IDLE_SYNC, type Backfill, type SyncState } from '../storage';
import { backfillComplete, importInterrupted, loggedOutOfX, needsFirstImport, primaryAction, syncView, type LastSync } from '../sync-status';

const NEVER: LastSync = { bookmark: null, like: null };
const run = (patch: Partial<SyncState>): SyncState => ({ ...IDLE_SYNC, runId: 'run_1', mode: 'full', startedAt: 1000, ...patch });
const STARTED: Backfill = { bookmark: { startedAt: 1000 } };
const COMPLETE: Backfill = { bookmark: { startedAt: 1000, completedAt: 5000 } };

describe('syncView', () => {
  it('a fresh install has never synced, and the main button starts the first import', () => {
    const v = syncView(IDLE_SYNC, NEVER, {});
    expect(v).toEqual({ kind: 'never' });
    // Whatever is in the library (sample posts, a restored backup): the first sync reads every bookmark.
    expect(primaryAction(v)).toEqual({ action: 'firstSync', source: 'bookmark', mode: 'full' });
    // Not read from storage yet: a first import is not offered to someone who may have synced long ago.
    expect(primaryAction({ ...v, loaded: false }).action).toBe('sync');
  });

  it('shows a running and a paused run as such, and the button goes to the X tab', () => {
    const running = syncView(run({ status: 'running', found: 58, added: 58 }), NEVER, STARTED);
    expect(running).toMatchObject({ kind: 'syncing', found: 58 });
    const paused = syncView(run({ status: 'paused', found: 58, added: 58 }), NEVER, STARTED);
    expect(paused).toMatchObject({ kind: 'paused', found: 58 });
    expect(primaryAction(paused).action).toBe('focus');
    expect(syncView(run({ status: 'starting' }), NEVER, STARTED).kind).toBe('syncing');
  });

  it('an interrupted first import is never "synced", whatever stopped it', () => {
    for (const reason of ['tabClosed', 'browserClosed', 'userStopped'] as const) {
      const v = syncView(run({ status: 'stopped', reason, found: 58, added: 58, finishedAt: 2000 }), NEVER, STARTED);
      expect(v).toEqual({ kind: 'interrupted', source: 'bookmark', reason });
      expect(primaryAction(v)).toEqual({ action: 'resumeImport', source: 'bookmark', mode: 'full' });
    }
  });

  it('stays interrupted after the state is gone (browser restart, a later live capture)', () => {
    expect(syncView(IDLE_SYNC, NEVER, STARTED)).toEqual({ kind: 'interrupted', source: 'bookmark' });
    // A full run that X cut short "finishes" without reaching the end: still not up to date.
    const early = syncView(run({ status: 'done', ended: false, found: 58, finishedAt: 2000 }), { bookmark: 2000, like: null }, STARTED);
    expect(early.kind).toBe('interrupted');
  });

  it('a failed run is shown as failed with its reason, even after an earlier good sync', () => {
    const v = syncView(run({ status: 'error', reason: 'loggedOut', finishedAt: 9000 }), { bookmark: 5000, like: null }, COMPLETE);
    expect(v).toEqual({ kind: 'failed', source: 'bookmark', mode: 'full', reason: 'loggedOut', at: 9000 });
    expect(primaryAction(v)).toMatchObject({ action: 'retry', mode: 'full' });
  });

  it('a stopped later sync is "stopped", not "synced"; Resume repeats it', () => {
    const v = syncView(run({ status: 'stopped', mode: 'quick', reason: 'userStopped', found: 20, finishedAt: 9000 }), { bookmark: 5000, like: null }, COMPLETE);
    expect(v).toMatchObject({ kind: 'stopped', reason: 'userStopped', found: 20 });
    expect(primaryAction(v)).toMatchObject({ action: 'resume', mode: 'quick' });
  });

  it('only a finished import says "synced", with the time it finished', () => {
    const v = syncView(run({ status: 'done', ended: true, finishedAt: 5000 }), { bookmark: 5000, like: null }, COMPLETE);
    expect(v).toEqual({ kind: 'synced', at: 5000 });
    expect(primaryAction(v)).toEqual({ action: 'sync', source: 'bookmark', mode: 'quick' });
    // Libraries synced before the first import was tracked have no record of it: still synced.
    expect(syncView(IDLE_SYNC, { bookmark: 5000, like: null }, {})).toEqual({ kind: 'synced', at: 5000 });
  });

  it('an interrupted likes import does not hide a finished bookmarks import once dismissed', () => {
    const likes = syncView(run({ status: 'stopped', source: 'like', reason: 'tabClosed' }), { bookmark: 5000, like: null }, { ...COMPLETE, like: { startedAt: 6000 } });
    expect(likes).toMatchObject({ kind: 'interrupted', source: 'like' });
    expect(primaryAction(likes)).toEqual({ action: 'resumeImport', source: 'like', mode: 'full' });
    expect(syncView(IDLE_SYNC, { bookmark: 5000, like: null }, { ...COMPLETE, like: { startedAt: 6000 } })).toEqual({ kind: 'synced', at: 5000 });
  });
});

describe('first-import bookkeeping', () => {
  it('complete only with completedAt; interrupted only between start and completion', () => {
    expect(backfillComplete({}, 'bookmark')).toBe(false);
    expect(backfillComplete(STARTED, 'bookmark')).toBe(false);
    expect(backfillComplete(COMPLETE, 'bookmark')).toBe(true);
    expect(backfillComplete(COMPLETE, 'like')).toBe(false);
    expect(importInterrupted(null, 'bookmark')).toBe(false);
    expect(importInterrupted(STARTED, 'bookmark')).toBe(true);
    expect(importInterrupted(COMPLETE, 'bookmark')).toBe(false);
  });
});

describe('needsFirstImport', () => {
  it('goes by the bookmarks that were synced, not by the posts in the library', () => {
    expect(needsFirstImport(NEVER, {})).toBe(true);
    expect(needsFirstImport(NEVER, STARTED)).toBe(true);
    expect(needsFirstImport({ bookmark: 5000, like: null }, STARTED)).toBe(true);
    expect(needsFirstImport({ bookmark: 5000, like: null }, COMPLETE)).toBe(false);
    // Synced before imports were tracked: no record, but not new.
    expect(needsFirstImport({ bookmark: 5000, like: null }, {})).toBe(false);
  });

  it('an import of likes is not a sync of bookmarks', () => {
    const last: LastSync = { bookmark: null, like: 5000 };
    const backfill: Backfill = { like: { startedAt: 1000, completedAt: 5000 } };
    const firstImport = needsFirstImport(last, backfill);
    expect(firstImport).toBe(true);
    expect(primaryAction({ ...syncView(IDLE_SYNC, last, backfill), firstImport })).toEqual({ action: 'firstSync', source: 'bookmark', mode: 'full' });
  });
});

describe('loggedOutOfX', () => {
  it('is true after a logged-out failure until X shows a logged-in page again', () => {
    const failed = run({ status: 'error', reason: 'loggedOut', finishedAt: 9000 });
    expect(loggedOutOfX(failed, null)).toBe(true);
    expect(loggedOutOfX(failed, { seenAt: 8000 })).toBe(true);
    expect(loggedOutOfX(failed, { seenAt: 9500 })).toBe(false);
    expect(loggedOutOfX(run({ status: 'error', reason: 'rateLimited', finishedAt: 9000 }), null)).toBe(false);
    expect(loggedOutOfX(run({ status: 'done' }), null)).toBe(false);
  });
});
