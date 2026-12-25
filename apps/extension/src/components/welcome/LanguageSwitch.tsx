import { Languages } from 'lucide-react';
import { isLocale, LANGUAGES, setLocale, useLocale, useT } from '@/i18n';
import { updateSettings, type Settings } from '@/lib/storage';
import { Select } from '@/components/ui/primitives';

/** First-run language switch (the full picker lives in Settings → General). */
export function LanguageSwitch({ settings }: { settings: Settings }) {
  const t = useT();
  const locale = useLocale();
  return (
    <Select
      size="sm"
      aria-label={t('settings.language')}
      icon={<Languages />}
      className="field-sizing-content w-auto border-transparent bg-transparent hover:bg-hover"
      value={settings.language === 'auto' ? locale : settings.language}
      onChange={(e) => {
        const v = e.target.value;
        if (!isLocale(v)) return;
        void setLocale(v);
        void updateSettings({ language: v });
      }}
    >
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code} lang={l.code}>
          {l.native}
          {l.native !== l.name ? ` · ${l.name}` : ''}
        </option>
      ))}
    </Select>
  );
}
