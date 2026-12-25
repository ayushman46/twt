import { ArrowUpRight, Inbox, Layers, Pause, RefreshCw, RotateCw, Search, Settings, Square, Star } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { catName, rich, useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { send } from '@/lib/messages';
import { usePaintMark } from '@/lib/perf';
import type { SyncMode } from '@/lib/storage';
import { primaryAction } from '@/lib/sync-status';
import { sendErrorText, syncActionLabel, syncFixText, syncStatusText } from '@/lib/sync-text';
import type { Source } from '@/lib/types';
import { useSettings, useThemeClass } from '@/hooks/data';
import { useSyncView } from '@/hooks/sync';
import { Logo, Wordmark } from '@/components/Brand';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { Button, Kbd } from '@/components/ui/primitives';
import { usePopupStats } from './stats';

async function openDashboard(hash = '') {
  await send('open/dashboard', { hash }).catch(() => undefined);
  window.close();
}

/** One place to go: icon, name, count. The same row as in the dashboard's sidebar. */
function Place({ icon, label, count, hash }: { icon: ReactNode; label: string; count?: number; hash: string }) {
  return (
    <button
      type="button"
      onClick={() => void openDashboard(hash)}
      className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-[12px] text-muted tabular-nums">{count === undefined ? '' : fmtNumber(count)}</span>
    </button>
  );
}

const QUIET = 'rounded text-[12px] text-muted underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current';

export function PopupApp() {
  const t = useT();
  const [settings] = useSettings();
  useThemeClass(settings.theme);
  const [q, setQ] = useState('');
  const [startError, setStartError] = useState('');
  const view = useSyncView();
  const run = view.kind === 'syncing' || view.kind === 'paused' ? view : null;
  const paused = view.kind === 'paused';
  const isPro = settings.license?.status === 'active';
  const stats = usePopupStats(!!run);

  // The popup closes only once X is really opening; otherwise it says what went wrong.
  const start = async (source: Source, mode: SyncMode) => {
    setStartError('');
    try {
      const res = await send('sync/start', { source, mode });
      if (res.ok) window.close();
      else setStartError(t('sync.couldNotStartDesc'));
    } catch (err) {
      setStartError(sendErrorText(err));
    }
  };
  const showTab = async () => {
    const res = await send('sync/focus', {}).catch(() => null);
    if (res?.ok) window.close();
    else setStartError(t('sync.tabGone'));
  };

  usePaintMark('popup:painted', stats !== null);
  const total = stats?.total ?? 0;
  const samples = stats?.samples ?? 0;
  const next = primaryAction(view);
  const fix = syncFixText(view);
  const again = next.action === 'retry' || next.action === 'resume' || next.action === 'resumeImport';
  const top = stats?.top ?? [];

  return (
    <div className="w-[360px] bg-bg pb-2 text-fg">
      <header className="flex h-12 items-center gap-2 pr-2 pl-4">
        <Logo className="size-5" />
        <Wordmark className="text-[15px]" />
        {isPro ? <span className="text-[12px] text-muted">Pro</span> : null}
        <button
          type="button"
          onClick={() => void openDashboard('#/settings/general')}
          className="ml-auto grid size-8 place-items-center rounded-lg text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active"
          aria-label={t('nav.settings')}
        >
          <Settings className="size-4" />
        </button>
      </header>

      <main className="px-4">
        <h1 className="sr-only">twtdash</h1>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            void openDashboard(q.trim() ? `#/library/all?q=${encodeURIComponent(q.trim())}` : '#/library/all');
          }}
        >
          <label className="relative block">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('popup.searchPlaceholder')}
              aria-label={t('popup.searchPlaceholder')}
              className="h-9 w-full rounded-lg border border-line-strong bg-panel pr-3 pl-9 text-[13px] text-fg outline-none transition-[border-color,box-shadow] placeholder:text-muted focus:border-accent focus:shadow-[inset_0_0_0_1px_var(--accent)]"
            />
          </label>
        </form>

        <section className="mt-3">
          {run ? (
            <>
              <div role="status" data-sync-status={view.kind}>
                <p className="flex items-baseline gap-3 text-[13px] leading-5 text-muted">
                  <span>{rich(t('popup.found', { count: fmtNumber(run.found) }), { b: (x) => <b className="mr-0.5 text-[24px] leading-8 font-semibold tracking-[-0.02em] text-fg tabular-nums">{x}</b> })}</span>
                  <span>{rich(t('popup.new', { count: fmtNumber(run.added) }), { b: (x) => <b className="font-medium text-fg tabular-nums">{x}</b> })}</span>
                </p>
                <p className="flex items-center gap-1.5 text-[13px] leading-5 text-fg-2">
                  {paused ? <Pause aria-hidden className="size-3.5 shrink-0" /> : null}
                  {paused ? t('sync.statusPaused') : run.source === 'like' ? t('popup.syncingLikes') : t('popup.syncingBookmarks')}
                </p>
              </div>
              <div aria-hidden className="mt-2.5 h-0.5 overflow-hidden rounded-full bg-panel-3">
                {paused ? null : <div className="h-full w-1/3 animate-indeterminate rounded-full bg-fg" />}
              </div>
              <div className="mt-3 flex gap-2">
                <Button variant="primary" className="flex-1" onClick={() => void showTab()}>
                  {t('popup.showTab')}
                </Button>
                <Button variant="ghost" onClick={() => void send('sync/stop', {}).catch(() => undefined)}>
                  <Square className="!size-3 fill-current" /> {t('popup.stop')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <Button variant="primary" className="w-full" onClick={() => void start(next.source, next.mode)}>
                {again ? <RotateCw /> : <RefreshCw />} {syncActionLabel(next.action, view)}
              </Button>
              <div className="mt-2 min-h-5 text-[12px] leading-5 text-muted">
                {view.loaded ? (
                  <p data-sync-status={view.kind} className={view.kind === 'failed' ? 'text-bad' : undefined}>
                    {syncStatusText(view, total)}
                  </p>
                ) : null}
                {fix ? (
                  <p role="status" data-sync-notice={view.kind} className="text-fg-2">
                    {fix}
                  </p>
                ) : null}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {view.loaded && !view.firstImport ? (
                  <button type="button" className={QUIET} onClick={() => void start('bookmark', 'full')}>
                    {t('sync.full')}
                  </button>
                ) : null}
                <button type="button" className={QUIET} onClick={() => void start('like', 'full')}>
                  {t('sync.importLikes')}
                </button>
              </div>
            </>
          )}
          {startError ? (
            <p className="mt-2 text-[12px] leading-5 text-bad" role="alert">
              {startError}
            </p>
          ) : null}
        </section>
      </main>

      <nav aria-label={t('sidebar.library')} className="mt-4 px-2">
        {/* These counts are invented posts, not the reader's bookmarks. */}
        {samples ? (
          <p data-samples className="px-2 pb-1.5 text-[12px] leading-5 text-fg-2">
            {samples === total ? t('demo.title') : t('demo.mixedTitle')}
          </p>
        ) : null}
        <Place icon={<Layers />} label={t('sidebar.library')} count={stats?.library} hash="#/library/all" />
        <Place icon={<Inbox />} label={t('nav.unread')} count={stats?.unread} hash="#/library/unread" />
        <Place icon={<Star />} label={t('nav.starred')} count={stats?.starred} hash="#/library/starred" />
        {top.length ? (
          <>
            <h2 className="px-2 pt-3 pb-1 text-[12px] leading-5 font-medium text-muted">{t('popup.topCategories')}</h2>
            {top.map((c) => (
              <Place key={c.id} icon={<CategoryGlyph category={c} className="text-[16px]" />} label={catName(c)} count={c.count} hash={`#/library/category/${c.id}`} />
            ))}
          </>
        ) : null}
        <button
          type="button"
          onClick={() => void openDashboard('#/home')}
          className="mt-3 flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] font-medium text-fg transition-colors duration-150 hover:bg-hover active:bg-active"
        >
          <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">{t('popup.openDashboard')}</span>
          <span className="flex shrink-0 items-center gap-1">
            <Kbd>Alt</Kbd>
            <Kbd>Shift</Kbd>
            <Kbd>S</Kbd>
          </span>
        </button>
      </nav>
    </div>
  );
}
