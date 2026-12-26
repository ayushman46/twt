import { Dialog as D } from 'radix-ui';
import { Menu as MenuIcon } from 'lucide-react';
import { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { browser } from 'wxt/browser';
import { t, useT, type MessageKey } from '@/i18n';
import { AiError, aiReady, hasAiAccess, pendingAiCount, requestAiAccess } from '@/lib/ai-config';
import { ensureCategories } from '@/lib/db';
import { undoLast } from '@/lib/library-ops';
import { recoverDrafts } from '@/lib/drafts';
import { useOverlayHistory } from '@/lib/menu-history';
import { postEntry } from '@/lib/post-history';
import { takePlace, watchPlaces } from '@/lib/tab-places';
import { holdPageForBarFields } from '@/lib/scroll-room';
import { readLibraryEntry, writeLibraryAddress } from '@/lib/url-state';
import { FLASH_KEY } from '@/lib/wipe';
import { canCheckForUpdates, checkForUpdate } from '@/lib/update-check';
import { licenseNeedsCheck, validateLicense } from '@/lib/license';
import { beginAiRun, licenseAnswer, watchAutoAi } from '@/lib/shell-jobs';
import { getSettings, unseenItem, type ViewMode } from '@/lib/storage';
import { useSettings, useThemeClass } from '@/hooks/data';
import { LibraryProvider, useLibrary } from '@/hooks/library';
import { navigate, searchLibrary, useRoute, type Route } from '@/hooks/route';
import { inOverlay, isTypingTarget, useUi } from '@/store/ui';
import { Wordmark } from '@/components/Brand';
import { AiScopeDialog, useAiScope } from '@/components/AiScopeDialog';
import { CommandPalette } from '@/components/CommandPalette';
import { DemoBanner } from '@/components/DemoBanner';
import { DetailPanel } from '@/components/DetailPanel';
import { CollectionDialog, RemovePostsDialog, RenameTagDialog, ShortcutsDialog } from '@/components/Dialogs';
import { LibraryFailed, ScreenErrorBoundary } from '@/components/ScreenErrorBoundary';
import { Sidebar } from '@/components/Sidebar';
import { TabBar, usePhone } from '@/components/TabBar';
import { TooltipProvider } from '@/components/ui/overlays';
import { useToastRoom } from '@/components/use-toast-room';
import { BAR_SPAN, Page, PageChromeContext, cn } from '@/components/ui/primitives';
import { ReadingPaneSlot } from '@/components/ui/reading-pane';
import { HomeView } from '@/views/HomeView';
import { LibraryView, scopeTitle } from '@/views/LibraryView';
import { WelcomeView } from '@/views/WelcomeView';

import { loadAsk, loadInsights, loadRecall, loadShelf, loadWrapped, warmLaterScreens } from '@/lazy-screens';
import { SettingsView } from '@/views/SettingsView';

const NO_POSTS: never[] = [];

// Heavy, rarely-first screens load on demand (charts library, settings forms).
const InsightsView = lazy(() => loadInsights().then((m) => ({ default: m.InsightsView })));
const RecallView = lazy(() => loadRecall().then((m) => ({ default: m.RecallView })));
const ShelfView = lazy(() => loadShelf().then((m) => ({ default: m.ShelfView })));
const AskView = lazy(() => loadAsk().then((m) => ({ default: m.AskView })));
const WrappedView = lazy(() => loadWrapped().then((m) => ({ default: m.WrappedView })));

/** A lazy screen on its way: the page bar's height is already taken, so nothing moves when it arrives. */
function ScreenFallback() {
  const register = useContext(PageChromeContext)?.register;
  useLayoutEffect(() => register?.(), [register]);
  return (
    <Page>
      <div className={cn(BAR_SPAN, 'flex h-page-bar items-center')}>
        <div className="skeleton h-4 w-28 rounded" />
      </div>
      <div className="skeleton mt-4 h-[320px] rounded-xl" />
    </Page>
  );
}

/*
 * Toasts float, so they are ink. `!` because sonner styles its parts with longer selectors. The transparent
 * borders are what forced colours draw as an edge.
 */
const TOAST =
  'on-ink !pointer-events-auto !rounded-xl !border-transparent !bg-ink !font-sans !text-ink-fg !shadow-pop focus-visible:!outline-2 focus-visible:!-outline-offset-4 focus-visible:!outline-ink-fg focus-visible:!outline-solid [&_.sonner-loading-bar]:!bg-ink-fg';
const TOAST_BUTTON =
  '!h-7 !rounded-lg !border !border-solid !border-transparent !bg-ink-fg/16 !px-2.5 !text-[13px] !font-medium !text-ink-fg !shadow-none ![transition-property:background-color] !duration-150 hover:!bg-ink-fg/24 focus-visible:!outline-2 focus-visible:!outline-offset-1 focus-visible:!outline-ink-fg focus-visible:!outline-solid';

const VIEW_KEYS: Record<string, ViewMode> = { '1': 'grid', '2': 'list', '3': 'table', '4': 'gallery' };

/** g-chords: every screen is two keys away. */
const GO_TO: Record<string, string> = {
  h: '#/home',
  a: '#/library/all',
  u: '#/library/unread',
  s: '#/library/starred',
  e: '#/library/archived',
  i: '#/insights',
  c: '#/settings/categories',
  r: '#/recall',
  l: '#/shelf',
  q: '#/ask',
  w: '#/wrapped',
  ',': '#/settings/general',
};

const PAGE_TITLES: Record<Exclude<Route['page'], 'library'>, MessageKey> = {
  home: 'nav.home',
  insights: 'nav.insights',
  recall: 'nav.recall',
  shelf: 'nav.shelf',
  ask: 'nav.ask',
  wrapped: 'nav.wrapped',
  settings: 'nav.settings',
  welcome: 'app.welcomeTitle',
};

/** Put keyboard focus on the page heading (or the main region when a screen has none yet). */
function focusHeading(): boolean {
  const h1 = document.querySelector<HTMLElement>('main h1');
  const target = h1 ?? document.getElementById('main');
  if (!target) return false;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  // Focus is moved for screen readers and so Tab continues from here; a title is not a control, so it gets no ring.
  target.style.outline = 'none';
  target.focus({ preventScroll: true });
  return !!h1;
}

function Shell() {
  useT();
  const route = useRoute();
  const [settings, update, loaded] = useSettings();
  const lib = useLibrary();
  const [drawer, setDrawer] = useState(false);
  const phone = usePhone();
  // The phone's bulk bar takes the tab bar's place while posts are selected (they only are in the library).
  const selecting = useUi((s) => s.selection.size > 0) && route.page === 'library';
  const menuButton = useRef<HTMLButtonElement>(null);
  /** The drawer closed because a link in it was followed: focus goes to the new page, not back to the menu button. */
  const drawerNavigated = useRef(false);
  const liveMessage = useUi((s) => s.liveMessage);
  const singleKeys = settings.singleKeyShortcuts;
  const setAi = useUi((s) => s.setAi);
  const aiRunning = useUi((s) => s.ai.running);
  useThemeClass(settings.theme);

  // The library's search and sort follow the address (#/library/all?q=…&sort=likes): a link sets them, and
  // Back or Forward to a library entry brings back the search it had. `again` re-applies a link opened twice
  // ("See 12 new bookmarks" while the library is already showing): typed filters must not survive that.
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (again) applyLibraryAddress(true);
  }, [again]);

  // A message left for after a reload ("Library deleted" once the settings were reset too).
  useEffect(() => {
    if (!loaded) return;
    try {
      const key = sessionStorage.getItem(FLASH_KEY);
      if (!key) return;
      sessionStorage.removeItem(FLASH_KEY);
      if (key === 'settings.libraryDeleted') toast(t(key));
    } catch {
      /* storage blocked */
    }
  }, [loaded]);

  // Daily "is there a newer version?" check (Settings → About shows the result).
  useEffect(() => {
    if (loaded && settings.updateCheck && canCheckForUpdates()) void checkForUpdate();
  }, [loaded, settings.updateCheck]);

  useEffect(() => {
    void ensureCategories();
    void recoverDrafts();
    const clearBadge = () => void unseenItem.setValue(0);
    clearBadge();
    window.addEventListener('focus', clearBadge);
    // Let the background focus this tab instead of opening a new one.
    const onMsg = (msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void) => {
      const m = msg as { type?: string; hash?: string };
      if (m?.type !== 'dashboard/focus') return false;
      void browser.tabs.getCurrent().then((tab) => {
        if (m.hash) {
          navigate(m.hash);
          setAgain((n) => n + 1);
        }
        sendResponse({ tabId: tab?.id, windowId: tab?.windowId });
      });
      return true;
    };
    browser.runtime.onMessage.addListener(onMsg);
    return () => {
      window.removeEventListener('focus', clearBadge);
      browser.runtime.onMessage.removeListener(onMsg);
    };
  }, []);

  // Keep the Pro license fresh.
  useEffect(() => {
    const asked = settings.license;
    if (!loaded || !asked || !licenseNeedsCheck(asked)) return;
    void validateLicense(asked)
      .then((answer) => update((s) => licenseAnswer(s.license, asked, answer)))
      .catch(() => undefined);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const runAi = useCallback(
    async (ids?: string[], force?: boolean, auto?: boolean) => {
      if (useUi.getState().ai.running) return;
      const signal = beginAiRun();
      setAi({ running: true, done: 0, total: 0, failed: 0, error: undefined });
      try {
        // Asked for here, while still inside the click. If it is refused, the run itself says so.
        if (!auto) await requestAiAccess(settings.ai.provider);
        const { runAiCategorization } = await import('@/lib/ai');
        const p = await runAiCategorization({ ids, force, auto, signal, onProgress: (pr) => setAi({ done: pr.done, total: pr.total, failed: pr.failed }) });
        if (p.stopped) {
          // Turning AI off says so itself; pressing Stop gets its answer here.
          if (signal.aborted) toast(t('app.aiStopped', { count: p.done }), { description: (await getSettings()).ai.autoRun ? t('app.aiStoppedBody') : undefined });
        } else if (p.total) toast.success(t('app.aiOrganized', { count: p.done }), { description: p.failed ? t('app.aiPartial', { count: p.failed }) : undefined });
        setAi({ running: false });
      } catch (err) {
        const message = err instanceof Error ? err.message : t('app.aiFailed');
        setAi({ running: false, error: message });
        toast.error(message, err instanceof AiError && (err.code === 'auth' || err.code === 'license' || err.code === 'config') ? { action: { label: t('nav.settings'), onClick: () => navigate('#/settings/ai') } } : undefined);
      }
    },
    [setAi, settings.ai.provider],
  );

  // Permission taken back in the browser's own settings: AI is off, and what is on its way stops.
  useEffect(() => {
    const removed = browser.permissions?.onRemoved;
    const onRemoved = async () => {
      const s = await getSettings();
      if (!aiReady(s) || (await hasAiAccess(s.ai.provider))) return;
      await update((now) => ({ ai: { ...now.ai, provider: 'off' } }));
      toast(t('settings.aiTurnedOff'));
    };
    try {
      removed?.addListener(onRemoved);
    } catch {
      return; // the preview has no permissions
    }
    return () => removed?.removeListener(onRemoved);
  }, [update]);

  // Sort posts with AI on its own: only those the person agreed to (see AiScopeDialog).
  const aiScope = useAiScope(settings, loaded);
  useEffect(() => {
    if (!loaded || !settings.ai.autoRun || !aiReady(settings) || aiRunning || lib.loading) return;
    return watchAutoAi({ pending: () => pendingAiCount(), run: () => void runAi(undefined, undefined, true) });
  }, [loaded, settings.ai.provider, settings.ai.autoRun, settings.ai.apiKey, settings.ai.model, settings.license?.key, settings.license?.status, lib.counts.total, aiRunning, aiScope.choice]); // eslint-disable-line react-hooks/exhaustive-deps

  // Global shortcuts
  useEffect(() => {
    let g = false;
    let gTimer: number | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const ui = useUi.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (mod && !e.altKey && key === 'k') {
        e.preventDefault();
        ui.setPaletteOpen(!ui.paletteOpen);
        return;
      }
      if (isTypingTarget(e.target) || ui.paletteOpen || inOverlay(e.target)) return;
      // Undo works with the modifier even when single-key shortcuts are off.
      if (mod && !e.altKey && !e.shiftKey && key === 'z') {
        e.preventDefault();
        void undoLast();
        return;
      }
      if (mod || e.altKey || !singleKeys) return;
      if (e.key === '?') {
        ui.setShortcutsOpen(true);
        return;
      }
      if (g) {
        g = false;
        const dest = GO_TO[key];
        if (dest) {
          e.preventDefault();
          e.stopImmediatePropagation();
          navigate(dest);
        }
        return;
      }
      if (key === 'g' && !e.shiftKey) {
        g = true;
        window.clearTimeout(gTimer);
        gTimer = window.setTimeout(() => (g = false), 900);
        return;
      }
      // On Recall, z takes back the last answer (RecallView): it must not also undo something in the library. Ctrl+Z is the same stack everywhere.
      if (key === 'z' && !e.shiftKey && route.page !== 'recall') {
        void undoLast();
        return;
      }
      const view = VIEW_KEYS[e.key];
      if (view && route.page === 'library') ui.setView(view);
    };
    // Capture phase: a g-chord's second key (g s, g e, g r …) must not also run the library's s / e / r.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.clearTimeout(gTimer);
    };
  }, [route.page, singleKeys]);

  const routeKey = `${route.page}|${route.scope.kind}|${route.scope.value ?? ''}`;
  useEffect(() => setDrawer(false), [routeKey]);

  const openMenu = () => {
    drawerNavigated.current = false;
    setDrawer(true);
  };

  // Back closes the open menu, and only it.
  useOverlayHistory(drawer, () => setDrawer(false));

  // The drawer only exists below the lg breakpoint; widening the window closes it.
  useEffect(() => {
    if (!drawer) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => mq.matches && setDrawer(false);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [drawer]);

  // Each screen names the browser tab ("Unread · twtdash"), in the UI language.
  const pageTitle = route.page === 'library' ? scopeTitle(route, lib, t) : t(PAGE_TITLES[route.page]);
  useEffect(() => {
    document.title = `${pageTitle} · twtdash`;
  }, [pageTitle]);

  // Changing screen moves focus to the new page's heading, so keyboard and screen-reader users land on the content.
  const firstRoute = useRef(true);
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    let raf = 0;
    let tries = 0;
    const run = () => {
      // An open dialog keeps focus, and so does a field the navigation focused on purpose (the search box).
      const active = document.activeElement;
      const typing = !!active && active !== document.body && !!active.closest('main') && isTypingTarget(active);
      if (typing) return;
      const busy = !!document.querySelector('[role="dialog"]');
      // Lazy screens mount their heading a little later: retry for about a second.
      if ((busy || !focusHeading()) && tries++ < 60) raf = requestAnimationFrame(run);
    };
    raf = requestAnimationFrame(() => (raf = requestAnimationFrame(run)));
    return () => cancelAnimationFrame(raf);
  }, [routeKey]);

  // Each screen starts at its top, or where its tab left it (lib/tab-places). Back and Forward keep their own place.
  useEffect(watchPlaces, []);
  const firstPage = useRef(true);
  useLayoutEffect(() => {
    if (!firstPage.current) return takePlace();
    firstPage.current = false;
  }, [route.page]);

  useToastRoom(route.page === 'recall' || route.page === 'ask');

  // A post opened on one screen does not follow you to another; Back to a screen (or a reload) shows the post it had open.
  useEffect(() => useUi.getState().openDetail(postEntry()?.id ?? null), [route.page]);

  // Once the library has fully loaded and things are quiet, warm later screens.
  useEffect(() => {
    if (!lib.loading && !lib.partial) warmLaterScreens();
  }, [lib.loading, lib.partial]);

  const fullBleedWelcome = route.page === 'welcome' && !lib.counts.total;

  // Screens with a PageHeader draw the page bar themselves; the shell only fills in for the few without one.
  const [bars, setBars] = useState(0);
  const register = useCallback(() => {
    setBars((n) => n + 1);
    return () => setBars((n) => n - 1);
  }, []);
  const chrome = useMemo(() => ({ register, below: <DemoBanner />, menu: true }), [register]);

  // Once the page has scrolled, the bars get their hairline (globals.css). A marker at the very top tells: no scroll listener.
  const pageTop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pageTop.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => document.documentElement.toggleAttribute('data-scrolled', !entries.at(-1)!.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(holdPageForBarFields, []);

  // The page bar spans the sheet whatever column its page has: it needs the sheet's width (see BAR_SPAN).
  const sheet = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const measure = () => el.style.setProperty('--sheet-w', `${el.getBoundingClientRect().width}px`);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const page =
    route.page === 'library' ? (
      <LibraryView route={route} settings={settings} aiAvailable={aiReady(settings)} onAi={(ids) => void runAi(ids, !!ids)} />
    ) : route.page === 'insights' ? (
      <InsightsView />
    ) : route.page === 'recall' ? (
      <RecallView />
    ) : route.page === 'shelf' ? (
      <ShelfView route={route} />
    ) : route.page === 'ask' ? (
      <AskView route={route} settings={settings} />
    ) : route.page === 'wrapped' ? (
      <WrappedView />
    ) : route.page === 'settings' ? (
      <SettingsView route={route} settings={settings} update={update} onAi={(ids, force) => void runAi(ids, force)} />
    ) : route.page === 'welcome' ? (
      <WelcomeView settings={settings} />
    ) : (
      <HomeView settings={settings} />
    );

  return (
    <TooltipProvider>
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          focusHeading();
          document.getElementById('main')?.scrollIntoView({ block: 'start' });
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[90] focus:rounded-lg focus:border focus:border-line-strong focus:bg-panel focus:px-3.5 focus:py-2 focus:text-[13px] focus:font-medium focus:text-fg focus:shadow-pop"
      >
        {t('app.skipToContent')}
      </a>
      <div className={cn('on-ground flex min-h-screen bg-ground text-fg', !fullBleedWelcome && 'max-md:bg-bg')}>
        {!fullBleedWelcome ? (
          // Above the sheet frame, whose ground-coloured mask would otherwise cover its right edge.
          <div className="sticky top-0 z-[36] hidden h-screen lg:block">
            <Sidebar route={route} />
          </div>
        ) : null}

        {/* Small windows and 200% zoom: the sidebar is a modal drawer; on a phone it is a sheet from the bottom (focus moves in, Esc closes, focus returns). */}
        <D.Root
          open={drawer}
          onOpenChange={(o) => {
            if (o) drawerNavigated.current = false;
            setDrawer(o);
          }}
        >
          <D.Portal>
            <D.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in lg:hidden" />
            <D.Content
              id="app-drawer"
              aria-describedby={undefined}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                if (!drawerNavigated.current) menuButton.current?.focus();
              }}
              className={cn(
                'fixed z-50 flex shadow-pop outline-none lg:hidden',
                phone
                  ? 'inset-x-0 bottom-0 max-h-[86dvh] flex-col overflow-y-auto overscroll-contain rounded-t-2xl bg-panel pb-[env(safe-area-inset-bottom)] data-[state=closed]:animate-sheet-out data-[state=open]:animate-sheet-in'
                  : 'inset-y-0 left-0 h-dvh w-fit max-w-[calc(100vw-40px)] data-[state=closed]:animate-drawer-out data-[state=open]:animate-drawer-in',
              )}
            >
              <D.Title className="sr-only">{t('app.menu')}</D.Title>
              <Sidebar
                route={route}
                variant={phone ? 'sheet' : 'drawer'}
                onNavigate={() => {
                  drawerNavigated.current = true;
                  setDrawer(false);
                }}
              />
            </D.Content>
          </D.Portal>
        </D.Root>

        {/*
          The sheet: <main> and, when a post is docked, the reading pane beside it. The window does the
          scrolling (virtual lists, scroll restore and the browser's own keys rely on it); the frame stays
          put and masks what scrolls past the rounded edge. Full-bleed below 768px (--sheet-gap is 0).
        */}
        <div className={cn('relative min-w-0 flex-1', !fullBleedWelcome && 'pb-(--tab-bar-h) md:py-2 md:pr-2 max-lg:md:pl-2')}>
          <div ref={pageTop} aria-hidden className="pointer-events-none absolute top-0 h-px w-px" />
          {!fullBleedWelcome ? <div aria-hidden className="sheet-frame sticky top-page z-[35] mb-[calc(2*var(--sheet-gap)-100dvh)] h-page max-md:hidden" /> : null}
          <div className={cn('flex', fullBleedWelcome ? 'min-h-screen' : 'min-h-page bg-bg md:rounded-xl')}>
            <main ref={sheet} id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
              {!fullBleedWelcome && !(phone && bars) ? (
                // From 768 to 1023px the menu button sits in the page bar's left end (PageHeader and the library's bar leave room for it). A screen without a page bar gets a plain one.
                <div className={cn('sticky top-page z-30 lg:hidden', bars ? 'h-0' : 'flex h-page-bar shrink-0 items-center gap-2 bg-bg px-5 md:pl-[68px]')}>
                  {phone ? null : (
                    <button
                      ref={menuButton}
                      type="button"
                      onClick={openMenu}
                      className="absolute top-2 left-4 grid size-9 place-items-center rounded-lg text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active"
                      aria-label={t('nav.openMenu')}
                      aria-haspopup="dialog"
                      aria-expanded={drawer}
                      aria-controls={drawer ? 'app-drawer' : undefined}
                    >
                      <MenuIcon className="size-[18px]" />
                    </button>
                  )}
                  {bars ? null : <Wordmark className="text-[15px]" />}
                </div>
              ) : null}
              {bars ? null : (
                <Page className="pb-0">
                  <DemoBanner />
                </Page>
              )}
              <div key={route.page} className="flex-1">
                <ScreenErrorBoundary resetKey={route.page + route.scope.kind + (route.scope.value ?? '')}>
                  <PageChromeContext value={fullBleedWelcome ? null : chrome}>
                    <Suspense fallback={<ScreenFallback />}>
                      {/* Settings still opens: that is where a backup is restored from. */}
                      {lib.failed && route.page !== 'settings' ? <LibraryFailed /> : page}
                    </Suspense>
                  </PageChromeContext>
                  {/* The command palette opens posts from every page. Pages with posts bring their own panel, to step through them; these two have none. */}
                  {(route.page === 'wrapped' || route.page === 'welcome') && !fullBleedWelcome && !lib.failed ? <DetailPanel items={NO_POSTS} onSearch={searchLibrary} /> : null}
                </ScreenErrorBoundary>
              </div>
            </main>
            {/* Where an open post docks from 1280px up: see components/ui/reading-pane.tsx. Beside <main>, because a complementary landmark may not sit inside it. */}
            <ReadingPaneSlot />
          </div>
        </div>
        {phone && !fullBleedWelcome && !selecting ? <TabBar route={route} menuOpen={drawer} menuRef={menuButton} onMenu={openMenu} /> : null}
      </div>
      {/* The one polite status region: search results, selection counts, "Tag added", "Note saved" … */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </div>
      <AiScopeDialog scope={aiScope} provider={settings.ai.provider} />
      <CommandPalette />
      <CollectionDialog />
      <RenameTagDialog />
      <RemovePostsDialog />
      <ShortcutsDialog />
      <Toaster
        position="bottom-right"
        theme={settings.theme === 'system' ? 'system' : settings.theme}
        containerAriaLabel={t('app.notifications')}
        // Above the phone's tab bar, and above the bulk bar while posts are selected (BulkBar sets the height); above dialogs, below open menus.
        offset={{ bottom: 'var(--toast-bottom)' }}
        mobileOffset={{ bottom: 'var(--toast-bottom)' }}
        style={{ zIndex: 65 }}
        // Toasts stay clickable while a modal (the post panel, a dialog) is open.
        toastOptions={{ className: TOAST, descriptionClassName: '!text-[color:color-mix(in_srgb,var(--ink-fg)_75%,transparent)]', classNames: { actionButton: TOAST_BUTTON, cancelButton: TOAST_BUTTON, error: '[&_[data-icon]]:text-bad' } }}
      />
    </TooltipProvider>
  );
}

/** Make the library's search and sort match the address (see lib/url-state). */
function applyLibraryAddress(preferLink = false) {
  const entry = readLibraryEntry({ preferLink });
  if (!entry) return;
  const ui = useUi.getState();
  if (entry.q !== ui.query) ui.setQuery(entry.q);
  if (entry.sort !== undefined && entry.sort !== ui.sort) ui.setSort(entry.sort);
}

/*
 * On every navigation, before React hears of it (module scope, capture phase: this listener is first).
 * The library re-renders for the new route as soon as the route changes, and it reads the search from
 * the store and writes it back to the address, so the store has to match the new entry by then.
 */
if (typeof window !== 'undefined') {
  window.addEventListener(
    'hashchange',
    () => {
      applyLibraryAddress();
      // Give the new entry its state right away (and a sort order in use its place in the address).
      const ui = useUi.getState();
      writeLibraryAddress({ q: ui.query, sort: ui.sort });
    },
    true,
  );
}

export function App() {
  // Before the first render: the library must not paint (or rewrite the address) with an empty search first.
  useState(() => applyLibraryAddress());
  return (
    <LibraryProvider>
      <Shell />
    </LibraryProvider>
  );
}
