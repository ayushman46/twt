import { BRAND, UPDATE_HELP_URL } from '@twtdash/shared';
import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useLocale, useT } from '@/i18n';
import { fmtDate } from '@/lib/format';
import { HAS_UPDATE_CHECK } from '@/lib/build';
import type { Settings } from '@/lib/storage';
import { availableUpdate, canCheckForUpdates, checkForUpdate, currentVersion, EMPTY_UPDATE_STATE, notesIn, updateStateItem, type UpdateState } from '@/lib/update-check';
import { Button, cn } from '@/components/ui/primitives';
import { FOUND, Group, openTab, Row, ROW, Section, SwitchRow, type Update } from './parts';

export function useUpdateState(): UpdateState {
  const [state, setState] = useState<UpdateState>(EMPTY_UPDATE_STATE);
  useEffect(() => {
    let live = true;
    void updateStateItem
      .getValue()
      .then((s) => live && setState({ ...EMPTY_UPDATE_STATE, ...s }))
      .catch(() => undefined);
    const unwatch = updateStateItem.watch((s) => setState({ ...EMPTY_UPDATE_STATE, ...s }));
    return () => {
      live = false;
      unwatch();
    };
  }, []);
  return state;
}

function LinkRow({ label, description, href }: { label: string; description?: string; href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn(ROW, '-mx-4 grid-cols-[1fr_auto] px-4 hover:bg-tile-hover active:bg-tile-active focus-visible:rounded-xl focus-visible:-outline-offset-2')}>
      <span className="min-w-0">
        <span className="block text-[13px] leading-5 font-medium text-fg">{label}</span>
        {description ? <span className="block text-[13px] leading-5 break-words text-muted">{description}</span> : null}
      </span>
      <ExternalLink aria-hidden className="size-4 text-muted" />
    </a>
  );
}

export function AboutSection({ settings, update, updateState }: { settings: Settings; update: Update; updateState: UpdateState }) {
  const t = useT();
  const version = currentVersion();
  const newer = HAS_UPDATE_CHECK ? availableUpdate(updateState, version) : null;
  const locale = useLocale();
  const notes = newer ? notesIn(newer, locale) : undefined;
  const [checking, setChecking] = useState(false);
  return (
    <Section title={t('settings.about')}>
      <Group>
        {/* A store updates the extension itself. */}
        {!HAS_UPDATE_CHECK ? (
          <Row id="version" label={`${t('settings.version')} ${version}`}>
            {null}
          </Row>
        ) : newer ? (
          <Row
            id="version"
            stack
            label={t('settings.updateAvailable', { version: newer.version })}
            description={
              <>
                <span className="block">{[`${t('settings.version')} ${version}`, newer.released ? t('settings.updateReleased', { date: fmtDate(new Date(`${newer.released}T00:00:00`), { dateStyle: 'medium' }) }) : null].filter(Boolean).join(' · ')}</span>
                {notes ? <span className="mt-1 block text-fg-2">{notes}</span> : null}
              </>
            }
          >
            <Button size="sm" variant="primary" data-update-how onClick={() => openTab(UPDATE_HELP_URL)}>
              {t('settings.updateHow')} <ExternalLink />
            </Button>
          </Row>
        ) : (
          <Row id="version" stack label={`${t('settings.version')} ${version}`} description={updateState.latest ? <span role="status">{t('settings.upToDate')}</span> : undefined}>
            <Button
              size="sm"
              variant="outline"
              loading={checking}
              onClick={async () => {
                setChecking(true);
                const started = Date.now();
                try {
                  const next = canCheckForUpdates() ? await checkForUpdate({ force: true }) : updateState;
                  // A check that got no answer leaves an earlier time behind: never call that "latest".
                  if (canCheckForUpdates() && next.checkedAt < started) toast.error(t('settings.updateCheckFailed'));
                  else if (!availableUpdate(next, version)) toast(t('settings.upToDate'));
                } finally {
                  setChecking(false);
                }
              }}
            >
              {t('settings.checkNow')}
            </Button>
          </Row>
        )}
        {HAS_UPDATE_CHECK ? <SwitchRow id="update-check" label={t('settings.checkUpdates')} description={t('settings.checkUpdatesSends')} checked={settings.updateCheck} onChange={(v) => void update({ updateCheck: v })} /> : null}
      </Group>
      <Group>
        <div data-setting="links" className={cn('divide-y divide-line', FOUND)}>
          <LinkRow label={t('settings.website')} description={BRAND.website.replace('https://', '')} href={BRAND.website} />
          <LinkRow label={t('settings.privacy')} description={t('settings.privacyDesc')} href={`${BRAND.website}/privacy`} />
          <LinkRow label={t('settings.support')} description={BRAND.supportLabel} href={BRAND.supportUrl} />
          <LinkRow label={t('settings.licenses')} href="/THIRD_PARTY_LICENSES.txt" />
        </div>
      </Group>
      <p className="text-[13px] leading-5 text-muted">{t('settings.notAffiliated')}</p>
    </Section>
  );
}
