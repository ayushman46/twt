/**
 * Locale-aware formatting. Follows the active UI language (see @/i18n):
 * Indian languages and en-IN get Indian grouping (1,23,456) and lakh/crore
 * compact numbers; dates use the language's month and weekday names.
 * Intl formatters are cached per locale.
 */
import { getFormatLocale, getLocale, numberFormat, t } from '@/i18n/core';

const DAY = 86_400_000;

/* ----------------------------------------------------------- Numbers */

/** Locales whose CLDR compact form uses million/billion instead of lakh/crore. */
const LAKH_WORDS: Record<string, { lakh: [string, string]; crore: [string, string] }> = {
  te: { lakh: ['లక్ష', 'లక్షలు'], crore: ['కోటి', 'కోట్లు'] },
  ta: { lakh: ['லட்சம்', 'லட்சம்'], crore: ['கோடி', 'கோடி'] },
  kn: { lakh: ['ಲಕ್ಷ', 'ಲಕ್ಷ'], crore: ['ಕೋಟಿ', 'ಕೋಟಿ'] },
  ml: { lakh: ['ലക്ഷം', 'ലക്ഷം'], crore: ['കോടി', 'കോടി'] },
};

/** "1.2K", "1.2L", "3.4Cr", "1.2 लाख", "3.4 करोड़" — numbers under 1,000 stay exact. */
export function fmtCompact(n: number): string {
  if (n < 1000) return String(n);
  const loc = getLocale();
  if (loc === 'en') return numberFormat({ notation: 'compact', maximumFractionDigits: 1 }).format(n);
  const words = LAKH_WORDS[loc];
  if (words && n >= 100_000) {
    const crore = n >= 10_000_000;
    const v = n / (crore ? 10_000_000 : 100_000);
    const [one, many] = crore ? words.crore : words.lakh;
    return `${numberFormat({ maximumFractionDigits: 1 }).format(v)} ${v === 1 ? one : many}`;
  }
  // Long forms read naturally in Indian languages: "1.2 हज़ार", "3.4 करोड़".
  return numberFormat({ notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 1 }).format(n);
}

/** Full number with grouping: 1,234,567 (en-US) or 12,34,567 (Indian). */
export function fmtNumber(n: number): string {
  return getLocale() === 'en' ? numberFormat().format(n) : numberFormat(undefined, 'en-IN').format(n);
}

/* ------------------------------------------------------------- Dates */

const dateFormats = new Map<string, Intl.DateTimeFormat>();

/** Cached Intl.DateTimeFormat for the active locale (or `loc`). */
export function dateFormat(options: Intl.DateTimeFormatOptions, loc = getFormatLocale()): Intl.DateTimeFormat {
  const id = `${loc}|${JSON.stringify(options)}`;
  let f = dateFormats.get(id);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(loc, options);
    } catch {
      f = new Intl.DateTimeFormat('en-US', options);
    }
    dateFormats.set(id, f);
  }
  return f;
}

/** A time `Date` can hold. Intl throws on anything else, and one damaged post must not take a whole screen down. */
export const isValidTime = (ms: number | Date): boolean => !Number.isNaN(new Date(ms).getTime());

/** A time something can have happened on X, which opened in 2006. */
export const isXTime = (ms: number): boolean => ms >= Date.UTC(2006, 0, 1) && isValidTime(ms);

/** For `<time dateTime>`: nothing for an impossible time, where toISOString would throw. */
export const isoTime = (ms: number): string | undefined => (isValidTime(ms) ? new Date(ms).toISOString() : undefined);

export function fmtDate(ms: number | Date, options: Intl.DateTimeFormatOptions): string {
  if (!isValidTime(ms)) return '';
  const loc = getLocale();
  if (loc === 'hi') return fmtHindi(ms, options);
  return loc in DAY_PERIODS ? fmtIndian(ms, options, loc) : dateFormat(options).format(ms);
}

/*
 * Time-of-day words for the other Indian languages: [first hour, word], in order. CLDR puts the word
 * after the hour in most of them ("10 ఉదయం"), writes "PM" in clock times, and in Telugu and Kannada
 * calls 5 AM night and 5 PM afternoon. People say "ఉదయం 10", "సాయంత్రం 5:35".
 */
const DAY_PERIODS: Record<string, Array<[number, string]>> = {
  bn: [[0, 'রাত'], [4, 'ভোর'], [6, 'সকাল'], [12, 'দুপুর'], [15, 'বিকেল'], [18, 'সন্ধ্যা'], [20, 'রাত']],
  mr: [[0, 'रात्री'], [4, 'सकाळी'], [12, 'दुपारी'], [16, 'संध्याकाळी'], [20, 'रात्री']],
  te: [[0, 'రాత్రి'], [4, 'ఉదయం'], [12, 'మధ్యాహ్నం'], [16, 'సాయంత్రం'], [19, 'రాత్రి']],
  ta: [[0, 'இரவு'], [4, 'காலை'], [12, 'மதியம்'], [16, 'மாலை'], [19, 'இரவு']],
  gu: [[0, 'રાત્રે'], [4, 'સવારે'], [12, 'બપોરે'], [16, 'સાંજે'], [20, 'રાત્રે']],
  kn: [[0, 'ರಾತ್ರಿ'], [4, 'ಬೆಳಗ್ಗೆ'], [12, 'ಮಧ್ಯಾಹ್ನ'], [16, 'ಸಂಜೆ'], [19, 'ರಾತ್ರಿ']],
  ml: [[0, 'രാത്രി'], [4, 'പുലർച്ചെ'], [6, 'രാവിലെ'], [12, 'ഉച്ചയ്ക്ക്'], [16, 'വൈകുന്നേരം'], [19, 'രാത്രി']],
  pa: [[0, 'ਰਾਤੀਂ'], [4, 'ਸਵੇਰੇ'], [12, 'ਦੁਪਹਿਰੇ'], [16, 'ਸ਼ਾਮੀਂ'], [20, 'ਰਾਤੀਂ']],
};

function dayPeriod(hour: number, loc: string): string {
  let word = '';
  for (const [from, w] of DAY_PERIODS[loc]!) if (hour >= from) word = w;
  return word;
}

function fmtIndian(ms: number | Date, options: Intl.DateTimeFormatOptions, loc: string): string {
  const { timeStyle, hour, minute, ...date } = options;
  // Bengali abbreviates months with a visarga ("ডিসেঃ"), which nobody writes: name the month in full.
  if (loc === 'bn' && date.month === 'short') date.month = 'long';
  if (loc === 'bn' && date.dateStyle === 'medium') date.dateStyle = 'long';
  const hasTime = timeStyle !== undefined || hour !== undefined;
  // 24-hour clocks and seconds have no time-of-day wording.
  if (!hasTime || date.second !== undefined || date.hour12 === false || date.hourCycle === 'h23' || date.hourCycle === 'h24') return dateFormat({ ...options, ...date }).format(ms);
  const clock = clockParts(ms, options.timeZone);
  const time = `${dayPeriod(clock.hour, loc)} ${h12(clock.hour)}${timeStyle !== undefined || minute !== undefined ? `:${pad2(clock.minute)}` : ''}`;
  const hasDate = date.dateStyle ?? date.weekday ?? date.year ?? date.month ?? date.day;
  return hasDate === undefined ? time : `${dateFormat(date).format(ms)}, ${time}`;
}

/*
 * Hindi as people read it. CLDR's Hindi abbreviates months with the ॰ sign
 * ("अक्तू॰"), writes "5:35 pm" and has no time-of-day words; everyday Hindi
 * says "29 अक्टूबर, शाम 5:35". Dates are assembled from parts here so every
 * caller of fmtDate gets the same wording.
 */
const HI_MONTHS = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const HI_MONTHS_SHORT = ['जन', 'फ़र', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुल', 'अग', 'सित', 'अक्टू', 'नव', 'दिस'];
/** Hindi date styles: months in full ("29 अक्टूबर 2026"), never "29 अक्तू॰ 2026". */
const HI_DATE_STYLE: Record<NonNullable<Intl.DateTimeFormatOptions['dateStyle']>, Intl.DateTimeFormatOptions> = {
  full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  long: { day: 'numeric', month: 'long', year: 'numeric' },
  medium: { day: 'numeric', month: 'long', year: 'numeric' },
  short: { day: 'numeric', month: 'numeric', year: '2-digit' },
};

/** Time of day for an hour (0–23): रात 12–3, सुबह 4–11, दोपहर 12–3, शाम 4–7, रात 8–11. */
export function hindiDayPeriod(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 4 && h < 12) return 'सुबह';
  if (h >= 12 && h < 16) return 'दोपहर';
  if (h >= 16 && h < 20) return 'शाम';
  return 'रात';
}

const h12 = (h: number) => (h % 12 === 0 ? 12 : h % 12);
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Wall-clock hour, minute and month in a zone (en-US numbers, so parsing is safe). */
function clockParts(ms: number | Date, timeZone?: string): { hour: number; minute: number; month: number } {
  const p: Record<string, number> = {};
  for (const x of dateFormat({ hour: 'numeric', minute: 'numeric', month: 'numeric', hourCycle: 'h23', timeZone }, 'en-US').formatToParts(ms)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { hour: (p.hour ?? 0) % 24, minute: p.minute ?? 0, month: (p.month ?? 1) - 1 };
}

function fmtHindi(ms: number | Date, options: Intl.DateTimeFormatOptions): string {
  const { dateStyle, timeStyle, ...rest } = options;
  const o: Intl.DateTimeFormatOptions = { ...(dateStyle ? HI_DATE_STYLE[dateStyle] : null), ...(timeStyle ? { hour: 'numeric', minute: '2-digit' } : null), ...rest };
  // 24-hour clocks and seconds have no day-period wording: Intl handles them, months still fixed.
  const ownTime = o.hour !== undefined && o.hour12 !== false && o.hourCycle !== 'h23' && o.hourCycle !== 'h24' && o.second === undefined;
  const { hour, minute, dayPeriod: _dp, hour12: _h12, hourCycle: _hc, ...dateOnly } = o;
  const hasDate = dateOnly.weekday !== undefined || dateOnly.era !== undefined || dateOnly.year !== undefined || dateOnly.month !== undefined || dateOnly.day !== undefined;
  const clock = clockParts(ms, o.timeZone);
  let date = '';
  if (hasDate || !ownTime) {
    const parts = dateFormat(ownTime ? dateOnly : o).formatToParts(ms);
    date = parts
      .map((p) => {
        // With a day the month is written out ("16 नवंबर": Hindi month names are short); alone, on a chart axis, it may be clipped ("नव").
        if (p.type === 'month' && (o.month === 'long' || o.month === 'short')) return (o.month === 'long' || o.day !== undefined ? HI_MONTHS : HI_MONTHS_SHORT)[clock.month]!;
        if (p.type === 'dayPeriod') return hindiDayPeriod(clock.hour);
        return p.value.replace(/॰/g, '');
      })
      .join('')
      .trim();
    if (!ownTime) return date;
  }
  const time = `${hindiDayPeriod(clock.hour)} ${h12(clock.hour)}${minute !== undefined ? `:${pad2(clock.minute)}` : ''}`;
  return hour !== undefined && date ? `${date}, ${time}` : time;
}

/**
 * An hour of the day: "1 AM" in English ("01:00" where the clock has 24 hours: a bare "01" is no time), "रात 1" / "शाम 6" in Hindi (callers
 * add "बजे" in sentences), "ఉదయం 10" in other Indian languages.
 */
export function fmtHour(h: number): string {
  const loc = getLocale();
  if (loc === 'en') return hour12() ? dateFormat({ hour: 'numeric' }).format(new Date(2020, 0, 1, h)) : `${pad2(h)}:00`;
  if (loc === 'hi') return `${hindiDayPeriod(h)} ${h12(h)}`;
  return `${dayPeriod(h, loc)} ${h12(h)}`;
}

/** Whether the active locale says hours with AM and PM. */
export const hour12 = (): boolean => dateFormat({ hour: 'numeric' }).resolvedOptions().hour12 === true;

function isThisYear(ms: number): boolean {
  return new Date(ms).getFullYear() === new Date().getFullYear();
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "Mar 4" / "4 मार्च", "16 नवंबर" */
export function fmtMonthDay(ms: number | Date): string {
  return fmtDate(ms, { month: 'short', day: 'numeric' });
}

/** A month as a heading: "December", with the year when it is not this one ("December 2025"). */
export function fmtMonthHeading(ms: number): string {
  return fmtDate(ms, isThisYear(ms) ? { month: 'long' } : { month: 'long', year: 'numeric' });
}

/** "Saturday, October 24" / "शनिवार, 24 अक्तूबर" */
export function fmtWeekdayDate(ms: number | Date): string {
  return fmtDate(ms, { weekday: 'long', month: 'long', day: 'numeric' });
}

/** "3:45 PM" / "3:45 pm" */
export function fmtTime(ms: number | Date): string {
  return fmtDate(ms, { hour: 'numeric', minute: '2-digit' });
}

/** Hindi duration words: nominative for "23 घंटे" on cards, oblique before पहले/में ("1 घंटे पहले"). */
const HI_UNIT: Record<'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year', { one: string; many: string; oblique: string }> = {
  second: { one: 'सेकंड', many: 'सेकंड', oblique: 'सेकंड' },
  minute: { one: 'मिनट', many: 'मिनट', oblique: 'मिनट' },
  hour: { one: 'घंटा', many: 'घंटे', oblique: 'घंटे' },
  day: { one: 'दिन', many: 'दिन', oblique: 'दिन' },
  week: { one: 'हफ़्ता', many: 'हफ़्ते', oblique: 'हफ़्ते' },
  month: { one: 'महीना', many: 'महीने', oblique: 'महीने' },
  year: { one: 'साल', many: 'साल', oblique: 'साल' },
};

/** Kannada units without the case ending Intl adds ("1 ಗಂಟೆಯು"). */
const KN_UNIT = { minute: 'ನಿಮಿಷ', hour: 'ಗಂಟೆ', day: 'ದಿನ' };

/** Intl spells hour "ঘন্টা" and says "পূর্বে"; the app's Bengali uses the standard "ঘণ্টা" and the spoken "আগে". */
const bengali = (s: string) => (getLocale() === 'bn' ? s.replace('ঘন্টা', 'ঘণ্টা').replace('পূর্বে', 'আগে') : s);

/** "2h", "3d", "Mar 4", "Mar 4, 2023" — like X's timestamps ("2 घंटे", "4 मार्च"). */
export function fmtShortDate(ms: number): string {
  if (!isValidTime(ms)) return '';
  const diff = Date.now() - ms;
  if (diff < 0) return fmtMonthDay(ms);
  if (diff < 60_000) return t('time.now');
  const loc = getLocale();
  // Short units in Indian languages are clipped words ("2 ता", "3 மாத."): write them out.
  const unitDisplay = loc === 'en' ? 'narrow' : 'long';
  const unit = (u: 'minute' | 'hour' | 'day', n: number) => (loc === 'hi' ? `${fmtNumber(n)} ${n === 1 ? HI_UNIT[u].one : HI_UNIT[u].many}` : loc === 'kn' ? `${fmtNumber(n)} ${KN_UNIT[u]}` : bengali(numberFormat({ style: 'unit', unit: u, unitDisplay }).format(n)));
  if (diff < 3_600_000) return unit('minute', Math.floor(diff / 60_000));
  if (diff < DAY) return unit('hour', Math.floor(diff / 3_600_000));
  if (diff < 7 * DAY) return unit('day', Math.floor(diff / DAY));
  return isThisYear(ms) ? fmtMonthDay(ms) : fmtDate(ms, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "Mar 4, 2023, 3:45 PM" / "4 मार्च 2023, दोपहर 3:45" */
export function fmtLongDate(ms: number): string {
  return fmtDate(ms, { dateStyle: 'medium', timeStyle: 'short' });
}

const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

/** Punjabi: one and many. */
const PA_AGO = { second: ['ਸਕਿੰਟ', 'ਸਕਿੰਟ'], minute: ['ਮਿੰਟ', 'ਮਿੰਟ'], hour: ['ਘੰਟਾ', 'ਘੰਟੇ'], day: ['ਦਿਨ', 'ਦਿਨ'], month: ['ਮਹੀਨਾ', 'ਮਹੀਨੇ'], year: ['ਸਾਲ', 'ਸਾਲ'] } as const;

function relative(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  if (getLocale() === 'hi' && unit in HI_UNIT) {
    // "5 महीने पहले", "1 साल पहले" (CLDR says "5 माह पहले", "1 वर्ष पहले").
    const n = Math.abs(value);
    return `${fmtNumber(n)} ${HI_UNIT[unit as keyof typeof HI_UNIT].oblique} ${value < 0 || Object.is(value, -0) ? 'पहले' : 'में'}`;
  }
  // Chrome ships no Punjabi for this: Intl answers "-2 h".
  const pa = getLocale() === 'pa' && value <= 0 ? PA_AGO[unit as keyof typeof PA_AGO] : undefined;
  if (pa) return `${fmtNumber(-value)} ${value === -1 ? pa[0] : pa[1]} ਪਹਿਲਾਂ`;
  const loc = getFormatLocale();
  let f = relativeFormats.get(loc);
  if (!f) {
    try {
      f = new Intl.RelativeTimeFormat(loc, { numeric: 'always' });
    } catch {
      f = new Intl.RelativeTimeFormat('en-US', { numeric: 'always' });
    }
    relativeFormats.set(loc, f);
  }
  return bengali(f.format(value, unit));
}

/** "today at 3:45 PM", "yesterday at …", "3 days ago" / "आज 3:45 pm पर", "3 दिन पहले". */
export function fmtRelative(ms: number): string {
  if (!isValidTime(ms)) return '';
  const today = startOfDay(Date.now());
  // By the calendar, not 24 hours either way: a day is an hour longer or shorter when the clocks change.
  const day = new Date(today);
  const tomorrow = startOfDay(day.setDate(day.getDate() + 1));
  const yesterday = startOfDay(day.setDate(day.getDate() - 2));
  if (ms >= today && ms < tomorrow) return t('time.todayAt', { time: fmtTime(ms) });
  if (ms >= yesterday && ms < today) return t('time.yesterdayAt', { time: fmtTime(ms) });
  const diff = Date.now() - ms;
  const abs = Math.abs(diff);
  const sign = diff >= 0 ? -1 : 1;
  if (abs < 60_000) return relative(sign * Math.round(abs / 1000), 'second');
  if (abs < 3_600_000) return relative(sign * Math.round(abs / 60_000), 'minute');
  if (abs < DAY) return relative(sign * Math.round(abs / 3_600_000), 'hour');
  if (abs < 30 * DAY) return relative(sign * Math.round(abs / DAY), 'day');
  if (abs < 365 * DAY) return relative(sign * Math.max(1, Math.round(abs / (30.44 * DAY))), 'month');
  return relative(sign * Math.max(1, Math.round(abs / (365.25 * DAY))), 'year');
}

/**
 * How long ago something happened, for status lines ("Synced 2 hours ago").
 * Earlier today is relative ("just now", "5 minutes ago", "2 hours ago"): a clock time
 * makes the reader do the subtraction. Older than today falls back to fmtRelative
 * ("yesterday at 5:40 PM", "3 days ago").
 */
export function fmtAgo(ms: number, now = Date.now()): string {
  const diff = now - ms;
  if (ms < startOfDay(now) || diff < 0) return fmtRelative(ms);
  if (diff < 60_000) return t('time.justNow');
  if (diff < 3_600_000) return relative(-Math.floor(diff / 60_000), 'minute');
  return relative(-Math.floor(diff / 3_600_000), 'hour');
}

/** fmtAgo where there is room for two or three words: "20 hours ago", never "yesterday at 12:28 PM". */
export function fmtAgoShort(ms: number, now = Date.now()): string {
  const diff = now - ms;
  // Just now, in the future, or long ago: fmtAgo is short enough.
  if (diff < 60_000 || diff >= 30 * DAY) return fmtAgo(ms, now);
  if (diff < 3_600_000) return relative(-Math.floor(diff / 60_000), 'minute');
  if (diff < DAY) return relative(-Math.floor(diff / 3_600_000), 'hour');
  return relative(-Math.floor(diff / DAY), 'day');
}

export function fmtDuration(ms?: number): string {
  if (!ms) return '';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${pad2(m)}` : m}:${pad2(s % 60)}`;
}

/** English-only pluralizer kept for older callers; UI code uses t('…', { count }). */
export function plural(n: number, one: string, many = one + 's'): string {
  return `${fmtNumber(n)} ${n === 1 ? one : many}`;
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return t('greeting.night');
  if (h < 12) return t('greeting.morning');
  if (h < 18) return t('greeting.afternoon');
  return t('greeting.evening');
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => Array.from(w)[0] ?? '')
      .join('')
      .toUpperCase() || '?'
  );
}

/**
 * A picture or video from X's own servers, or one that ships with twtdash (sample posts). Loading one from anywhere
 * else would tell that server who looks at a post and when. The CSP in wxt.config.ts allows the same hosts.
 */
export const isXMedia = (v: unknown): v is string => typeof v === 'string' && /^(?:https:\/\/(?:[\w-]+\.)+twimg\.com\/[^\s<>()[\]"'\\]+|\/demo\/[\w-]+\.webp)$/i.test(v);

/** Larger avatar variant from X's CDN; '' (initials instead) for an address that is not X's. */
export function avatarUrl(url: string, size: 'normal' | 'bigger' | '200x200' | '400x400' = 'bigger'): string {
  return isXMedia(url) ? url.replace(/_(normal|bigger|mini|200x200|400x400)\./, `_${size}.`) : '';
}

/** X image URL at a given size. */
export function mediaUrl(url: string, name: 'small' | 'medium' | 'large' | 'orig' = 'medium'): string {
  if (!url.includes('pbs.twimg.com')) return url;
  if (url.includes('name=')) return url.replace(/name=\w+/, `name=${name}`);
  const m = url.match(/^(.*)\.(jpg|jpeg|png|webp)$/i);
  return m ? `${m[1]}?format=${m[2]!.toLowerCase() === 'png' ? 'png' : 'jpg'}&name=${name}` : url;
}
