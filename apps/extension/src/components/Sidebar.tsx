import {
  Archive,
  ArrowUpRight,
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
  Globe,
  Layers,
  Library,
  Link2,
  ListTree,
  LoaderCircle,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  Square,
  Star,
  Sun,
} from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { catName, setLocale, useLocale, useT } from '@/i18n';
import { HAS_AI, HAS_PRO } from '@/lib/build';
import { fmtNumber } from '@/lib/format';
import type { Scope } from '@/lib/query';
import { savedHash } from '@/lib/saved-searches';
import { stopAiRun } from '@/lib/shell-jobs';
import { viewerItem } from '@/lib/storage';
import { loggedOutOfX, primaryAction, type SyncView } from '@/lib/sync-status';
import { syncActionLabel } from '@/lib/sync-text';
import type { Category, Facet } from '@/lib/types';
import { useSettings, useStorageItem, useSyncState } from '@/hooks/data';
import { useOpenSaved, useSavedSearches } from '@/hooks/saved-searches';
import { useUnseenUpdate } from '@/hooks/update';
import { useShortRail } from '@/hooks/media';
import { useSyncView } from '@/hooks/sync';
import { loadAsk, loadInsights, loadRecall, loadShelf, loadWrapped } from '@/lazy-screens';
import { useLibrary } from '@/hooks/library';
import { navigate, sameScope, scopeHash, type Route } from '@/hooks/route';
import { useUi } from '@/store/ui';
import { Avatar, Logo, Wordmark } from './Brand';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { LastSynced, SyncButton, SyncStatusMenu, runSyncAction } from './SyncControl';
import { Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Tip } from './ui/overlays';
import { cn } from './ui/primitives';

/*
 * Geometry: every leading icon (logo, search, nav) and section title starts at
 * x = 18px: 10px nav gutter + 8px item padding. Rows are 30px, text 13px, icons 16px.
 */
/** Only the pointer's fill fades. The current row changes at once, the one left as well as the new one: two rows fading into each other read as a delay. */
const HOVER_FADE = 'transition-none duration-150 ease-out hover:transition-[background-color,color] aria-[current=page]:transition-none';
const ROW = cn('flex h-[30px] w-full items-center gap-2.5 rounded-lg px-2 text-[13px]', HOVER_FADE);
/** The drawer of a small window is as often a tablet's: 44px rows for a finger. */
const ROW_DRAWER = cn(ROW, 'pointer-coarse:h-11');
/** The phone's sheet: made for a thumb. */
const ROW_SHEET = cn('flex h-11 w-full items-center gap-3.5 rounded-lg px-2.5 text-[15px] group-data-tight/grid:gap-1.5 group-data-tight/grid:px-1 group-data-tight/grid:text-[13px]', HOVER_FADE);

/** Where the list is shown: beside the page, as a drawer (768 to 1023px) or as a phone's sheet. */
type Variant = 'desktop' | 'drawer' | 'sheet';
const VariantContext = createContext<Variant>('desktop');
const useRow = () => ({ desktop: ROW, drawer: ROW_DRAWER, sheet: ROW_SHEET })[useContext(VariantContext)];

const ICON_BTN = cn('relative grid size-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg active:bg-active [&_svg]:size-4', HOVER_FADE);
/** In the icon rail: 36px for a mouse, 44px for a finger. */
const RAIL_SIZE = 'size-9 pointer-coarse:size-11';
const RAIL_BTN = cn(ICON_BTN, RAIL_SIZE);

function NavItem({
  icon,
  label,
  name,
  count,
  busy,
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
  /** The numbers are being read: a spinner in their place. */
  busy?: boolean;
  active?: boolean;
  rail?: boolean;
  onClick: () => void;
  onIntent?: () => void;
}) {
  const row = useRow();
  const sheet = useContext(VariantContext) === 'sheet';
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
        rail ? cn('grid shrink-0 place-items-center rounded-lg', RAIL_SIZE, HOVER_FADE) : row,
        active ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
      )}
    >
      <span className={cn('grid shrink-0 place-items-center leading-none', sheet ? 'size-[18px] text-[18px] [&_svg]:size-[18px]' : 'size-4 text-[16px] [&_svg]:size-4', active ? 'text-fg' : 'text-muted group-hover:text-fg-2')}>{icon}</span>
      {rail ? null : (
        <>
          <span className={cn('min-w-0 flex-1 truncate text-left', sheet && 'group-data-tight/grid:leading-[18px] group-data-tight/grid:whitespace-normal')}>{label}</span>
          {busy ? <LoaderCircle aria-hidden className="size-3.5 animate-spin text-muted" /> : count ? <span className={cn('tabular font-normal', sheet ? 'text-[13px]' : 'text-[12px]', active ? 'text-fg-2' : 'text-muted')}>{fmtNumber(count)}</span> : null}
        </>
      )}
    </button>
  );
  return rail ? (
    <Tip label={count ? `${name} · ${fmtNumber(count)}` : name} side="right">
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

/**
 * The sheet's screens, two to a line. In a language whose names do not fit half a phone (measured, not
 * guessed: fonts differ between devices) the rows go one size down, on two lines if need be, rather than cut a name,
 * and a column with one long word takes the room it needs from the other.
 */
function SheetGrid({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.removeAttribute('data-tight');
    el.toggleAttribute('data-tight', [...el.querySelectorAll('.truncate')].some((s) => s.scrollWidth > s.clientWidth));
  });
  return (
    <div ref={ref} className="group/grid">
      <RovingGroup wrap className="grid grid-cols-2 gap-x-2 group-data-tight/grid:grid-cols-[repeat(2,minmax(min-content,1fr))] group-data-tight/grid:gap-x-0.5">
        {children}
      </RovingGroup>
    </div>
  );
}

const COLLAPSE_KEY = 'twtdash:sidebar-collapsed';
const RAIL_KEY = 'twtdash:sidebar-rail';
/** The categories in sight until "Show all": the ones with the most posts. */
const TOP_CATEGORIES = 6;
/** Goes with the library (lib/wipe-signal). */
const SHAPE_KEY = 'twtdash:sidebar-shape';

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

interface Shape {
  likes: boolean;
  collections: number;
  /** Ids of the categories that had posts. */
  categories: string[];
  /** The "n empty" row under them. */
  fold: boolean;
  smart: boolean;
  authors: boolean;
  tags: boolean;
  upgrade: boolean;
}
const NO_SHAPE: Shape = { likes: false, collections: 0, categories: [], fold: false, smart: false, authors: false, tags: false, upgrade: false };

/** What the lists looked like last time, for the first frames of this one, so that no row moves as they fill. Ids and counts, no names. */
function useShape(now: Shape, settled: boolean): Shape {
  const [last] = useState(() => ({ ...NO_SHAPE, ...readJson<Partial<Shape>>(SHAPE_KEY, {}) }));
  const text = JSON.stringify(now);
  useEffect(() => {
    if (settled) writeJson(SHAPE_KEY, JSON.parse(text));
  }, [settled, text]);
  return settled ? now : last;
}

/** Rows that are on their way: the room they will take, and nothing to see or focus. */
function RoomFor({ rows }: { rows: number }) {
  const row = useRow();
  return Array.from({ length: Math.max(0, Math.min(rows, 24)) }, (_, i) => <div key={i} aria-hidden className={row} />);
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
function Section({ id, title, action, wrap, folded = false, open = false, children }: { id: string; title: string; action?: ReactNode; wrap?: boolean; folded?: boolean; /** Something in it is to be shown: a fold is opened for it. */ open?: boolean; children: ReactNode }) {
  const [choice, setChoice] = useState<boolean | undefined>(() => readJson<Record<string, boolean>>(COLLAPSE_KEY, {})[id]);
  const sheet = useContext(VariantContext) === 'sheet';
  // Fade the items in only when the user expands the section, not on every page load.
  const [toggled, setToggled] = useState(false);
  const collapsed = choice ?? folded;
  useEffect(() => {
    if (open) setChoice((c) => (c ? false : c));
  }, [open]);
  const toggle = () => {
    setToggled(true);
    setChoice(!collapsed);
    writeJson(COLLAPSE_KEY, { ...readJson<Record<string, boolean>>(COLLAPSE_KEY, {}), [id]: !collapsed });
  };
  return (
    <div className={sheet ? 'pt-2' : 'pt-4'}>
      <div className={cn('group/sec flex items-center justify-between', sheet ? 'h-11 pl-2.5' : 'h-7 pr-0.5 pl-2')}>
        <button type="button" onClick={toggle} className={cn('flex min-w-0 items-center gap-1 rounded font-medium text-muted transition-colors duration-150 hover:text-fg', sheet ? 'h-11 text-[13px]' : 'text-[12px]')} aria-expanded={!collapsed}>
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

/** Whether a scrolling list goes on below its edge, and above it: it fades out there instead of cutting a row in half. */
function useMore(): [(el: HTMLElement | null) => void, below: boolean, above: boolean] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [below, setBelow] = useState(false);
  const [above, setAbove] = useState(false);
  useEffect(() => {
    if (!el) return;
    const check = () => {
      setBelow(el.scrollHeight - el.clientHeight - el.scrollTop > 1);
      setAbove(el.scrollTop > 1);
    };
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
  return [setEl, below, above];
}

/** Section header action. Always visible (touch has no hover), quieter until hovered or focused. */
function SectionAction({ label, onClick, icon }: { label: string; onClick: () => void; icon: ReactNode }) {
  const variant = useContext(VariantContext);
  return (
    <Tip label={label}>
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'grid place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active',
          variant === 'sheet' ? 'size-11 [&_svg]:size-[18px]' : 'size-6 [&_svg]:size-3.5',
          variant === 'drawer' && 'pointer-coarse:size-9 pointer-coarse:[&_svg]:size-4',
        )}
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
function RailSync({ outline }: { outline?: boolean }) {
  const t = useT();
  const view = useSyncView();
  const next = primaryAction(view);
  const { action } = next;
  const busy = action === 'focus';
  const label = busy ? `${syncActionLabel(action, view)} · ${t('sync.goToXTab')}` : syncActionLabel(action, view);
  return (
    <Tip label={label} side="right">
      <button
        type="button"
        aria-label={label}
        data-sync={view.kind}
        onClick={() => runSyncAction(next)}
        className={cn(
          RAIL_BTN,
          // A run that stopped or failed is worth a filled button (unless the page has it); a routine sync is one more quiet icon.
          !outline && syncNeedsRow(view) && !busy && 'btn-brand hover:bg-ink-hover hover:text-ink-fg active:bg-ink-active',
        )}
      >
        {view.kind === 'paused' ? <ArrowUpRight className="size-4" /> : busy ? <RefreshCw className="size-4 animate-spin" /> : action === 'sync' || action === 'firstSync' || action === 'logIn' ? <RefreshCw className="size-4" /> : <RotateCw className="size-4" />}
      </button>
    </Tip>
  );
}

/** English ↔ हिन्दी in one click; the other languages live in Settings. */
function LanguageItems({ onMore }: { onMore: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [, update] = useSettings();
  const choose = (code: string) => {
    if (code !== 'en' && code !== 'hi') return;
    void setLocale(code);
    void update({ language: code });
  };
  return (
    <>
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
    </>
  );
}

function LanguageMenu({ rail, onMore }: { rail?: boolean; onMore: () => void }) {
  const t = useT();
  return (
    <Menu>
      <Tip label={t('settings.language')} side={rail ? 'right' : 'top'}>
        <MenuTrigger asChild>
          <button type="button" className={rail ? RAIL_BTN : ICON_BTN} aria-label={t('settings.language')}>
            <Globe />
          </button>
        </MenuTrigger>
      </Tip>
      <MenuContent side={rail ? 'right' : 'top'} align="end" className="w-52">
        <LanguageItems onMore={onMore} />
      </MenuContent>
    </Menu>
  );
}

/** The theme in a menu. Mounted when the menu opens, so it reads the theme that is on now. */
function ThemeItem() {
  const t = useT();
  const [, update] = useSettings();
  const dark = document.documentElement.classList.contains('dark');
  return (
    <MenuItem onSelect={() => void update({ theme: dark ? 'light' : 'dark' })}>
      {dark ? <Sun /> : <Moon />}
      {t(dark ? 'sidebar.lightMode' : 'sidebar.darkMode')}
    </MenuItem>
  );
}

function ThemeToggle({ rail }: { rail?: boolean }) {
  const t = useT();
  const [, update] = useSettings();
  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  return (
    <Tip label={dark ? t('sidebar.lightMode') : t('sidebar.darkMode')} side={rail ? 'right' : 'top'}>
      <button type="button" onClick={() => void update({ theme: document.documentElement.classList.contains('dark') ? 'light' : 'dark' })} className={rail ? RAIL_BTN : ICON_BTN} aria-label={t('sidebar.toggleTheme')}>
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
      <button type="button" data-ai-run onClick={stopAiRun} aria-label={stop} className={cn(RAIL_BTN, 'relative')}>
        <svg aria-hidden viewBox="0 0 24 24" fill="none" strokeWidth="2" className="size-6! -rotate-90">
          <circle cx="12" cy="12" r="10" className="stroke-line-strong" />
          <circle cx="12" cy="12" r="10" pathLength="100" strokeDasharray={`${total ? (done / total) * 100 : 0} 100`} className="stroke-ink transition-[stroke-dasharray] duration-150" />
        </svg>
        <Square aria-hidden className="absolute size-2! fill-current" />
      </button>
    </Tip>
  );
}

/**
 * More: the last ordinary row of its group, and its screens as ordinary rows below it. It stays as the user left
 * it, over reloads too (as the folded sections do). Folded, it is itself the current row while one of its screens is on.
 */
function MoreRow({ active, children }: { active: boolean; children: ReactNode }) {
  const t = useT();
  const row = useRow();
  const [open, setOpen] = useState(() => readJson<Record<string, boolean>>(COLLAPSE_KEY, {}).more === false);
  const current = active && !open;
  const toggle = () => {
    setOpen(!open);
    writeJson(COLLAPSE_KEY, { ...readJson<Record<string, boolean>>(COLLAPSE_KEY, {}), more: open });
  };
  return (
    <>
      <button
        type="button"
        data-nav-item
        aria-expanded={open}
        aria-current={current ? 'page' : undefined}
        onClick={toggle}
        className={cn(row, 'group', current ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active')}
      >
        <Ellipsis aria-hidden className={cn('size-4 shrink-0', current ? 'text-fg' : 'text-muted group-hover:text-fg-2')} />
        <span className="min-w-0 flex-1 truncate text-left">{t('common.more')}</span>
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-muted transition-transform duration-150', open && 'rotate-90')} />
      </button>
      {open ? children : null}
    </>
  );
}

/** The rail's More group: the same screens as the sidebar's, behind one icon. `extra`: in a short window, what the rail has no room for. */
function RailMore({ items, extra, onGo }: { items: NavEntry[]; extra?: boolean; onGo: (hash: string) => void }) {
  const t = useT();
  const current = items.some((it) => it.active);
  return (
    <Menu>
      <Tip label={t('common.more')} side="right">
        <MenuTrigger asChild>
          <button type="button" data-nav-item aria-label={t('common.more')} aria-current={current ? 'page' : undefined} className={cn(RAIL_BTN, current && 'bg-active text-fg')}>
            <Ellipsis />
          </button>
        </MenuTrigger>
      </Tip>
      <MenuContent side="right" align="start" className="w-52">
        {items.map((it) => (
          <MenuItem key={it.key} onSelect={() => onGo(it.hash)} onFocus={it.intent ? () => void it.intent!() : undefined}>
            {it.icon}
            {it.name}
          </MenuItem>
        ))}
        {extra ? (
          <>
            <MenuSeparator />
            <ThemeItem />
            <MenuSeparator />
            <LanguageItems onMore={() => onGo('#/settings/general')} />
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

interface SidebarProps {
  route: Route;
  variant?: Variant;
  onNavigate?: () => void;
  /** 768 to 1023px: always the icon rail, whatever is chosen for wider windows. */
  tablet?: boolean;
  /** Opens the full list as a drawer, where the rail cannot grow into it. */
  onExpand?: () => void;
  expandRef?: Ref<HTMLButtonElement>;
  expanded?: boolean;
}

export function Sidebar(props: SidebarProps) {
  return (
    <VariantContext value={props.variant ?? 'desktop'}>
      <SidebarContent {...props} />
    </VariantContext>
  );
}

function SidebarContent({ route, variant = 'desktop', onNavigate, tablet, onExpand, expandRef, expanded }: SidebarProps) {
  const t = useT();
  const lib = useLibrary();
  const [settings] = useSettings();
  const viewer = useStorageItem(viewerItem, null);
  const setPaletteOpen = useUi((s) => s.setPaletteOpen);
  const openCollectionDialog = useUi((s) => s.openCollectionDialog);
  const aiState = useUi((s) => s.ai);
  const [showEmpty, setShowEmpty] = useState(false);
  const [allCategories, setAllCategories] = useState(() => readJson<Record<string, boolean>>(COLLAPSE_KEY, {}).allCategories === true);
  const [showAllAuthors, setShowAllAuthors] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const railPref = useSidebarRail();
  const sheet = variant === 'sheet';
  // The drawer and the sheet always show the full list.
  const drawer = variant !== 'desktop';
  const row = useRow();
  const rail = (tablet || railPref) && !drawer;
  const short = useShortRail();
  const setRail = setSidebarRail;
  const isPro = HAS_PRO && settings.license?.status === 'active';
  const [navRef, moreBelow, moreAbove] = useMore();
  const fades = cn(moreBelow && 'fade-below', moreAbove && 'fade-above');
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
  /** What opens over the page takes the menu's place: one layer at a time, and one Back for it. */
  const over = (show: () => void) => {
    onNavigate?.();
    show();
  };
  const saved = useSavedSearches();
  const openSaved = useOpenSaved(saved, route);
  // "It’s under Smart views in the sidebar": the row of a search just saved comes into view, once.
  const showSaved = useUi((s) => s.showSaved);
  useEffect(() => {
    if (!showSaved || !openSaved) return;
    // After the section has opened and drawn the row.
    const frame = requestAnimationFrame(() => {
      useUi.getState().setShowSaved(false);
      const row = document.querySelector('[data-saved-row][data-open]')?.closest('[data-nav-item]');
      const nav = row?.closest('nav');
      const at = row?.getBoundingClientRect();
      if (!nav || !at) return;
      const { top, bottom } = nav.getBoundingClientRect();
      // Clear of the faded end of the list.
      if (at.top < top || at.bottom > bottom - 40) nav.scrollBy({ top: at.top - (top + bottom) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [showSaved, openSaved]);
  // A saved search has a row of its own: that one is current, not the view it was made in.
  const isScope = (s: Scope) => route.page === 'library' && !openSaved && sameScope(route.scope, s);

  const cats = lib.categories.filter((c) => c.enabled);
  const withCount = cats.filter((c) => (lib.counts.categories.get(c.id) ?? 0) > 0);
  const empty = cats.filter((c) => !(lib.counts.categories.get(c.id) ?? 0));
  // In a long list the ones used most, in their usual order, so that no row changes places as posts come in. Never without the
  // one whose page is open, nor one the person made; and not to hide a row or two.
  const count = (c: Category) => lib.counts.categories.get(c.id) ?? 0;
  const most = new Set([...withCount].sort((a, b) => count(b) - count(a)).slice(0, TOP_CATEGORIES));
  const top = cats.filter((c) => most.has(c) || (!c.builtin && count(c) > 0) || isScope({ kind: 'category', value: c.id }));
  const long = withCount.length - top.length > 2;
  // A read that failed leaves `loading` true for good (hooks/library): the reserved rows must not stay with it.
  const settled = lib.failed || (!lib.loading && !lib.partial);
  const shape = useShape(
    {
      likes: lib.counts.likes > 0,
      collections: lib.collections.length,
      categories: (long && !allCategories ? top : withCount).map((c) => c.id),
      fold: withCount.length > 0 && (long || empty.length > 0),
      smart: (Object.keys(FACET_ICONS) as Facet[]).some((f) => lib.counts.facets.get(f)),
      authors: lib.authors.length > 0,
      tags: lib.tags.length > 0,
      upgrade: !isPro && hasData,
    },
    settled,
  );
  // First run after an update: nothing remembered, so the lists fill as they come.
  const known = !settled && shape.categories.length > 0;
  const shownCats = known ? cats.filter((c) => shape.categories.includes(c.id)) : long && !allCategories ? top : showEmpty || !withCount.length ? cats : withCount;
  const authors = lib.authors.slice(0, showAllAuthors ? 20 : 6);
  const tagLimit = showAllTags ? 60 : 16;
  // The tag whose page is open always has its chip.
  const tags = lib.tags.filter(([tag], i) => i < tagLimit || isScope({ kind: 'tag', value: tag }));

  // Always in plain sight, also while it is empty: "Archived" must not look like "gone", and no row moves when the first post is.
  const archive: NavEntry = { key: 'archive', icon: <Archive />, name: t('nav.archive'), count: n(lib.counts.archived), active: isScope({ kind: 'archived' }), hash: '#/library/archived' };
  const primary: NavEntry[] = [
    { key: 'home', icon: <House />, name: t('nav.home'), active: route.page === 'home', hash: '#/home' },
    { key: 'all', icon: <Layers />, name: t('sidebar.library'), count: n(lib.counts.all), active: isScope({ kind: 'all' }), hash: '#/library/all' },
    { key: 'unread', icon: <Inbox />, name: t('nav.unread'), count: n(lib.counts.unread), active: isScope({ kind: 'unread' }), hash: '#/library/unread' },
    { key: 'starred', icon: <Star />, name: t('nav.starred'), count: n(lib.counts.starred), active: isScope({ kind: 'starred' }), hash: '#/library/starred' },
    ...(shape.likes ? [{ key: 'likes', icon: <Heart />, name: t('nav.likes'), count: n(lib.counts.likes), active: isScope({ kind: 'likes' }), hash: '#/library/likes' }] : []),
    archive,
  ];
  const discover: NavEntry[] = [
    { key: 'recall', icon: <Brain />, name: t('nav.recall'), active: route.page === 'recall', hash: '#/recall', intent: loadRecall },
    { key: 'shelf', icon: <Library />, name: t('nav.shelf'), active: route.page === 'shelf', hash: '#/shelf', intent: loadShelf },
    { key: 'ask', icon: <MessagesSquare />, name: t('sidebar.ask'), active: route.page === 'ask', hash: '#/ask', intent: loadAsk },
  ];
  const more: NavEntry[] = [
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
        busy={lib.partial && it.key === 'all'}
        active={it.active}
        onClick={() => go(it.hash)}
        onIntent={it.intent ? () => void it.intent!() : undefined}
      />
    ));

  /** "3 empty", "Show more": quieter than a row, but as easy to hit. */
  const foldRow = sheet ? cn(row, 'text-[13px]') : cn('flex h-7 w-full items-center gap-3 rounded-lg px-[9px] text-[12px] transition-colors duration-150', drawer && 'pointer-coarse:h-11');

  const settingsActive = route.page === 'settings';
  const update = useUnseenUpdate();
  const settingsTip = [t('nav.settings'), update ? t('update.title', { version: update.version }) : '', viewer?.handle ? `@${viewer.handle}` : '', loggedOut ? t('sidebar.loggedOut') : ''].filter(Boolean).join(' · ');

  if (rail) {
    return (
      <aside className="flex h-full w-14 shrink-0 flex-col items-center bg-sidebar">
        <div className="flex h-[60px] shrink-0 items-center justify-center pt-2">
          <Logo className="size-6" />
        </div>
        <nav ref={navRef} data-more-below={moreBelow || undefined} className={cn('scroll-area flex w-full flex-1 flex-col items-center pb-4', fades)}>
          <Tip label={t('sidebar.searchOrJump')} side="right" shortcut={`${mod} K`}>
            <button type="button" onClick={() => setPaletteOpen(true)} className={RAIL_BTN} aria-label={t('sidebar.searchOrJump')}>
              <Search />
            </button>
          </Tip>
          <RovingGroup className="mt-0.5 flex flex-col items-center gap-0.5">{navItems(short ? primary.filter((it) => it.key !== 'archive') : primary)}</RovingGroup>
          <RovingGroup label={t('sidebar.discover')} className="mt-4 flex flex-col items-center gap-0.5">
            {navItems(discover)}
            <RailMore items={short ? [archive, ...more] : more} extra={short} onGo={go} />
          </RovingGroup>
        </nav>
        <div className="flex w-full flex-col items-center gap-0.5 pt-2 pb-3">
          {HAS_AI && aiState.running ? <RailAiRun done={aiState.done} total={aiState.total} /> : null}
          {showSync ? <RailSync outline={!hasData} /> : null}
          <Tip label={settingsTip} side="right">
            <button
              type="button"
              onClick={() => go(update ? '#/settings/about' : '#/settings/general')}
              aria-label={update ? `${t('nav.settings')}, ${t('update.title', { version: update.version })}` : t('nav.settings')}
              aria-current={settingsActive ? 'page' : undefined}
              className={cn(RAIL_BTN, settingsActive && 'bg-active text-fg')}
            >
              <Settings />
              {update ? <span aria-hidden data-update-dot className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent forced-colors:bg-[Highlight]" /> : null}
            </button>
          </Tip>
          {short ? null : (
            <>
              <LanguageMenu rail onMore={() => go('#/settings/general')} />
              <ThemeToggle rail />
            </>
          )}
          <Tip label={t(onExpand ? 'nav.openMenu' : 'sidebar.expand')} side="right">
            <button
              ref={expandRef}
              type="button"
              onClick={onExpand ?? (() => setRail(false))}
              className={RAIL_BTN}
              aria-label={t(onExpand ? 'nav.openMenu' : 'sidebar.expand')}
              {...(onExpand ? { 'aria-haspopup': 'dialog' as const, 'aria-expanded': !!expanded, 'aria-controls': expanded ? 'app-drawer' : undefined } : {})}
            >
              <PanelLeftOpen />
            </button>
          </Tip>
        </div>
      </aside>
    );
  }

  // On a phone the tab bar has Home, Library, Recall and Ask: the sheet starts with the rest, two to a line.
  const sheetItems = [...primary.filter((it) => it.key === 'unread' || it.key === 'starred'), ...discover.filter((it) => it.key === 'shelf'), archive, ...more, ...primary.filter((it) => it.key === 'likes')];

  return (
    <aside className={cn('flex flex-col', sheet ? 'min-h-0 w-full' : 'h-full shrink-0 bg-sidebar', variant === 'drawer' && 'w-[304px] max-w-full', variant === 'desktop' && 'w-60')}>
      {sheet ? null : (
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
      )}

      {/* Outside the scrolling list: always in reach, and focus wrapping round the drawer lands on something visible. */}
      <div className={cn('shrink-0', sheet ? 'px-3 pt-3 pb-2' : 'px-2.5')}>
        <button type="button" onClick={() => over(() => setPaletteOpen(true))} className={cn(row, 'group text-fg-2 hover:bg-hover hover:text-fg active:bg-active', sheet && 'rounded-xl bg-tile hover:bg-tile-hover')}>
          <Search aria-hidden className={cn('shrink-0 text-muted group-hover:text-fg-2', sheet ? 'size-[18px]' : 'size-4')} />
          <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.search')}</span>
          <span aria-hidden className="kbd-hint text-[11px] text-muted">
            {mod === '⌘' ? '⌘K' : 'Ctrl K'}
          </span>
        </button>
      </div>
      <nav ref={navRef} data-more-below={moreBelow || undefined} className={cn('scroll-area pt-px', sheet ? 'min-h-[132px] px-3 pb-3' : 'flex-1 px-2.5 pb-6', fades)}>
        {sheet ? (
          <SheetGrid>{navItems(sheetItems)}</SheetGrid>
        ) : (
          <RovingGroup className="space-y-px">{navItems(primary)}</RovingGroup>
        )}
        {/* In words for a screen reader; for the eye the Library row has a spinner where its number will be. */}
        {lib.partial ? (
          <span role="status" className="sr-only">
            {t('sidebar.loading')}
          </span>
        ) : null}
        {sheet ? null : (
          <RovingGroup label={t('sidebar.discover')} className="space-y-px pt-4">
            {navItems(discover)}
            {/* Before the long lists, or it is out of sight under them. The drawer shows every screen: there is no rail or Ctrl K there. */}
            {drawer ? navItems(more) : <MoreRow active={more.some((it) => it.active)}>{navItems(more)}</MoreRow>}
          </RovingGroup>
        )}

        <Section id="collections" title={t('common.collections')} action={lib.collections.length ? <SectionAction label={t('sidebar.newCollection')} onClick={() => over(() => openCollectionDialog())} icon={<Plus />} /> : undefined}>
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
          {settled ? null : <RoomFor rows={shape.collections - lib.collections.length} />}
          {/* The first one is asked for in words; after that the plus in the heading is enough. */}
          {lib.collections.length || shape.collections ? null : (
            <button type="button" data-nav-item onClick={() => over(() => openCollectionDialog())} className={cn(row, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}>
              <Plus aria-hidden className={cn('shrink-0', sheet ? 'size-[18px]' : 'size-4')} />
              <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.newCollection')}</span>
            </button>
          )}
        </Section>

        <Section id="categories" title={t('sidebar.categories')} action={<SectionAction label={t('sidebar.manageCategories')} onClick={() => go('#/settings/categories')} icon={<Pencil />} />}>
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
          {known ? <RoomFor rows={shape.categories.length - shownCats.length + (shape.fold ? 1 : 0)} /> : null}
          {!known && long ? (
            <button
              type="button"
              data-nav-item
              data-all-categories
              aria-expanded={allCategories}
              onClick={() => {
                setAllCategories(!allCategories);
                writeJson(COLLAPSE_KEY, { ...readJson<Record<string, boolean>>(COLLAPSE_KEY, {}), allCategories: !allCategories });
              }}
              className={cn(foldRow, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}
            >
              <ChevronRight aria-hidden className={cn('size-3.5 transition-transform', allCategories && 'rotate-90')} />
              {allCategories ? t('sidebar.showFewer') : t('sidebar.showAllCategories', { count: withCount.length })}
            </button>
          ) : null}
          {!known && (!long || allCategories) && empty.length && withCount.length ? (
            <button type="button" data-nav-item onClick={() => setShowEmpty((x) => !x)} className={cn(foldRow, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}>
              <ChevronRight className={cn('size-3.5 transition-transform', showEmpty && 'rotate-90')} />
              {showEmpty ? t('sidebar.hideEmpty') : t('sidebar.nEmpty', { count: empty.length })}
            </button>
          ) : null}
        </Section>

        {shape.smart || saved.length ? (
          // Open once something of yours is in it.
          <Section id="smart" title={t('sidebar.smartViews')} folded={!saved.length} open={showSaved}>
            {saved.map((s) => (
              <NavItem key={s.id} icon={<Search />} label={<span data-saved-row data-open={s.id === openSaved || undefined} title={s.q}>{s.name}</span>} active={s.id === openSaved} onClick={() => go(savedHash(s))} />
            ))}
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

        {shape.authors ? (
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
              <button type="button" data-nav-item onClick={() => setShowAllAuthors((x) => !x)} className={cn(foldRow, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}>
                <ChevronRight className={cn('size-3.5 transition-transform', showAllAuthors && 'rotate-90')} />
                {showAllAuthors ? t('sidebar.showFewer') : t('sidebar.showMore')}
              </button>
            ) : null}
          </Section>
        ) : null}

        {shape.tags ? (
          <Section id="tags" title={t('common.tags')} wrap folded>
            <div className="flex flex-wrap gap-0.5 px-0.5">
              {tags.map(([tag, count]) => {
                const on = isScope({ kind: 'tag', value: tag });
                return (
                  <button
                    key={tag}
                    type="button"
                    data-nav-item
                    aria-current={on ? 'page' : undefined}
                    onClick={() => go(scopeHash({ kind: 'tag', value: tag }))}
                    className={cn(
                      'max-w-full truncate rounded-md transition-colors duration-150',
                      sheet ? 'h-11 px-2.5 text-[15px]' : 'h-6 px-1.5 text-[12px]',
                      variant === 'drawer' && 'pointer-coarse:h-11 pointer-coarse:px-2.5',
                      on ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
                    )}
                    title={t('common.posts', { count })}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
            {lib.tags.length > 16 ? (
              <button type="button" data-nav-item onClick={() => setShowAllTags((x) => !x)} className={cn(foldRow, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}>
                <ChevronRight className={cn('size-3.5 transition-transform', showAllTags && 'rotate-90')} />
                {showAllTags ? t('sidebar.showFewer') : t('sidebar.showMore')}
              </button>
            ) : null}
          </Section>
        ) : null}
      </nav>

      <div
        className={cn(
          'shrink-0 space-y-px border-t border-line pt-1.5',
          sheet ? 'mx-3 pb-1.5 [&_button]:min-h-11 [&_button]:min-w-11 [&_button_svg]:size-[18px]' : 'mx-2.5 pb-2.5',
          variant === 'drawer' && 'pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11',
        )}
      >
        {HAS_AI && aiState.running ? (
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
        ) : HAS_PRO && shape.upgrade ? (
          <button type="button" onClick={() => go('#/settings/plan')} className={cn(row, 'text-muted hover:bg-hover hover:text-fg active:bg-active')}>
            <span className="min-w-0 flex-1 truncate text-left">{t('sidebar.upgradePro')}</span>
          </button>
        ) : null}

        {/* A run that is going on, stopped or failed says so in full, with the one thing to do about it. */}
        {showSync && syncNeedsRow(syncView) ? (
          <div className="space-y-2 px-2 pt-1 pb-2">
            <LastSynced className="block leading-[18px]" />
            {/* An empty library's page has the ink button. */}
            <SyncButton className="w-full" outline={!hasData} />
          </div>
        ) : null}

        <div className="flex items-center">
          {showSync && !syncNeedsRow(syncView) ? <SyncStatusMenu className="min-w-0 flex-1" /> : <span className="flex-1" />}
          <Tip label={settingsTip}>
            <button
              type="button"
              onClick={() => go(update ? '#/settings/about' : '#/settings/general')}
              aria-label={update ? `${t('nav.settings')}, ${t('update.title', { version: update.version })}` : t('nav.settings')}
              aria-current={settingsActive ? 'page' : undefined}
              className={cn(ICON_BTN, settingsActive && 'bg-active text-fg')}
            >
              <Settings />
              {update ? <span aria-hidden data-update-dot className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent forced-colors:bg-[Highlight]" /> : null}
            </button>
          </Tip>
          <LanguageMenu onMore={() => go('#/settings/general')} />
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}
