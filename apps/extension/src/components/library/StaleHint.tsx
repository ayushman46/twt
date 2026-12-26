import { useT } from '@/i18n';
import { DEMO_PREFIX } from '@/lib/demo';
import { useClock } from '@/lib/recall';
import { staleSince } from '@/lib/sync-status';
import { useLibrary } from '@/hooks/library';
import { useSyncSnapshot, useSyncView } from '@/hooks/sync';
import { startSync } from '@/components/SyncControl';
import { TEXT_LINK } from '@/components/home/styles';

/**
 * Under a search that found nothing: what was bookmarked on a phone since the last sync is not here yet. Only when that
 * sync is a day old or more, as on Home, and never for sample posts.
 */
export function StaleHint() {
  const t = useT();
  const lib = useLibrary();
  const view = useSyncView();
  const { last } = useSyncSnapshot();
  const now = useClock();
  if (!view.loaded || view.kind !== 'synced' || !staleSince(last.bookmark, now) || !lib.bookmarks.some((b) => !b.id.startsWith(DEMO_PREFIX))) return null;
  return (
    <p data-stale-hint className="mt-2">
      {t('library.savedOnPhone')}{' '}
      <button
        type="button"
        className={`${TEXT_LINK} whitespace-nowrap pointer-coarse:-my-3 pointer-coarse:py-3`}
        onClick={() => {
          void startSync('bookmark', 'quick');
          // The line goes as the sync starts: the keyboard goes on from the search, on touch from the title, where no keyboard comes up.
          const to = window.matchMedia('(pointer: coarse)').matches ? 'main h1' : 'main input[type=search]';
          document.querySelector<HTMLElement>(to)?.focus({ preventScroll: true });
        }}
      >
        {t('home.staleSync')}
      </button>
    </p>
  );
}
