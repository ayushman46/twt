import { ArrowUpRight, ChevronDown, Heart, RefreshCw, RotateCw, Square } from 'lucide-react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { t, useT } from '@/i18n';
import { consentGivenAt } from '@/lib/consent';
import { send, type MessageMap } from '@/lib/messages';
import { backfillItem, isSyncActive, syncStateItem, waitsForLogin, type SyncMode } from '@/lib/storage';
import { backfillComplete, foundNone, primaryAction, type SyncAction } from '@/lib/sync-status';
import { sendErrorText, syncActionLabel, syncActionShort, syncNeedsAttention, syncResult, syncStatusShort, syncStatusText } from '@/lib/sync-text';
import type { Source } from '@/lib/types';
import { requestXAccess } from '@/lib/x-access';
import { navigate } from '@/hooks/route';
import { useSyncView } from '@/hooks/sync';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tip } from './ui/overlays';
import { Button, cn } from './ui/primitives';

/** One toast slot for syncing: "Opening X…" is replaced by the result, never stacked on it. */
const SYNC_TOAST = 'twtdash-sync';

/**
 * Ask the background to sync. Returns whether a sync is now running.
 * The background decides the real mode: until the first import has reached the
 * end, every sync is a full one. `asked`: the browser was asked for x.com already.
 */
export async function startSync(source: Source = 'bookmark', mode: SyncMode = 'quick', asked = false): Promise<boolean> {
  watchSyncResults();
  if (!asked) await requestXAccess();
  try {
    const res: MessageMap['sync/start']['res'] = (await consentGivenAt()) ? await send('sync/start', { source, mode }) : { ok: false, needsConsent: true };
    if (res.needsConsent) {
      // The text to agree to, and the one button that does, are on the welcome screen.
      navigate('#/welcome');
      toast(t('consent.first', { button: t('welcome.sync') }), { id: SYNC_TOAST, description: undefined, action: undefined });
      return false;
    }
    if (!res.ok) {
      toast.error(t('sync.couldNotStart'), { id: SYNC_TOAST, description: t(res.noAccess ? 'sync.noAccess' : 'sync.couldNotStartDesc') });
      return false;
    }
    // X can be open, or the run over, before this answer is here: then "Opening X…" would cover what came of it.
    if ((await syncStateItem.getValue()).status !== 'starting') return true;
    // No action: a button left from the message before would stay on this one.
    toast(source === 'like' ? t('sync.openingLikes') : t('sync.openingBookmarks'), { id: SYNC_TOAST, description: t('sync.openingDesc'), duration: 8000, action: undefined });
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

/** X's login page, in the tab where the sync is waiting for it. If that tab is gone, start over. */
export async function logInToX(source: Source, mode: SyncMode) {
  // Before anything else is waited for: Firefox forgets the click then.
  await requestXAccess();
  const res = await send('sync/focus', {}).catch(() => null);
  if (!res?.ok) await startSync(source, mode, true);
}

/** Do what a Sync button says (see primaryAction). */
export function runSyncAction({ action, source, mode }: { action: SyncAction; source: Source; mode: SyncMode }): void {
  void (action === 'focus' ? focusSyncTab() : action === 'logIn' ? logInToX(source, mode) : startSync(source, mode));
}

export async function stopSync() {
  await send('sync/stop', {}).catch((err: unknown) => toast.error(t('sync.couldNotStop'), { id: SYNC_TOAST, description: sendErrorText(err) }));
}

/** Screens that say themselves that a login is needed: no message on top of them. */
let telling = 0;
export function tellsSyncResult(): () => void {
  telling++;
  return () => void telling--;
}

/** The same for a sync of `source` that found nothing on X: only while the screen would really say so. */
const tellingNone: Record<Source, number> = { bookmark: 0, like: 0 };
export function tellsNoneFound(source: Source): () => void {
  tellingNone[source]++;
  return () => void tellingNone[source]--;
}

let watching = false;
/** Show how each sync ended (in this page), replacing the "Opening X…" toast. */
export function watchSyncResults() {
  if (watching) return;
  watching = true;
  syncStateItem.watch(async (s, prev) => {
    if (!prev) return;
    // A page X had sent before Stop came in after it: the message on the screen counts it too.
    const more = s.runId === prev.runId && s.status === 'stopped' && prev.status === 'stopped' && s.found > prev.found;
    if (more && !toast.getToasts().some((x) => x.id === SYNC_TOAST)) return;
    if (!more && !isSyncActive(prev)) return;
    if (isSyncActive(s)) {
      // X is open and the run has started: "Opening X…" has done its job.
      if (prev.status === 'starting' && s.status !== 'starting') toast.dismiss(SYNC_TOAST);
      return;
    }
    if (s.runId !== prev.runId) return;
    const login = waitsForLogin(s) && s.reason === 'loggedOut';
    if ((telling && login) || (tellingNone[s.source] && foundNone(s))) return void toast.dismiss(SYNC_TOAST);
    if (login) {
      const first = !backfillComplete(await backfillItem.getValue().catch(() => null), s.source);
      toast(t('sync.logInFirst'), {
        id: SYNC_TOAST,
        description: t(first ? 'sync.fix.logInImport' : 'sync.fix.logInSync'),
        duration: 10_000,
        action: { label: t('sync.logIn'), onClick: () => void logInToX(s.source, s.mode) },
      });
      return;
    }
    const r = syncResult(s, backfillComplete(await backfillItem.getValue().catch(() => null), s.source));
    if (!r) return;
    const show = r.kind === 'success' ? toast.success : r.kind === 'error' ? toast.error : toast;
    const retry = r.retry;
    show(r.title, {
      id: SYNC_TOAST,
      description: r.description,
      duration: 10_000,
      action: retry ? { label: retry.label, onClick: () => void startSync(retry.source ?? s.source, retry.mode) } : undefined,
    });
  });
}

const HEIGHT = { sm: 'h-8', md: 'h-9', lg: 'h-11' } as const;

/** The other kinds of sync: quick, full, and importing likes. */
function SyncMenuContent({ align, side }: { align?: 'start' | 'end'; side?: 'top' | 'bottom' }) {
  const view = useSyncView();
  const { firstImport } = view;
  return (
    <MenuContent className="w-72" align={align} side={side}>
      {/* Until the first import is complete the main button does the only bookmark sync there is, unless it goes on with the likes. */}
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
      ) : primaryAction(view).source === 'like' ? (
        // The main button goes on with the likes: this is the way to the bookmarks.
        <MenuItem onSelect={() => void startSync('bookmark', 'full')} className="h-auto py-2">
          <RefreshCw />
          <div>
            <div className="font-medium">{t('sync.syncBookmarks')}</div>
            <div className="text-[12px] text-muted">{t('sync.firstDesc')}</div>
          </div>
        </MenuItem>
      ) : null}
      <MenuItem onSelect={() => void startSync('like', 'full')} className="h-auto py-2">
        <Heart />
        <div>
          <div className="font-medium">{t('sync.importLikes')}</div>
          <div className="text-[12px] text-muted">{t('sync.importLikesDesc')}</div>
        </div>
      </MenuItem>
    </MenuContent>
  );
}

/**
 * Syncing in one 28px line, for the sidebar's footer: the state in words (press it for the other kinds
 * of sync) and an icon that syncs now. For "synced" and "not synced yet"; anything else needs SyncButton.
 */
export function SyncStatusMenu({ className }: { className?: string }) {
  useT();
  useEffect(watchSyncResults, []);
  const view = useSyncView();
  const next = primaryAction(view);
  const label = syncActionLabel(next.action, view);
  const btn = 'h-7 rounded-lg text-muted transition-colors duration-150 ease-out hover:bg-hover hover:text-fg active:bg-active';
  return (
    <div data-sync={view.kind} className={cn('flex items-center', className)}>
      <Tip label={label}>
        <button type="button" aria-label={label} onClick={() => runSyncAction(next)} className={cn(btn, 'grid w-8 shrink-0 place-items-center')}>
          <RefreshCw aria-hidden className="size-4" />
        </button>
      </Tip>
      <Menu>
        <MenuTrigger asChild>
          {/* The name starts with the words on the button ("Synced 2h"), so voice control can match them; the full wording is the description. */}
          <button type="button" aria-label={view.loaded ? `${syncStatusShort(view)}, ${t('sync.moreOptions')}` : t('sync.moreOptions')} aria-description={view.loaded && (view.kind === 'synced' || view.kind === 'never') ? syncStatusText(view) : undefined} className={cn(btn, 'h-auto min-h-7 min-w-0 px-0.5 text-left data-[state=open]:bg-active')}>
            {/* "2 hours ago" is two lines in Tamil and Malayalam: cut, it would lose the hours. */}
            <LastSynced short className="line-clamp-2 leading-4 text-inherit" />
          </button>
        </MenuTrigger>
        <SyncMenuContent align="start" side="top" />
      </Menu>
    </div>
  );
}

/**
 * Sync as a split button: the main part does the one thing that makes sense
 * now (sync, resume an interrupted import, try again, go to the X tab) and the
 * joined arrow opens the other kinds of sync.
 */
export function SyncButton({
  className,
  size = 'sm',
  quiet,
  outline,
}: {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  /**
   * Bordered instead of filled, for a routine sync of a library that is already up to date:
   * the filled ink button is kept for the one thing a screen most wants done. A sync that failed,
   * stopped or never finished is that thing, so it is always filled.
   */
  quiet?: boolean;
  /** Always the outline variant: another control on the screen is the one ink button (the page of an empty library). */
  outline?: boolean;
}) {
  useT();
  useEffect(watchSyncResults, []);
  const view = useSyncView();
  const next = primaryAction(view);
  const { action } = next;
  const side = cn('w-8 rounded-l-none px-0', HEIGHT[size]);
  const main = 'min-w-0 flex-1 rounded-r-none';

  if (view.kind === 'syncing' || view.kind === 'paused') {
    const paused = view.kind === 'paused';
    return (
      <div className={cn('flex items-stretch', className)} data-sync={view.kind}>
        <Button size={size} variant="secondary" className={main} title={t('sync.goToXTab')} onClick={() => void focusSyncTab()}>
          {paused ? <ArrowUpRight /> : <RefreshCw className="animate-spin" />}
          <span className="truncate">{paused ? t('sync.goToXTab') : view.found ? t('sync.syncingCount', { count: view.found }) : t('sync.syncing')}</span>
        </Button>
        <Button size={size} variant="secondary" className={cn(side, '-ml-px')} aria-label={t('sync.stop')} title={t('sync.stop')} onClick={() => void stopSync()}>
          <Square className="!size-3 fill-current" />
        </Button>
      </div>
    );
  }

  const calm = !!outline || (!!quiet && action === 'sync');
  const variant = calm ? 'outline' : 'primary';
  return (
    <div className={cn('flex items-stretch', className)} data-sync={view.kind}>
      <Button size={size} variant={variant} className={main} onClick={() => runSyncAction(next)}>
        {action === 'logIn' ? null : action === 'retry' || action === 'resume' || action === 'resumeImport' ? <RotateCw /> : <RefreshCw />}
        {/* `quiet` is the page bar's: on a phone the title and the menu arrow need the room more than the longer wording. */}
        {quiet ? <span className="truncate sm:hidden">{syncActionShort(action, view)}</span> : null}
        <span className={cn('truncate', quiet && 'max-sm:hidden')}>{syncActionLabel(action, view)}</span>
      </Button>
      {calm ? null : (
        <span className="btn-brand w-px" aria-hidden>
          <span className="block h-full w-px bg-ink-fg/25" />
        </span>
      )}
      <Menu>
        <MenuTrigger asChild>
          {/* Bordered: the two halves share one hairline. */}
          <Button size={size} variant={variant} className={cn(side, calm && '-ml-px')} aria-label={t('sync.moreOptions')}>
            <ChevronDown />
          </Button>
        </MenuTrigger>
        <SyncMenuContent />
      </Menu>
    </div>
  );
}

/** The true state of syncing in one line: never "Synced" for a run that stopped, failed or didn't finish. */
/** `short`: "Synced 2h" or "2 घंटे पहले" for the sidebar's footer; the full wording stays in the tooltip and for screen readers. */
export function LastSynced({ className, short }: { className?: string; short?: boolean }) {
  useT();
  const view = useSyncView();
  // Nothing is claimed until the state has been read.
  if (!view.loaded) return <span className={cn('text-[12px]', className)} aria-hidden />;
  const text = syncStatusText(view);
  return (
    <span
      data-sync-status={view.kind}
      title={text}
      className={cn('text-[12px]', view.kind === 'failed' && !view.login ? 'text-bad' : syncNeedsAttention(view) ? 'text-fg-2' : 'text-muted', className)}
    >
      {short ? syncStatusShort(view) : text}
    </span>
  );
}
