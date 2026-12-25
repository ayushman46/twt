import { t, useT } from '@/i18n';
import { DEMO_PREFIX } from '@/lib/demo';
import { primaryAction } from '@/lib/sync-status';
import { syncActionLabel, syncFixText, syncStatusText } from '@/lib/sync-text';
import { useLibrary } from '@/hooks/library';
import { useSyncView } from '@/hooks/sync';
import { focusSyncTab, startSync } from '@/components/SyncControl';
import { cn } from '@/components/ui/primitives';
import { TEXT_LINK } from './styles';

/**
 * One line when syncing needs you: it failed, stopped, is waiting, or never ran for a library of your own.
 * A library that is up to date (or syncing as it should) says nothing here; the sidebar has the status.
 */
export function SyncNotice() {
  useT();
  const lib = useLibrary();
  const view = useSyncView();
  if (!view.loaded || view.kind === 'synced' || view.kind === 'syncing') return null;
  // Sample posts bring their own banner with a Sync link.
  if (view.kind === 'never' && lib.bookmarks.some((b) => b.id.startsWith(DEMO_PREFIX))) return null;
  const { action, source, mode } = primaryAction(view);
  const fix = view.kind === 'never' ? t('home.neverSynced') : syncFixText(view);
  return (
    <p data-sync-notice={view.kind} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-[13px] leading-5 text-muted">
      <span>
        <span className={cn('font-medium', view.kind === 'failed' ? 'text-bad' : 'text-fg')}>{syncStatusText(view, lib.counts.total)}</span>
        {/* Close the first sentence the way the second one does: “।” in Hindi, a full stop elsewhere. */}
        {fix ? <span>{fix.includes('।') ? '।' : '.'} {fix}</span> : null}
      </span>
      {/* Below lg the Sync button is in the page bar, a thumb away. */}
      <button type="button" className={cn(TEXT_LINK, 'max-lg:hidden')} onClick={() => void (action === 'focus' ? focusSyncTab() : startSync(source, mode))}>
        {syncActionLabel(action, view)}
      </button>
    </p>
  );
}
