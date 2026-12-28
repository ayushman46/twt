import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { t, useT } from '@/i18n';
import { DEMO_PREFIX } from '@/lib/demo';
import { removeSamples } from '@/lib/library-ops';
import { isSyncActive } from '@/lib/storage';
import { primaryAction } from '@/lib/sync-status';
import { useLibrary } from '@/hooks/library';
import { navigate, useRoute } from '@/hooks/route';
import { useSyncSnapshot, useSyncView } from '@/hooks/sync';
import { startSync } from './SyncControl';
import { cn } from './ui/primitives';

/** A link may wrap inside itself or move to a second line on a phone: no language can widen the page. */
const LINK = 'max-w-full rounded text-left sm:shrink-0 font-medium text-fg-2 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current max-sm:py-2';

/**
 * The banner's button goes away with the banner, and focus with it: put it on the heading of the page that is left,
 * once that page is there.
 */
function focusPage(tries = 60) {
  const h1 = document.querySelector<HTMLElement>('main h1');
  if (tries && (!h1 || document.querySelector('[data-demo-banner]'))) return void requestAnimationFrame(() => focusPage(tries - 1));
  // Focus already went somewhere on purpose.
  if (!h1 || (document.activeElement && document.activeElement !== document.body)) return;
  if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
  h1.style.outline = 'none';
  h1.focus({ preventScroll: true });
}

/** Set while sample posts are in the library, so the line's room is there before they have been read. */
const FLAG = 'twtdash:samples';
const flag = () => {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
};

/** One quiet line under the page bar while sample posts are in the library. Takes its gutter from <Page>. */
export function DemoBanner() {
  useT();
  const lib = useLibrary();
  // On a phone Home's own "Sync bookmarks" is right above.
  const { page } = useRoute();
  const home = page === 'home';
  const demo = useMemo(() => lib.bookmarks.filter((b) => b.id.startsWith(DEMO_PREFIX)).length, [lib.bookmarks]);
  const own = lib.bookmarks.length - demo;
  const { state } = useSyncSnapshot();
  // No new sync while one waits for the login: it would reload the page the user is logging in on.
  const waiting = primaryAction(useSyncView()).action === 'logIn';
  const syncing = isSyncActive(state) || !!state.samplesGone;
  // A post saved on X just now took the samples' place. (After a sync, its own message says so.) Samples the user
  // removed leave no post more than there was.
  const before = useRef({ demo: 0, own: 0 });
  useEffect(() => {
    if (before.current.demo && !demo && own > before.current.own && !syncing) toast(t('sync.samplesRemoved'));
    before.current = { demo, own };
  }, [demo, own, syncing]);
  const [expected] = useState(flag);
  const loaded = lib.failed || (!lib.loading && !lib.partial);
  useEffect(() => {
    if (!loaded) return;
    try {
      if (demo) localStorage.setItem(FLAG, '1');
      else localStorage.removeItem(FLAG);
    } catch {
      /* storage unavailable: no room is kept */
    }
  }, [loaded, demo]);
  if (!demo) return expected && !loaded ? <div aria-hidden className="min-h-9" /> : null;
  // Sample posts next to the user's own (they tried the demo after syncing).
  const mixed = own > 0;
  const remove = async () => {
    if (!(await removeSamples(t(mixed ? 'demo.removed' : 'demo.removedEmpty')))) return;
    navigate('#/home');
    focusPage();
  };
  return (
    <div data-demo-banner className="flex min-h-9 items-center gap-x-4 text-[13px] text-muted max-sm:flex-wrap max-sm:gap-x-3">
      {/* On a phone the words that say whose posts these are never give way: a link wraps to a second line first. */}
      <p className="min-w-16 flex-1 truncate max-sm:min-w-max">
        <span className="sm:hidden">{t('demo.short')}</span>
        <span className="max-sm:hidden">{mixed ? t('demo.mixedTitle') : t('demo.title')}</span>{' '}
        <span className="max-lg:hidden">{mixed ? t('demo.mixedBody', { count: demo }) : t('demo.body', { count: demo })}</span>
      </p>
      {/* With real posts already in the library there is nothing to start: only the way out is offered. The first-run screen has the button itself. */}
      {mixed || waiting || page === 'welcome' ? null : (
        <button type="button" data-action="demo-sync" className={cn(LINK, home && 'max-sm:hidden')} onClick={() => void startSync('bookmark', 'full')}>
          {t('demo.sync')}
        </button>
      )}
      <button type="button" className={LINK} data-action="remove-demo" aria-label={t('demo.remove')} onClick={() => void remove()}>
        <span className="sm:hidden">{t('demo.removeShort')}</span>
        <span className="max-sm:hidden">{t('demo.remove')}</span>
      </button>
    </div>
  );
}
