import { useMemo } from 'react';
import { toast } from 'sonner';
import { t, useT } from '@/i18n';
import { DEMO_PREFIX, removeDemoData } from '@/lib/demo';
import { useLibrary } from '@/hooks/library';
import { navigate } from '@/hooks/route';
import { startSync } from './SyncControl';
import { Button } from './ui/primitives';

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
    <div data-demo-banner className="border-b border-line bg-panel text-[13px]">
      {/*
        Same max width and gutter as <Page>, so the banner text shares the page's left edge at every width.
        One row at every width: a phone gets the short label and short button names, so the banner
        costs 49px of a small screen, not 100.
      */}
      <div className="mx-auto flex min-h-12 w-full max-w-[1240px] items-center gap-3 px-5 py-2 sm:gap-4 sm:px-8">
        <p className="min-w-0 flex-1 text-fg-2">
          <span className="font-medium text-fg sm:hidden">{t('demo.short')}</span>
          <span className="font-medium text-fg max-sm:hidden">{mixed ? t('demo.mixedTitle') : t('demo.title')}</span>{' '}
          <span className="text-muted max-sm:hidden">{mixed ? t('demo.mixedBody', { count: demo }) : t('demo.body', { count: demo })}</span>
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* With real posts already in the library there is nothing to start: only the way out is offered. */}
          {mixed ? null : (
            <Button size="sm" variant="secondary" onClick={() => void startSync('bookmark', 'full')}>
              {t('demo.sync')}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="-mr-3" data-action="remove-demo" aria-label={t('demo.remove')} onClick={() => void remove()}>
            <span className="sm:hidden">{t('demo.removeShort')}</span>
            <span className="max-sm:hidden">{t('demo.remove')}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
