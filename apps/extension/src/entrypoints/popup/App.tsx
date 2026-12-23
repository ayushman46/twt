import { useLiveQuery } from 'dexie-react-hooks';
import { Heart, LayoutDashboard, Pause, RefreshCw, RotateCw, Search, Settings, Square } from 'lucide-react';
import { useState } from 'react';
import { catName, rich, useT } from '@/i18n';
import { db } from '@/lib/db';
import { fmtNumber } from '@/lib/format';
import { send } from '@/lib/messages';
import { usePaintMark } from '@/lib/perf';
import type { SyncMode } from '@/lib/storage';
import { importInterrupted, primaryAction } from '@/lib/sync-status';
import { sendErrorText, syncActionLabel, syncFixText, syncStatusText } from '@/lib/sync-text';
import type { Source } from '@/lib/types';
import { useSettings, useThemeClass } from '@/hooks/data';
import { useSyncView } from '@/hooks/sync';
import { Logo, Wordmark } from '@/components/Brand';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { Button, Kbd, Stat, StatStrip, cn } from '@/components/ui/primitives';

async function openDashboard(hash = '') {
  await send('open/dashboard', { hash }).catch(() => undefined);
  window.close();
}

export function PopupApp() {
  const t = useT();
  const [settings] = useSettings();
  useThemeClass(settings.theme);
  const [q, setQ] = useState('');
  const [startError, setStartError] = useState('');
  const view = useSyncView();
  const { backfill } = view;
  const run = view.kind === 'syncing' || view.kind === 'paused' ? view : null;
  const paused = view.kind === 'paused';
  const isPro = settings.license?.status === 'active';

  const data = useLiveQuery(async () => {
    const [total, unread, starred, categories] = await Promise.all([
      db.bookmarks.count(),
      db.bookmarks.where('read').equals(0).count(),
      db.bookmarks.where('starred').equals(1).count(),
      db.categories.toArray(),
    ]);
    // Index-only counts: no records are read or deserialized.
    const enabled = categories.filter((c) => c.enabled);
    const counts = await Promise.all(enabled.map((c) => db.bookmarks.where('[archived+category]').equals([0, c.id]).count()));
    const top = enabled
      .map((c, i) => ({ c, n: counts[i]! }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 5);
    return { total, unread, starred, top };
  }, []);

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

  usePaintMark('popup:painted', data !== undefined);
  const max = Math.max(1, ...(data?.top.map((t) => t.n) ?? [1]));
  const total = data?.total ?? 0;
  const next = primaryAction(view, total > 0);
  const firstImport = importInterrupted(backfill, 'bookmark') || !total;
  const fix = syncFixText(view);
  const again = next.action === 'retry' || next.action === 'resume' || next.action === 'resumeImport';

  return (
    <div className="w-[372px] bg-bg text-fg">
      <header className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <Logo className="size-7" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Wordmark className="text-[16px]" />
            <span className={cn('rounded-full px-1.5 py-px text-[11px] font-medium ring-1 ring-line', isPro ? 'bg-accent-soft text-accent' : 'bg-panel text-muted')}>
              {isPro ? 'Pro' : t('common.free')}
            </span>
          </div>
          {view.loaded ? (
            <div className={cn('text-[12px] leading-snug', view.kind === 'failed' ? 'text-bad' : 'text-muted')} data-sync-status={view.kind}>
              {syncStatusText(view, total)}
            </div>
          ) : (
            <div className="text-[12px]" aria-hidden>
              &nbsp;
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => void openDashboard('#/settings/general')}
          className="grid size-8 place-items-center rounded-lg border border-transparent text-muted transition-colors hover:bg-hover hover:text-fg active:bg-active"
          aria-label={t('nav.settings')}
        >
          <Settings className="size-4" />
        </button>
      </header>

      <form
        className="px-4"
        onSubmit={(e) => {
          e.preventDefault();
          void openDashboard(q.trim() ? `#/library/all?q=${encodeURIComponent(q.trim())}` : '#/library/all');
        }}
      >
        <label className="relative block">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('popup.searchPlaceholder')}
            className="h-9 w-full rounded-lg border border-line-strong bg-panel pr-3 pl-9 text-[13px] text-fg outline-none transition-[border-color,box-shadow] placeholder:text-faint focus:border-accent focus:shadow-[inset_0_0_0_1px_var(--accent)]"
          />
        </label>
      </form>

      <div className="px-4 pt-3">
        {/* The dashboard's KPI strip, three across: each cell opens that view. */}
        <StatStrip className="grid-cols-3 md:grid-cols-3">
          {[
            { label: t('popup.stashed'), value: data?.total, hash: '#/library/all' },
            { label: t('nav.unread'), value: data?.unread, hash: '#/library/unread' },
            { label: t('nav.starred'), value: data?.starred, hash: '#/library/starred' },
          ].map((s) => (
            <Stat key={s.label} label={s.label} value={s.value === undefined ? '–' : fmtNumber(s.value)} onClick={() => void openDashboard(s.hash)} compact />
          ))}
        </StatStrip>
      </div>

      <div className="px-4 pt-3">
        {run ? (
          <div className="rounded-xl border border-line bg-panel p-3" role="status">
            <div className="flex items-center gap-2 text-[13px] font-medium">
              {paused ? <Pause className="size-4 text-fg-2" /> : <RefreshCw className="size-4 animate-spin text-accent" />}
              {paused ? t('sync.statusPaused') : run.source === 'like' ? t('popup.syncingLikes') : t('popup.syncingBookmarks')}
            </div>
            <div className="mt-2 flex gap-4 text-[12px] text-muted">
              <span>{rich(t('popup.found', { count: fmtNumber(run.found) }), { b: (s) => <b className="tabular font-semibold text-fg">{s}</b> })}</span>
              <span>{rich(t('popup.new', { count: fmtNumber(run.added) }), { b: (s) => <b className="tabular font-semibold text-fg">{s}</b> })}</span>
            </div>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-panel-3">
              {paused ? <div className="h-full w-full rounded-full bg-fg/20" /> : <div className="bg-brand h-full w-1/3 animate-indeterminate rounded-full" />}
            </div>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant={paused ? 'primary' : 'secondary'} className="flex-1" onClick={() => void showTab()}>
                {t('popup.showTab')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void send('sync/stop', {}).catch(() => undefined)}>
                <Square className="!size-3 fill-current" /> {t('popup.stop')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {fix ? (
              <p className="rounded-lg border border-line bg-panel px-3 py-2 text-[12px] leading-relaxed text-fg-2" role="status" data-sync-notice={view.kind}>
                {fix}
              </p>
            ) : null}
            <Button variant="primary" size="md" className="w-full" onClick={() => void start(next.source, next.mode)}>
              {again ? <RotateCw /> : <RefreshCw />} {syncActionLabel(next.action, view)}
            </Button>
            <div className={cn('grid gap-2', firstImport ? 'grid-cols-1' : 'grid-cols-2')}>
              {!firstImport ? (
                <Button size="sm" variant="secondary" onClick={() => void start('bookmark', 'full')}>
                  <RotateCw /> {t('sync.full')}
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" onClick={() => void start('like', 'full')}>
                <Heart /> {t('sync.importLikes')}
              </Button>
            </div>
          </div>
        )}
        {startError ? (
          <p className="mt-2 rounded-lg bg-bad/10 px-3 py-2 text-[12px] text-bad" role="alert">
            {startError}
          </p>
        ) : null}
      </div>

      {data?.top.length ? (
        <div className="px-4 pt-4">
          <div className="mb-1 text-[12px] font-medium text-muted">{t('popup.topCategories')}</div>
          <div className="-mx-1.5 space-y-0.5">
            {data.top.map(({ c, n }) => (
              <button
                key={c.id}
                type="button"
                onClick={() => void openDashboard(`#/library/category/${c.id}`)}
                className="group grid w-full grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-hover active:bg-active"
              >
                <CategoryGlyph category={c} className="size-4 text-muted group-hover:text-fg-2" />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] text-fg-2 group-hover:text-fg">{catName(c)}</span>
                  <span className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-panel-3">
                    <span className="block h-full rounded-full bg-fg/25 forced-colors:bg-[CanvasText]" style={{ width: `${(n / max) * 100}%` }} />
                  </span>
                </span>
                <span className="tabular text-[12px] text-muted">{fmtNumber(n)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <footer className="mt-4 border-t border-line p-4">
        <Button variant="secondary" size="md" className="w-full justify-start" onClick={() => void openDashboard('#/home')}>
          <LayoutDashboard /> <span className="min-w-0 truncate">{t('popup.openDashboard')}</span>
          <span className="ml-auto flex items-center gap-1">
            <Kbd>Alt</Kbd>
            <Kbd>Shift</Kbd>
            <Kbd>S</Kbd>
          </span>
        </Button>
      </footer>
    </div>
  );
}
