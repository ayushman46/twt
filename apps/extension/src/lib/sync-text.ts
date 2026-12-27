/** Words for a sync status (see ./sync-status for the rules). Shared by the dashboard and the popup. */
import { getLocale, t, type MessageKey } from '@/i18n';
import { fmtAgo, fmtAgoShort, fmtShortDate } from './format';
import { MessageError } from './messages';
import { foundNone, stoppedByHand, type SyncAction, type SyncView } from './sync-status';
import type { SyncMode, SyncState } from './storage';
import type { Source, SyncReason, SyncRun } from './types';

const REASONS: Record<SyncReason, MessageKey> = {
  userStopped: 'sync.reason.userStopped',
  tabClosed: 'sync.reason.tabClosed',
  browserClosed: 'sync.reason.browserClosed',
  loggedOut: 'sync.reason.loggedOut',
  noProfile: 'sync.reason.noProfile',
  rateLimited: 'sync.reason.rateLimited',
  loadFailed: 'sync.reason.loadFailed',
  couldNotOpen: 'sync.reason.couldNotOpen',
  xChanged: 'sync.reason.xChanged',
  pageMissing: 'sync.reason.pageMissing',
  noList: 'sync.reason.noList',
  locked: 'sync.reason.locked',
  covered: 'sync.reason.covered',
  offline: 'sync.reason.offline',
  updated: 'sync.reason.updated',
};

export function syncReasonText(reason: SyncReason | undefined): string {
  return t((reason && REASONS[reason]) || 'sync.reason.unknown');
}

/** `firstImport` (see needsFirstImport), when it is known: synced, but never the bookmarks, means only likes were. */
type StatusView = SyncView & { firstImport?: boolean };

/** One line that says where syncing stands. The number of posts in the library is not part of it: it would count more than this sync. */
export function syncStatusText(v: StatusView): string {
  if (v.kind === 'failed' && v.login) return t(v.login === 'waiting' ? 'sync.logInFirst' : v.first ? 'sync.loggedInFirst' : 'sync.loggedIn');
  switch (v.kind) {
    case 'syncing':
      return t(v.source === 'like' ? 'popup.syncingLikes' : 'popup.syncingBookmarks');
    case 'paused':
      return t('sync.statusPaused');
    case 'failed':
      return t('sync.statusFailed', { reason: syncReasonText(v.reason) });
    case 'stopped':
      if (v.reason === 'pageMissing') return t('sync.statusPartly', { count: v.found });
      return t('sync.statusStopped', { count: v.found, reason: syncReasonText(v.reason) });
    case 'interrupted':
      return v.reason ? t(v.source === 'like' ? 'sync.statusInterruptedLikes' : 'sync.statusInterruptedBookmarks', { reason: syncReasonText(v.reason) }) : t('sync.statusInterruptedEmpty');
    case 'synced':
      return v.firstImport ? t('sync.likesOnly') : t('sync.synced', { when: fmtAgo(v.at) });
    case 'never':
      return t('sync.never');
  }
}

/**
 * The status in the width of the sidebar's footer. English: "Synced 2h". Elsewhere a bare "2 hours" next to
 * the word sync reads as how long it takes, so it says how long ago; the sync icon beside it says what.
 */
export function syncStatusShort(v: StatusView): string {
  if (v.kind === 'never') return t('sync.neverShort');
  if (v.kind !== 'synced' || v.firstImport) return syncStatusText(v);
  return getLocale() === 'en' ? t('sync.synced', { when: fmtShortDate(v.at) }) : fmtAgoShort(v.at);
}

/** The same in one word or two, where the button shares a phone's page bar with the title. */
export function syncActionShort(action: SyncAction, v: SyncView): string {
  if (action === 'firstSync') return t('sync.sync');
  if (action === 'resumeImport') return t('sync.resume');
  return syncActionLabel(action, v);
}

/** Label of the main Sync button for what it will do. */
export function syncActionLabel(action: SyncAction, v: SyncView): string {
  switch (action) {
    case 'focus':
      return t('sync.goToXTab');
    case 'logIn':
      return t('sync.logIn');
    case 'firstSync':
      return t('sync.syncBookmarks');
    case 'resumeImport':
      return t('sync.resumeImport');
    case 'retry':
      // Logged out: the fix is on X, and the sync tab offers "Log in to X".
      return v.kind === 'failed' && (v.reason === 'loggedOut' || v.reason === 'noProfile') ? t('sync.openX') : t('sync.tryAgain');
    case 'resume':
      return t('sync.resume');
    case 'sync':
      return t('sync.sync');
  }
}

const FIXES: Partial<Record<SyncReason, MessageKey>> = {
  loggedOut: 'sync.fix.loggedOut',
  noProfile: 'sync.fix.loggedOut',
  rateLimited: 'sync.fix.rateLimited',
  loadFailed: 'sync.fix.loadFailed',
  couldNotOpen: 'sync.fix.couldNotOpen',
  xChanged: 'sync.fix.xChanged',
  pageMissing: 'sync.fix.pageMissing',
  noList: 'sync.fix.noList',
  locked: 'sync.fix.locked',
  covered: 'sync.fix.covered',
  offline: 'sync.fix.offline',
};

/** What to do about a sync that failed, stopped or never finished. */
export function syncFixText(v: SyncView): string | undefined {
  switch (v.kind) {
    case 'failed':
      if (v.login === 'waiting') return t(v.first ? 'sync.fix.logInImport' : 'sync.fix.logInSync');
      if (v.login === 'back') return undefined;
      return t((v.reason && FIXES[v.reason]) || 'sync.fix.generic');
    case 'interrupted':
      return t(v.reason === 'covered' ? 'sync.fix.covered' : 'sync.fix.interrupted');
    case 'stopped':
      if (stoppedByHand(v)) return undefined;
      return t(v.reason === 'pageMissing' || v.reason === 'covered' ? FIXES[v.reason]! : 'sync.fix.stopped');
    case 'paused':
      return t('sync.fix.paused');
    default:
      return undefined;
  }
}

/** Is this state a problem the user should notice (shown in the warning colour)? */
export function syncNeedsAttention(v: SyncView): boolean {
  return (v.kind === 'failed' && v.login !== 'back') || v.kind === 'interrupted' || v.kind === 'paused';
}

/** A message to the background got no usable answer: say so in plain words, never the raw error. */
export function sendErrorText(err: unknown): string {
  if (err instanceof MessageError && err.code === 'unavailable') return t('sync.errorReload');
  return t('sync.errorDetail');
}

/**
 * What a finished run says (the dashboard's result toast). `firstImportDone`:
 * a full import of this source has reached the end at some point.
 */
export interface SyncResult {
  kind: 'success' | 'info' | 'error';
  title: string;
  description?: string;
  /** What to do about it; `source` when that is another sync than the one that ended. */
  retry?: { label: string; mode: SyncMode; source?: Source };
}

export function syncResult(s: SyncState, firstImportDone = false): SyncResult | null {
  const r = outcome(s, firstImportDone);
  if (!r) return null;
  // What else happened to the library on the way.
  const also = [r.description, s.samplesGone ? t('sync.samplesRemoved') : '', skippedText(s.skipped), unreadText(s.unread)].filter(Boolean).join(' ');
  return also ? { ...r, description: also } : r;
}

/** "3 posts you removed from twtdash were left out.", or nothing. */
export function skippedText(skipped: number | undefined): string | undefined {
  return skipped ? t('sync.skipped', { count: skipped }) : undefined;
}

/** "3 posts on X could not be read and were not saved.", or nothing. */
export function unreadText(unread: number | undefined): string | undefined {
  return unread ? t('sync.unread', { count: unread }) : undefined;
}

function outcome(s: SyncState, firstImportDone: boolean): SyncResult | null {
  const likes = s.source === 'like';
  if (s.status === 'done') {
    if (foundNone(s)) return likes ? { kind: 'info', title: t('sync.noneLikes') } : { kind: 'info', title: t('sync.noneBookmarks'), retry: { label: t('sync.importLikes'), mode: 'full', source: 'like' } };
    // A quick sync only runs once the first import is complete, so it ends "up to date" too.
    const complete = !!s.ended || s.mode === 'quick';
    if (!complete && firstImportDone) {
      // A later full pass that X cut short: nothing is missing that was there before.
      return { kind: 'info', title: t(likes ? 'sync.resultAddedLikes' : 'sync.resultAdded', { count: s.added }), description: t('sync.resultEarly') };
    }
    if (!complete) {
      return {
        kind: 'info',
        title: t(likes ? 'sync.resultAddedLikes' : 'sync.resultAdded', { count: s.added }),
        description: t('sync.resultIncomplete'),
        retry: { label: t('sync.resumeImport'), mode: 'full' },
      };
    }
    if (s.quiet) return { kind: 'success', title: t(likes ? 'sync.resultAddedLikes' : 'sync.resultAdded', { count: s.added }), description: t(s.doubt ? 'sync.resultQuiet' : 'sync.resultNoMore') };
    if (s.added) return { kind: 'success', title: t(likes ? 'sync.resultAddedLikes' : 'sync.resultAdded', { count: s.added }) };
    return { kind: 'success', title: t(likes ? 'sync.resultNoneLikes' : 'sync.resultNone') };
  }
  if (s.status === 'stopped' && s.reason === 'pageMissing') {
    return { kind: 'info', title: t('sync.statusPartly', { count: s.found }), description: t('sync.fix.pageMissing'), retry: { label: t('sync.tryAgain'), mode: s.mode } };
  }
  if (s.status === 'stopped') {
    return { kind: 'info', title: t('sync.statusStopped', { count: s.found, reason: syncReasonText(s.reason) }), description: s.reason === 'covered' ? t('sync.fix.covered') : undefined, retry: { label: t('sync.resume'), mode: s.mode } };
  }
  if (s.status === 'error') {
    return {
      kind: 'error',
      title: t('sync.statusFailed', { reason: syncReasonText(s.reason) }),
      description: t((s.reason && FIXES[s.reason]) || 'sync.fix.generic'),
      // X asked to slow down: the advice is to wait, so no button that does the opposite.
      retry: s.reason === 'rateLimited' ? undefined : { label: t('sync.tryAgain'), mode: s.mode },
    };
  }
  return null;
}

/** How a past run ended, for the sync history (nothing to add for a run that finished). */
export function syncRunText(r: Pick<SyncRun, 'status' | 'reason' | 'mode' | 'ended' | 'quiet' | 'doubt' | 'skipped' | 'unread'>): string | undefined {
  return [runEnd(r), skippedText(r.skipped), unreadText(r.unread)].filter(Boolean).join(' · ') || undefined;
}

function runEnd(r: Pick<SyncRun, 'status' | 'reason' | 'mode' | 'ended' | 'quiet' | 'doubt'>): string | undefined {
  if (r.status === 'error') return t('sync.runFailed', { reason: syncReasonText(r.reason) });
  if (r.reason === 'pageMissing') return t('sync.runPartly');
  if (r.status === 'stopped') return t('sync.runStopped', { reason: syncReasonText(r.reason) });
  if (r.quiet && r.doubt) return t('sync.runQuiet');
  // Runs recorded before `ended` existed say nothing either way.
  if (r.mode === 'full' && r.ended === false) return t('sync.runEarly');
  return undefined;
}
