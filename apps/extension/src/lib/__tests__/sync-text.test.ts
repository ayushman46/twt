import { describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n';
import { MessageError } from '../messages';
import { IDLE_SYNC, type SyncState } from '../storage';
import { sendErrorText, syncActionLabel, syncFixText, syncResult, syncRunText, syncStatusShort, syncStatusText } from '../sync-text';

const run = (patch: Partial<SyncState>): SyncState => ({ ...IDLE_SYNC, runId: 'run_1', mode: 'full', startedAt: 1000, ...patch });

describe('status line', () => {
  it('says exactly what happened', () => {
    expect(syncStatusText({ kind: 'never' })).toBe('Not synced yet');
    expect(syncStatusText({ kind: 'paused', source: 'bookmark', mode: 'full', found: 58, added: 58 })).toBe('Paused — keep the X tab in front');
    expect(syncStatusText({ kind: 'interrupted', source: 'bookmark', reason: 'tabClosed' })).toBe('Bookmark import not finished — the X tab was closed');
    expect(syncStatusText({ kind: 'interrupted', source: 'like', reason: 'tabClosed' })).toBe('Likes import not finished — the X tab was closed');
    expect(syncStatusText({ kind: 'syncing', source: 'like', mode: 'full', found: 5, added: 5 })).toBe('Syncing likes…');
    expect(syncStatusText({ kind: 'interrupted', source: 'bookmark' })).toBe('Import was interrupted');
    expect(syncStatusText({ kind: 'failed', source: 'bookmark', mode: 'full', reason: 'loggedOut' })).toBe('Last sync failed — you’re logged out of X');
    expect(syncStatusText({ kind: 'failed', source: 'bookmark', mode: 'full' })).toBe('Last sync failed — it didn’t finish');
    expect(syncStatusText({ kind: 'stopped', source: 'bookmark', mode: 'quick', reason: 'userStopped', found: 1 })).toBe('Stopped after reading 1 post — you stopped it');
    expect(syncStatusText({ kind: 'synced', at: Date.now() - 2 * 3_600_000 })).toMatch(/^Synced /);
  });

  it('says how long ago a sync from earlier today was, not its clock time', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 29, 15, 46));
      const at = (h: number, m = 0) => new Date(2026, 9, 29, h, m).getTime();
      expect(syncStatusText({ kind: 'synced', at: at(13, 46) })).toBe('Synced 2 hours ago');
      expect(syncStatusText({ kind: 'synced', at: at(14, 40) })).toBe('Synced 1 hour ago');
      expect(syncStatusText({ kind: 'synced', at: at(15, 41) })).toBe('Synced 5 minutes ago');
      expect(syncStatusText({ kind: 'synced', at: at(15, 45, ) + 40_000 })).toBe('Synced just now');
      expect(syncStatusText({ kind: 'synced', at: at(0, 30) })).toBe('Synced 15 hours ago');
      // Before today: the day and time (yesterday), then days.
      expect(syncStatusText({ kind: 'synced', at: new Date(2026, 9, 28, 17, 40).getTime() })).toMatch(/^Synced yesterday at 5:40/);
      expect(syncStatusText({ kind: 'synced', at: new Date(2026, 9, 25, 17, 40).getTime() })).toBe('Synced 4 days ago');
    } finally {
      vi.useRealTimers();
    }
  });

  it('the short form never reads as how long a sync takes', async () => {
    const synced = { kind: 'synced', at: Date.now() - 5 * 60_000 } as const;
    expect(syncStatusShort(synced)).toBe('Synced 5m');
    expect(syncStatusShort({ kind: 'never' })).toBe('Not synced yet');
    try {
      await setLocale('hi');
      expect(syncStatusShort(synced)).toBe('5 मिनट पहले');
      // Yesterday's clock time does not fit the footer.
      expect(syncStatusShort({ kind: 'synced', at: Date.now() - 20 * 3_600_000 })).toBe('20 घंटे पहले');
      expect(syncStatusShort({ kind: 'synced', at: Date.now() - 30 * 3_600_000 })).toBe('1 दिन पहले');
      await setLocale('mr');
      expect(syncStatusShort(synced)).toMatch(/पूर्वी/);
      await setLocale('pa');
      expect(syncStatusShort(synced)).toBe('5 ਮਿੰਟ ਪਹਿਲਾਂ');
    } finally {
      await setLocale('en');
    }
  });

  it('an import of likes alone is not a sync of the bookmarks', () => {
    const likes = { kind: 'synced', at: Date.now(), firstImport: true } as const;
    expect(syncStatusText(likes)).toBe('Likes synced, bookmarks not yet');
    expect(syncStatusShort(likes)).toBe('Likes synced, bookmarks not yet');
  });

  it('only "synced" ever says Synced', () => {
    const others = [
      syncStatusText({ kind: 'never' }),
      syncStatusText({ kind: 'paused', source: 'bookmark', mode: 'full', found: 5, added: 5 }),
      syncStatusText({ kind: 'interrupted', source: 'bookmark' }),
      syncStatusText({ kind: 'failed', source: 'bookmark', mode: 'full', reason: 'rateLimited' }),
      syncStatusText({ kind: 'stopped', source: 'bookmark', mode: 'full', found: 5 }),
    ];
    for (const s of others) expect(s).not.toMatch(/^Synced|up to date/i);
  });

  it('every problem comes with a fix, and the button names it', () => {
    expect(syncFixText({ kind: 'failed', source: 'bookmark', mode: 'full', reason: 'loggedOut' })).toMatch(/Log in to X/);
    expect(syncFixText({ kind: 'failed', source: 'bookmark', mode: 'full', reason: 'rateLimited' })).toMatch(/few minutes/);
    expect(syncFixText({ kind: 'failed', source: 'bookmark', mode: 'full' })).toMatch(/Try again/);
    expect(syncFixText({ kind: 'interrupted', source: 'bookmark' })).toMatch(/Resume import/);
    expect(syncFixText({ kind: 'synced', at: 1 })).toBeUndefined();
    expect(syncActionLabel('resumeImport', { kind: 'interrupted', source: 'bookmark' })).toBe('Resume import');
    expect(syncActionLabel('retry', { kind: 'failed', source: 'bookmark', mode: 'full', reason: 'loggedOut' })).toBe('Open X');
    expect(syncActionLabel('retry', { kind: 'failed', source: 'bookmark', mode: 'full', reason: 'rateLimited' })).toBe('Try again');
    expect(syncActionLabel('firstSync', { kind: 'never' })).toBe('Sync bookmarks');
    expect(syncActionLabel('sync', { kind: 'synced', at: 1 })).toBe('Sync');
  });
});

describe('result of a run', () => {
  it('a list that just stops: what came, and that X showed no more, never that this was all; the caution only with a sign of a gap', () => {
    const quiet = { status: 'done', ended: true, quiet: true, found: 87, added: 87 } as const;
    expect(syncResult(run(quiet))).toEqual({ kind: 'success', title: '87 bookmarks added', description: 'X showed no more.' });
    expect(syncResult(run({ ...quiet, doubt: true }))!.description).toMatch(/run a Full resync/);
    expect(syncRunText({ ...quiet, mode: 'full' })).toBeUndefined();
    expect(syncRunText({ ...quiet, mode: 'full', doubt: true })).toMatch(/without saying/);
  });

  it('a finished import reports what it added', () => {
    expect(syncResult(run({ status: 'done', ended: true, found: 86, added: 86 }))).toEqual({ kind: 'success', title: '86 bookmarks added' });
    expect(syncResult(run({ status: 'done', mode: 'quick', found: 40, added: 0 }), true)).toEqual({ kind: 'success', title: 'No new bookmarks — you’re up to date' });
    expect(syncResult(run({ status: 'done', source: 'like', ended: true, found: 3, added: 1 }))).toEqual({ kind: 'success', title: '1 like added' });
  });

  it('a first import that ended early is not a success and offers Resume import', () => {
    const r = syncResult(run({ status: 'done', ended: false, found: 58, added: 58 }), false)!;
    expect(r.kind).toBe('info');
    expect(`${r.title} ${r.description}`).not.toMatch(/up to date/i);
    expect(r.retry).toEqual({ label: 'Resume import', mode: 'full' });
    // A later full pass cut short loses nothing, and says so without "Resume import".
    const later = syncResult(run({ status: 'done', ended: false, found: 58, added: 2 }), true)!;
    expect(later).toMatchObject({ kind: 'info', title: '2 bookmarks added' });
    expect(later.retry).toBeUndefined();
  });

  it('stopped and failed runs carry the reason and a way forward', () => {
    expect(syncResult(run({ status: 'stopped', reason: 'tabClosed', found: 58 }))).toEqual({
      kind: 'info',
      title: 'Stopped after reading 58 posts — the X tab was closed',
      retry: { label: 'Resume', mode: 'full' },
    });
    expect(syncResult(run({ status: 'error', reason: 'loggedOut' }))).toEqual({
      kind: 'error',
      title: 'Last sync failed — you’re logged out of X',
      description: 'Log in to X in this browser, then try again.',
      retry: { label: 'Try again', mode: 'full' },
    });
    expect(syncResult(run({ status: 'error' }))!.description).toBe('Try again. Everything saved so far is kept.');
    // X asked to slow down: wait, and no button that goes on at once.
    const limited = syncResult(run({ status: 'error', reason: 'rateLimited' }))!;
    expect(limited.description).toMatch(/^Wait a few minutes/);
    expect(limited.retry).toBeUndefined();
    expect(syncResult(run({ status: 'running' }))).toBeNull();
  });

  it('also says that the sample posts made way, and what was left out', () => {
    const v = syncResult(run({ status: 'done', ended: true, found: 86, added: 84, samplesGone: true, skipped: 2 }))!;
    expect(v).toMatchObject({ kind: 'success', title: '84 bookmarks added' });
    expect(v.description).toBe('Sample posts removed. 2 posts you removed from twtdash were left out.');
    expect(syncResult(run({ status: 'done', ended: true, found: 86, added: 86 }))).not.toHaveProperty('description');
  });

  it('nothing on X is not "up to date": it offers the likes', () => {
    expect(syncResult(run({ status: 'done', ended: true, found: 0 }))).toEqual({
      kind: 'info',
      title: 'No bookmarks found on X',
      retry: { label: 'Import likes', mode: 'full', source: 'like' },
    });
  });
});

describe('messages that got no answer', () => {
  it('never surface the raw error', () => {
    const gone = sendErrorText(new MessageError('unavailable', 'sync/start', 'Extension context invalidated.'));
    expect(gone).toMatch(/Reload this page/);
    expect(gone).not.toMatch(/context invalidated/);
    expect(sendErrorText(new MessageError('no-response', 'sync/start'))).toMatch(/Try again/);
    expect(sendErrorText(new TypeError('x is not a function'))).not.toMatch(/not a function/);
  });
});

describe('sync history', () => {
  it('says how a run ended, in words and not only by colour', async () => {
    expect(syncRunText({ status: 'error', reason: 'loggedOut', mode: 'quick' })).toBe('Failed — you’re logged out of X');
    expect(syncRunText({ status: 'stopped', reason: 'tabClosed', mode: 'full' })).toBe('Stopped — the X tab was closed');
    expect(syncRunText({ status: 'done', mode: 'full', ended: false })).toMatch(/Ended early/);
    expect(syncRunText({ status: 'done', mode: 'full', ended: true })).toBeUndefined();
    expect(syncRunText({ status: 'done', mode: 'quick', ended: false })).toBeUndefined();
    expect(syncRunText({ status: 'done', mode: 'full' })).toBeUndefined();
    expect(syncRunText({ status: 'done', mode: 'quick', skipped: 1 })).toBe('1 post you removed from twtdash was left out.');
  });
});
