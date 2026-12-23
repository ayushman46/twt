/**
 * Pro prices in the currency the user expects. Indian users see rupees, the
 * same rule the website's head script uses (apps/web/lib/head-script.ts):
 * an Indian UI language, an `-IN` browser locale or an Indian language in
 * the browser's list, or the Asia/Kolkata time zone. A ₹/$ choice saved in
 * Settings wins.
 */
import { PRO_PRICES, type PriceCurrency } from '@twtdash/shared';
import { getFormatLocale, getLocale } from '@/i18n/core';
import { settingsItem } from './storage';

export type CurrencyPref = 'auto' | PriceCurrency;

export interface LocaleEnv {
  /** Active UI language ('en', 'hi', …). */
  uiLocale: string;
  /** navigator.languages */
  languages: readonly string[];
  /** Intl time zone, e.g. 'Asia/Kolkata'. */
  timeZone?: string;
}

const INDIAN_LANGUAGE = /^(hi|bn|mr|te|ta|gu|kn|ml|pa|or|as)(-|$)/i;

export function isIndianUser(env: LocaleEnv): boolean {
  if (env.uiLocale !== 'en' && INDIAN_LANGUAGE.test(env.uiLocale)) return true;
  if (env.languages.some((l) => /-IN$/i.test(l) || INDIAN_LANGUAGE.test(l))) return true;
  return env.timeZone === 'Asia/Kolkata' || env.timeZone === 'Asia/Calcutta';
}

export function browserEnv(uiLocale: string): LocaleEnv {
  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    /* no Intl time zone support */
  }
  const languages = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language || ''];
  return { uiLocale, languages, timeZone };
}

export function resolveCurrency(pref: CurrencyPref | undefined, env: LocaleEnv): PriceCurrency {
  if (pref === 'inr' || pref === 'usd') return pref;
  return isIndianUser(env) ? 'inr' : 'usd';
}

/** "₹99", "$5" — whole units, grouped for the UI locale (₹1,999 / ₹1,999). */
export function formatMoney(amount: number, currency: PriceCurrency, formatLocale: string): string {
  const options: Intl.NumberFormatOptions = { style: 'currency', currency: PRO_PRICES[currency].code, maximumFractionDigits: 0, minimumFractionDigits: 0 };
  try {
    return new Intl.NumberFormat(formatLocale, options).format(amount);
  } catch {
    return new Intl.NumberFormat('en-US', options).format(amount);
  }
}

export interface ProPriceLabels {
  currency: PriceCurrency;
  monthly: string;
  yearly: string;
  /** The yearly plan per month, rounded: "₹67". */
  yearlyPerMonth: string;
  /** True when yearlyPerMonth is rounded (show "≈"). */
  approx: boolean;
}

/* ------------------------------------------------ Convenience for screens */

let savedPref: CurrencyPref = 'auto';
let watching = false;
const normPref = (v: unknown): CurrencyPref => (v === 'inr' || v === 'usd' ? v : 'auto');

/** Follow the ₹/$ choice saved in Settings (started on first use). */
function watchSavedPref() {
  if (watching) return;
  watching = true;
  try {
    void settingsItem
      .getValue()
      .then((s) => (savedPref = normPref(s?.currency)))
      .catch(() => undefined);
    settingsItem.watch((s) => (savedPref = normPref(s?.currency)));
  } catch {
    /* no extension storage (tests) */
  }
}

/**
 * Show rupees? The website's rule (Indian UI language, an `-IN` or Indian
 * browser language, or the Asia/Kolkata time zone), unless the user picked
 * ₹ or $ in Settings → Plan. Pass `pref` to override the saved choice.
 */
export function prefersInr(pref?: CurrencyPref, env: LocaleEnv = browserEnv(getLocale())): boolean {
  watchSavedPref();
  return resolveCurrency(pref ?? savedPref, env) === 'inr';
}

/** Pro prices formatted for the active UI language: { currency: 'INR', monthly: '₹99', yearly: '₹799', yearlyPerMonth: '₹67' }. */
export function proPrice(pref?: CurrencyPref): { currency: 'INR' | 'USD'; monthly: string; yearly: string; yearlyPerMonth: string; approx: boolean } {
  const labels = proPriceLabels(prefersInr(pref) ? 'inr' : 'usd', getFormatLocale());
  return { currency: PRO_PRICES[labels.currency].code, monthly: labels.monthly, yearly: labels.yearly, yearlyPerMonth: labels.yearlyPerMonth, approx: labels.approx };
}

export function proPriceLabels(currency: PriceCurrency, formatLocale: string): ProPriceLabels {
  const p = PRO_PRICES[currency];
  const perMonth = p.yearly / 12;
  return {
    currency,
    monthly: formatMoney(p.monthly, currency, formatLocale),
    yearly: formatMoney(p.yearly, currency, formatLocale),
    yearlyPerMonth: formatMoney(Math.round(perMonth), currency, formatLocale),
    approx: !Number.isInteger(perMonth),
  };
}
