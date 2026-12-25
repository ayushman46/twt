import {
  Archive,
  BookOpen,
  Brain,
  ChartColumn,
  ChevronRight,
  Ellipsis,
  FileText,
  Film,
  Gift,
  Heart,
  House,
  Images,
  Inbox,
  Languages,
  Layers,
  Library,
  Link2,
  ListTree,
  LoaderCircle,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Star,
  Sun,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { catName, setLocale, useLocale, useT } from '@/i18n';
import { fmtCompact } from '@/lib/format';
import type { Scope } from '@/lib/query';
import { stopAiRun } from '@/lib/shell-jobs';
import { viewerItem } from '@/lib/storage';
import { loggedOutOfX, primaryAction, type SyncView } from '@/lib/sync-status';
import { syncActionLabel } from '@/lib/sync-text';
import type { Facet } from '@/lib/types';
import { useSettings, useStorageItem, useSyncState } from '@/hooks/data';
import { useSyncView } from '@/hooks/sync';
import { loadAsk, loadInsights, loadRecall, loadShelf, loadWrapped } from '@/lazy-screens';
import { useLibrary } from '@/hooks/library';
import { navigate, sameScope, scopeHash, type Route } from '@/hooks/route';
import { useUi } from '@/store/ui';
import { Avatar, Logo, Wordmark } from './Brand';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { LastSynced, SyncButton, SyncStatusMenu, focusSyncTab, startSync } from './SyncControl';
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Tip } from './ui/overlays';
import { cn } from './ui/primitives';

/*
 * Geometry: every leading icon (logo, search, nav) and section title starts at
 * x = 18px: 10px nav gutter + 8px item padding. Rows are 30px, text 13px, icons 16px.
 */
const ROW = 'flex h-[30px] w-full items-center gap-2.5 rounded-lg px-2 text-[13px] transition-colors duration-150 ease-out';
const ICON_BTN = 'grid size-7 shrink-0 place-items-center rounded-lg text-muted transition-colors duration-150 ease-out hover:bg-hover hover:text-fg active:bg-active [&_svg]:size-4';

function NavItem({
  icon,
  label,
  name,
  count,
  active,
  rail,
  onClick,
  onIntent,
}: {
  icon: ReactNode;
  label: ReactNode;
  /** Plain-text name, used as the tooltip and accessible name in the icon rail. */
  name?: string;
  count?: number;
  active?: boolean;
  rail?: boolean;
  onClick: () => void;
  onIntent?: () => void;
}) {
  const button = (
    <button
      type="button"
      data-nav-item
      onClick={onClick}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      aria-current={active ? 'page' : undefined}
      aria-label={rail ? name : undefined}
      className={cn(
        'group',
        rail ? 'grid size-9 shrink-0 place-items-center rounded-lg transition-colors duration-150 ease-out' : ROW,
        active ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
      )}
    >
      <span className={cn('grid size-4 shrink-0 place-items-center text-[16px] leading-none [&_svg]:size-4', active ? 'text-fg' : 'text-muted group-hover:text-fg-2')}>{icon}</span>
      {rail ? null : (
        <>
          <span className="min-w-0 flex-1 truncate text-left">{label}</span>
          {count ? <span className={cn('tabular text-[12px] font-normal', active ? 'text-fg-2' : 'text-muted')}>{fmtCompact(count)}</span> : null}
        </>
      )}
    </button>
  );
  return rail ? (
    <Tip label={count ? `${name} · ${fmtCompact(count)}` : name} side="right">
      {button}
    </Tip>
  ) : (
    button
  );
}

/**
 * Arrow-key navigation inside one sidebar group: the group is a single Tab stop
 * (the current page, else the last focused item, else the first), and
 * ↑/↓ (plus ←/→ for wrapping chips), Home and End move between its items.
 */
function RovingGroup({ label, wrap, className, children }: { label?: string; wrap?: boolean; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...(ref.current?.querySelectorAll<HTMLElement>('[data-nav-item]') ?? [])].filter((el) => !(el as HTMLButtonElement).disabled);
  const setStop = (stop: HTMLElement | undefined) => {
    for (const el of items()) el.tabIndex = el === stop ? 0 : -1;
  };
  // After every render: keep exactly one item in the Tab order.
  useLayoutEffect(() => {
    const list = items();
    if (!list.length) return;
    const keep = list.find((el) => el === document.activeElement) ?? list.find((el) => el.tabIndex === 0 && el.dataset.rovingStop === '1') ?? list.find((el) => el.getAttribute('aria-current') === 'page') ?? list[0];
    setStop(keep);
  });
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!target.hasAttribute('data-nav-item')) return;
    for (const el of items()) delete el.dataset.rovingStop;
    target.dataset.rovingStop = '1';
    setStop(target);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const fwd = e.key === 'ArrowDown' || (wrap && e.key === 'ArrowRight');
    const back = e.key === 'ArrowUp' || (wrap && e.key === 'ArrowLeft');
    let next: number;
    if (fwd) next = (i + 1) % list.length;
    else if (back) next = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    else return;
    e.preventDefault();
    list[next]!.focus();
  };
  return (
    <div ref={ref} role={label ? 'group' : undefined} aria-label={label} onFocus={onFocus} onKeyDown={onKeyDown} className={className}>
      {children}
    </div>
  );
}

const COLLAPSE_KEY = 'twtdash:sidebar-collapsed';
const RAIL_KEY = 'twtdash:sidebar-rail';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

/*
 * Icon rail. Until the user chooses, the sidebar is a rail on narrow desktops
 * (below 1280px the 240px sidebar costs the content too much) and full above.
 * A choice made with the collapse/expand button (or Settings) is remembered.
 */
const RAIL_EVENT = 'twtdash:sidebar-rail';
const NARROW = '(max-width: 1279.98px)';

function subscribeRail(cb: () => void) {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener('change', cb);
  window.addEventListener(RAIL_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    mq.removeEventListener('change', cb);
    window.removeEventListener(RAIL_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

function railSnapshot(): boolean {
  const pref = readJson<boolean | null>(RAIL_KEY, null);
  return typeof pref === 'boolean' ? pref : window.matchMedia(NARROW).matches;
}

/** Remember the user's choice: true = icon rail, false = full sidebar, null = automatic (rail below 1280px). */
export function setSidebarRail(rail: boolean | null) {
  if (rail === null) {
    try {
      localStorage.removeItem(RAIL_KEY);
    } catch {
      /* storage unavailable */
    }
  } else writeJson(RAIL_KEY, rail);
  window.dispatchEvent(new Event(RAIL_EVENT));
}

/** Whether the desktop sidebar is currently the icon rail. Settings can show a toggle with this and setSidebarRail. */
export function useSidebarRail(): boolean {
  return useSyncExternalStore(subscribeRail, railSnapshot, () => false);
}

interface NavEntry {
  key: string;
  icon: ReactNode;
  name: string;
  count?: number;
  active: boolean;
  hash: string;
  /** Preload the screen's chunk on hover or focus. */
  intent?: () => Promise<unknown>;
}

/** A titled, foldable group. The user's choice is remembered; until then `folded` says how it starts. */
function Section({ id, title, action, wrap, folded = false, children }: { id: string; title: string; action?: ReactNode; wrap?: boolean; folded?: boolean; children: ReactNode }) {
  const [choice, setChoice] = useState<boolean | undefined>(() => readJson<Record<string, boolean>>(COLLAPSE_KEY, {})[id]);
  // Fade the items in only when the user expands the section, not on every page load.
  const [toggled, setToggled] = useState(false);
  const collapsed = choice ?? folded;
  const toggle = () => {
    setToggled(true);
    setChoice(!collapsed);
    writeJson(COLLAPSE_KEY, { ...readJson<Record<string, boolean>>(COLLAPSE_KEY, {}), [id]: !collapsed });
  };
  return (
    <div className="pt-4">
      <div className="group/sec flex h-7 items-center justify-between pr-0.5 pl-2">
        <button type="button" onClick={toggle} className="flex min-w-0 items-center gap-1 rounded text-[12px] font-medium text-muted transition-colors duration-150 hover:text-fg" aria-expanded={!collapsed}>
          <span className="truncate">{title}</span>
          {/* Quiet while open; a folded section keeps its chevron so it reads as something to open. */}
          <ChevronRight
            aria-hidden
            className={cn('size-3.5 shrink-0 transition-[transform,opacity] duration-150', collapsed ? '' : 'rotate-90 opacity-0 group-focus-within/sec:opacity-100 group-hover/sec:opacity-100 pointer-coarse:opacity-100')}
          />
        </button>
        {action}
      </div>
      {!collapsed ? (
        <RovingGroup label={title} wrap={wrap} className={cn('space-y-px', toggled && 'animate-fade-in')}>
          {children}
        </RovingGroup>
      ) : null}
    </div>
  );
}

const FACET_ICONS: Partial<Record<Facet, ReactNode>> = {
  image: <Images />,
  video: <Film />,
  link: <Link2 />,
  thread: <ListTree />,
  long: <BookOpen />,
  article: <FileText />,
};

/** Whether a scrolling list goes on below its edge: it fades out there instead of cutting a row in half. */
function useMoreBelow(): [(el: HTMLElement | null) => void, boolean] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 1);
    check();
    el.addEventListener('scroll', check, { passive: true });
    // The window, the footer or a folded section changes what fits.
    const sizes = new ResizeObserver(check);
    const watch = () => {
      sizes.disconnect();
      for (const x of [el, ...el.children]) sizes.observe(x);
    };
    watch();
    const kids = new MutationObserver(watch);
    kids.observe(el, { childList: true });
    return () => {
      el.removeEventListener('scroll', check);
      sizes.disconnect();
      kids.disconnect();
    };
  }, [el]);
  return [setEl, more];
}

/** Section header action. Always visible (touch has no hover), quieter until hovered or focused. */
function SectionAction({ label, onClick, icon }: { label: string; onClick: () => void; icon: ReactNode }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        onClick={onClick}
        className="grid size-6 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-fg [&_svg]:size-3.5"
        aria-label={label}
      >
        {icon}
      </button>
    </Tip>
  );
}

/** A sync that is running, waiting, stopped or failed says so in full; "synced" and "not synced yet" fit the footer row. */
const syncNeedsRow = (view: SyncView) => view.kind !== 'synced' && view.kind !== 'never';

/** Sync as one icon for the rail: the same action and wording as the split button in SyncControl ("Resume import", "Try again"…). */
function RailSync() {
  const t = useT();
  const view = useSyncView();
  const { action, source, mode } = primaryAction(view);
  const busy = action === 'focus';
  const label = busy ? `${syncActionLabel(action, view)} · ${t('sync.goToXTab')}` : syncActionLabel(action, view);
  return (
    <Tip label={label} side="right">
      <button
        type="button"
        aria-label={label}
        data-sync={view.kind}
        onClick={() => void (busy ? focusSyncTab() : startSync(source, mode))}
        className={cn(
          ICON_BTN,
          'size-9',
          // A run that stopped or failed is worth a filled button; a routine sync is one more quiet icon.
          syncNeedsRow(view) && !busy && 'btn-brand hover:bg-ink-hover hover:text-ink-fg',
        )}
      >
        {view.kind === 'paused' ? <Pause className="size-4" /> : busy ? <RefreshCw className="size-4 animate-spin" /> : action === 'sync' || action === 'firstSync' ? <RefreshCw className="size-4" /> : <RotateCw className="size-4" />}
      </button>
    </Tip>
  );
}

/** 文A: English ↔ हिन्दी in one click; the other languages live in Settings. */
function LanguageMenu({ rail, onMore }: { rail?: boolean; onMore: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [, update] = useSettings();
  const choose = (code: string) => {
    if (code !== 'en' && code !== 'hi') return;
    void setLocale(code);
    void update({ language: code });
  };
  return (
    <Menu>
      <Tip label={t('settings.language')} side={rail ? 'right' : 'top'}>
        <MenuTrigger asChild>
          <button type="button" className={cn(ICON_BTN, rail && 'size-9')} aria-label={t('settings.language')}>
            <Languages />
          </button>
        </MenuTrigger>
      </Tip>
      <MenuContent side={rail ? 'right' : 'top'} align="end" className="w-52">
        <MenuRadioGroup value={locale === 'en' || locale === 'hi' ? locale : ''} onValueChange={choose}>
          <MenuRadioItem value="en" lang="en">
            English
          </MenuRadioItem>
          <MenuRadioItem value="hi" lang="hi">
            हिन्दी
          </MenuRadioItem>
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem onSelect={onMore}>{t('sidebar.moreLanguages')}</MenuItem>
      </MenuContent>
    </Menu>
  );
}

function ThemeToggle({ rail }: { rail?: boolean }) {
  const t = useT();
  const [, update] = useSettings();
  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  return (
    <Tip label={dark ? t('sidebar.lightMode') : t('sidebar.darkMode')} side={rail ? 'right' : 'top'}>
      <button type="button" onClick={() => void update({ theme: document.documentElement.classList.contains('dark') ? 'light' : 'dark' })} className={cn(ICON_BTN, rail && 'size-9')} aria-label={t('sidebar.toggleTheme')}>
        {dark ? <Sun /> : <Moon />}
      </button>
    </Tip>
  );
}

/** AI sorting in the rail: how far it is, as a ring, around the one thing to do about it. */
function RailAiRun({ done, total }: { done: number; total: number }) {
  const t = useT();
  const stop = t('settings.stopSorting');
  return (
    <Tip label={`${total ? t('settings.organizing', { done, total }) : t('sidebar.aiOrganizing')} · ${stop}`} side="right">
      <button type="button" data-ai-run onClick={stopAiRun} aria-label={stop} className={cn(ICON_BTN, 'relative size-9')}>
        <svg aria-hidden viewBox="0 0 24 24" fill="none" strokeWidth="2" className="size-6! -rotate-90">
          <circle cx="12" cy="12" r="10" className="stroke-line-strong" />
          <circle cx="12" cy="12" r="10" pathLength="100" strokeDasharray={`${total ? (done / total) * 100 : 0} 100`} className="stroke-ink transition-[stroke-dasharray] duration-150" />
        </svg>
        <Square aria-hidden className="absolute size-2! fill-current" />
      </button>
    </Tip>
  );
}

/** The rail's More group: the same screens as the sidebar's, behind one icon. */
function RailMore({ items, onGo }: { items: NavEntry[]; onGo: (hash: string) => void }) {
  const t = useT();
  const current = items.some((it) => it.active);
  return (
    <Menu>
      <Tip label={t('common.more')} side="right">
        <MenuTrigger asChild>
          <button type="button" data-nav-item aria-label={t('common.more')} aria-current={current ? 'page' : undefined} className={cn(ICON_BTN, 'size-9', current && 'bg-active text-fg')}>
            <Ellipsis />
          </button>
        </MenuTrigger>
      </Tip>
      <MenuContent side="right" align="start" className="w-48">
        {items.map((it) => (
          <MenuItem key={it.key} onSelect={() => onGo(it.hash)} onFocus={it.intent ? () => void it.intent!() : undefined}>
            {it.icon}
            {it.name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

export function Sidebar({ route, onNavigate }: { route: Route; onNavigate?: () => void }) {
  const t = useT();
  const lib = useLibrary();
  const [settings] = useSettings();
  const viewer = useStorageItem(viewerItem, null);
  const setPaletteOpen = useUi((s) => s.setPaletteOpen);
  const openCollectionDialog = useUi((s) => s.openCollectionDialog);
  const aiState = useUi((s) => s.ai);
  const [showEmpty, setShowEmpty] = useState(false);
  const [showAllAuthors, setShowAllAuthors] = useState(false);
  const railPref = useSidebarRail();
  // The phone drawer (onNavigate) is always the full sidebar.
  const drawer = !!onNavigate;
  const rail = railPref && !drawer;
  const setRail = setSidebarRail;
  const isPro = settings.license?.status === 'active';
  const [navRef, moreBelow] = useMoreBelow();
  const syncState = useSyncState();
  const syncView = useSyncView();
  // An empty library's page already carries the one primary "Sync bookmarks": the sidebar shows Sync (and the Pro row) once there is
  // something to keep in sync, or a run that is going on, was interrupted or failed.
  const hasData = lib.counts.total > 0;
  const showSync = lib.loading || hasData || (syncView.loaded && syncView.kind !== 'never');
  const loggedOut = loggedOutOfX(syncState, viewer);
  // While the library streams in, counts would be wrong — show them once complete.
  const n = (v?: number) => (lib.partial ? undefined : v);
  const mod = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';

  const go = (hash: string) => {
    navigate(hash);
    onNavigate?.();
  };
  const isScope = (s: Scope) => route.page === 'library' && sameScope(route.scope, s);

  const cats = lib.categories.filter((c) => c.enabled);
  const withCount = cats.filter((c) => (lib.counts.categories.get(c.id) ?? 0) > 0);
  const empty = cats.filter((c) => !(lib.counts.categories.get(c.id) ?? 0));
  const shownCats = showEmpty || !withCount.length ? cats : withCount;
  const authors = lib.authors.slice(0, showAllAuthors ? 20 : 6);

  // Once something is archived, Archive is in plain sight: "Archived" must not look like "gone".
  const archive: NavEntry = { key: 'archive', icon: <Archive />, name: t('nav.archive'), count: n(lib.counts.archived), active: isScope({ kind: 'archived' }), hash: '#/library/archived' };
  const primary: NavEntry[] = [
    { key: 'home', icon: <House />, name: t('nav.home'), active: route.page === 'home', hash: '#/home' },
    { key: 'all', icon: <Layers />, name: t('sidebar.library'), count: n(lib.counts.all), active: isScope({ kind: 'all' }), hash: '#/library/all' },
    { key: 'unread', icon: <Inbox />, name: t('nav.unread'), count: n(lib.counts.unread), active: isScope({ kind: 'unread' }), hash: '#/library/unread' },
    { key: 'starred', icon: <Star />, name: t('nav.starred'), count: n(lib.counts.starred), active: isScope({ kind: 'starred' }), hash: '#/library/starred' },
    ...(lib.counts.likes ? [{ key: 'likes', icon: <Heart />, name: t('nav.likes'), count: n(lib.counts.likes), active: isScope({ kind: 'likes' }), hash: '#/library/likes' }] : []),
    ...(lib.counts.archived ? [archive] : []),
  ];
  const discover: NavEntry[] = [
    { key: 'recall', icon: <Brain />, name: t('nav.recall'), active: route.page === 'recall', hash: '#/recall', intent: loadRecall },
    { key: 'shelf', icon: <Library />, name: t('nav.shelf'), active: route.page === 'shelf', hash: '#/shelf', intent: loadShelf },
    { key: 'ask', icon: <MessagesSquare />, name: t('sidebar.ask'), active: route.page === 'ask', hash: '#/ask', intent: loadAsk },
  ];
  const more: NavEntry[] = [
    ...(lib.counts.archived ? [] : [archive]),
    { key: 'insights', icon: <ChartColumn />, name: t('nav.insights'), active: route.page === 'insights', hash: '#/insights', intent: loadInsights },
    { key: 'wrapped', icon: <Gift />, name: t('nav.wrapped'), active: route.page === 'wrapped', hash: '#/wrapped', intent: loadWrapped },
  ];
  const navItems = (items: NavEntry[]) =>
    items.map((it) => (
      <NavItem
        key={it.key}
        rail={rail}
        icon={it.icon}
        label={it.name}
        name={it.name}
        count={it.count}
        active={it.active}
        onClick={() => go(it.hash)}
        onIntent={it.intent ? () => void it.intent!() : undefined}
      />
    ));

  const settingsActive = route.page === 'settings';
  const settingsTip = [t('nav.settings'), viewer ? `@${viewer.handle}` : '', loggedOut ? t('sidebar.loggedOut') : ''].filter(Boolean).join(' · ');

  if (rail) {
    return (
      <aside className="flex h-full w-14 shrink-0 flex-col items-center bg-sidebar">
        <div className="flex h-[60px] shrink-0 items-center justify-center pt-2">
          <Logo className="size-6" />
        </div>
        <nav className="scroll-area flex w-full flex-1 flex-col items-center pb-4">
          <Tip label={t('sidebar.searchOrJump')} side="right" shortcut={`${mod} K`}>
            <button type="button" onClick={() => setPaletteOpen(true)} className={cn(ICON_BTN, 'size-9')} aria-label={t('sidebar.searchOrJump')}>
              <Search />
            </button>
          </Tip>
          <RovingGroup className="mt-0.5 flex flex-col items-center gap-0.5">{navItems(primary)}</RovingGroup>
          <RovingGroup label={t('sidebar.discover')} className="mt-4 flex flex-col items-center gap-0.5">
            {navItems(discover)}
            <RailMore items={more} onGo={go} />
          </RovingGroup>
        </nav>
        <div className="flex w-full flex-col items-center gap-0.5 pt-2 pb-3">
          {aiState.running ? <RailAiRun done={aiState.done} total={aiState.total} /> : null}
          {showSync ? <RailSync /> : null}
          <Tip label={settingsTip} side="right">
            <button
              type="button"
              onClick={() => go('#/settings/general')}
              aria-label={t('nav.settings')}
              aria-current={settingsActive ? 'page' : undefined}
              className={cn(ICON_BTN, 'size-9', settingsActive && 'bg-active text-fg')}
            >
              <Settings />
            </button>
          </Tip>
          <LanguageMenu rail onMore={() => go('#/settings/general')} />
          <ThemeToggle rail />
          <Tip label={t('sidebar.expand')} side="right">
            <button type="button" onClick={() => setRail(false)} className={cn(ICON_BTN, 'size-9')} aria-label={t('sidebar.expand')}>
              <PanelLeftOpen />
            </button>
          </Tip>
        </div>
      </aside>
    );
  }

  return (
    <aside className={cn('flex h-full shrink-0 flex-col bg-sidebar', drawer ? 'w-[272px] max-w-[85vw]' : 'w-60')}>
      <div className="flex h-[60px] shrink-0 items-center gap-2 pt-2 pr-2.5 pl-[18px]">
        <Logo className="size-5" />
        <Wordmark className="text-[15px]" />
        {isPro ? <span className="text-[12px] text-muted">Pro</span> : null}
        {!drawer ? (
          <Tip label={t('sidebar.collapse')}>
            <button type="button" onClick={() => setRail(true)} className={cn(ICON_BTN, 'ml-auto')} aria-label={t('sidebar.collapse')}>
              <PanelLeftClose />
            </button>
          </Tip>
        ) : null}
      </div>

      {/* Outside the scrolling list: always in reach, and focus wrapping round the phone drawer lands on something visible. */}
      <div className="shrink-0 px-2.5">
        <button type="button" onClick={() => setPaletteOpen(true)} className={cn(ROW, 'group text-fg-2 hover:bg-hover hover:text-fg active:bg-active')}>
          <Search aria-hidden className="size-4 shrink-0 text-muted group-hover:text-fg-2" />
          <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.search')}</span>
          <span aria-hidden className="kbd-hint text-[11px] text-muted">
            {mod === '⌘' ? '⌘K' : 'Ctrl K'}
          </span>
        </button>
      </div>
      <nav ref={navRef} data-more-below={moreBelow || undefined} className={cn('scroll-area flex-1 px-2.5 pt-px pb-6', moreBelow && 'fade-below')}>
        <RovingGroup className="space-y-px">{navItems(primary)}</RovingGroup>
        {lib.partial ? (
          <div className="flex h-7 items-center gap-2.5 px-2 text-[12px] text-muted">
            <LoaderCircle className="size-4 animate-spin" /> {t('sidebar.loading')}
          </div>
        ) : null}
        <RovingGroup label={t('sidebar.discover')} className="space-y-px pt-4">
          {navItems(discover)}
        </RovingGroup>
        {/* Before the long lists, or it is out of sight under them. Opened by default in the phone drawer (there is no rail or Ctrl K there), and while one of its screens is on. */}
        <Section id="more" key={drawer || more.some((it) => it.active) ? 'open' : 'more'} title={t('common.more')} folded={!drawer && !more.some((it) => it.active)}>
          {navItems(more)}
        </Section>

        <Section id="collections" title={t('common.collections')} action={<SectionAction label={t('sidebar.newCollection')} onClick={() => openCollectionDialog()} icon={<Plus />} />}>
          {lib.collections.map((c) => (
            <NavItem
              key={c.id}
              icon={<CollectionGlyph collection={c} />}
              label={c.name}
              count={n(lib.counts.collections.get(c.id))}
              active={isScope({ kind: 'collection', value: c.id })}
              onClick={() => go(scopeHash({ kind: 'collection', value: c.id }))}
            />
          ))}
          <button type="button" data-nav-item onClick={() => openCollectionDialog()} className={cn(ROW, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}>
            <Plus className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.newCollection')}</span>
          </button>
        </Section>

        <Section id="categories" title={t('sidebar.categories')} action={<SectionAction label={t('sidebar.manageCategories')} onClick={() => go('#/settings/categories')} icon={<SlidersHorizontal />} />}>
          {shownCats.map((c) => (
            <NavItem
              key={c.id}
              icon={<CategoryGlyph category={c} />}
              label={catName(c)}
              count={n(lib.counts.categories.get(c.id))}
              active={isScope({ kind: 'category', value: c.id })}
              onClick={() => go(scopeHash({ kind: 'category', value: c.id }))}
            />
          ))}
          {empty.length && withCount.length ? (
            <button type="button" data-nav-item onClick={() => setShowEmpty((x) => !x)} className="flex h-7 w-full items-center gap-3 rounded-lg px-[9px] text-[12px] text-muted transition-colors duration-150 hover:bg-hover hover:text-fg">
              <ChevronRight className={cn('size-3.5 transition-transform', showEmpty && 'rotate-90')} />
              {showEmpty ? t('sidebar.hideEmpty') : t('sidebar.nEmpty', { count: empty.length })}
            </button>
          ) : null}
        </Section>

        {(Object.keys(FACET_ICONS) as Facet[]).some((f) => lib.counts.facets.get(f)) ? (
          <Section id="smart" title={t('sidebar.smartViews')} folded>
            {(Object.keys(FACET_ICONS) as Facet[]).map((f) =>
              lib.counts.facets.get(f) ? (
                <NavItem
                  key={f}
                  icon={FACET_ICONS[f]}
                  label={t(`facet.${f}`)}
                  count={n(lib.counts.facets.get(f))}
                  active={isScope({ kind: 'facet', value: f })}
                  onClick={() => go(scopeHash({ kind: 'facet', value: f }))}
                />
              ) : null,
            )}
          </Section>
        ) : null}

        {authors.length ? (
          <Section id="authors" title={t('sidebar.topAuthors')} folded>
            {authors.map((a) => (
              <NavItem
                key={a.handle}
                icon={<Avatar src={a.avatar} name={a.name} handle={a.handle} size={16} />}
                label={<span title={`@${a.handle}`}>{a.name || a.handle}</span>}
                count={n(a.count)}
                active={isScope({ kind: 'author', value: a.handle })}
                onClick={() => go(scopeHash({ kind: 'author', value: a.handle }))}
              />
            ))}
            {lib.authors.length > 6 ? (
              <button type="button" data-nav-item onClick={() => setShowAllAuthors((x) => !x)} className="flex h-7 w-full items-center gap-3 rounded-lg px-[9px] text-[12px] text-muted transition-colors duration-150 hover:bg-hover hover:text-fg">
                <ChevronRight className={cn('size-3.5 transition-transform', showAllAuthors && 'rotate-90')} />
                {showAllAuthors ? t('sidebar.showFewer') : t('sidebar.showMore')}
              </button>
            ) : null}
          </Section>
        ) : null}

        {lib.tags.length ? (
          <Section id="tags" title={t('common.tags')} wrap folded>
            <div className="flex flex-wrap gap-0.5 px-0.5">
              {lib.tags.slice(0, 16).map(([tag, count]) => {
                const on = isScope({ kind: 'tag', value: tag });
                return (
                  <button
                    key={tag}
                    type="button"
                    data-nav-item
                    aria-current={on ? 'page' : undefined}
                    onClick={() => go(scopeHash({ kind: 'tag', value: tag }))}
                    className={cn(
                      'h-6 max-w-full truncate rounded-md px-1.5 text-[12px] transition-colors duration-150',
                      on ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
                    )}
                    title={t('common.posts', { count })}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
          </Section>
        ) : null}
      </nav>

      <div className="mx-2.5 shrink-0 space-y-px border-t border-line pt-1.5 pb-2.5">
        {aiState.running ? (
          <div className="px-2 pt-1 pb-2">
            <div className="flex items-center gap-2 text-[12px] text-fg-2">
              <span className="min-w-0 flex-1 truncate">{t('sidebar.aiOrganizing')}</span>
              <span className="tabular text-muted">
                {aiState.done}/{aiState.total}
              </span>
              <button type="button" onClick={stopAiRun} aria-label={t('settings.stopSorting')} className="-my-1 -mr-1 rounded-md px-1.5 py-1 font-medium text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active">
                {t('ask.stop')}
              </button>
            </div>
            <div className="mt-1.5 h-0.5 overflow-hidden rounded-full bg-active">
              <div className="h-full rounded-full bg-ink transition-[width] duration-150" style={{ width: `${aiState.total ? (aiState.done / aiState.total) * 100 : 0}%` }} />
            </div>
          </div>
        ) : !isPro && hasData ? (
          <button type="button" onClick={() => go('#/settings/plan')} className={cn(ROW, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}>
            <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.upgradePro')}</span>
          </button>
        ) : null}

        {/* A run that is going on, stopped or failed says so in full, with the one thing to do about it. */}
        {showSync && syncNeedsRow(syncView) ? (
          <div className="space-y-2 px-2 pt-1 pb-2">
            <LastSynced className="block leading-[18px]" />
            <SyncButton className="w-full" />
          </div>
        ) : null}

        <div className="flex items-center gap-0.5">
          {showSync && !syncNeedsRow(syncView) ? <SyncStatusMenu className="min-w-0 flex-1" /> : <span className="flex-1" />}
          <Tip label={settingsTip}>
            <button
              type="button"
              onClick={() => go('#/settings/general')}
              aria-label={t('nav.settings')}
              aria-current={settingsActive ? 'page' : undefined}
              className={cn(ICON_BTN, settingsActive && 'bg-active text-fg')}
            >
              <Settings />
            </button>
          </Tip>
          <LanguageMenu onMore={() => go('#/settings/general')} />
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}
