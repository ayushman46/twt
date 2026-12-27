import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, RefreshCw } from 'lucide-react';
import { rich, useT } from '@/i18n';
import { db } from '@/lib/db';
import { fmtLongDate } from '@/lib/format';
import type { Settings } from '@/lib/storage';
import { syncFixText, syncRunText } from '@/lib/sync-text';
import { useSyncView } from '@/hooks/sync';
import { copyText } from '@/components/BookmarkMenu';
import { startSync } from '@/components/SyncControl';
import { Button, cn } from '@/components/ui/primitives';
import { FOUND, Group, Row, Section, SwitchRow, type Update } from './parts';

export function SyncSection({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const view = useSyncView();
  const interrupted = view.kind === 'interrupted' && view.source === 'bookmark';
  const firstLabel = t(interrupted ? 'sync.resumeImport' : 'sync.syncBookmarks');
  const runs = useLiveQuery(() => db.syncRuns.orderBy('startedAt').reverse().limit(8).toArray(), []) ?? [];
  return (
    <Section title={t('settings.sync')} description={t('settings.syncDesc')}>
      <Group title={t('settings.syncNow')}>
        {/* Until every bookmark has been read once there is only one bookmark sync, and it is not a matter of seconds. */}
        {view.firstImport ? (
          <Row id="sync-quick" stack label={firstLabel} description={interrupted ? syncFixText(view) : t('sync.firstDesc')}>
            <Button variant="primary" size="sm" onClick={() => void startSync('bookmark', 'full')}>
              <RefreshCw /> {firstLabel}
            </Button>
          </Row>
        ) : (
          <>
            <Row id="sync-quick" stack label={t('sync.quick')} description={t('sync.quickDesc')}>
              <Button variant="primary" size="sm" onClick={() => void startSync('bookmark', 'quick')}>
                <RefreshCw /> {t('sync.quick')}
              </Button>
            </Row>
            <Row id="sync-full" stack label={t('sync.full')} description={t('sync.fullDesc')}>
              <Button variant="outline" size="sm" aria-label={`${t('settings.start')}: ${t('sync.full')}`} onClick={() => void startSync('bookmark', 'full')}>
                {t('settings.start')}
              </Button>
            </Row>
          </>
        )}
        <Row id="sync-likes" stack label={t('sync.importLikes')} description={t('sync.importLikesDesc')}>
          <Button variant="outline" size="sm" aria-label={`${t('settings.start')}: ${t('sync.importLikes')}`} onClick={() => void startSync('like', 'full')}>
            {t('settings.start')}
          </Button>
        </Row>
      </Group>

      <Group title={t('settings.onX')}>
        <SwitchRow id="mirror" label={t('settings.mirror')} description={t('settings.mirrorDesc')} checked={settings.mirrorDeletions} onChange={(v) => void update({ mirrorDeletions: v })} />
        <SwitchRow id="capture-likes" label={t('settings.captureLikes')} description={t('settings.captureLikesDesc')} checked={settings.captureLikes} onChange={(v) => void update({ captureLikes: v })} />
        <SwitchRow id="toasts" label={t('settings.toasts')} description={t('settings.toastsDesc')} checked={settings.toasts} onChange={(v) => void update({ toasts: v })} />
        <SwitchRow id="page-button" label={t('settings.pageButton')} description={t('settings.pageButtonDesc')} checked={settings.pageButton} onChange={(v) => void update({ pageButton: v })} />
      </Group>

      {runs.length ? (
        <Group title={t('settings.recentSyncs')}>
          {/* A stopped or failed run says why in words; the dot is only for the eye. */}
          <ul data-setting="recent-syncs" className={cn('divide-y divide-line', FOUND)}>
            {runs.map((r, i) => {
              const note = syncRunText(r);
              return (
                <li key={r.id} className="grid grid-cols-[1fr_auto] gap-x-6 py-2.5 text-[13px] leading-5">
                  <span className="min-w-0 text-fg-2">
                    {fmtLongDate(r.startedAt)}
                    <span className="text-muted">
                      {' · '}
                      {t(r.mode === 'quick' ? (r.source === 'like' ? 'settings.runQuickLikes' : 'settings.runQuickBookmarks') : r.source === 'like' ? 'settings.runFullLikes' : 'settings.runFullBookmarks')}
                    </span>
                    {note ? <span className={cn('block', r.status === 'error' ? 'text-bad' : 'text-muted')}>{note}</span> : null}
                  </span>
                  <span className="text-right text-muted tabular-nums">{rich(t('settings.runCounts', { found: r.found, added: r.added }), { b: (s) => <b className="font-medium text-fg">{s}</b> })}</span>
                  {/* Always for the last one: its numbers can look wrong although nothing failed. */}
                  {r.report && (note || i === 0) ? <SyncReport id={r.id} text={r.report} /> : null}
                </li>
              );
            })}
          </ul>
        </Group>
      ) : null}
    </Section>
  );
}

/** The report of a sync: shown in full before it can be copied. */
function SyncReport({ id, text }: { id: string; text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="col-span-2 mt-1">
      <Button variant="outline" size="sm" aria-expanded={open} aria-controls={`report-${id}`} onClick={() => setOpen(!open)}>
        {t('sync.report')}
      </Button>
      {open ? (
        <div id={`report-${id}`} className="mt-2">
          <p className="max-w-[62ch] text-muted">{t('sync.reportNote')}</p>
          <pre tabIndex={0} lang="en" dir="ltr" aria-label={t('sync.report')} className="mt-2 max-h-64 overflow-auto rounded-lg border border-line p-3 text-[12px] leading-5 whitespace-pre-wrap text-fg-2">
            {text}
          </pre>
          <Button variant="primary" size="sm" className="mt-2" onClick={() => void copyText(text, t('sync.reportCopied'))}>
            <Copy /> {t('sync.reportCopy')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
