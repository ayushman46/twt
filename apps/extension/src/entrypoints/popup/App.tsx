import { ArrowUpRight, Inbox, Layers, Pause, RefreshCw, RotateCw, Search, Settings, Square, Star } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { catName, rich, useT } from '@/i18n';
import { HAS_PRO } from '@/lib/build';
import { fmtAgoShort, fmtNumber, fmtShortDate } from '@/lib/format';
import { send } from '@/lib/messages';
import { usePaintMark } from '@/lib/perf';
import type { SyncMode } from '@/lib/storage';
import { primaryAction, staleSince } from '@/lib/sync-status';
import { sendErrorText, syncActionLabel, syncFixText, syncStatusText } from '@/lib/sync-text';
import type { Source } from '@/lib/types';
import { requestXAccess } from '@/lib/x-access';
import { useContrast, useSettings, useThemeClass } from '@/hooks/data';
import { useNeedsConsent, useSyncSnapshot, useSyncView } from '@/hooks/sync';
import { Logo, Wordmark } from '@/components/Brand';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { postDir, postLang } from '@/components/TweetText';
import { Button, cn, Kbd } from '@/components/ui/primitives';
import { recentHash, usePopupStats, type RecentPost, type TopCategory } from './stats';

/** Without a hash, a dashboard that is already open stays on the screen it shows. */
async function openDashboard(hash = '') {
  try {
    await send('open/dashboard', { hash }).catch(() => browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html') + hash }));
    window.close();
  } catch {
    /* nothing was opened: stay */
  }
}

/** The keys that open the dashboard, as they are set in this browser. Empty while not known, and when there are none. */
function useShortcut(): string[] {
  const [keys, setKeys] = useState<string[]>([]);
  useEffect(() => {
    const read = async () => {
      const command = (await browser.commands.getAll()).find((c) => c.name === 'open-dashboard');
      setKeys(command?.shortcut?.split('+').filter(Boolean) ?? []);
    };
    read().catch(() => undefined); // not in the preview
  }, []);
  return keys;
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

/** The same places side by side, for the synced popup. */
function PlaceTile({ label, count, hash }: { label: string; count?: number; hash: string }) {
  return (
    <button
      type="button"
      title={label}
      onClick={() => void openDashboard(hash)}
      className="flex h-[34px] min-w-0 items-center gap-1.5 rounded-lg bg-tile px-2.5 text-left text-[13px] text-fg-2 transition-colors duration-150 hover:bg-tile-hover hover:text-fg"
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-[12px] text-muted tabular-nums">{count === undefined ? '' : fmtNumber(count)}</span>
    </button>
  );
}

/** A post saved lately: its first two lines, who wrote it, when it was saved. */
function Recent({ post }: { post: RecentPost }) {
  const t = useT();
  return (
    <li>
      <button type="button" onClick={() => void openDashboard(recentHash(post))} className="block w-full rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-hover active:bg-active">
        <span lang={postLang(post.lang)} dir={postDir(post.lang)} className="line-clamp-2 text-[13px] leading-5 break-words text-fg">
          {post.text || t('common.mediaPost')}
        </span>
        <span className="block truncate text-[12px] leading-[18px] text-muted">
          {post.name}
          {post.savedAt ? ` · ${fmtShortDate(post.savedAt)}` : ''}
        </span>
      </button>
    </li>
  );
}

/** The biggest categories in one row. What does not fit is left out whole: not shown, and not a Tab stop. */
function CategoryChips({ top }: { top: TopCategory[] }) {
  const t = useT();
  const row = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const items = [...(row.current?.children ?? [])] as HTMLElement[];
    for (const el of items) el.style.visibility = el.offsetTop > items[0]!.offsetTop ? 'hidden' : '';
  });
  return (
    <ul ref={row} aria-label={t('popup.topCategories')} className="mt-2 flex h-7 flex-wrap gap-1.5 overflow-hidden px-2">
      {top.map((c) => (
        <li key={c.id} className="min-w-0">
          <button
            type="button"
            onClick={() => void openDashboard(`#/library/category/${c.id}`)}
            className="flex h-7 max-w-full items-center gap-1 rounded-lg bg-tile px-2 text-[12px] text-fg-2 transition-colors duration-150 hover:bg-tile-hover hover:text-fg focus-visible:-outline-offset-2"
          >
            <span className="truncate">{catName(c)}</span>
            <span className="text-muted tabular-nums">{fmtNumber(c.count)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const QUIET = 'rounded text-[12px] text-muted underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current';

export function PopupApp() {
  const t = useT();
  const [settings] = useSettings();
  useThemeClass(settings.theme);
  useContrast(settings.moreContrast);
  const [q, setQ] = useState('');
  const [startError, setStartError] = useState('');
  const view = useSyncView();
  const { last } = useSyncSnapshot();
  const needsConsent = useNeedsConsent();
  const run = view.kind === 'syncing' || view.kind === 'paused' ? view : null;
  const paused = view.kind === 'paused';
  const isPro = HAS_PRO && settings.license?.status === 'active';
  const stats = usePopupStats(!!run);
  const keys = useShortcut();

  // The popup closes only once X is really opening; otherwise it says what went wrong.
  const start = async (source: Source, mode: SyncMode, asked = false) => {
    setStartError('');
    // What there is to agree to first is on the welcome screen.
    if (needsConsent) return openDashboard('#/welcome');
    if (!asked) await requestXAccess({ source, mode });
    try {
      const res = await send('sync/start', { source, mode });
      if (res.ok) window.close();
      else if (res.needsConsent) await openDashboard('#/welcome');
      else setStartError(t(res.noAccess ? 'sync.noAccess' : 'sync.couldNotStartDesc'));
    } catch (err) {
      setStartError(sendErrorText(err));
    }
  };
  const stop = () => {
    setStartError('');
    send('sync/stop', {}).catch(() => setStartError(t('sync.couldNotStop')));
  };
  /** `source` and `mode`: what to start instead when the tab is gone. */
  const showTab = async (source?: Source, mode?: SyncMode) => {
    // Before anything else is waited for: Firefox forgets the click then.
    if (source && mode && !needsConsent) await requestXAccess({ source, mode });
    const res = await send('sync/focus', {}).catch(() => null);
    if (res?.ok) window.close();
    else if (source && mode) await start(source, mode, true);
    else setStartError(t('sync.tabGone'));
  };

  usePaintMark('popup:painted', stats !== null);
  const total = stats?.total ?? 0;
  const samples = stats?.samples ?? 0;
  const next = primaryAction(view);
  const fix = syncFixText(view);
  const again = next.action === 'retry' || next.action === 'resume' || next.action === 'resumeImport';
  const top = stats?.top ?? [];
  // Everything is up to date: the popup is about what was saved, and Sync steps back. Any other state keeps the status first.
  // While the status is still being read, own posts from the last count say which of the two it will be, so nothing jumps.
  const synced = view.loaded ? view.kind === 'synced' : samples < total;
  // Synced, but the bookmarks themselves were never read to the end (only likes were): importing them is still the one thing to do.
  // Or synced so long ago that posts bookmarked elsewhere are missing.
  const stale = view.kind === 'synced' && next.action === 'sync' && staleSince(last.bookmark, Date.now()) !== null;
  const inked = next.action !== 'sync' || stale;
  /** The sync read the whole list on X, and there was nothing in it. */
  const emptyOnX = view.kind === 'synced' && stats && !total ? view.none : undefined;
  /** No likes says nothing about the bookmarks: until those were read too, importing them is what there is to do. */
  const onlyLikesRead = emptyOnX === 'like' && view.firstImport;
  const none = onlyLikesRead ? undefined : emptyOnX;
  /**
   * Nothing of the reader's own is here, and the bookmarks were never read: say what Sync does, and leave out
   * a search and counts of nothing. Also before the very first count (0 = 0), so a new install never sees the other face.
   */
  const first = !run && !none && samples === total && (view.kind !== 'synced' || !!onlyLikesRead);
  const firstBody = fix || t(needsConsent === false ? 'popup.firstBody' : 'popup.firstConsent');
  /** A library from before twtdash asked: it says why nothing new comes in. */
  const unsaved = !!needsConsent && samples < total;
  const recall = stats?.recall;
  // Chrome shows 600px: each thing that takes a row of its own leaves less room for posts.
  const rows = [recall, inked, startError || unsaved].filter(Boolean).length;
  const recent = (stats?.recent ?? []).slice(0, rows > 2 ? 1 : rows ? 2 : 3);
  const syncButton = (
    <Button variant="primary" autoFocus={first} className="w-full" onClick={() => void (next.action === 'logIn' ? showTab(next.source, next.mode) : start(next.source, next.mode))}>
      {next.action === 'logIn' ? null : again ? <RotateCw /> : <RefreshCw />} {syncActionLabel(first && !view.loaded ? 'firstSync' : next.action, view)}
    </Button>
  );
  const otherSyncs = (
    <>
      {/* The main button goes on with the likes. A full resync is in the dashboard's menu, which says that removed posts come back. */}
      {view.loaded && next.source === 'like' ? (
        <button type="button" className={QUIET} onClick={() => void start('bookmark', 'quick')}>
          {t('sync.syncBookmarks')}
        </button>
      ) : null}
      {next.source === 'like' && next.mode === 'full' ? null : (
        <button type="button" className={QUIET} onClick={() => void start('like', 'full')}>
          {t('sync.importLikes')}
        </button>
      )}
    </>
  );
  // These counts are invented posts, not the reader's bookmarks.
  const samplesNote = samples ? (
    <p data-samples className="px-2 pb-1.5 text-[12px] leading-5 text-fg-2">
      {samples === total ? t('demo.title') : t('demo.mixedTitle')}
    </p>
  ) : null;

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
        {none || first ? null : (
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
        )}

        <section className={synced ? 'mt-2' : 'mt-3'}>
          {run ? (
            <>
              <div data-sync-status={view.kind}>
                <p className="flex items-baseline gap-3 text-[13px] leading-5 text-muted">
                  <span>{rich(t('popup.found', { count: fmtNumber(run.found) }), { b: (x) => <b className="mr-0.5 text-[24px] leading-8 font-semibold tracking-[-0.02em] text-fg tabular-nums">{x}</b> })}</span>
                  {run.added === run.found ? null : <span>{rich(t('popup.new', { count: fmtNumber(run.added) }), { b: (x) => <b className="font-medium text-fg tabular-nums">{x}</b> })}</span>}
                </p>
                {/* Only what is going on is announced: the numbers change with every page X loads. */}
                <p role="status" className="flex items-center gap-1.5 text-[13px] leading-5 text-fg-2">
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
                <Button variant="ghost" onClick={stop}>
                  <Square className="!size-3 fill-current" /> {t('popup.stop')}
                </Button>
              </div>
            </>
          ) : none ? (
            <>
              <p role="status" data-sync-notice="none" className="pb-3 text-[15px] leading-[22px] font-semibold text-fg">
                {t(none === 'like' ? 'welcome.noneLikesTitle' : 'welcome.noneTitle')}
              </p>
              {none === 'like' ? (
                <Button variant="primary" className="w-full" onClick={() => window.open('https://x.com/home', '_blank', 'noopener')}>
                  {t('sync.openX')}
                </Button>
              ) : (
                <Button variant="primary" className="w-full" onClick={() => void start('like', 'full')}>
                  {t('sync.importLikes')}
                </Button>
              )}
              <div className="mt-2 flex min-h-5">
                <button type="button" className={QUIET} onClick={() => void start('bookmark', 'full')}>
                  {t('welcome.checkAgain')}
                </button>
              </div>
            </>
          ) : first ? (
            <>
              <h2 data-sync-status={view.loaded ? view.kind : undefined} className={cn('text-[15px] leading-[22px] font-semibold text-pretty', view.kind === 'failed' && !view.login ? 'text-bad' : 'text-fg')}>
                {!view.loaded || view.kind === 'never' || onlyLikesRead ? t('popup.firstTitle') : syncStatusText(view)}
              </h2>
              <p role={fix ? 'status' : undefined} data-sync-notice={view.loaded ? view.kind : undefined} className="mt-1 mb-3 text-[13px] leading-5 text-pretty text-fg-2">
                {/* Close the first sentence the way the second one does: “।” in Hindi, a full stop elsewhere. */}
                {onlyLikesRead ? `${t('sync.noneLikes')}${firstBody.includes('।') ? '।' : '.'} ` : ''}
                {firstBody}
              </p>
              {syncButton}
              <p className="mt-2 text-[12px] leading-5 text-pretty text-muted">{t('welcome.noPassword')}</p>
              {/* Before the agreement both would lead to the same screen, whose button brings in the bookmarks. */}
              {needsConsent ? null : <div className="mt-1 flex min-h-5 flex-wrap gap-x-4 gap-y-1">{otherSyncs}</div>}
            </>
          ) : synced ? (
            <>
              {inked ? syncButton : null}
              <div className="flex h-8 items-center gap-3">
                <p data-sync-status={view.loaded ? view.kind : undefined} className="min-w-0 flex-1 truncate text-[12px] leading-5 text-muted">
                  {onlyLikesRead ? t('sync.noneLikes') : stale && last.bookmark ? t('sync.synced', { when: fmtAgoShort(last.bookmark) }) : view.loaded ? syncStatusText(view) : ''}
                </p>
                {inked ? null : (
                  <Button variant="outline" size="sm" onClick={() => void start(next.source, next.mode)}>
                    <RefreshCw /> {syncActionLabel(next.action, view)}
                  </Button>
                )}
              </div>
              <div className="mt-0.5 flex min-h-5 flex-wrap gap-x-4 gap-y-1">{otherSyncs}</div>
            </>
          ) : (
            <>
              {syncButton}
              <div className="mt-2 min-h-5 text-[12px] leading-5 text-muted">
                {view.loaded ? (
                  <p data-sync-status={view.kind} className={view.kind !== 'failed' ? undefined : view.login ? 'font-medium text-fg' : 'text-bad'}>
                    {syncStatusText(view)}
                  </p>
                ) : null}
                {fix ? (
                  <p role="status" data-sync-notice={view.kind} className="text-fg-2">
                    {fix}
                  </p>
                ) : null}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{otherSyncs}</div>
            </>
          )}
          {unsaved ? (
            <p data-consent-notice className="mt-2 text-[12px] leading-5 text-fg-2">
              {t('consent.popup')}
            </p>
          ) : null}
          {startError ? (
            <p className="mt-2 text-[12px] leading-5 text-bad" role="alert">
              {startError}
            </p>
          ) : null}
        </section>
      </main>

      <nav aria-label={t('sidebar.library')} className={synced ? 'mt-2.5 px-2' : 'mt-3 px-2'}>
        {samplesNote}
        {none || first ? null : synced ? (
          <>
            {/* Equal but for the words: the longest of the three names takes a little from the others instead of being cut. */}
            <div className="grid grid-cols-[repeat(3,auto)] gap-1.5 px-2">
              <PlaceTile label={t('sidebar.library')} count={stats?.library} hash="#/library/all" />
              <PlaceTile label={t('nav.unread')} count={stats?.unread} hash="#/library/unread" />
              <PlaceTile label={t('nav.starred')} count={stats?.starred} hash="#/library/starred" />
            </div>
            {recall ? (
              <button
                type="button"
                data-recall
                onClick={() => void openDashboard('#/recall')}
                className="mt-1.5 flex h-9 w-full items-center gap-3 rounded-lg px-2 text-left text-[13px] text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active"
              >
                <span className="min-w-0 flex-1 truncate">{recall.left === 0 ? t('recall.todayDone') : t('recall.widgetTitle')}</span>
                {recall.left ? <span className="shrink-0 text-[12px] text-muted tabular-nums">{t('recall.widgetCards', { count: recall.left })}</span> : null}
              </button>
            ) : null}
            {recent.length ? (
              <>
                <h2 id="popup-recent" className="px-2 pt-2.5 pb-0.5 text-[12px] leading-5 font-medium text-muted">
                  {t('popup.recent')}
                </h2>
                <ul aria-labelledby="popup-recent" data-recent>
                  {recent.map((p) => (
                    <Recent key={p.id} post={p} />
                  ))}
                </ul>
              </>
            ) : null}
            {top.length ? <CategoryChips top={top} /> : null}
          </>
        ) : (
          <>
            <Place icon={<Layers />} label={t('sidebar.library')} count={stats?.library} hash="#/library/all" />
            <Place icon={<Inbox />} label={t('nav.unread')} count={stats?.unread} hash="#/library/unread" />
            <Place icon={<Star />} label={t('nav.starred')} count={stats?.starred} hash="#/library/starred" />
            {top.length ? (
              <>
                <h2 className="px-2 pt-2 pb-1 text-[12px] leading-5 font-medium text-muted">{t('popup.topCategories')}</h2>
                {top.map((c) => (
                  <Place key={c.id} icon={<CategoryGlyph category={c} className="text-[16px]" />} label={catName(c)} count={c.count} hash={`#/library/category/${c.id}`} />
                ))}
              </>
            ) : null}
          </>
        )}
        <button
          type="button"
          onClick={() => void openDashboard()}
          className="mt-2 flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] font-medium text-fg transition-colors duration-150 hover:bg-hover active:bg-active"
        >
          <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">{t('popup.openDashboard')}</span>
          <span className="flex shrink-0 items-center gap-1">
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </span>
        </button>
      </nav>
    </div>
  );
}
