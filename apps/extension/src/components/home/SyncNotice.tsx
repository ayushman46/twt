import { X } from 'lucide-react';
import { useState } from 'react';
import { t, useT } from '@/i18n';
import { DEMO_PREFIX } from '@/lib/demo';
import { dayKey, useClock } from '@/lib/recall';
import { primaryAction, staleSince, stoppedByHand } from '@/lib/sync-status';
import { syncActionLabel, syncFixText, syncStatusText } from '@/lib/sync-text';
import { useLibrary } from '@/hooks/library';
import { useSyncSnapshot, useSyncView } from '@/hooks/sync';
import { runSyncAction, startSync } from '@/components/SyncControl';
import { cn } from '@/components/ui/primitives';
import { TEXT_LINK } from './styles';

/** The day on which "last synced … ago" was hidden. */
const HIDDEN_KEY = 'twtdash:stale-hidden';
const hiddenOn = () => {
  try {
    return localStorage.getItem(HIDDEN_KEY);
  } catch {
    return null; // storage blocked
  }
};

/** Posts bookmarked on a phone only come in with a sync: say so once the last one is a day old. */
function StaleNotice({ days, today }: { days: number; today: string }) {
  const [hidden, setHidden] = useState(hiddenOn);
  if (hidden === today) return null;
  const hide = () => {
    setHidden(today);
    try {
      localStorage.setItem(HIDDEN_KEY, today);
    } catch {
      /* hidden until the page is loaded again */
    }
    // The button is gone: go on from the top of the page, not from nowhere.
    document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
  };
  return (
    <div data-sync-notice="stale" className="flex items-start gap-3 py-2 text-[13px] leading-5 text-muted">
      <p className="min-w-0 flex-1 text-pretty">
        {t('home.stale', { count: days })}{' '}
        <button type="button" className={cn(TEXT_LINK, 'whitespace-nowrap')} onClick={() => void startSync('bookmark', 'quick')}>
          {t('home.staleSync')}
        </button>
      </p>
      <button type="button" aria-label={t('home.staleHide')} title={t('home.staleHide')} onClick={hide} className="relative -my-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active pointer-coarse:after:absolute pointer-coarse:after:-inset-2">
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}

/**
 * One line when syncing needs you: it failed, broke off, is waiting, never read the bookmarks for a library of your own, or
 * ran so long ago that posts are missing. A library that is up to date (or syncing as it should) says nothing
 * here; the sidebar has the status.
 */
export function SyncNotice() {
  useT();
  const lib = useLibrary();
  const view = useSyncView();
  const { last } = useSyncSnapshot();
  const now = useClock();
  if (!view.loaded || view.kind === 'syncing') return null;
  /** Nothing is wrong: a sync that finished, or that you stopped yourself. */
  const settled = view.kind === 'synced' || stoppedByHand(view);
  // Only likes were read: the bookmarks are still to come. (No likes on X says nothing about them either way.)
  const missing = view.kind === 'never' || (settled && view.firstImport && !(view.kind === 'synced' && view.none));
  if (settled && !missing) {
    const days = staleSince(last.bookmark, now);
    // Nothing but sample posts: their banner has the Sync link.
    return days && lib.bookmarks.some((b) => !b.id.startsWith(DEMO_PREFIX)) ? <StaleNotice days={days} today={dayKey(now)} /> : null;
  }
  // Sample posts bring their own banner with a Sync link. Until the posts are read nobody knows whose they are.
  if (missing && (lib.loading || lib.bookmarks.some((b) => b.id.startsWith(DEMO_PREFIX)))) return null;
  const next = primaryAction(view);
  const fix = missing ? t('home.neverSynced') : syncFixText(view);
  return (
    <p data-sync-notice={view.kind} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-[13px] leading-5 text-muted">
      <span>
        <span className={cn('font-medium', view.kind === 'failed' && !view.login ? 'text-bad' : 'text-fg')}>{syncStatusText(view)}</span>
        {/* Close the first sentence the way the second one does: “।” in Hindi, a full stop elsewhere. */}
        {fix ? <span>{fix.includes('।') ? '।' : '.'} {fix}</span> : null}
      </span>
      {/* On a phone the Sync button is in the page bar, a thumb away. */}
      <button type="button" className={cn(TEXT_LINK, 'max-md:hidden')} onClick={() => runSyncAction(next)}>
        {syncActionLabel(next.action, view)}
      </button>
    </p>
  );
}
