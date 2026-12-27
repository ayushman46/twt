import { UPDATE_HELP_URL } from '@twtdash/shared';
import { useEffect, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import { clearUpdated, updatedItem, whatsNew, type Updated } from '@/lib/after-update';
import { HAS_UPDATE_CHECK } from '@/lib/build';
import { currentVersion, markUpdateNoticed, markUpdateShown, notesIn } from '@/lib/update-check';
import { useStorageItem } from '@/hooks/data';
import { useUnseenUpdate, useUpdateState } from '@/hooks/update';
import { cn } from '@/components/ui/primitives';
import { NoticeLine } from './NoticeLine';
import { TEXT_LINK } from './styles';

/** What this opening of the dashboard shows. Each line comes once: it stays until the page is closed, and is not there the next time. */
let done: Updated | null = null;
let offered: string | null = null;

/** Runs once the page is really looked at: a dashboard opened in a background tab has shown nothing yet. */
function useOnceSeen(what: string | undefined, seen: () => void) {
  useEffect(() => {
    if (!what) return;
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', look);
      seen();
    };
    document.addEventListener('visibilitychange', look);
    look();
    return () => document.removeEventListener('visibilitychange', look);
  }, [what]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** One line on Home: this version is new, or a newer one can be had. Nothing the rest of the time. */
export function UpdateNotice() {
  const t = useT();
  const locale = useLocale();
  const stored = useStorageItem(updatedItem, null);
  const state = useUpdateState();
  const unseen = useUnseenUpdate();
  const [, drawAgain] = useState(0);

  const updated = stored?.to === currentVersion() && stored.same !== undefined ? stored : done;
  const newer = !updated && unseen && (state.shown !== unseen.version || offered === unseen.version) ? unseen : null;
  useOnceSeen(updated?.to, () => {
    done = updated;
    void clearUpdated();
  });
  useOnceSeen(newer?.version, () => {
    offered = newer!.version;
    void markUpdateShown(newer!.version);
  });

  const link = (label: string, onClick?: () => void) => (
    <a href={UPDATE_HELP_URL} target="_blank" rel="noreferrer" onClick={onClick} className={cn(TEXT_LINK, 'whitespace-nowrap')}>
      {label}
    </a>
  );

  if (updated) {
    const hide = () => {
      done = null;
      void clearUpdated();
      drawAgain((n) => n + 1);
    };
    return (
      <NoticeLine data-update-notice="done" hideLabel={t('update.hide')} onHide={hide}>
        <span className="font-medium text-fg">{t('update.done', { version: updated.to })}</span> {updated.same ? `${t('update.same', { count: updated.same })} ` : null}
        {whatsNew(updated.to, locale)} {HAS_UPDATE_CHECK ? link(t('update.notes')) : null}
      </NoticeLine>
    );
  }
  if (!newer) return null;
  const seen = () => void markUpdateNoticed(newer.version);
  return (
    <NoticeLine data-update-notice="newer" hideLabel={t('update.hide')} onHide={seen}>
      <span className="font-medium text-fg">{t('update.title', { version: newer.version })}
        {locale === 'hi' ? '।' : '.'}
      </span> {notesIn(newer, locale)} {t('update.byHand')} {link(t('update.how'), seen)}
    </NoticeLine>
  );
}
