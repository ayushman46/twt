import clsx from "clsx";
import { Check } from "lucide-react";
import { PRICING } from "@twtdash/shared";
import { ButtonLink } from "@/components/ui/button-link";
import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";
import { installLabels } from "@/lib/install-cta";
import { CHECKOUT_LIVE, CHECKOUT_URL, CHECKOUT_URL_INR, installHref } from "@/lib/site";
import { PricingShell } from "./pricing-shell";

type Currency = "usd" | "inr";

const PLANS: Record<Currency, { monthly: number; yearly: number; code: string; checkout: string }> = {
  usd: { ...PRICING.pro, code: "USD", checkout: CHECKOUT_URL },
  inr: { ...PRICING.inr, code: "INR", checkout: CHECKOUT_URL_INR },
};

const savings = (c: Currency) => Math.round((1 - PLANS[c].yearly / (PLANS[c].monthly * 12)) * 100);

function money(amount: number, c: Currency, locale: string) {
  return new Intl.NumberFormat(c === "inr" ? (locale === "hi-IN" ? "hi-IN" : "en-IN") : "en-US", {
    style: "currency",
    currency: PLANS[c].code,
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(amount);
}

const priceClass = "text-[3.5rem] font-semibold leading-none tracking-[-0.05em] sm:text-[4.5rem] text-fg tabular-nums";
/** Pro isn't on sale yet: next to the free plan its price is the smaller one. */
const proPriceClass = `${priceClass} md:text-[2.5rem]`;

/** Server-rendered price for one currency, both periods (CSS shows the active ones). */
function ProPrice({ c, t, locale }: { c: Currency; t: Dictionary["pricing"]; locale: string }) {
  const plan = PLANS[c];
  const perMonthExact = plan.yearly / 12;
  const perMonth = `${Number.isInteger(perMonthExact) ? "" : "≈ "}${money(Math.round(perMonthExact), c, locale)}`;
  return (
    <span className={`cur-${c} contents`}>
      <span className="flex items-baseline gap-2">
        <span className={proPriceClass}>
          <span className="per-monthly">{money(plan.monthly, c, locale)}</span>
          <span className="per-yearly">{money(plan.yearly, c, locale)}</span>
        </span>
        <span className="text-sm text-muted">
          <span className="per-monthly">{t.perMonth}</span>
          <span className="per-yearly">{t.perYear}</span>
        </span>
      </span>
      <span className="mt-3 block text-[14px] text-muted">
        <span className="per-yearly">{t.yearlyNote(perMonth)}</span>
        <span className="per-monthly">{t.monthlyNote(money(plan.yearly, c, locale), savings(c))}</span>
      </span>
    </span>
  );
}

function FeatureList({ items, columns = false }: { items: string[]; columns?: boolean }) {
  return (
    <ul className={clsx("mt-8 flex flex-col gap-3 text-[15px] leading-relaxed text-fg-2", columns && "lg:grid lg:grid-cols-2 lg:gap-x-8")}>
      {items.map((f) => (
        <li key={f} className="flex gap-2.5">
          <Check className="mt-1 size-4 shrink-0 text-muted" aria-hidden="true" />
          {f}
        </li>
      ))}
    </ul>
  );
}

/**
 * Pro's call to action. With no checkout configured (NEXT_PUBLIC_CHECKOUT_URL
 * unset) there is nothing to buy yet: say so plainly instead of a button that
 * links back to this section.
 */
function ProCheckout({ t }: { t: Dictionary["pricing"]["pro"] }) {
  if (!CHECKOUT_LIVE) {
    return (
      <div className="mt-6" data-pro-checkout="soon">
        <p className="text-[15.5px] font-medium text-fg">{t.soon}</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{t.soonNote}</p>
      </div>
    );
  }
  return (
    <>
      <ButtonLink href={PLANS.inr.checkout} size="lg" className="cur-inr mt-6 w-full" data-pro-checkout="inr">
        {t.cta}
      </ButtonLink>
      <ButtonLink href={PLANS.usd.checkout} size="lg" className="cur-usd mt-6 w-full" data-pro-checkout="usd">
        {t.cta}
      </ButtonLink>
    </>
  );
}

export function Pricing({ dict }: { dict: Dictionary }) {
  const t = dict.pricing;
  const locale = dict.numberLocale;
  const cta = installLabels(dict);
  return (
    <Section id="pricing" labelledBy="pricing-title">
      <PricingShell
        defaultCurrency={dict.locale === "hi" ? "inr" : "usd"}
        heading={<SectionHeading id="pricing-title" title={t.title} description={t.description} />}
        labels={{
          period: t.periodLabel,
          monthly: t.monthly,
          yearly: t.yearly,
          currency: t.currencyLabel,
          savings: { inr: savings("inr"), usd: savings("usd") },
        }}
      >
        <Reveal className="mt-12 grid grid-cols-1 overflow-hidden rounded-xl border border-line md:grid-cols-2 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          {/* Free: the sheet, because it is what people can have today. */}
          <div className="flex flex-col bg-panel p-6 sm:p-10">
            <h3 className="text-[1.375rem] font-semibold tracking-[-0.025em] text-fg">{t.free.name}</h3>
            <p className="mt-1 text-[15px] text-muted">{t.free.tagline}</p>
            <p className="mt-6 flex items-baseline gap-2">
              <span className={priceClass}>
                <span className="cur-inr">₹0</span>
                <span className="cur-usd">$0</span>
              </span>
              <span className="text-sm text-muted">{t.free.forever}</span>
            </p>
            <ButtonLink href={installHref("chrome", dict.locale)} size="lg" className="mt-7 self-start max-md:hidden">
              {cta.chrome}
            </ButtonLink>
            {cta.note ? <p className="mt-2.5 text-[13px] text-muted max-md:hidden">{cta.note}</p> : null}
            <FeatureList items={t.free.features} columns />
            <p className="mt-auto pt-8 text-[14px] leading-relaxed text-muted">
              <a href={`${dict.locale === "en" ? "" : "/hi"}#nvidia-key`} className="link-inline">
                {t.free.aiBanner}
              </a>
              <span className="block">{t.free.aiBannerNote}</span>
            </p>
          </div>

          {/* Pro: on the page itself. */}
          <div className="flex flex-col border-t border-line p-6 sm:p-10 md:border-l md:border-t-0">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-[1.375rem] font-semibold tracking-[-0.025em] text-fg">{t.pro.name}</h3>
              <span className="text-[14px] text-muted">{t.pro.badge}</span>
            </div>
            <p className="mt-1 text-[15px] text-muted">{t.pro.tagline}</p>
            <p className="mt-6">
              <ProPrice c="inr" t={t} locale={locale} />
              <ProPrice c="usd" t={t} locale={locale} />
            </p>
            <ProCheckout t={t.pro} />
            <FeatureList items={t.pro.features} />
            <p className="mt-auto pt-8 text-[14px] leading-relaxed text-muted">{t.pro.fine}</p>
          </div>
        </Reveal>
      </PricingShell>
    </Section>
  );
}
