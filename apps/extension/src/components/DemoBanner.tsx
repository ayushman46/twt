import { useMemo } from 'react';
import { toast } from 'sonner';
import { t, useT } from '@/i18n';
import { DEMO_PREFIX, removeDemoData } from '@/lib/demo';
import { useLibrary } from '@/hooks/library';
import { navigate } from '@/hooks/route';
import { startSync } from './SyncControl';

const LINK = 'shrink-0 rounded font-medium text-fg-2 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current max-sm:py-2';

/** One quiet line under the page bar while sample posts are in the library. Takes its gutter from <Page>. */
export function DemoBanner() {
  useT();
  const lib = useLibrary();
  const demo = useMemo(() => lib.bookmarks.filter((b) => b.id.startsWith(DEMO_PREFIX)).length, [lib.bookmarks]);
  if (!demo) return null;
  // Sample posts next to the user's own (they tried the demo after syncing).
  const mixed = demo < lib.bookmarks.length;
  const remove = async () => {
    await removeDemoData();
    toast(t('demo.removed'));
    navigate('#/home');
  };
  return (
    <div data-demo-banner className="flex min-h-9 items-center gap-4 text-[13px] text-muted">
      <p className="min-w-0 flex-1 truncate">
        <span className="sm:hidden">{t('demo.short')}</span>
        <span className="max-sm:hidden">{mixed ? t('demo.mixedTitle') : t('demo.title')}</span>{' '}
        <span className="max-lg:hidden">{mixed ? t('demo.mixedBody', { count: demo }) : t('demo.body', { count: demo })}</span>
      </p>
      {/* With real posts already in the library there is nothing to start: only the way out is offered. */}
      {mixed ? null : (
        <button type="button" className={LINK} onClick={() => void startSync('bookmark', 'full')}>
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
