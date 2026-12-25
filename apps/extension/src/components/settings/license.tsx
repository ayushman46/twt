import { useId, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import { getFormatLocale, getLocale, useT, type MessageKey } from '@/i18n';
import { activateLicense, validateLicense } from '@/lib/license';
import { browserEnv, proPriceLabels, resolveCurrency } from '@/lib/pricing';
import { licenseAnswer } from '@/lib/shell-jobs';
import type { LicenseInfo, Settings } from '@/lib/storage';
import { Button, Input } from '@/components/ui/primitives';
import type { Update } from './parts';

export const LICENSE_STATUS: Record<NonNullable<Settings['license']>['status'], MessageKey> = {
  active: 'settings.licStatus.active',
  inactive: 'settings.licStatus.inactive',
  expired: 'settings.licStatus.expired',
  disabled: 'settings.licStatus.disabled',
  invalid: 'settings.licStatus.invalid',
};

/**
 * Paste a Pro license key and activate it. AI switches to Pro only once the key is accepted:
 * always from the AI tab, and from the Plan tab only when AI was off.
 */
export function LicenseForm({ update, switchToPro, inputRef, primary }: { update: Update; switchToPro: 'always' | 'ifOff'; inputRef?: RefObject<HTMLInputElement | null>; primary?: boolean }) {
  const t = useT();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!key.trim()) return;
        setBusy(true);
        setError(null);
        try {
          const license = await activateLicense(key);
          await update((s) => ({ license, ai: { ...s.ai, provider: switchToPro === 'always' || s.ai.provider === 'off' ? 'pro' : s.ai.provider } }));
          setKey('');
          toast.success(t('settings.welcomePro'));
        } catch (err) {
          setError(err instanceof Error && err.message ? err.message : t('settings.activationFailed'));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-fg-2">
        {t('settings.licenseKeyLabel')}
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          ref={inputRef}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setError(null);
          }}
          placeholder={t('settings.pasteKey')}
          className="min-w-0 flex-[1_1_220px] font-mono text-[13px]"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <Button type="submit" variant={primary && key.trim() ? 'primary' : 'outline'} loading={busy} disabled={!key.trim()}>
          {t('settings.activate')}
        </Button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-[13px] leading-5 text-bad">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function usePrices(settings: Settings) {
  const currency = resolveCurrency(settings.currency, browserEnv(getLocale()));
  return { currency, labels: proPriceLabels(currency, getFormatLocale()) };
}

/** "≈ ₹67" when the yearly price doesn't divide evenly, like the website. */
export const perMonthLabel = (labels: ReturnType<typeof proPriceLabels>) => `${labels.approx ? '≈ ' : ''}${labels.yearlyPerMonth}`;

/**
 * "Re-check". The answer counts only for the license it was asked about: if the key was changed or removed while
 * we waited, it is dropped without a word (what is on screen by then is already right).
 */
export function useLicenseRecheck(update: Update): { busy: boolean; recheck: (asked: LicenseInfo) => Promise<void> } {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const recheck = async (asked: LicenseInfo) => {
    setBusy(true);
    try {
      const answer = await validateLicense(asked);
      let counted = false;
      await update((s) => {
        const patch = licenseAnswer(s.license, asked, answer);
        counted = !!patch.license;
        return patch;
      });
      if (!counted) return;
      if (answer.status === 'active') toast.success(t('settings.licenseActive'));
      else toast.message(t('settings.licenseIs', { status: t(LICENSE_STATUS[answer.status]) }));
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t('settings.licenseCheckFailed'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, recheck };
}
