import { BRAND, PRO_PRICES, type PriceCurrency } from '@twtdash/shared';
import { Check, ExternalLink, Minus } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { getFormatLocale, useT, type MessageKey } from '@/i18n';
import { fmtDate } from '@/lib/format';
import { rememberActivation } from '@/lib/license';
import { formatMoney } from '@/lib/pricing';
import type { Settings } from '@/lib/storage';
import { Button } from '@/components/ui/primitives';
import { Segmented } from '@/components/ui/segmented';
import { LICENSE_STATUS, LicenseForm, perMonthLabel, useLicenseRecheck, usePrices } from './license';
import { ConfirmDialog, Group, openTab, Row, Section, type Update } from './parts';

/** "₹ INR", "$ USD": the symbol comes from the browser, so no price string carries a currency sign. */
function currencyLabel(currency: PriceCurrency): string {
  const code = PRO_PRICES[currency].code;
  try {
    const symbol = new Intl.NumberFormat(getFormatLocale(), { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value;
    return symbol && symbol !== code ? `${symbol} ${code}` : code;
  } catch {
    return code;
  }
}

type Cell = 'yes' | 'no' | 'ownKey';
const FEATURES: ReadonlyArray<[MessageKey, free: Cell, pro: Cell]> = [
  ['settings.freeFeature1', 'yes', 'yes'],
  ['settings.freeFeature2', 'yes', 'yes'],
  ['settings.freeFeature3', 'yes', 'yes'],
  ['settings.freeFeature4', 'yes', 'yes'],
  ['settings.planAi', 'ownKey', 'yes'],
  ['settings.proFeatureAsk', 'ownKey', 'yes'],
];

function Mark({ cell }: { cell: Cell }) {
  const t = useT();
  if (cell === 'ownKey') return <span className="text-muted">{t('settings.planOwnKey')}</span>;
  return (
    <>
      {cell === 'yes' ? <Check aria-hidden className="size-4 text-fg" /> : <Minus aria-hidden className="size-4 text-faint" />}
      <span className="sr-only">{t(cell === 'yes' ? 'settings.planIncluded' : 'settings.planNotIncluded')}</span>
    </>
  );
}

export function PlanSection({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const lic = settings.license;
  const isPro = lic?.status === 'active';
  const { currency, labels } = usePrices(settings);
  const { busy, recheck } = useLicenseRecheck(update);
  const currencyId = useId();
  const [removing, setRemoving] = useState(false);
  const head = (name: string, current: string | null, price: ReactNode, note?: string) => (
    <th scope="col" className="w-[28%] py-3 pr-2 text-left align-top font-normal">
      <span className="block text-[13px] leading-5 font-medium text-fg">{name}</span>
      {price}
      {[current, note].map((x) => (x ? <span key={x} className="block text-[12px] leading-[18px] text-muted">{x}</span> : null))}
    </th>
  );

  return (
    <Section title={t('settings.plan')} description={t('settings.planDesc')}>
      <div data-setting="plans">
        <table className="w-full border-collapse text-[13px] leading-5">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="py-3 pr-4 text-left align-top">
                <span className="sr-only">{t('settings.planFeature')}</span>
              </th>
              {head(
                t('common.free'),
                isPro ? null : t('settings.currentPlan'),
                <span className="mt-0.5 block text-[19px] leading-7 font-semibold tracking-[-0.014em] text-fg tabular-nums" data-price="free">
                  {formatMoney(0, currency, getFormatLocale())}
                </span>,
              )}
              {head(
                'Pro',
                isPro ? t('settings.active') : null,
                <span className="mt-0.5 block" data-price="pro">
                  <span className="text-[19px] leading-7 font-semibold tracking-[-0.014em] text-fg tabular-nums">{labels.monthly}</span>
                  <span className="text-muted">{t('settings.perMonthShort')}</span>
                </span>,
                t('settings.proYearlyLine', { yearly: labels.yearly, perMonth: perMonthLabel(labels) }),
              )}
            </tr>
          </thead>
          <tbody>
            {FEATURES.map(([key, free, pro]) => (
              <tr key={key} className="border-b border-line">
                <th scope="row" className="py-2.5 pr-4 text-left font-normal text-fg-2">
                  {t(key)}
                </th>
                <td className="py-2.5 pr-2">
                  <Mark cell={free} />
                </td>
                <td className="py-2.5">
                  <Mark cell={pro} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div data-setting="currency" className="flex flex-wrap items-center gap-3">
            <span id={currencyId} className="text-[13px] text-muted">
              {t('settings.currencyLabel')}
            </span>
            <Segmented<PriceCurrency>
              labelledBy={currencyId}
              value={currency}
              onChange={(c) => void update({ currency: c })}
              options={[
                { value: 'inr', label: currencyLabel('inr') },
                { value: 'usd', label: currencyLabel('usd') },
              ]}
            />
          </div>
          {!isPro ? (
            <Button variant="primary" onClick={() => openTab(`${BRAND.website}/#pricing`)}>
              {t('settings.upgrade')} <ExternalLink />
            </Button>
          ) : null}
        </div>
      </div>

      {/* A form stands on the sheet; an accepted key is a row like any other. */}
      <Group title={t('settings.license')} plain={!lic}>
        {lic ? (
          <Row
            id="license"
            stack
            label={isPro ? t('settings.proActive') : t('settings.licenseStatus', { status: t(LICENSE_STATUS[lic.status]) })}
            description={
              <>
                <span className="block">{[lic.plan, lic.email, lic.expiresAt ? t('settings.renews', { date: fmtDate(new Date(lic.expiresAt), { dateStyle: 'medium' }) }) : null].filter(Boolean).join(' · ')}</span>
                <span aria-hidden className="block truncate font-mono text-[12px]">
                  {lic.key.replace(/.(?=.{4})/g, '•')}
                </span>
              </>
            }
          >
            <Button size="sm" variant="outline" loading={busy} onClick={() => void recheck(lic)}>
              {t('settings.recheck')}
            </Button>
            <Button size="sm" variant="danger" onClick={() => setRemoving(true)}>
              {t('common.remove')}
            </Button>
          </Row>
        ) : (
          <div data-setting="license" className="-mx-3 mt-1 rounded-lg px-3 py-1.5 transition-colors duration-150 data-[found]:bg-accent-soft">
            <LicenseForm update={update} switchToPro="ifOff" />
            <p className="mt-2 text-[13px] leading-5 text-muted">{t('settings.proHowTo')}</p>
          </div>
        )}
      </Group>

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('settings.licenseRemoveTitle')}
        body={t('settings.licenseRemoveBody')}
        confirmLabel={t('settings.licenseRemove')}
        destructive
        onConfirm={async () => {
          if (!lic) return;
          rememberActivation(lic);
          await update((s) => ({ license: null, ai: { ...s.ai, provider: s.ai.provider === 'pro' ? 'off' : s.ai.provider } }));
          toast(t('settings.licenseRemoved'));
        }}
      />
    </Section>
  );
}
