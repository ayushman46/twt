import { ChevronDown, Heart, Pause, RefreshCw, RotateCw, Square } from 'lucide-react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { t, useT } from '@/i18n';
import { send } from '@/lib/messages';
import { backfillItem, isSyncActive, syncStateItem, type SyncMode } from '@/lib/storage';
import { backfillComplete, importInterrupted, primaryAction } from '@/lib/sync-status';
import { sendErrorText, syncActionLabel, syncNeedsAttention, syncResult, syncStatusText } from '@/lib/sync-text';
import type { Source } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { useSyncView } from '@/hooks/sync';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from './ui/overlays';
import { Button, cn } from './ui/primitives';

/** One toast slot for syncing: "Opening X…" is replaced by the result, never stacked on it. */
const SYNC_TOAST = 'twtdash-sync';

/**
 * Ask the background to sync. Returns whether a sync is now running.
 * The background decides the real mode: until the first import has reached the
 * end, every sync is a full one.
 */
export async function startSync(source: Source = 'bookmark', mode: SyncMode = 'quick'): Promise<boolean> {
  watchSyncResults();
  try {
    const res = await send('sync/start', { source, mode });
    if (!res.ok) {
      toast.error(t('sync.couldNotStart'), { id: SYNC_TOAST, description: t('sync.couldNotStartDesc') });
      return false;
    }
    toast(source === 'like' ? t('sync.openingLikes') : t('sync.openingBookmarks'), { id: SYNC_TOAST, description: t('sync.openingDesc'), duration: 8000 });
    return true;
  } catch (err) {
    // Never a raw exception: say what to do instead.
    toast.error(t('sync.couldNotStart'), { id: SYNC_TOAST, description: sendErrorText(err) });
    return false;
  }
}

/** Bring the running sync's X tab to the front. */
export async function focusSyncTab() {
  const res = await send('sync/focus', {}).catch(() => null);
  if (!res?.ok) toast.error(t('sync.tabGone'), { id: SYNC_TOAST });
}

export async function stopSync() {
  await send('sync/stop', {}).catch((err: unknown) => toast.error(t('sync.couldNotStop'), { id: SYNC_TOAST, description: sendErrorText(err) }));
}

let watching = false;
/** Show how each sync ended (in this page), replacing the "Opening X…" toast. */
export function watchSyncResults() {
  if (watching) return;
  watching = true;
  syncStateItem.watch(async (s, prev) => {
    if (!prev || !isSyncActive(prev)) return;
    if (isSyncActive(s)) {
      // X is open and the run has started: "Opening X…" has done its job.
      if (prev.status === 'starting' && s.status !== 'starting') toast.dismiss(SYNC_TOAST);
      return;
    }
    if (s.runId !== prev.runId) return;
    const r = syncResult(s, backfillComplete(await backfillItem.getValue().catch(() => null), s.source));
    if (!r) return;
    const show = r.kind === 'success' ? toast.success : r.kind === 'error' ? toast.error : toast;
    const retry = r.retry;
    show(r.title, {
      id: SYNC_TOAST,
      description: r.description,
      duration: 10_000,
      action: retry ? { label: retry.label, onClick: () => void startSync(s.source, retry.mode) } : undefined,
    });
  });
}

const HEIGHT = { sm: 'h-8', md: 'h-9', lg: 'h-11' } as const;

/**
 * Sync as a split button: the main part does the one thing that makes sense
 * now (sync, resume an interrupted import, try again, go to the X tab) and the
 * joined arrow opens the other kinds of sync.
 */
export function SyncButton({
  className,
  size = 'sm',
  hasData,
  quiet,
}: {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  hasData: boolean;
  /**
   * Bordered instead of filled, for a routine sync of a library that is already up to date (the sidebar):
   * the filled accent button is kept for the one thing a screen most wants done. A sync that failed,
   * stopped or never finished is that thing, so it is always filled.
   */
  quiet?: boolean;
}) {
  useT();
  useEffect(watchSyncResults, []);
  const view = useSyncView();
  const { backfill } = view;
  const { action, source, mode } = primaryAction(view, hasData);
  const side = cn('w-8 rounded-l-none px-0', HEIGHT[size]);
  const main = 'min-w-0 flex-1 rounded-r-none';

  if (view.kind === 'syncing' || view.kind === 'paused') {
    const paused = view.kind === 'paused';
    return (
      <div className={cn('flex items-stretch', className)} data-sync={view.kind}>
        <Button size={size} variant="soft" className={main} title={t('sync.goToXTab')} onClick={() => void focusSyncTab()}>
          {paused ? <Pause /> : <RefreshCw className="animate-spin" />}
          <span className="truncate">{paused ? t('sync.goToXTab') : view.found ? t('sync.syncingCount', { count: view.found }) : t('sync.syncing')}</span>
        </Button>
        <span className="w-px bg-accent/25" aria-hidden />
        <Button size={size} variant="soft" className={side} aria-label={t('sync.stop')} title={t('sync.stop')} onClick={() => void stopSync()}>
          <Square className="!size-3 fill-current" />
        </Button>
      </div>
    );
  }

  const firstImport = importInterrupted(backfill, 'bookmark') || !hasData;
  const calm = !!quiet && action === 'sync';
  const variant = calm ? 'secondary' : 'primary';
  return (
    <div className={cn('flex items-stretch', className)} data-sync={view.kind}>
      <Button size={size} variant={variant} className={main} onClick={() => void startSync(source, mode)}>
        {action === 'retry' || action === 'resume' || action === 'resumeImport' ? <RotateCw /> : <RefreshCw />}
        <span className="truncate">{syncActionLabel(action, view)}</span>
      </Button>
      {calm ? null : (
        <span className="btn-brand w-px" aria-hidden>
          <span className="block h-full w-px bg-white/30" />
        </span>
      )}
      <Menu>
        <MenuTrigger asChild>
          {/* Bordered: the two halves share one hairline. */}
          <Button size={size} variant={variant} className={cn(side, calm && '-ml-px')} aria-label={t('sync.moreOptions')}>
            <ChevronDown />
          </Button>
        </MenuTrigger>
        <MenuContent className="w-72">
          {/* Until the first import is complete the main button already does the only bookmark sync there is. */}
          {!firstImport ? (
            <>
              <MenuItem onSelect={() => void startSync('bookmark', 'quick')} className="h-auto py-2">
                <RefreshCw />
                <div>
                  <div className="font-medium">{t('sync.quick')}</div>
                  <div className="text-[12px] text-muted">{t('sync.quickDesc')}</div>
                </div>
              </MenuItem>
              <MenuItem onSelect={() => void startSync('bookmark', 'full')} className="h-auto py-2">
                <RotateCw />
                <div>
                  <div className="font-medium">{t('sync.full')}</div>
                  <div className="text-[12px] text-muted">{t('sync.fullDesc')}</div>
                </div>
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <MenuItem onSelect={() => void startSync('like', 'full')} className="h-auto py-2">
            <Heart />
            <div>
              <div className="font-medium">{t('sync.importLikes')}</div>
              <div className="text-[12px] text-muted">{t('sync.importLikesDesc')}</div>
            </div>
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

/** The true state of syncing in one line: never "Synced" for a run that stopped, failed or didn't finish. */
export function LastSynced({ className }: { className?: string }) {
  useT();
  const view = useSyncView();
  const total = useLibrary().counts.total;
  // Nothing is claimed until the state has been read.
  if (!view.loaded) return <span className={cn('text-[12px]', className)} aria-hidden />;
  const text = syncStatusText(view, total);
  return (
    <span
      data-sync-status={view.kind}
      title={text}
      className={cn('text-[12px]', view.kind === 'failed' ? 'text-bad' : syncNeedsAttention(view) ? 'text-fg-2' : 'text-muted', className)}
    >
      {text}
    </span>
  );
}
