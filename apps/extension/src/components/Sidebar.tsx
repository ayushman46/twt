import {
  Archive,
  BookOpen,
  Brain,
  ChartColumn,
  ChevronRight,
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
  Star,
  Sun,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { catName, setLocale, useLocale, useT } from '@/i18n';
import { fmtCompact } from '@/lib/format';
import type { Scope } from '@/lib/query';
import { viewerItem } from '@/lib/storage';
import { loggedOutOfX, primaryAction } from '@/lib/sync-status';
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
import { LastSynced, SyncButton, focusSyncTab, startSync } from './SyncControl';
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Tip } from './ui/overlays';
import { Kbd, cn } from './ui/primitives';

/*
 * Geometry: every leading icon (logo, search, nav, section chevrons) starts at
 * x = 22px — 12px nav gutter + 1px transparent border + 9px item padding.
 */
const ROW = 'flex h-8 w-full items-center gap-2.5 rounded-lg border border-transparent px-[9px] text-[13px] transition-colors duration-150';
const ICON_BTN = 'grid size-8 shrink-0 place-items-center rounded-lg border border-transparent text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active [&_svg]:size-4';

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
        rail ? 'grid size-9 shrink-0 place-items-center rounded-lg border border-transparent transition-colors duration-150' : ROW,
        active ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
      )}
    >
      <span className={cn('grid size-4 shrink-0 place-items-center text-[16px] leading-none [&_svg]:size-4', active ? 'text-accent' : 'text-muted group-hover:text-fg-2')}>{icon}</span>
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
 * (below 1280px the 232px sidebar costs the content too much) and full above.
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

function Section({ id, title, action, wrap, children }: { id: string; title: string; action?: ReactNode; wrap?: boolean; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => !!readJson<Record<string, boolean>>(COLLAPSE_KEY, {})[id]);
  // Fade the items in only when the user expands the section, not on every page load.
  const [toggled, setToggled] = useState(false);
  const toggle = () => {
    setToggled(true);
    setCollapsed((c) => {
      const next = !c;
      writeJson(COLLAPSE_KEY, { ...readJson<Record<string, boolean>>(COLLAPSE_KEY, {}), [id]: next });
      return next;
    });
  };
  return (
    <div className="pt-5">
      <div className="flex h-6 items-center justify-between pr-1 pl-2.5">
        <button type="button" onClick={toggle} className="flex items-center gap-1 rounded text-[12px] font-medium text-muted transition-colors hover:text-fg" aria-expanded={!collapsed}>
          <ChevronRight className={cn('size-3.5 transition-transform duration-200', !collapsed && 'rotate-90')} />
          {title}
        </button>
        {action}
      </div>
      {!collapsed ? (
        <RovingGroup label={title} wrap={wrap} className={cn('space-y-0.5 pt-1', toggled && 'animate-fade-in')}>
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

/** Section header action. Always visible (touch has no hover), quieter until hovered or focused. */
function SectionAction({ label, onClick, icon }: { label: string; onClick: () => void; icon: ReactNode }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        onClick={onClick}
        className="grid size-6 place-items-center rounded-md border border-transparent text-muted opacity-70 transition-[opacity,background-color,color] hover:bg-hover hover:text-fg hover:opacity-100 focus-visible:opacity-100 [&_svg]:size-3.5"
        aria-label={label}
      >
        {icon}
      </button>
    </Tip>
  );
}

/** Sync as one icon for the rail: the same action and wording as the full split button in SyncControl ("Resume import", "Try again"…). */
function RailSync({ hasData }: { hasData: boolean }) {
  const t = useT();
  const view = useSyncView();
  const { action, source, mode } = primaryAction(view, hasData);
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
          'grid size-9 place-items-center rounded-lg border border-transparent transition-colors duration-150',
          // A routine sync of an up-to-date library is a bordered button; anything that needs doing is filled (as in SyncButton).
          busy ? 'bg-accent-soft text-accent hover:bg-accent/15' : view.kind === 'synced' && action === 'sync' ? 'border-line bg-panel text-fg-2 hover:border-line-strong hover:bg-panel-2 hover:text-fg active:bg-panel-3' : 'btn-brand',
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

  const primary: NavEntry[] = [
    { key: 'home', icon: <House />, name: t('nav.home'), active: route.page === 'home', hash: '#/home' },
    { key: 'all', icon: <Layers />, name: t('nav.all'), count: n(lib.counts.all), active: isScope({ kind: 'all' }), hash: '#/library/all' },
    { key: 'unread', icon: <Inbox />, name: t('nav.unread'), count: n(lib.counts.unread), active: isScope({ kind: 'unread' }), hash: '#/library/unread' },
    { key: 'starred', icon: <Star />, name: t('nav.starred'), count: n(lib.counts.starred), active: isScope({ kind: 'starred' }), hash: '#/library/starred' },
    ...(lib.counts.likes ? [{ key: 'likes', icon: <Heart />, name: t('nav.likes'), count: n(lib.counts.likes), active: isScope({ kind: 'likes' }), hash: '#/library/likes' }] : []),
    { key: 'archive', icon: <Archive />, name: t('nav.archive'), count: n(lib.counts.archived), active: isScope({ kind: 'archived' }), hash: '#/library/archived' },
    { key: 'insights', icon: <ChartColumn />, name: t('nav.insights'), active: route.page === 'insights', hash: '#/insights', intent: loadInsights },
  ];
  const discover: NavEntry[] = [
    { key: 'recall', icon: <Brain />, name: t('nav.recall'), active: route.page === 'recall', hash: '#/recall', intent: loadRecall },
    { key: 'shelf', icon: <Library />, name: t('nav.shelf'), active: route.page === 'shelf', hash: '#/shelf', intent: loadShelf },
    { key: 'ask', icon: <MessagesSquare />, name: t('nav.ask'), active: route.page === 'ask', hash: '#/ask', intent: loadAsk },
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
  const settingsLabel = viewer ? `@${viewer.handle}` : t('nav.settings');
  const settingsIcon = viewer ? (
    <Avatar name={viewer.handle} handle={viewer.handle} size={20} />
  ) : (
    <span className="grid size-5 shrink-0 place-items-center text-muted">
      <Settings className="size-4" />
    </span>
  );

  if (rail) {
    return (
      <aside className="flex h-full w-14 shrink-0 flex-col items-center border-r border-line bg-sidebar">
        <div className="flex h-14 shrink-0 items-center justify-center">
          <Logo className="size-7" />
        </div>
        <Tip label={t('sidebar.searchOrJump')} side="right" shortcut={`${mod} K`}>
          <button type="button" onClick={() => setPaletteOpen(true)} className={cn(ICON_BTN, 'size-9 border-line bg-panel hover:border-line-strong')} aria-label={t('sidebar.searchOrJump')}>
            <Search />
          </button>
        </Tip>
        <nav className="scroll-area flex w-full flex-1 flex-col items-center pt-2 pb-4">
          <RovingGroup className="flex flex-col items-center gap-0.5">{navItems(primary)}</RovingGroup>
          <div aria-hidden className="my-3 h-px w-6 bg-line" />
          <RovingGroup label={t('sidebar.discover')} className="flex flex-col items-center gap-0.5">
            {navItems(discover)}
          </RovingGroup>
        </nav>
        <div className="flex w-full flex-col items-center gap-1 border-t border-line py-3">
          {showSync ? <RailSync hasData={hasData} /> : null}
          <Tip label={loggedOut ? `${settingsLabel} · ${t('sidebar.loggedOut')}` : settingsLabel} side="right">
            <button
              type="button"
              onClick={() => go('#/settings/general')}
              aria-label={settingsLabel}
              aria-current={settingsActive ? 'page' : undefined}
              className={cn(ICON_BTN, 'size-9', settingsActive && 'bg-active text-fg')}
            >
              {settingsIcon}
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
    <aside className={cn('flex h-full shrink-0 flex-col border-r border-line bg-sidebar', drawer ? 'w-[272px] max-w-[85vw]' : 'w-[232px] xl:w-[272px]')}>
      <div className="flex h-14 shrink-0 items-center gap-2.5 pr-3 pl-[22px]">
        <Logo className="size-7" />
        <Wordmark className="text-[16px]" />
        {isPro ? <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent ring-1 ring-line">Pro</span> : null}
        {!drawer ? (
          <Tip label={t('sidebar.collapse')}>
            <button type="button" onClick={() => setRail(true)} className={cn(ICON_BTN, 'ml-auto')} aria-label={t('sidebar.collapse')}>
              <PanelLeftClose />
            </button>
          </Tip>
        ) : null}
      </div>

      <div className="px-3 pb-1">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="flex h-9 w-full items-center gap-2 rounded-lg border border-line bg-panel pr-2 pl-[9px] text-[13px] text-muted transition-colors hover:border-line-strong hover:text-fg"
        >
          <Search className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.searchOrJump')}</span>
          <Kbd>{mod}</Kbd>
          <Kbd>K</Kbd>
        </button>
      </div>

      <nav className="scroll-area flex-1 px-3 pb-4">
        {lib.partial ? (
          <div className="flex items-center gap-2 px-2.5 pt-2 text-[12px] text-muted">
            <LoaderCircle className="size-3.5 animate-spin" /> {t('sidebar.loading')}
          </div>
        ) : null}
        <RovingGroup className="space-y-0.5 pt-2">{navItems(primary)}</RovingGroup>

        <Section id="discover" title={t('sidebar.discover')}>
          {navItems(discover)}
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
            <button type="button" data-nav-item onClick={() => setShowEmpty((x) => !x)} className="flex h-7 w-full items-center gap-2 rounded-lg border border-transparent px-[9px] text-[12px] text-muted transition-colors hover:bg-hover hover:text-fg">
              <ChevronRight className={cn('size-3.5 transition-transform', showEmpty && 'rotate-90')} />
              {showEmpty ? t('sidebar.hideEmpty') : t('sidebar.nEmpty', { count: empty.length })}
            </button>
          ) : null}
        </Section>

        {(Object.keys(FACET_ICONS) as Facet[]).some((f) => lib.counts.facets.get(f)) ? (
          <Section id="smart" title={t('sidebar.smartViews')}>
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
          <Section id="authors" title={t('sidebar.topAuthors')}>
            {authors.map((a) => (
              <NavItem
                key={a.handle}
                icon={<Avatar src={a.avatar} name={a.name} handle={a.handle} size={18} />}
                label={<span title={`@${a.handle}`}>{a.name || a.handle}</span>}
                count={n(a.count)}
                active={isScope({ kind: 'author', value: a.handle })}
                onClick={() => go(scopeHash({ kind: 'author', value: a.handle }))}
              />
            ))}
            {lib.authors.length > 6 ? (
              <button type="button" data-nav-item onClick={() => setShowAllAuthors((x) => !x)} className="flex h-7 w-full items-center gap-2 rounded-lg border border-transparent px-[9px] text-[12px] text-muted transition-colors hover:bg-hover hover:text-fg">
                <ChevronRight className={cn('size-3.5 transition-transform', showAllAuthors && 'rotate-90')} />
                {showAllAuthors ? t('sidebar.showFewer') : t('sidebar.showMore')}
              </button>
            ) : null}
          </Section>
        ) : null}

        {lib.tags.length ? (
          <Section id="tags" title={t('common.tags')} wrap>
            <div className="flex flex-wrap gap-1.5 px-1.5 pt-0.5">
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
                      'h-6 max-w-full truncate rounded-full border px-2 text-[12px] transition-colors',
                      on ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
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

      <div className="space-y-2 border-t border-line p-3">
        {aiState.running ? (
          <div className="rounded-lg border border-line bg-panel px-[9px] py-2">
            <div className="flex items-center gap-2 text-[12px] font-medium text-fg">
              <LoaderCircle className="size-3.5 shrink-0 animate-spin text-accent" />
              <span className="min-w-0 flex-1 truncate">{t('sidebar.aiOrganizing')}</span>
              <span className="tabular text-[12px] font-normal text-muted">
                {aiState.done}/{aiState.total}
              </span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-panel-3">
              <div className="bg-brand h-full rounded-full transition-[width] duration-500" style={{ width: `${aiState.total ? (aiState.done / aiState.total) * 100 : 0}%` }} />
            </div>
          </div>
        ) : !isPro && hasData ? (
          <button type="button" onClick={() => go('#/settings/plan')} className={cn(ROW, 'group border-line bg-panel font-medium text-fg-2 hover:border-line-strong hover:bg-panel-2 hover:text-fg')}>
            <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.upgradePro')}</span>
            <ChevronRight className="size-4 shrink-0 text-muted transition-colors group-hover:text-fg" />
          </button>
        ) : null}

        {showSync ? (
          <div className="space-y-1.5">
            <LastSynced className="block truncate px-0.5" />
            <SyncButton hasData={hasData} quiet={syncView.kind === 'synced'} className="w-full" />
          </div>
        ) : null}

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => go('#/settings/general')}
            aria-current={settingsActive ? 'page' : undefined}
            title={loggedOut ? t('sidebar.loggedOut') : viewer ? t('sidebar.connected') : undefined}
            className={cn(ROW, 'min-w-0 flex-1 gap-2 px-[7px]', settingsActive ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active')}
          >
            {settingsIcon}
            <span className="min-w-0 flex-1 truncate text-left">{settingsLabel}</span>
          </button>
          <LanguageMenu onMore={() => go('#/settings/general')} />
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}
