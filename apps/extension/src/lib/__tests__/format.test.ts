import { afterAll, describe, expect, it, vi } from 'vitest';
import { getFormatLocale, setLocale, t } from '@/i18n/core';
import { fmtDate, fmtDuration, fmtHour, fmtLongDate, fmtMonthDay, fmtMonthHeading, fmtRelative, fmtShortDate, fmtTime, hindiDayPeriod } from '../format';

const DAY = 86_400_000;
/** 29 Oct 2026, 17:35 in the test machine's zone. */
const EVENING = new Date(2026, 9, 29, 17, 35).getTime();

describe('English stays as it was', () => {
  afterAll(() => setLocale('en'));

  it('formats dates, times and hours with plain Intl (en-US or the browser’s English)', async () => {
    await setLocale('en');
    const intl = (o: Intl.DateTimeFormatOptions, at: number | Date = EVENING) => new Intl.DateTimeFormat(getFormatLocale(), o).format(at);
    expect(fmtLongDate(EVENING)).toBe(intl({ dateStyle: 'medium', timeStyle: 'short' }));
    expect(fmtTime(EVENING)).toBe(intl({ hour: 'numeric', minute: '2-digit' }));
    expect(fmtMonthDay(EVENING)).toBe(intl({ month: 'short', day: 'numeric' }));
    if (getFormatLocale() === 'en-US') {
      expect(fmtLongDate(EVENING)).toBe('Oct 29, 2026, 5:35 PM');
      expect([0, 1, 12, 18].map(fmtHour)).toEqual(['12 AM', '1 AM', '12 PM', '6 PM']);
    }
    expect(fmtRelative(Date.now() - 150 * DAY)).toBe('5 months ago');
    expect(fmtShortDate(Date.now() - 23 * 3_600_000)).toBe('23h');
    const year = new Date().getFullYear();
    expect(fmtMonthHeading(new Date(year, 2, 9).getTime())).toBe('March');
    expect(fmtMonthHeading(new Date(year - 1, 11, 9).getTime())).toBe(`December ${year - 1}`);
  });
});

describe('hours in English', () => {
  afterAll(async () => {
    vi.unstubAllGlobals();
    await setLocale('en');
  });

  it.each([
    ['en-US', '12 AM,9 AM,3 PM'],
    ['en-GB', '00:00,09:00,15:00'],
    ['de-DE', '00:00,09:00,15:00'],
  ])('%s: never a bare number', async (lang, want) => {
    vi.stubGlobal('navigator', { language: lang, languages: [lang] });
    await setLocale('en');
    expect([0, 9, 15].map(fmtHour).join().replace(/\s/g, ' ')).toBe(want);
  });
});

describe('Hindi dates and times', () => {
  afterAll(() => setLocale('en'));

  it('uses time-of-day words', async () => {
    await setLocale('hi');
    expect([0, 3, 4, 11, 12, 15, 16, 19, 20, 23].map(hindiDayPeriod)).toEqual(['रात', 'रात', 'सुबह', 'सुबह', 'दोपहर', 'दोपहर', 'शाम', 'शाम', 'रात', 'रात']);
    // The heatmap axis: रात 12 · सुबह 6 · दोपहर 12 · शाम 6
    expect([0, 6, 12, 18].map(fmtHour)).toEqual(['रात 12', 'सुबह 6', 'दोपहर 12', 'शाम 6']);
    expect(fmtTime(EVENING)).toBe('शाम 5:35');
    expect(fmtTime(new Date(2026, 9, 29, 0, 5))).toBe('रात 12:05');
  });

  it('writes months in full in long dates and without the ॰ sign when short', async () => {
    await setLocale('hi');
    expect(fmtLongDate(EVENING)).toBe('29 अक्टूबर 2026, शाम 5:35');
    expect(fmtDate(EVENING, { dateStyle: 'medium' })).toBe('29 अक्टूबर 2026');
    expect(fmtDate(EVENING, { month: 'long', year: 'numeric' })).toBe('अक्टूबर 2026');
    // With a day the month is always written out; only a month on its own (chart axes) is clipped.
    expect(fmtMonthDay(EVENING)).toBe('29 अक्टूबर');
    expect(fmtDate(EVENING, { month: 'short', day: 'numeric', year: 'numeric' })).toBe('29 अक्टूबर 2026');
    const shortMonths = Array.from({ length: 12 }, (_, m) => fmtDate(new Date(2026, m, 1), { month: 'short' }));
    expect(shortMonths).toEqual(['जन', 'फ़र', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुल', 'अग', 'सित', 'अक्टू', 'नव', 'दिस']);
    expect(shortMonths.join('')).not.toContain('॰');
    expect(fmtDate(EVENING, { weekday: 'long', month: 'long', day: 'numeric' })).toBe('गुरुवार, 29 अक्टूबर');
    // Explicit zones are respected (17:35 IST is 12:05 UTC).
    expect(fmtDate(Date.UTC(2026, 9, 29, 12, 5), { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })).toBe('शाम 5:35');
  });

  it('says महीने, साल and घंटे', async () => {
    await setLocale('hi');
    expect(fmtRelative(Date.now() - 150 * DAY)).toBe('5 महीने पहले');
    expect(fmtRelative(Date.now() - 400 * DAY)).toBe('1 साल पहले');
    expect(fmtRelative(Date.now() - 3 * 365 * DAY)).toBe('3 साल पहले');
    expect(fmtRelative(Date.now() - 4 * DAY)).toBe('4 दिन पहले');
    expect(fmtShortDate(Date.now() - 23 * 3_600_000)).toBe('23 घंटे');
    expect(fmtShortDate(Date.now() - 1 * 3_600_000 - 60_000)).toBe('1 घंटा');
    expect(fmtShortDate(Date.now() - 5 * 60_000)).toBe('5 मिनट');
    expect(fmtShortDate(Date.now() - 3 * DAY)).toBe('3 दिन');
  });
});

describe('the other Indian languages', () => {
  afterAll(() => setLocale('en'));

  it('puts the time-of-day word before the hour and never says AM or PM', async () => {
    const want: Record<string, [string, string]> = {
      bn: ['সকাল 9', 'বিকেল 5:35'],
      mr: ['सकाळी 9', 'संध्याकाळी 5:35'],
      te: ['ఉదయం 9', 'సాయంత్రం 5:35'],
      ta: ['காலை 9', 'மாலை 5:35'],
      gu: ['સવારે 9', 'સાંજે 5:35'],
      kn: ['ಬೆಳಗ್ಗೆ 9', 'ಸಂಜೆ 5:35'],
      ml: ['രാവിലെ 9', 'വൈകുന്നേരം 5:35'],
      pa: ['ਸਵੇਰੇ 9', 'ਸ਼ਾਮੀਂ 5:35'],
    };
    for (const [loc, [hour, time]] of Object.entries(want)) {
      await setLocale(loc as 'bn');
      expect(fmtHour(9)).toBe(hour);
      expect(fmtTime(EVENING)).toBe(time);
      expect(fmtLongDate(EVENING)).toContain(`, ${time}`);
      expect(fmtLongDate(EVENING)).toMatch(/(?=.*29)(?=.*2026)/);
      expect(t('library.organizeAi', { count: 1_234_567 })).toContain('12,34,567');
    }
  });

  it('writes Bengali months and hours the usual way', async () => {
    await setLocale('bn');
    expect(fmtMonthDay(new Date(2026, 11, 9))).toBe('9 ডিসেম্বর');
    expect(fmtShortDate(Date.now() - 2 * 3_600_000)).toBe('2 ঘণ্টা');
  });
});

describe('the length of a video', () => {
  it('has hours from the first one on', () => {
    expect([45, 605, 3599, 3605, 7965].map((s) => fmtDuration(s * 1000))).toEqual(['0:45', '10:05', '59:59', '1:00:05', '2:12:45']);
  });
});
