/**
 * Wrapped's words in the UI language, shared by the story (views/WrappedView)
 * and the share image (components/ShareCard). lib/wrapped stays pure and keeps
 * its English labels; these helpers phrase its ids and raw values instead.
 */
import { catName, t, type MessageKey, type Vars } from '@/i18n/core';
import { fmtCompact, fmtDate } from './format';
import { mostlyCategory, WRAPPED_SITE, type FunFact, type WrappedStats } from './wrapped';

const DAY = 86_400_000;

/** "10 AM" / "सुबह 10": one hour format for Wrapped, Insights and the share image. */
export { fmtHour } from './format';

/** Weekday name, 0 = Sunday: "Tuesday" / "मंगलवार" ("T" / "मं" when narrow). */
export function weekdayName(day: number, width: 'long' | 'narrow' = 'long'): string {
  return fmtDate(new Date(2024, 0, 7 + day), { weekday: width }); // 7 Jan 2024 was a Sunday
}

/** A local day number from lib/wrapped as a date: "Mar 4" / "4 मार्च". */
export function dayDate(day: number, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }): string {
  return fmtDate(day * DAY, { ...options, timeZone: 'UTC' });
}

export const personaName = (s: WrappedStats) => t(`wrapped.persona.${s.persona.id}` as MessageKey);
export const personaLine = (s: WrappedStats) => t(`wrapped.personaLine.${s.persona.id}` as MessageKey);
export const personaWhy = (s: WrappedStats) => t(`wrapped.why.${s.persona.why.key}` as MessageKey, s.persona.why.vars);

/** The period a comparison is worded for: 12 months are compared with the same stretch a year earlier, as this year is. */
export const comparedPeriod = (s: Pick<WrappedStats, 'period'>) => (s.period === '12m' ? 'year' : s.period);

/** A fun fact in the UI language (weekday numbers become names, day numbers dates). */
export function factText(f: FunFact, s: WrappedStats): string {
  const v = f.vars;
  const vars: Vars = { ...v, period: comparedPeriod(s) };
  if (typeof v.day === 'number') vars.day = weekdayName(v.day);
  if (typeof v.quiet === 'number') vars.quiet = weekdayName(v.quiet);
  if (typeof v.date === 'number') vars.date = dayDate(v.date, f.key === 'bigDay' ? { month: 'short', day: 'numeric', year: 'numeric' } : undefined);
  if (typeof v.likes === 'number') vars.likes = fmtCompact(v.likes);
  return t(`wrapped.fact.${f.key}` as MessageKey, vars);
}

/** The share post at three lengths, longest first, for lib/wrapped's buildShareText. */
export function shareDraftsText(s: WrappedStats): string[] {
  const cat = mostlyCategory(s);
  const head = t('wrapped.shareHead', { period: s.period, year: s.label });
  const who = t('wrapped.shareIam', { name: personaName(s) });
  const saves = t('wrapped.shareSaves', { count: s.total });
  const tail = t('wrapped.shareTail', { url: WRAPPED_SITE });
  const mostly = (category: string) => t('wrapped.shareMostly', { category });
  return [
    t('wrapped.shareFull', { head, who, saves, mostly: cat ? mostly(catName(cat)) : '', tail }),
    t('wrapped.shareMid', { head, who, saves, mostly: cat ? mostly(catName(cat)) : '', tail }),
    t('wrapped.shareShort', { head, who, tail }),
  ];
}
