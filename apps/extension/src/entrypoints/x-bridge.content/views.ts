/**
 * What the on-page sync card says in each state. Pure (no page access), so the
 * wording rules are unit-tested and the design preview (`?overlay=…`) shows
 * exactly what x.com shows.
 */
import type { SyncTask } from '@/lib/messages';
import type { SyncReason } from '@/lib/types';
import { ot, type OverlayAction, type SyncCardView } from './overlay';

export interface CardStats {
  found: number;
  added: number;
  /** Left out because the user had removed them from twtdash. */
  skipped?: number;
}

export type CardTask = Pick<SyncTask, 'source' | 'mode' | 'backfillComplete' | 'ownTab' | 'resumed'>;

export interface ResultHandlers {
  /** Start the same sync again in this tab. */
  restart: () => void;
  logIn: () => void;
  /** Don't start by itself after the login. */
  cancel?: () => void;
  importLikes?: () => void;
  /** Open the dashboard's library. */
  open: () => void;
  closeTab: () => void;
  /** Hide the card. */
  close: () => void;
}

export function progressCard(task: CardTask, o: { paused: boolean; stats: CardStats; message?: string; onStop: () => void }): SyncCardView {
  const likes = task.source === 'like';
  return {
    state: o.paused ? 'paused' : 'running',
    title: o.paused ? ot('overlay.paused') : ot(likes ? 'overlay.syncingLikes' : 'overlay.syncingBookmarks'),
    subtitle: o.paused ? ot('overlay.pausedSub') : ot(task.mode === 'quick' ? 'overlay.quickSub' : 'overlay.fullSub'),
    stats: o.stats,
    hint: o.message || (o.paused ? undefined : ot('overlay.hint')),
    actions: [{ label: ot('overlay.stop'), kind: 'ghost', onClick: o.onStop }],
  };
}

export function resultCard(
  task: CardTask,
  r: { status: 'done' | 'stopped' | 'error'; reason?: SyncReason; ended: boolean; stats: CardStats; /** The page is X's login page. */ atLogin?: boolean },
  h: ResultHandlers,
): SyncCardView {
  const likes = task.source === 'like';
  const { stats } = r;
  const again: OverlayAction = { label: ot('overlay.tryAgain'), onClick: h.restart };
  /** "See 87 new bookmarks" (or "Open dashboard"). */
  const open = (added: number, kind: OverlayAction['kind'] = 'primary'): OverlayAction => ({
    kind,
    label: added ? ot(likes ? 'overlay.seeNewLikes' : 'overlay.seeNewBookmarks', { count: added }) : ot('overlay.openDashboard'),
    onClick: h.open,
  });

  // The background starts the run again after a login in this tab, once (see awaitingLogin in lib/storage).
  if (r.status === 'error' && r.reason === 'loggedOut' && !task.resumed) {
    const stop: OverlayAction = { label: ot('overlay.stop'), kind: 'ghost', onClick: h.cancel ?? h.close };
    return {
      state: 'stopped',
      title: ot('overlay.logInFirst'),
      subtitle: ot(task.backfillComplete ? 'overlay.logInSync' : 'overlay.logInImport'),
      stats: stats.found ? stats : undefined,
      actions: r.atLogin ? [stop] : [{ label: ot('overlay.logIn'), onClick: h.logIn }, stop],
      // Closed is no: a login much later, perhaps with another account, must not start it.
      onClose: h.cancel ?? h.close,
    };
  }

  if (r.status === 'error') {
    const needsLogin = r.reason === 'loggedOut' || r.reason === 'noProfile';
    const subtitle =
      r.reason === 'loggedOut'
        ? ot('overlay.loggedOut')
        : r.reason === 'noProfile'
          ? ot('overlay.noProfile')
          : r.reason === 'rateLimited'
            ? ot('overlay.rateLimited')
            : r.reason || !stats.found
              ? ot(likes ? 'overlay.loadFailedLikes' : 'overlay.loadFailed')
              : // Something in between wasn't stored: the posts so far are safe, the rest needs another run.
                ot('overlay.stoppedSub', { count: stats.found });
    return {
      state: 'error',
      title: r.reason === 'loggedOut' ? ot('overlay.loggedOutTitle') : ot('overlay.needsAttention'),
      subtitle,
      // Zeros tell nobody anything; show counts only when something was saved before it failed.
      stats: stats.found ? stats : undefined,
      actions: needsLogin ? [{ label: ot('overlay.logIn'), onClick: h.logIn }, { ...again, kind: 'ghost' }] : [again],
      onClose: h.close,
    };
  }

  // "Done" is only reported by a run that reached the end, or a quick sync that got down to posts an
  // earlier complete sync covered. X going quiet before that is "finished early", whatever the mode.
  const complete = r.status === 'done' && (r.ended || (task.mode === 'quick' && !!task.backfillComplete));
  const early = !complete && (r.status === 'done' || r.reason === 'loadFailed');

  if (r.status === 'stopped' && !early) {
    return {
      state: 'stopped',
      title: ot('overlay.stopped'),
      subtitle: ot('overlay.stoppedSub', { count: stats.found }),
      stats,
      actions: [{ label: ot('overlay.resume'), onClick: h.restart }, open(0, 'ghost')],
      onClose: h.close,
    };
  }

  if (early) {
    return {
      state: 'stopped',
      title: ot('overlay.finishedEarly'),
      subtitle: ot('overlay.finishedEarlySub'),
      stats,
      actions: [{ label: ot('overlay.resume'), onClick: h.restart }, open(stats.added, 'ghost')],
      onClose: h.close,
    };
  }
  const none = r.ended && !stats.found;
  const actions: OverlayAction[] = [none && !likes ? { label: ot('overlay.importLikesInstead'), onClick: h.importLikes ?? h.open } : open(stats.added)];
  if (task.ownTab) actions.push({ label: ot('overlay.closeTab'), kind: 'ghost', onClick: h.closeTab });
  if (none) {
    return { state: 'done', title: ot(likes ? 'overlay.noneLikes' : 'overlay.noneBookmarks'), subtitle: ot(likes ? 'overlay.noneLikesSub' : 'overlay.noneBookmarksSub'), actions, onClose: h.close };
  }
  return {
    state: 'done',
    title: ot(likes ? 'overlay.allLikesSynced' : 'overlay.allBookmarksSynced'),
    subtitle: stats.added ? ot(likes ? 'overlay.addedLikes' : 'overlay.addedBookmarks', { count: stats.added }) : ot('overlay.upToDate'),
    stats,
    hint: stats.skipped ? ot('overlay.skipped', { count: stats.skipped }) : undefined,
    actions,
    onClose: h.close,
  };
}
