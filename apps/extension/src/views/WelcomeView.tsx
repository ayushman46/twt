import { Pause, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BRAND } from '@twtdash/shared';
import { rich, useT, type MessageKey } from '@/i18n';
import { loadDemoLibrary } from '@/lib/demo';
import { importJson } from '@/lib/export';
import { fmtNumber } from '@/lib/format';
import type { Settings } from '@/lib/storage';
import { primaryAction } from '@/lib/sync-status';
import { syncActionLabel, syncFixText, syncStatusText } from '@/lib/sync-text';
import { navigate } from '@/hooks/route';
import { useLibrary } from '@/hooks/library';
import { useSyncView } from '@/hooks/sync';
import { announce } from '@/store/ui';
import { Logo, Wordmark } from '@/components/Brand';
import { focusSyncTab, runSyncAction, startSync, stopSync, tellsNoneFound, tellsSyncResult } from '@/components/SyncControl';
import { Button, cn } from '@/components/ui/primitives';
import { undoButton } from '@/lib/library-ops';
import { toastRestoreError } from '@/components/settings/restore-error';
import { Arrivals } from '@/components/welcome/Arrivals';
import { LanguageSwitch } from '@/components/welcome/LanguageSwitch';
import { SamplePreview } from '@/components/welcome/SamplePreview';

/** “Permissions in plain words” on the website. */
const PERMISSIONS_URL = `${BRAND.website}/privacy#permissions`;

/** What pressing the button does, in the order it happens. */
const STEPS: Array<{ title: MessageKey; body: MessageKey }> = [
  { title: 'welcome.happens1', body: 'welcome.happens1Body' },
  { title: 'welcome.happens2', body: 'welcome.happens2Body' },
  { title: 'welcome.happens3', body: 'welcome.happens3Body' },
];

const LINK = 'rounded text-[13px] leading-5 text-fg-2 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current disabled:opacity-50';

/**
 * The first minute. One action, what it will do, and nothing to sign up for; once it is pressed,
 * the same screen turns into the import: how many posts so far and the first of them, already sorted.
 */
export function WelcomeView({ embedded, settings }: { embedded?: boolean; settings: Settings }) {
  const t = useT();
  const lib = useLibrary();
  const view = useSyncView();
  const fileRef = useRef<HTMLInputElement>(null);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const total = lib.counts.total;
  const run = view.kind === 'syncing' || view.kind === 'paused' ? view : null;
  const active = !!run;
  const next = primaryAction(view);
  const fix = syncFixText(view);
  /** Nobody is logged in to X: that is the one thing to do now, and the import goes on by itself after it. */
  const waiting = view.kind === 'failed' && view.login === 'waiting';
  const back = view.kind === 'failed' && view.login === 'back';
  // No likes says nothing about the bookmarks: until those were read too, importing them stays the one thing to do.
  const { firstImport } = view;
  /** The sync read the whole list on X, and there was nothing in it to bring in. */
  const none = view.kind === 'synced' && !total && !(view.none === 'like' && firstImport) ? view.none : undefined;
  const again = next.action === 'retry' || next.action === 'resume' || next.action === 'resumeImport';

  useEffect(tellsSyncResult, []);
  // What `none` will say, and nothing more: with posts in the library, or no likes before the first import, the message says it.
  useEffect(() => (total ? undefined : tellsNoneFound('bookmark')), [total]);
  useEffect(() => (total || firstImport ? undefined : tellsNoneFound('like')), [total, firstImport]);

  // The first import finished while this screen was open: go to the library it filled.
  const wasActive = useRef(false);
  useEffect(() => {
    if (active) wasActive.current = true;
    else if (wasActive.current && view.kind === 'synced' && !embedded && total > 0) navigate('#/home');
  }, [active, view.kind, embedded, total]);

  const exploreSamples = async () => {
    setLoadingDemo(true);
    try {
      const n = await loadDemoLibrary();
      navigate('#/home');
      // The banner on every page says this to the eye, with the way out beside it: only screen readers are told here.
      announce(t('welcome.demoLoaded', { count: n }));
    } finally {
      setLoadingDemo(false);
    }
  };

  return (
    // Alone on the desk before there is a library; inside the sheet otherwise. Columns follow the room there is, not the window (the sidebar may be beside it).
    <div className={cn('@container flex min-h-full flex-1 flex-col', !embedded && !total && 'bg-ground')}>
      <div className="mx-auto flex h-14 w-full max-w-[1080px] items-center gap-2 px-5 sm:px-8">
        {/* With posts in the library this screen sits inside the shell, whose sidebar has the logo. */}
        {!embedded && !total ? (
          <>
            <Logo className="size-5" />
            <Wordmark className="text-[15px]" />
          </>
        ) : null}
        <div className="ml-auto">
          <LanguageSwitch settings={settings} />
        </div>
      </div>

      <div
        className={cn(
          'mx-auto grid w-full max-w-[1080px] flex-1 content-center items-start px-5 sm:px-8',
          run
            ? 'gap-x-20 gap-y-12 pt-8 pb-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)] lg:pb-28'
            : 'gap-x-14 gap-y-10 pt-6 pb-12 lg:@min-[960px]:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:@min-[960px]:gap-y-16 lg:@min-[960px]:[@media(max-height:799px)]:gap-y-8',
        )}
      >
        <div className={cn('min-w-0', !run && 'self-center')}>
          <h1 tabIndex={-1} className="text-page max-w-[18ch] text-balance text-fg outline-none sm:text-[32px] sm:leading-[1.2]">
            {run ? t(run.source === 'like' ? 'welcome.importingLikes' : 'welcome.importing') : none ? t(none === 'like' ? 'welcome.noneLikesTitle' : 'welcome.noneTitle') : waiting ? syncStatusText(view, total) : t('welcome.title')}
          </h1>

          {run ? (
            <div role="status" data-sync-notice={view.kind} className="mt-5 max-w-[440px]">
              <p className="flex items-baseline gap-4 text-[15px] text-muted">
                <span>{rich(t('popup.found', { count: fmtNumber(run.found) }), { b: (x) => <b className="mr-1 text-[40px] leading-[48px] font-semibold tracking-[-0.03em] text-fg tabular-nums">{x}</b> })}</span>
                <span>{rich(t('popup.new', { count: fmtNumber(run.added) }), { b: (x) => <b className="font-medium text-fg tabular-nums">{x}</b> })}</span>
              </p>
              <div aria-hidden className="mt-4 h-0.5 overflow-hidden rounded-full bg-panel-3">
                {view.kind === 'paused' ? null : <div className="h-full w-1/3 animate-indeterminate rounded-full bg-fg" />}
              </div>
              <p className="mt-4 text-[13px] leading-5 text-muted">
                {view.kind === 'paused' ? <span className="block font-medium text-fg">{syncStatusText(view, total)}</span> : null}
                {fix ?? t('welcome.importingBody')}
              </p>
            </div>
          ) : none ? (
            <p role="status" data-sync-notice="none" className="mt-3 max-w-[46ch] text-[15px] leading-6 text-pretty text-fg-2">
              {t(none === 'like' ? 'welcome.noneLikesBody' : 'welcome.noneBody')}
            </p>
          ) : waiting ? (
            <p role="status" data-sync-notice={view.kind} className="mt-3 max-w-[46ch] text-[15px] leading-6 text-pretty text-fg-2">
              {fix}
            </p>
          ) : (
            <>
              <p className="mt-3 max-w-[46ch] text-[15px] leading-6 text-fg-2">{t('welcome.lead')}</p>
              {fix || back ? (
                <p className="mt-5 max-w-[52ch] text-[13px] leading-5 text-muted" role="status" data-sync-notice={view.kind}>
                  <span className={cn('block font-medium', view.kind === 'failed' && !back ? 'text-bad' : 'text-fg')}>{syncStatusText(view, total)}</span>
                  {fix}
                </p>
              ) : null}
            </>
          )}

          <div className="mt-7 flex flex-wrap items-center gap-2">
            {run ? (
              <>
                <Button size="lg" variant="primary" className="max-sm:flex-1" onClick={() => void focusSyncTab()}>
                  {view.kind === 'paused' ? <Pause /> : null}
                  {t('sync.goToXTab')}
                </Button>
                <Button size="lg" variant="ghost" onClick={() => void stopSync()}>
                  {t('sync.stop')}
                </Button>
              </>
            ) : none ? (
              <>
                {none === 'bookmark' ? (
                  <Button size="lg" variant="primary" className="max-sm:w-full sm:px-6" onClick={() => void startSync('like', 'full')}>
                    {t('sync.importLikes')}
                  </Button>
                ) : null}
                <Button size="lg" variant={none === 'bookmark' ? 'outline' : 'primary'} className="max-sm:w-full sm:px-6" onClick={() => window.open('https://x.com/home', '_blank', 'noopener')}>
                  {t('sync.openX')}
                </Button>
              </>
            ) : (
              <>
                <Button size="lg" variant="primary" className="max-sm:w-full sm:px-6" onClick={() => runSyncAction(next)}>
                  {again ? <RotateCw /> : null}
                  {next.action === 'sync' ? t('welcome.sync') : syncActionLabel(next.action, view)}
                </Button>
                {waiting ? (
                  <Button size="lg" variant="ghost" className="max-sm:w-full" onClick={() => void stopSync()}>
                    {t('common.cancel')}
                  </Button>
                ) : null}
              </>
            )}
          </div>
          {!run && !none ? <p className="mt-3 text-[13px] leading-5 text-muted">{t('welcome.noPassword')}</p> : null}

          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2.5">
            {none ? (
              <button type="button" className={LINK} onClick={() => void startSync('bookmark', 'full')}>
                {t('welcome.checkAgain')}
              </button>
            ) : null}
            {/* Sample posts are for an empty library only: never mixed into real bookmarks. */}
            {!total && !active ? (
              <button type="button" className={LINK} disabled={loadingDemo} aria-busy={loadingDemo} onClick={() => void exploreSamples()}>
                {t('welcome.demo')}
              </button>
            ) : null}
            {!active ? (
              <button type="button" className={LINK} onClick={() => fileRef.current?.click()}>
                {t('welcome.restore')}
              </button>
            ) : null}
            {!embedded && total ? (
              <button type="button" className={LINK} onClick={() => navigate('#/home')}>
                {t('welcome.goToLibrary', { count: fmtNumber(total) })}
              </button>
            ) : null}
            <a href={PERMISSIONS_URL} target="_blank" rel="noreferrer" className={LINK}>
              {t('welcome.permissionsLink')}
            </a>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            aria-label={t('welcome.restore')}
            className="hidden"
            onChange={async (e) => {
              const input = e.target;
              const f = input.files?.[0];
              if (!f) return;
              try {
                const r = await importJson(f);
                toast.success(t('welcome.imported', { count: r.bookmarks }), { action: undoButton(r.undoId) });
                navigate('#/home');
              } catch (err) {
                toastRestoreError(err);
              }
              input.value = '';
            }}
          />
        </div>

        {run ? (
          <Arrivals />
        ) : (
          <>
            <SamplePreview className="hidden lg:@min-[960px]:block" />
            {/* Not about the button that is there now. */}
            {none || waiting ? null : (
              <section aria-labelledby="what-happens" className="col-span-full">
                <h2 id="what-happens" className="text-section text-fg">
                  {t('welcome.whatHappens')}
                </h2>
                <ol className="mt-3.5 grid gap-5 lg:@min-[960px]:grid-cols-3 lg:@min-[960px]:gap-10">
                  {STEPS.map((s, i) => (
                    <li key={s.title} className="grid grid-cols-[20px_minmax(0,1fr)] text-[13px] leading-5">
                      <span aria-hidden className="text-muted tabular-nums">
                        {i + 1}
                      </span>
                      <div>
                        <p className="font-medium text-fg">{t(s.title)}</p>
                        <p className="text-pretty text-muted">{t(s.body)}</p>
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="mt-6 text-[13px] leading-5 text-muted">{t('welcome.privateBody')}</p>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
