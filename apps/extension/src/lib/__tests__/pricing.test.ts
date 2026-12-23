import { describe, expect, it, vi } from 'vitest';
import { isIndianUser, prefersInr, proPriceLabels, resolveCurrency, type LocaleEnv } from '../pricing';
import { DEFAULT_SETTINGS, settingsItem } from '../storage';

const env = (patch: Partial<LocaleEnv>): LocaleEnv => ({ uiLocale: 'en', languages: ['en-US'], timeZone: 'America/New_York', ...patch });

describe('currency for Pro prices', () => {
  it('uses rupees for Indian users, like the website', () => {
    expect(isIndianUser(env({ uiLocale: 'hi' }))).toBe(true);
    expect(isIndianUser(env({ uiLocale: 'ta' }))).toBe(true);
    expect(isIndianUser(env({ languages: ['en-IN'] }))).toBe(true);
    expect(isIndianUser(env({ languages: ['en-GB', 'mr'] }))).toBe(true);
    expect(isIndianUser(env({ timeZone: 'Asia/Kolkata' }))).toBe(true);
    expect(isIndianUser(env({ timeZone: 'Asia/Calcutta' }))).toBe(true);
    expect(isIndianUser(env({}))).toBe(false);
    expect(isIndianUser(env({ languages: ['en-GB', 'fr-FR'], timeZone: 'Europe/London' }))).toBe(false);
  });

  it('a saved ₹/$ choice wins over detection', () => {
    expect(resolveCurrency('usd', env({ uiLocale: 'hi' }))).toBe('usd');
    expect(resolveCurrency('inr', env({}))).toBe('inr');
    expect(resolveCurrency('auto', env({ timeZone: 'Asia/Kolkata' }))).toBe('inr');
    expect(resolveCurrency(undefined, env({}))).toBe('usd');
  });

  it('prefersInr follows the website rule and the saved ₹/$ toggle', async () => {
    expect(prefersInr(undefined, env({ uiLocale: 'hi' }))).toBe(true);
    expect(prefersInr(undefined, env({ languages: ['en-IN'] }))).toBe(true);
    expect(prefersInr(undefined, env({ timeZone: 'Asia/Kolkata' }))).toBe(true);
    expect(prefersInr(undefined, env({}))).toBe(false);
    expect(prefersInr('usd', env({ uiLocale: 'hi', timeZone: 'Asia/Kolkata' }))).toBe(false);
    expect(prefersInr('inr', env({}))).toBe(true);
  });

  it('prefersInr picks up the ₹/$ toggle saved in Settings without being passed it', async () => {
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, currency: 'usd' });
    vi.resetModules();
    const fresh = await import('../pricing');
    fresh.prefersInr(undefined, env({ uiLocale: 'hi' })); // starts reading the saved choice
    await new Promise((r) => setTimeout(r, 10));
    expect(fresh.prefersInr(undefined, env({ uiLocale: 'hi', timeZone: 'Asia/Kolkata' }))).toBe(false);
    expect(fresh.proPrice()).toMatchObject({ currency: 'USD', monthly: '$5', yearly: '$48' });
    await settingsItem.setValue(DEFAULT_SETTINGS);
  });

  it('formats whole-unit prices and the yearly plan per month', () => {
    expect(proPriceLabels('inr', 'en-IN')).toEqual({ currency: 'inr', monthly: '₹99', yearly: '₹799', yearlyPerMonth: '₹67', approx: true });
    expect(proPriceLabels('inr', 'hi-IN-u-nu-latn')).toMatchObject({ monthly: '₹99', yearly: '₹799' });
    expect(proPriceLabels('usd', 'en-US')).toEqual({ currency: 'usd', monthly: '$5', yearly: '$48', yearlyPerMonth: '$4', approx: false });
    for (const v of Object.values(proPriceLabels('inr', 'en-US'))) expect(String(v)).not.toContain('$');
  });
});
