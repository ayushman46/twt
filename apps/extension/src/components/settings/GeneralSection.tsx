import { Keyboard } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LANGUAGES, resolveLocale, setLocale, useT, type LanguagePref } from '@/i18n';
import { HAS_AI } from '@/lib/build';
import type { Settings, ViewMode } from '@/lib/storage';
import { useMedia } from '@/hooks/media';
import { useUi } from '@/store/ui';
import { setSidebarRail, useSidebarRail } from '@/components/Sidebar';
import { Button, Select } from '@/components/ui/primitives';
import { Group, Row, RowSegmented, Section, SwitchRow, type Update } from './parts';
import { ThemePicker } from './ThemePicker';

function LanguagePicker({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const browserLocale = resolveLocale('auto');
  const browserLang = LANGUAGES.find((l) => l.code === browserLocale);
  // Arrow keys on a closed list change its value straight away. A language switch redraws the
  // whole page, so keyboard changes wait for Enter (or Apply); a choice made with the mouse applies at once.
  const [draft, setDraft] = useState<LanguagePref>(settings.language);
  useEffect(() => setDraft(settings.language), [settings.language]);
  const byKeyboard = useRef(false);
  const apply = (language: LanguagePref) => {
    void setLocale(language);
    void update({ language });
  };
  const pending = draft !== settings.language;
  const shown = LANGUAGES.find((l) => l.code === (draft === 'auto' ? browserLocale : draft));
  return (
    <Row
      id="language"
      stack
      htmlFor="settings-language"
      label={t('settings.language')}
      description={
        <>
          <span className="block">{t('settings.languageDesc')}</span>
          {shown?.beta ? <span className="mt-1 block">{t('settings.languageBetaNote')}</span> : null}
          <span role="status" className={pending ? 'mt-1 block text-fg-2' : 'sr-only'}>
            {pending ? t('settings.languagePending', { language: shown?.native ?? 'English' }) : ''}
          </span>
        </>
      }
    >
      <Select
        id="settings-language"
        value={draft}
        onPointerDown={() => (byKeyboard.current = false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && pending) {
            e.preventDefault();
            apply(draft);
          } else if (e.key === 'Escape' && pending) {
            setDraft(settings.language);
          } else if (e.key !== 'Tab' && e.key !== 'Shift') byKeyboard.current = true;
        }}
        onChange={(e) => {
          const next = e.target.value as LanguagePref;
          setDraft(next);
          if (!byKeyboard.current) apply(next);
        }}
        wrapperClassName="min-w-[200px]"
      >
        <option value="auto">{`${t('settings.languageAuto')} · ${browserLang?.native ?? 'English'}`}</option>
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code}>
            {[l.native, l.native === l.name ? null : l.name, l.beta ? t('settings.beta') : null].filter(Boolean).join(' · ')}
          </option>
        ))}
      </Select>
      {pending ? (
        <Button size="md" variant="outline" onClick={() => apply(draft)}>
          {t('settings.languageApply')}
        </Button>
      ) : null}
    </Row>
  );
}

export function GeneralSection({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const rail = useSidebarRail();
  const deviceContrast = useMedia('(prefers-contrast: more)');
  const setShortcutsOpen = useUi((s) => s.setShortcutsOpen);
  return (
    <Section title={t('settings.general')}>
      <Group>
        <LanguagePicker settings={settings} update={update} />
      </Group>
      <Group title={t('settings.look')}>
        <Row id="theme" stack label={t('settings.theme')}>
          <ThemePicker value={settings.theme} onChange={(theme) => void update({ theme })} />
        </Row>
        {/* Below 1024px there is no choice: a rail, or on a phone the menu. Not the last row: the one above would keep its line. */}
        <div className="hidden lg:block">
          <SwitchRow id="rail" label={t('settings.sidebarRail')} description={t('settings.sidebarRailDesc')} checked={rail} onChange={(v) => setSidebarRail(v)} />
        </div>
        <SwitchRow id="contrast" label={t('settings.contrast')} description={t(deviceContrast ? 'settings.contrastDevice' : 'settings.contrastDesc')} checked={deviceContrast || settings.moreContrast} disabled={deviceContrast} onChange={(moreContrast) => void update({ moreContrast })} />
      </Group>
      <Group title={t('settings.howPosts')}>
        <Row id="layout" stack label={t('settings.defaultLayout')} description={<span className="kbd-hint">{t('settings.defaultLayoutDesc')}</span>}>
          <RowSegmented<ViewMode>
            value={settings.defaultView}
            onChange={(defaultView) => {
              void update({ defaultView });
              useUi.getState().setView(defaultView);
            }}
            options={[
              { value: 'grid', label: t('view.grid') },
              { value: 'list', label: t('view.list') },
              { value: 'table', label: t('view.table') },
              { value: 'gallery', label: t('view.gallery') },
            ]}
          />
        </Row>
        <Row id="density" stack label={t('settings.density')} description={t('settings.densityDesc')}>
          <RowSegmented
            value={settings.density}
            onChange={(density) => void update({ density })}
            options={[
              { value: 'comfortable', label: t('settings.densityComfortable') },
              { value: 'compact', label: t('settings.densityCompact') },
            ]}
          />
        </Row>
        {HAS_AI ? <SwitchRow id="gists" label={t('settings.showGists')} description={t('settings.showGistsDesc')} checked={settings.showSummaries} onChange={(v) => void update({ showSummaries: v })} /> : null}
      </Group>

      <div className="kbd-hint">
        <Group title={t('settings.keyboard')}>
          <SwitchRow id="single-key" label={t('settings.singleKey')} description={t('settings.singleKeyDesc')} checked={settings.singleKeyShortcuts} onChange={(v) => void update({ singleKeyShortcuts: v })} />
          <Row id="shortcuts" stack label={t('shortcuts.title')} description={t('settings.shortcutsDesc')}>
            <Button size="sm" variant="outline" onClick={() => setShortcutsOpen(true)}>
              <Keyboard /> {t('common.view')}
            </Button>
          </Row>
          <Row id="anywhere" label={t('settings.openAnywhere')} description={t('settings.openAnywhereDesc')} />
          <Row id="address-bar" label={t('settings.addressBar')} description={t('settings.addressBarDesc')} />
        </Group>
      </div>
    </Section>
  );
}
