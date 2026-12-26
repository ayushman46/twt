import { Brain, House, Layers, Menu, MessagesSquare } from 'lucide-react';
import { useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { useT } from '@/i18n';
import { loadAsk, loadRecall } from '@/lazy-screens';
import { openTab } from '@/lib/tab-places';
import type { Route } from '@/hooks/route';
import { cn } from './ui/primitives';

/** Below 768px the app is laid out for a thumb: the tab bar at the bottom, the menu as a sheet. */
const PHONE = '(max-width: 767.98px)';

function subscribePhone(cb: () => void) {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

export function usePhone(): boolean {
  return useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
}

function Tab({ icon, label, on, ...props }: { icon: ReactNode; label: string; on: boolean; ref?: Ref<HTMLButtonElement> } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'flex min-w-0 flex-col items-center justify-center gap-[3px] rounded-lg select-none transition-opacity duration-[120ms] active:opacity-60 focus-visible:-outline-offset-2 [&_svg]:size-5',
        on ? 'font-semibold text-fg [&_svg]:!stroke-[2.25px]' : 'font-medium text-muted',
      )}
      {...props}
    >
      {icon}
      <span className="max-w-full truncate text-[11px] leading-[14px]">{label}</span>
    </button>
  );
}

/**
 * The phone's navigation: four screens and the menu, on paper with a hairline above. Its height is
 * --tab-bar-h (globals.css), which everything docked to the bottom of the page already allows for.
 * A tab goes back to where you were on its screen; pressed again, it goes to the top (lib/tab-places).
 * Five equal columns; a long name (Bengali's Ask) takes a few pixels from its neighbours before it is cut.
 */
export function TabBar({ route, menuOpen, menuRef, onMenu }: { route: Route; menuOpen: boolean; menuRef: Ref<HTMLButtonElement>; onMenu: () => void }) {
  const t = useT();
  const { page } = route;
  const tabs = [
    { key: 'home', icon: <House aria-hidden />, label: t('nav.home'), hash: '#/home', on: page === 'home' },
    { key: 'library', icon: <Layers aria-hidden />, label: t('sidebar.library'), hash: '#/library/all', on: page === 'library' },
    { key: 'recall', icon: <Brain aria-hidden />, label: t('nav.recall'), hash: '#/recall', on: page === 'recall', intent: loadRecall },
    { key: 'ask', icon: <MessagesSquare aria-hidden />, label: t('nav.askShort'), hash: '#/ask', on: page === 'ask', intent: loadAsk },
  ] as const;
  return (
    <nav aria-label={t('app.menu')} data-tab-bar className="fixed inset-x-0 bottom-0 z-[32] grid h-(--tab-bar-h) grid-cols-[repeat(5,minmax(max-content,1fr))] border-t border-line bg-bg px-1 pb-[env(safe-area-inset-bottom)] max-[299px]:grid-cols-5 md:hidden">
      {tabs.map(({ key, icon, label, hash, on, ...tab }) => (
        <Tab
          key={key}
          icon={icon}
          label={label}
          on={on}
          aria-current={on ? 'page' : undefined}
          onPointerDown={'intent' in tab ? () => void tab.intent() : undefined}
          onFocus={'intent' in tab ? () => void tab.intent() : undefined}
          onClick={() => openTab(key, hash)}
        />
      ))}
      <Tab
        ref={menuRef}
        icon={<Menu aria-hidden />}
        label={t('app.menu')}
        // The screens that are only in the menu.
        on={page === 'shelf' || page === 'insights' || page === 'wrapped' || page === 'settings'}
        aria-label={t('nav.openMenu')}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? 'app-drawer' : undefined}
        onClick={onMenu}
      />
    </nav>
  );
}
