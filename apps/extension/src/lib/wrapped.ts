/**
 * "Wrapped" — a year-in-review of the user's saved posts.
 *
 * Pure and synchronous: one pass over the library plus small post-passes over
 * per-day buckets, so 50k posts take a few milliseconds. All calendar maths
 * (days, hours, weekdays, months, streaks) uses the user's local time zone —
 * or an explicit IANA zone, which the tests use to check IST vs UTC edges.
 *
 * A post whose save time X never gave counts under "all time" and in no claim
 * about when (lib/saved-time). What stands out is decided in lib/habits, the
 * same tests Insights uses, so the two pages cannot disagree.
 */
import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_ID } from '@twtdash/shared';
import { clearPeak, neverOpened, RANK_MIN, WHEN_MIN, whenCounter, type When } from './habits';
import { savedTimeKnown } from './saved-time';
import type { Bookmark } from './types';

export type WrappedPeriod = 'year' | '12m' | '30d' | 'all';

export const WRAPPED_PERIODS: WrappedPeriod[] = ['year', '12m', '30d', 'all'];

/** Below this many saves in a period there is not enough to tell a story. */
export const WRAPPED_MIN_POSTS = 5;

// Kept local (not lib/format) so this module stays pure and dependency-free.
const numberFmt = new Intl.NumberFormat();
const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const fmtNumber = (n: number) => numberFmt.format(n);
const fmtCompact = (n: number) => (n < 1000 ? String(n) : compactFmt.format(n));

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));

/** "12 AM", "9 AM", "11 PM". */
export function hourLabel(h: number): string {
  const x = ((h % 24) + 24) % 24;
  return `${x % 12 === 0 ? 12 : x % 12} ${x < 12 ? 'AM' : 'PM'}`;
}

/* ------------------------------------------------------------------------ */
/* Calendar helpers (time-zone aware, allocation-free on the hot path)       */
/* ------------------------------------------------------------------------ */

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Minutes east of UTC at instant `ts`. */
export type OffsetFn = (ts: number) => number;

/**
 * Offset function for a time zone (default: the runtime's local zone).
 * Offsets are cached per UTC week; a week whose two ends disagree (a DST
 * change) is resolved per day, and the transition day per instant. Intl
 * lookups are slow (~20-40µs), so 50k saves over years need only a few
 * hundred of them.
 */
export function makeOffsetFn(timeZone?: string): OffsetFn {
  let raw: OffsetFn;
  // Probe only instants Date/Intl handle: a week probe next to the last valid date (8.64e15)
  // throws, local time past it is NaN, Intl prints BCE years without a sign and Date.UTC
  // reads years < 100 as 19xx. Offsets that far out are local mean time anyway.
  const valid = (ts: number) => Math.max(-59_011_459_200_000, Math.min(8.64e15 - DAY, ts));
  if (!timeZone) {
    raw = (ts) => -new Date(valid(ts)).getTimezoneOffset();
  } else {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    raw = (input) => {
      const ts = valid(input);
      const parts = fmt.formatToParts(ts);
      const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
      return Math.round((asUtc - (ts - mod(ts, 1000))) / MIN);
    };
  }
  const WEEK = 7 * DAY;
  const at = new Map<number, number>();
  const rawAt = (t: number) => {
    let v = at.get(t);
    if (v === undefined) at.set(t, (v = raw(t)));
    return v;
  };
  const weeks = new Map<number, number>();
  let lastWeek = NaN;
  let lastOff = 0;
  return (ts) => {
    const w = Math.floor(ts / WEEK);
    if (w === lastWeek) return lastOff;
    let o = weeks.get(w);
    if (o === undefined) {
      const a = rawAt(w * WEEK);
      o = a === rawAt((w + 1) * WEEK) ? a : NaN;
      weeks.set(w, o);
    }
    if (!Number.isNaN(o)) {
      lastWeek = w;
      lastOff = o;
      return o;
    }
    const day = Math.floor(ts / DAY);
    const a = rawAt(day * DAY);
    return a === rawAt((day + 1) * DAY) ? a : raw(ts);
  };
}

/** Civil date (proleptic Gregorian) from days since 1970-01-01. Month is 1-12. */
export function civilFromDays(z: number): { y: number; m: number; d: number } {
  const zz = z + 719468;
  const era = Math.floor(zz / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
}

/** Days since 1970-01-01 for a civil date (month 1-12). */
export function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Local day index (days since 1970-01-01 in the zone) of an instant. */
export function localDay(ts: number, offset: OffsetFn): number {
  return Math.floor((ts + offset(ts) * MIN) / DAY);
}

/** UTC instant of local midnight starting local day `day`. */
function localMidnight(day: number, offset: OffsetFn): number {
  const local = day * DAY;
  const guess = local - offset(local) * MIN;
  return local - offset(guess) * MIN;
}

function dayLabel(day: number, withYear = false): string {
  const { y, m, d } = civilFromDays(day);
  return withYear ? `${MONTHS_SHORT[m - 1]} ${d}, ${y}` : `${MONTHS_SHORT[m - 1]} ${d}`;
}

/* ------------------------------------------------------------------------ */
/* Periods                                                                   */
/* ------------------------------------------------------------------------ */

export interface PeriodRange {
  start: number;
  /** Exclusive. */
  end: number;
  prevStart: number;
  prevEnd: number;
  /** "2026", "Last 12 months"… */
  label: string;
  /** Comparison phrase: "this time last year" (also for 12 months), "2025" (for a finished year), "the 30 days before". */
  prevLabel: string | null;
  /** The calendar year the 'year' period stands for (also set for the other periods, for its tab). */
  year: number;
  /** That year is over: it is compared with the whole year before. */
  yearFinished: boolean;
}

/** `year` picks the calendar year of the 'year' period; without it, the current one. */
export function periodRange(period: WrappedPeriod, now: number, offset: OffsetFn, pickedYear?: number): PeriodRange {
  const today = localDay(now, offset);
  const thisYear = civilFromDays(today).y;
  const year = pickedYear ?? thisYear;
  const yearFinished = year < thisYear;
  const base = { year, yearFinished };
  if (period === 'year') {
    const start = localMidnight(daysFromCivil(year, 1, 1), offset);
    const end = localMidnight(daysFromCivil(year + 1, 1, 1), offset);
    const prevStart = localMidnight(daysFromCivil(year - 1, 1, 1), offset);
    return {
      ...base,
      start,
      end,
      prevStart,
      prevEnd: yearFinished ? start : prevStart + Math.max(0, now - start),
      label: String(year),
      prevLabel: yearFinished ? String(year - 1) : 'this time last year',
    };
  }
  if (period === '12m') {
    // This month and the eleven before it, whole, as in Insights: the same total, and no month cut short in the chart.
    // A year earlier the same span ends at the same point of its month.
    const { m, d } = civilFromDays(today);
    const first = (back: number) => {
      const key = thisYear * 12 + (m - 1) - back;
      return localMidnight(daysFromCivil(Math.floor(key / 12), mod(key, 12) + 1, 1), offset);
    };
    const start = first(11);
    const yearAgo = localMidnight(daysFromCivil(thisYear - 1, m, d), offset) + (now - localMidnight(today, offset));
    return { ...base, start, end: now + 1, prevStart: first(23), prevEnd: Math.min(yearAgo, start), label: 'Last 12 months', prevLabel: 'this time last year' };
  }
  if (period === '30d') {
    // Whole local days, today included, so the total and the chart cover the same saves.
    const start = localMidnight(today - 29, offset);
    return { ...base, start, end: now + 1, prevStart: localMidnight(today - 59, offset), prevEnd: start, label: 'Last 30 days', prevLabel: 'the 30 days before' };
  }
  return { ...base, start: -Infinity, end: Infinity, prevStart: 0, prevEnd: 0, label: 'All time', prevLabel: null };
}

/** X launched in 2006: an older date is corrupt. */
const FIRST_YEAR = 2006;

/** Wrapped is about bookmarks: a post that is only a like is left out. One removed from X but kept has no source left, and stays. */
export const isLikeOnly = (b: Pick<Bookmark, 'sources'>): boolean => b.sources.length === 1 && b.sources[0] === 'like';

export interface WrappedYear {
  year: number;
  count: number;
}

/** Calendar years to offer in a year picker, newest first: every year with saves, and always the current one. */
export function wrappedYears(bookmarks: readonly Bookmark[], now = Date.now(), timeZone?: string): WrappedYear[] {
  const offset = makeOffsetFn(timeZone);
  const thisYear = civilFromDays(localDay(now, offset)).y;
  const counts = new Map<number, number>([[thisYear, 0]]);
  for (const b of bookmarks) {
    if (!savedTimeKnown(b)) continue;
    const { y } = civilFromDays(localDay(b.savedAt, offset));
    if (y >= FIRST_YEAR && y <= thisYear) counts.set(y, (counts.get(y) ?? 0) + 1);
  }
  return [...counts].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
}

/**
 * The year the 'year' period opens on. All through January that is the year
 * that just ended (when it has enough saves for a story): this is when people
 * look back at it and share it.
 */
function defaultYear(bookmarks: readonly Bookmark[], now: number, offset: OffsetFn): number {
  const { y, m } = civilFromDays(localDay(now, offset));
  if (m !== 1) return y;
  const { start, end } = periodRange('year', now, offset, y - 1);
  let n = 0;
  for (const b of bookmarks) if (b.savedAt >= start && b.savedAt < end && savedTimeKnown(b) && ++n >= WRAPPED_MIN_POSTS) return y - 1;
  return y;
}

/** Saves per period — cheap enough to pick a sensible default period. `year` as in WrappedOptions. */
export function countByPeriod(bookmarks: readonly Bookmark[], now = Date.now(), timeZone?: string, year?: number): Record<WrappedPeriod, number> {
  const offset = makeOffsetFn(timeZone);
  const picked = year ?? defaultYear(bookmarks, now, offset);
  const ranges = WRAPPED_PERIODS.map((p) => periodRange(p, now, offset, picked));
  const out: Record<WrappedPeriod, number> = { year: 0, '12m': 0, '30d': 0, all: 0 };
  for (const b of bookmarks) {
    if (!savedTimeKnown(b)) {
      out.all++;
      continue;
    }
    const t = b.savedAt;
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i]!;
      if (t >= r.start && t < r.end) out[WRAPPED_PERIODS[i]!]++;
    }
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* Personas                                                                  */
/* ------------------------------------------------------------------------ */

export type PersonaId =
  | 'fresh'
  | 'hoarder'
  | 'night-owl'
  | 'early-bird'
  | 'completionist'
  | 'weekend'
  | 'prompt'
  | 'builder'
  | 'aesthete'
  | 'market'
  | 'learner'
  | 'optimizer'
  | 'sports'
  | 'culture'
  | 'news'
  | 'polymath';

export interface PersonaDef {
  id: PersonaId;
  name: string;
  emoji: string;
  /** Witty one-liner. */
  line: string;
}

export interface Persona extends PersonaDef {
  /** Why this persona, in plain words ("62% of your saves were…"). */
  reason: string;
  /** The same reason as a message id and values, for the dashboard's language. */
  why: PersonaWhy;
}

export type PersonaWhyKey = 'fewSaves' | 'firstSave' | `group.${Group}` | 'hoarder' | 'nightOwl' | 'earlyBird' | 'completionist' | 'weekend' | 'polymath' | 'polymathAll' | 'mixed';

export interface PersonaWhy {
  key: PersonaWhyKey;
  vars: Record<string, number | string>;
}

/** Order doubles as the tie-breaker: earlier wins on equal strength. */
export const PERSONAS: Record<PersonaId, PersonaDef> = {
  fresh: { id: 'fresh', name: 'The Fresh Start', emoji: '🌱', line: 'Every legendary library starts with a single bookmark.' },
  hoarder: { id: 'hoarder', name: 'The Hoarder', emoji: '🐉', line: 'Dragon energy: guarding a mountain of posts you’ll “definitely read later”.' },
  'night-owl': { id: 'night-owl', name: 'The Night Owl Researcher', emoji: '🦉', line: 'While the city sleeps, you’re three threads deep.' },
  'early-bird': { id: 'early-bird', name: 'The Early Bird', emoji: '🌅', line: 'You do much of your saving early in the day.' },
  completionist: { id: 'completionist', name: 'The Completionist', emoji: '🏆', line: 'Most of what you save, you go back and open.' },
  weekend: { id: 'weekend', name: 'The Weekend Scholar', emoji: '🛋️', line: 'Weekdays are for work. Weekends are for tabs, threads and deep dives.' },
  prompt: { id: 'prompt', name: 'The AI Collector', emoji: '🤖', line: 'AI comes up in your saves more than most topics.' },
  builder: { id: 'builder', name: 'The Builder', emoji: '🛠️', line: 'You don’t bookmark posts. You bookmark future side projects.' },
  aesthete: { id: 'aesthete', name: 'The Aesthete', emoji: '🎨', line: 'Kerning, colour, craft — your bookmarks could pass a design review.' },
  market: { id: 'market', name: 'The Market Mind', emoji: '📈', line: 'Charts, cap tables and conviction. You read the market before it reads you.' },
  learner: { id: 'learner', name: 'The Lifelong Learner', emoji: '📚', line: 'Your bookmarks are a university with no fees and no exams.' },
  optimizer: { id: 'optimizer', name: 'The Optimizer', emoji: '⚡', line: 'You save a lot about health or productivity.' },
  sports: { id: 'sports', name: 'The Superfan', emoji: '🏏', line: 'Every match, every stat, every hot take — saved before the final whistle.' },
  culture: { id: 'culture', name: 'The Culture Curator', emoji: '🎬', line: 'Memes, movies and moments — you save what the group chat talks about tomorrow.' },
  news: { id: 'news', name: 'The News Hound', emoji: '📰', line: 'First to know, last to log off.' },
  polymath: { id: 'polymath', name: 'The Polymath', emoji: '🧭', line: 'Interested in everything, bored by nothing.' },
};

const PERSONA_ORDER = Object.keys(PERSONAS) as PersonaId[];

export type Group = 'builder' | 'prompt' | 'aesthete' | 'market' | 'learner' | 'optimizer' | 'sports' | 'culture' | 'news';

const GROUP_IDS: Record<Group, string[]> = {
  builder: ['dev', 'ai', 'tools'],
  prompt: ['ai'],
  aesthete: ['design'],
  market: ['finance', 'crypto', 'startups', 'marketing'],
  learner: ['learning', 'science', 'career'],
  optimizer: ['health', 'productivity'],
  sports: ['sports'],
  culture: ['culture', 'humor'],
  news: ['news'],
};

/** Share of saves a group needs to define the persona. */
const GROUP_THRESHOLD: Record<Group, number> = {
  builder: 0.4,
  prompt: 0.3,
  aesthete: 0.25,
  market: 0.35,
  learner: 0.3,
  optimizer: 0.3,
  sports: 0.25,
  culture: 0.3,
  news: 0.25,
};

const GROUP_REASON: Record<Group, string> = {
  builder: 'AI, code and tools',
  prompt: 'about AI',
  aesthete: 'design',
  market: 'money, markets and startups',
  learner: 'learning, science and careers',
  optimizer: 'health and productivity',
  sports: 'sport',
  culture: 'culture and memes',
  news: 'news',
};

/** Custom (user-made) categories join a group by name. */
const CUSTOM_GROUP_RE: Array<[Group, RegExp]> = [
  ['sports', /\b(?:e-?|motor)?sports?\b|cricket|\bipl\b|football|soccer|kabaddi|hockey|tennis|badminton|chess|\bnba\b|\bf1\b/i],
  ['culture', /gaming|games?\b|anime|music|film|movie|cinema|bollywood|meme|comedy|\barts?\b/i],
  ['market', /financ|invest|stock|trading|crypto|money|startup|business|market/i],
  ['builder', /code|coding|program|dev\b|engineer|software|\bai\b|\bml\b|tool/i],
  ['learner', /learn|study|science|book|research|career|job|course|\bedu/i],
  ['optimizer', /health|fitness|gym|workout|nutrition|diet|productiv|habit|mindset/i],
  ['aesthete', /design|\bui\b|\bux\b|typograph|illustrat|photo/i],
  ['news', /news|politic|world|elections?/i],
];

const BUILTIN_IDS = new Set(DEFAULT_CATEGORIES.map((c) => c.id));

function groupsFor(id: string, name: string): Group[] {
  const out: Group[] = [];
  for (const g of Object.keys(GROUP_IDS) as Group[]) if (GROUP_IDS[g].includes(id)) out.push(g);
  if (!out.length && !BUILTIN_IDS.has(id)) {
    const hit = CUSTOM_GROUP_RE.find(([, re]) => re.test(name || id));
    if (hit) out.push(hit[0]);
  }
  return out;
}

export interface PersonaFeatures {
  total: number;
  perDay: number;
  readShare: number;
  /** Share saved 11 PM – 5 AM. */
  nightShare: number;
  /** Share saved 5 AM – 9 AM. */
  morningShare: number;
  /** Share saved on Saturday or Sunday. */
  weekendShare: number;
  /** Which of those are habits rather than chance or one long session (see lib/habits). */
  habit: { night: boolean; morning: boolean; weekend: boolean };
  /** Share per category id (0..1). */
  categoryShares: Record<string, number>;
  /** Display names for custom categories (to group them by name). */
  categoryNames?: Record<string, string>;
}

/** 11 PM to 5 AM is a quarter of the day, so a night owl needs well over 25%. */
const NIGHT_OWL = 0.4;

const pct = (x: number) => Math.round(x * 100);

/** Deterministic archetype from category mix and saving habits. */
export function pickPersona(f: PersonaFeatures): Persona {
  const make = (id: PersonaId, reason: string, why: PersonaWhy): Persona => ({ ...PERSONAS[id], reason, why });
  if (f.total < WRAPPED_MIN_POSTS) {
    return f.total
      ? make('fresh', `Only ${f.total} ${f.total === 1 ? 'save' : 'saves'} so far — plenty of room to grow`, { key: 'fewSaves', vars: { count: f.total } })
      : make('fresh', 'Your story starts with your first save', { key: 'firstSave', vars: {} });
  }

  const groupShare: Record<Group, number> = { builder: 0, prompt: 0, aesthete: 0, market: 0, learner: 0, optimizer: 0, sports: 0, culture: 0, news: 0 };
  // "Other" is what no topic matched, not an interest.
  const shares = Object.entries(f.categoryShares).filter(([id]) => id !== FALLBACK_CATEGORY_ID).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [id, s] of shares) for (const g of groupsFor(id, f.categoryNames?.[id] ?? id)) groupShare[g] += s;
  const maxShare = shares[0]?.[1] ?? 0;
  const diverse = shares.filter(([, s]) => s >= 0.06).length;

  const candidates: Array<{ id: PersonaId; strength: number; reason: string; why: PersonaWhy; category: boolean }> = [];
  for (const g of Object.keys(groupShare) as Group[]) {
    const s = groupShare[g];
    if (s > 0) candidates.push({ id: g, strength: (s / GROUP_THRESHOLD[g]) * (g === 'prompt' ? 1.02 : 1), reason: `${pct(s)}% of your saves were ${GROUP_REASON[g]}`, why: { key: `group.${g}`, vars: { pct: pct(s) } }, category: true });
  }
  if (f.total >= 500 && f.perDay >= 3 && f.readShare < 0.1) {
    const perDay = f.perDay >= 10 ? String(Math.round(f.perDay)) : f.perDay.toFixed(1);
    candidates.push({ id: 'hoarder', strength: 1.25 + Math.min(0.5, (f.perDay - 3) / 10), reason: `${perDay} saves a day, and ${pct(f.readShare) ? `only ${pct(f.readShare)}%` : 'less than 1%'} opened in twtdash`, why: { key: 'hoarder', vars: { perDay, pct: pct(f.readShare) } }, category: false });
  }
  if (f.habit.night && f.nightShare >= NIGHT_OWL) {
    candidates.push({ id: 'night-owl', strength: (f.nightShare / NIGHT_OWL) * 1.1, reason: `${pct(f.nightShare)}% of your saves happened between 11 PM and 5 AM`, why: { key: 'nightOwl', vars: { pct: pct(f.nightShare) } }, category: false });
  }
  if (f.habit.morning && f.morningShare >= 0.3) {
    candidates.push({ id: 'early-bird', strength: (f.morningShare / 0.3) * 1.05, reason: `${pct(f.morningShare)}% of your saves happened before 9 AM`, why: { key: 'earlyBird', vars: { pct: pct(f.morningShare) } }, category: false });
  }
  if (f.total >= 15 && f.readShare >= 0.7) {
    candidates.push({ id: 'completionist', strength: (f.readShare / 0.7) * 1.05, reason: `You opened ${pct(f.readShare)}% of your saves in twtdash`, why: { key: 'completionist', vars: { pct: pct(f.readShare) } }, category: false });
  }
  if (f.habit.weekend && f.weekendShare >= 0.5) {
    candidates.push({ id: 'weekend', strength: f.weekendShare / 0.5, reason: `${pct(f.weekendShare)}% of your saves happened on weekends`, why: { key: 'weekend', vars: { pct: pct(f.weekendShare) } }, category: false });
  }
  if (maxShare < 0.25 && diverse >= 5) {
    candidates.push({ id: 'polymath', strength: 1.05, reason: `${shares.length} different interests, none above ${pct(maxShare)}%`, why: { key: 'polymath', vars: { count: shares.length, pct: pct(maxShare) } }, category: false });
  }

  const rank = (a: (typeof candidates)[number], b: (typeof candidates)[number]) => b.strength - a.strength || PERSONA_ORDER.indexOf(a.id) - PERSONA_ORDER.indexOf(b.id);
  candidates.sort(rank);
  const best = candidates[0];
  if (best && best.strength >= 1) return make(best.id, best.reason, best.why);
  const lean = candidates.find((c) => c.category && c.strength >= 0.75);
  if (lean) return make(lean.id, lean.reason, lean.why);
  const interests = shares.length;
  if (interests < 2) return make('polymath', 'No single topic stands out in your saves yet', { key: 'mixed', vars: {} });
  return make('polymath', `${interests} different interests and no single obsession`, { key: 'polymathAll', vars: { count: interests } });
}

/* ------------------------------------------------------------------------ */
/* Stats                                                                     */
/* ------------------------------------------------------------------------ */

export interface CategoryLike {
  id: string;
  name: string;
  emoji: string;
  color: string;
}

export interface WrappedOptions {
  period: WrappedPeriod;
  /** Calendar year for the 'year' period (see wrappedYears). Default: this year, or in January the one that just ended. */
  year?: number;
  now?: number;
  /** IANA zone; defaults to the runtime's local zone. */
  timeZone?: string;
  /** User categories (names/emoji/colors); built-ins are the fallback. */
  categories?: Iterable<CategoryLike>;
}

export interface WrappedCategory extends CategoryLike {
  count: number;
  share: number;
}

export interface WrappedAuthor {
  handle: string;
  name: string;
  avatar: string;
  verified: boolean;
  count: number;
  share: number;
}

export interface WrappedPost {
  id: string;
  url: string;
  text: string;
  authorName: string;
  authorHandle: string;
  likes: number;
  views: number;
  savedAt: number;
}

export interface WrappedBucket {
  key: string;
  label: string;
  /** Local day number (days since 1970-01-01) of the bucket's first day, for localized labels. */
  day: number;
  count: number;
}

/** Mutually exclusive format buckets (sum = total). */
export interface WrappedMix {
  thread: number;
  article: number;
  media: number;
  link: number;
  text: number;
}

export type FunFactKey =
  | 'weekdayRatio'
  | 'weekdayPower'
  | 'author'
  | 'authorMost'
  | 'growthTimes'
  | 'growthMore'
  | 'growthLess'
  | 'growthTimesYear'
  | 'growthMoreYear'
  | 'growthLessYear'
  | 'bigDay'
  | 'mostLiked'
  | 'reading'
  | 'readingMovies'
  | 'threads'
  | 'threadsMost'
  | 'readRespect'
  | 'readLater'
  | 'night'
  | 'first';

export interface FunFact {
  id: string;
  emoji: string;
  /** English text. */
  text: string;
  /** The same fact as a message id and raw values (`day`/`quiet` are weekdays, 0 = Sunday; `date` is a local day number). */
  key: FunFactKey;
  vars: Record<string, number | string>;
  score: number;
  /** Names an author — hidden when the share card is in private mode. */
  mentionsAuthor?: boolean;
}

export interface WrappedStats {
  period: WrappedPeriod;
  /** "2026", "Last 12 months", "Last 30 days", "All time". */
  label: string;
  /** The calendar year of the 'year' period, whatever the period shown. */
  year: number;
  /** That year is over; `previous.label` is then the year before ("2025"). */
  yearFinished: boolean;
  start: number;
  end: number;
  now: number;
  total: number;
  /** How many of those have a real save time: only they say anything about when. */
  timed: number;
  /** Posts in the library X gave no save time for. They are in `total` for all time only. */
  undated: number;
  /** How many of `total` are archived: Home and the library leave those out, so the story says they are in. */
  archived: number;
  /** Rate of the posts with a known time. */
  perDay: number;
  libraryTotal: number;
  previous: { total: number; label: string; /** Relative change, null when the previous period was empty. */ change: number | null } | null;
  firstSaveEver: number | null;
  firstSaveInPeriod: number | null;
  /** "Jan 2, 2026" in the zone. */
  firstSaveLabel: string | null;
  categories: WrappedCategory[];
  /** Every category with a save, "Other" included. */
  categoryCount: number;
  /** The same without "Other", which is what no topic matched. The one number the story gives. */
  interestCount: number;
  authors: WrappedAuthor[];
  authorCount: number;
  /** Saves per local hour (0-23). */
  hours: number[];
  /** Saves per local weekday, 0 = Sunday. */
  weekdays: number[];
  /** What stands out about when, by the same test as Insights. The busiest* fields are plain maximums and may be ties. */
  when: When;
  /** Whether one month or one day has clearly the most saves, and which column of the timeline does. */
  peak: { month: boolean; day: boolean; bucket?: number };
  busiestHour: { hour: number; label: string; count: number } | null;
  busiestWeekday: { day: number; label: string; count: number } | null;
  busiestMonth: { year: number; month: number; label: string; count: number } | null;
  busiestDay: { day: number; label: string; count: number } | null;
  streak: { days: number; start: number; end: number; startLabel: string; endLabel: string } | null;
  activeDays: number;
  /** Saves per local day (see daysFromCivil); days without one are left out. */
  byDay: ReadonlyMap<number, number>;
  readCount: number;
  readShare: number;
  starred: number;
  mix: WrappedMix;
  mostLiked: WrappedPost | null;
  mostViewed: WrappedPost | null;
  /** These three are shares of `timed`, not of `total`. */
  nightShare: number;
  morningShare: number;
  weekendShare: number;
  readingMinutes: number;
  timeline: { unit: 'day' | 'month' | 'year'; buckets: WrappedBucket[] };
  persona: Persona;
  /** The three strongest facts (share image, share text). */
  funFacts: FunFact[];
  /** Every fact that applies, strongest first; the story picks the ones it has not already shown (see storyFacts). */
  allFacts: FunFact[];
}

function toPost(b: Bookmark): WrappedPost {
  return {
    id: b.id,
    url: b.url,
    text: b.text || b.article?.title || b.card?.title || '',
    authorName: b.author.name,
    authorHandle: b.author.handle,
    likes: b.metrics?.likes ?? 0,
    views: b.metrics?.views ?? 0,
    savedAt: Number.isFinite(b.savedAt) ? b.savedAt : b.createdAt,
  };
}

/** Prefer higher metric, then the earlier save, then the smaller id. */
function beats(metric: number, b: Bookmark, bestMetric: number, best: Bookmark | null): boolean {
  if (!best) return true;
  if (metric !== bestMetric) return metric > bestMetric;
  const [at, bestAt] = [b, best].map((x) => (Number.isFinite(x.savedAt) ? x.savedAt : Infinity)) as [number, number];
  if (at !== bestAt) return at < bestAt;
  return b.id < best.id;
}

export function computeWrapped(bookmarks: readonly Bookmark[], opts: WrappedOptions): WrappedStats {
  const now = opts.now ?? Date.now();
  const offset = makeOffsetFn(opts.timeZone);
  const range = periodRange(opts.period, now, offset, opts.year ?? defaultYear(bookmarks, now, offset));
  const { start, end, prevStart, prevEnd } = range;

  const catInfo = new Map<string, CategoryLike>();
  for (const c of DEFAULT_CATEGORIES) catInfo.set(c.id, { id: c.id, name: c.name, emoji: c.emoji, color: c.color });
  if (opts.categories) for (const c of opts.categories) catInfo.set(c.id, { id: c.id, name: c.name, emoji: c.emoji, color: c.color });
  // Equal counts rank in the reader's own category order (the sidebar's), like Home and Insights, then by id.
  const catOrder = new Map<string, number>();
  for (const c of opts.categories ?? DEFAULT_CATEGORIES) if (!catOrder.has(c.id)) catOrder.set(c.id, catOrder.size);
  const catRank = (id: string) => catOrder.get(id) ?? Number.MAX_SAFE_INTEGER;

  const hours = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  const dayCounts = new Map<number, number>();
  const catCounts = new Map<string, number>();
  const authorMap = new Map<string, WrappedAuthor>();
  const when = whenCounter();
  let total = 0;
  let timed = 0;
  let undated = 0;
  let prevTotal = 0;
  let readCount = 0;
  let starred = 0;
  let archived = 0;
  let chars = 0;
  let firstEver = Infinity;
  let firstIn = Infinity;
  let firstInB: Bookmark | null = null;
  let likedB: Bookmark | null = null;
  let likedMax = -1;
  let viewedB: Bookmark | null = null;
  let viewedMax = -1;
  const mix: WrappedMix = { thread: 0, article: 0, media: 0, link: 0, text: 0 };

  for (let i = 0; i < bookmarks.length; i++) {
    const b = bookmarks[i]!;
    const ts = b.savedAt;
    if (!savedTimeKnown(b)) {
      undated++;
      if (opts.period !== 'all') continue;
    } else {
      if (ts < firstEver) firstEver = ts;
      if (ts >= prevStart && ts < prevEnd) prevTotal++;
      if (ts < start || ts >= end) continue;
      timed++;

      const local = ts + offset(ts) * MIN;
      const day = Math.floor(local / DAY);
      const hour = Math.floor((local - day * DAY) / HOUR);
      hours[hour]!++;
      weekdays[mod(day + 4, 7)]!++;
      when.add(day, hour);
      dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
      if (ts < firstIn || (ts === firstIn && firstInB && b.id < firstInB.id)) {
        firstIn = ts;
        firstInB = b;
      }
    }
    total++;

    catCounts.set(b.category, (catCounts.get(b.category) ?? 0) + 1);
    // Exact handle here; case variants are merged after the loop (no per-post allocation).
    const handle = b.author?.handle;
    if (handle) {
      const a = authorMap.get(handle);
      if (a) a.count++;
      else authorMap.set(handle, { handle, name: b.author.name, avatar: b.author.avatar, verified: !!b.author.verified, count: 1, share: 0 });
    }

    if (!neverOpened(b)) readCount++;
    if (b.starred) starred++;
    if (b.archived) archived++;
    chars += b.text?.length ?? 0;

    let thread = false;
    let article = false;
    let media = false;
    let link = false;
    const facets = b.facets ?? [];
    for (let j = 0; j < facets.length; j++) {
      const f = facets[j];
      if (f === 'thread') thread = true;
      else if (f === 'article' || f === 'long') article = true;
      else if (f === 'media') media = true;
      else if (f === 'link') link = true;
    }
    if (thread) mix.thread++;
    else if (article) mix.article++;
    else if (media) mix.media++;
    else if (link) mix.link++;
    else mix.text++;

    const likes = b.metrics?.likes ?? 0;
    if (beats(likes, b, likedMax, likedB)) {
      likedB = b;
      likedMax = likes;
    }
    const views = b.metrics?.views ?? 0;
    if (beats(views, b, viewedMax, viewedB)) {
      viewedB = b;
      viewedMax = views;
    }
  }

  const share = (n: number) => (total ? n / total : 0);

  // Days, streaks, months.
  const days = [...dayCounts.keys()].sort((x, y) => x - y);
  let streak: WrappedStats['streak'] = null;
  let busiestDay: WrappedStats['busiestDay'] = null;
  const monthCounts = new Map<number, number>();
  {
    let runStart = 0;
    let bestLen = 0;
    let bestStart = 0;
    for (let i = 0; i < days.length; i++) {
      const d = days[i]!;
      if (i === 0 || d !== days[i - 1]! + 1) runStart = d;
      const len = d - runStart + 1;
      if (len > bestLen) {
        bestLen = len;
        bestStart = runStart;
      }
      const c = dayCounts.get(d)!;
      if (!busiestDay || c > busiestDay.count) busiestDay = { day: d, label: dayLabel(d, true), count: c };
      const { y, m } = civilFromDays(d);
      const mk = y * 12 + (m - 1);
      monthCounts.set(mk, (monthCounts.get(mk) ?? 0) + c);
    }
    if (bestLen) {
      const endDay = bestStart + bestLen - 1;
      streak = { days: bestLen, start: bestStart, end: endDay, startLabel: dayLabel(bestStart), endLabel: dayLabel(endDay) };
    }
  }
  let busiestMonth: WrappedStats['busiestMonth'] = null;
  for (const mk of [...monthCounts.keys()].sort((x, y) => x - y)) {
    const c = monthCounts.get(mk)!;
    if (!busiestMonth || c > busiestMonth.count) {
      const y = Math.floor(mk / 12);
      const m = mk - y * 12;
      busiestMonth = { year: y, month: m, label: `${MONTHS[m]} ${y}`, count: c };
    }
  }
  const argmax = (arr: number[]) => arr.reduce((best, v, i) => (v > arr[best]! ? i : best), 0);
  const bh = argmax(hours);
  const bw = argmax(weekdays);

  const categoriesAll = [...catCounts.entries()].sort((a, b) => b[1] - a[1] || catRank(a[0]) - catRank(b[0]) || (a[0] < b[0] ? -1 : 1));
  const categories: WrappedCategory[] = categoriesAll.slice(0, 5).map(([id, count]) => {
    const c = catInfo.get(id) ?? { id, name: id, emoji: '📁', color: '#A1A1AA' };
    return { ...c, count, share: share(count) };
  });
  const merged = new Map<string, WrappedAuthor>();
  for (const a of authorMap.values()) {
    const key = a.handle.toLowerCase();
    const m = merged.get(key);
    if (!m) merged.set(key, { ...a });
    else {
      // Keep the spelling/profile seen most often.
      if (a.count > m.count) Object.assign(m, { handle: a.handle, name: a.name, avatar: a.avatar, verified: a.verified });
      m.count += a.count;
    }
  }
  const authorsAll = [...merged.values()].sort((a, b) => b.count - a.count || (a.handle.toLowerCase() < b.handle.toLowerCase() ? -1 : 1));
  const authors = authorsAll.slice(0, 5).map((a) => ({ ...a, share: share(a.count) }));

  // Period length for per-day rates.
  const firstEverOrNull = Number.isFinite(firstEver) ? firstEver : null;
  const effStart = Number.isFinite(start) ? start : (firstEverOrNull ?? now);
  const effEnd = Math.min(Number.isFinite(end) ? end : now, Math.max(now, effStart));
  const periodDays = Math.max(1, (effEnd - effStart) / DAY);

  // Of the posts with a known time: the others say nothing about when.
  const timedShare = (n: number) => (timed ? n / timed : 0);
  const nightShare = timedShare(hours[23]! + hours[0]! + hours[1]! + hours[2]! + hours[3]! + hours[4]!);
  const morningShare = timedShare(hours[5]! + hours[6]! + hours[7]! + hours[8]!);
  const weekendShare = timedShare(weekdays[0]! + weekdays[6]!);
  const readShare = share(readCount);
  const perDay = timed / periodDays;
  const habits = when.result();
  const weekendDays = days.filter((d) => mod(d + 4, 7) % 6 === 0).length;
  const habit = {
    night: habits.part === 'night',
    morning: habits.part === 'morning',
    // At least three separate days, as in lib/habits.
    weekend: timed >= WHEN_MIN && weekendDays >= 3,
  };

  const categoryShares: Record<string, number> = {};
  const categoryNames: Record<string, string> = {};
  for (const [id, n] of categoriesAll) {
    categoryShares[id] = share(n);
    categoryNames[id] = catInfo.get(id)?.name ?? id;
  }

  const timeline = buildTimeline(opts.period, dayCounts, monthCounts, days, range, now, offset);

  const stats: WrappedStats = {
    period: opts.period,
    label: range.label,
    year: range.year,
    yearFinished: range.yearFinished,
    start: effStart,
    end: Number.isFinite(end) ? end : now,
    now,
    total,
    timed,
    undated,
    archived,
    perDay,
    libraryTotal: bookmarks.length,
    previous: range.prevLabel ? { total: prevTotal, label: range.prevLabel, change: prevTotal ? (total - prevTotal) / prevTotal : null } : null,
    firstSaveEver: firstEverOrNull,
    firstSaveInPeriod: Number.isFinite(firstIn) ? firstIn : null,
    firstSaveLabel: Number.isFinite(firstIn) ? dayLabel(localDay(firstIn, offset), true) : null,
    categories,
    categoryCount: catCounts.size,
    interestCount: catCounts.size - Number(catCounts.has(FALLBACK_CATEGORY_ID)),
    authors,
    authorCount: merged.size,
    hours,
    weekdays,
    when: habits,
    peak: {
      month: clearPeak([...monthCounts.values()]) !== undefined,
      day: clearPeak([...dayCounts.values()]) !== undefined,
      bucket: clearPeak(timeline.buckets.map((b) => b.count)),
    },
    busiestHour: timed ? { hour: bh, label: hourLabel(bh), count: hours[bh]! } : null,
    busiestWeekday: timed ? { day: bw, label: WEEKDAYS[bw]!, count: weekdays[bw]! } : null,
    busiestMonth,
    busiestDay,
    streak,
    activeDays: days.length,
    byDay: dayCounts,
    readCount,
    readShare,
    starred,
    mix,
    mostLiked: likedB ? toPost(likedB) : null,
    mostViewed: viewedB ? toPost(viewedB) : null,
    nightShare,
    morningShare,
    weekendShare,
    // ~5.5 characters per word, ~230 words per minute.
    readingMinutes: Math.round(chars / 5.5 / 230),
    timeline,
    persona: pickPersona({ total, perDay: timed === total ? perDay : 0, readShare, nightShare, morningShare, weekendShare, habit, categoryShares, categoryNames }),
    funFacts: [],
    allFacts: [],
  };
  stats.allFacts = buildFunFacts(stats, firstInB, Number.isFinite(firstIn) ? localDay(firstIn, offset) : 0);
  stats.funFacts = stats.allFacts.slice(0, 3);
  return stats;
}

function buildTimeline(
  period: WrappedPeriod,
  dayCounts: Map<number, number>,
  monthCounts: Map<number, number>,
  days: number[],
  range: PeriodRange,
  now: number,
  offset: OffsetFn,
): WrappedStats['timeline'] {
  const today = localDay(now, offset);
  if (period === '30d') {
    const buckets: WrappedBucket[] = [];
    for (let d = today - 29; d <= today; d++) buckets.push({ key: String(d), label: dayLabel(d), day: d, count: dayCounts.get(d) ?? 0 });
    return { unit: 'day', buckets };
  }
  const { y: ny, m: nm } = civilFromDays(today);
  const nowKey = ny * 12 + (nm - 1);
  let fromKey: number;
  if (period === 'year') fromKey = range.year * 12;
  else if (period === '12m') {
    const { y, m } = civilFromDays(localDay(range.start, offset));
    fromKey = y * 12 + (m - 1);
  }
  else {
    if (!days.length) return { unit: 'month', buckets: [] };
    const { y, m } = civilFromDays(days[0]!);
    // An older date would stretch the chart over millennia.
    fromKey = Math.max(y * 12 + (m - 1), FIRST_YEAR * 12);
  }
  const toKey = Math.max(fromKey, period === 'year' ? Math.min(nowKey, range.year * 12 + 11) : nowKey);
  if (period === 'all' && toKey - fromKey >= 36) {
    const years = new Map<number, number>();
    for (const [mk, c] of monthCounts) years.set(Math.floor(mk / 12), (years.get(Math.floor(mk / 12)) ?? 0) + c);
    const buckets: WrappedBucket[] = [];
    for (let y = Math.floor(fromKey / 12); y <= Math.floor(toKey / 12); y++) buckets.push({ key: String(y), label: String(y), day: daysFromCivil(y, 1, 1), count: years.get(y) ?? 0 });
    return { unit: 'year', buckets };
  }
  const buckets: WrappedBucket[] = [];
  for (let k = fromKey; k <= toKey; k++) {
    const y = Math.floor(k / 12);
    const m = k - y * 12;
    buckets.push({ key: `${y}-${m + 1}`, label: MONTHS_SHORT[m]!, day: daysFromCivil(y, m + 1, 1), count: monthCounts.get(k) ?? 0 });
  }
  return { unit: 'month', buckets };
}

function ratioText(r: number): string {
  return r >= 3 ? `${Math.round(r)}×` : `${(Math.round(r * 10) / 10).toFixed(1).replace(/\.0$/, '')}×`;
}

/** Above this share "1 in every N" would have to say 1 in every 2 or 1: give the percentage instead. */
const MOST = 0.6;

function buildFunFacts(s: WrappedStats, firstB: Bookmark | null, firstDay: number): FunFact[] {
  const facts: FunFact[] = [];
  const n = s.total;
  if (n < WRAPPED_MIN_POSTS) return facts;

  // Busiest vs quietest weekday.
  if (s.busiestWeekday && s.when.day === mod(s.busiestWeekday.day - 1, 7)) {
    let quiet = 0;
    for (let d = 0; d < 7; d++) if (s.weekdays[d]! < s.weekdays[quiet]!) quiet = d;
    const lo = s.weekdays[quiet]!;
    const hi = s.busiestWeekday.count;
    const day = s.busiestWeekday.day;
    if (lo > 0 && hi / lo >= 1.5) {
      const ratio = ratioText(hi / lo);
      facts.push({ id: 'weekday', emoji: '📅', text: `You save ${ratio} more on ${s.busiestWeekday.label}s than on ${WEEKDAYS[quiet]}s.`, key: 'weekdayRatio', vars: { ratio, day, quiet }, score: 0.6 + Math.min(hi / lo, 5) / 25 });
    } else if (hi / (s.timed / 7) >= 1.25) {
      const ratio = ratioText(hi / (s.timed / 7));
      facts.push({ id: 'weekday', emoji: '📅', text: `${s.busiestWeekday.label}s are your power day — ${ratio} your daily average.`, key: 'weekdayPower', vars: { ratio, day }, score: 0.55 });
    }
  }

  const top = s.authors[0];
  if (top && top.count >= 3 && top.count > (s.authors[1]?.count ?? 0)) {
    const every = Math.round(n / top.count);
    facts.push({
      id: 'author',
      emoji: '⭐',
      ...(top.share > MOST
        ? { text: `${pct(top.share)}% of your saves were from @${top.handle}.`, key: 'authorMost' as const, vars: { handle: top.handle, count: top.count, pct: pct(top.share) } }
        : { text: `@${top.handle} got ${fmtNumber(top.count)} of your saves — 1 in every ${every}.`, key: 'author' as const, vars: { handle: top.handle, count: top.count, every } }),
      score: 0.62 + Math.min(top.share, 0.3),
      mentionsAuthor: true,
    });
  }

  if (s.previous && s.previous.change !== null && s.previous.total >= WRAPPED_MIN_POSTS) {
    const c = s.previous.change;
    // A finished year is compared with the whole year before, by its number.
    const whole = s.period === 'year' && s.yearFinished;
    const key = (k: 'growthTimes' | 'growthMore' | 'growthLess'): FunFactKey => (whole ? `${k}Year` : k);
    const vars: Record<string, string> = whole ? { year: s.previous.label } : {};
    const before = whole ? `in ${s.previous.label}` : s.previous.label;
    if (c >= 2) facts.push({ id: 'growth', emoji: '🚀', text: `You saved ${ratioText(c + 1)} as much as ${before}.`, key: key('growthTimes'), vars: { ...vars, ratio: ratioText(c + 1) }, score: 0.66 });
    else if (c >= 0.25) facts.push({ id: 'growth', emoji: '🚀', text: `You saved ${pct(c)}% more than ${before}.`, key: key('growthMore'), vars: { ...vars, pct: pct(c) }, score: 0.66 });
    else if (c <= -0.25) facts.push({ id: 'growth', emoji: '🧘', text: `You saved ${pct(-c)}% less than ${before}. Quality over quantity.`, key: key('growthLess'), vars: { ...vars, pct: pct(-c) }, score: 0.45 });
  }

  if (s.busiestDay && s.peak.day && s.busiestDay.count >= 5) {
    const { day, count } = s.busiestDay;
    facts.push({ id: 'big-day', emoji: '💥', text: `Your biggest day was ${s.busiestDay.label}: ${fmtNumber(count)} saves in 24 hours.`, key: 'bigDay', vars: { date: day, count }, score: 0.5 + Math.min(count / 100, 0.15) });
  }

  if (s.mostLiked && s.mostLiked.likes >= 1000) {
    const likes = s.mostLiked.likes;
    facts.push({ id: 'most-liked', emoji: '❤️', text: `The most-liked post you saved had ${fmtCompact(likes)} likes.`, key: 'mostLiked', vars: { likes }, score: 0.48 + (likes >= 100_000 ? 0.12 : 0) });
  }

  if (s.readingMinutes >= 90) {
    const hours = Math.round(s.readingMinutes / 60);
    const movies = Math.round(s.readingMinutes / 150);
    facts.push(
      movies >= 2
        ? { id: 'reading', emoji: '⏳', text: `That’s about ${fmtNumber(hours)} hours of reading — ${fmtNumber(movies)} movies’ worth.`, key: 'readingMovies', vars: { hours, movies }, score: 0.52 }
        : { id: 'reading', emoji: '⏳', text: `That’s about ${fmtNumber(hours)} hours of reading.`, key: 'reading', vars: { hours }, score: 0.52 },
    );
  }

  const threadShare = s.mix.thread / n;
  if (threadShare >= 0.15) {
    const every = Math.round(1 / threadShare);
    facts.push({
      id: 'threads',
      emoji: '🧵',
      ...(threadShare > MOST
        ? { text: `${pct(threadShare)}% of your saves were threads.`, key: 'threadsMost' as const, vars: { pct: pct(threadShare) } }
        : { text: `1 in ${every} of your saves was a thread.`, key: 'threads' as const, vars: { every } }),
      score: 0.5,
    });
  }

  const read = pct(s.readShare);
  if (s.readShare >= 0.5) facts.push({ id: 'read', emoji: '👀', text: `You opened ${read}% of your saves in twtdash.`, key: 'readRespect', vars: { pct: read }, score: 0.5 });
  // Reading on X leaves no trace here, so "0%" would say nothing about the reader.
  else if (n >= 50 && read > 0 && s.readShare < 0.1) facts.push({ id: 'read', emoji: '👀', text: `You opened ${read}% of your saves in twtdash.`, key: 'readLater', vars: { pct: read }, score: 0.58 });

  if (s.when.part === 'night' && s.nightShare >= 0.3) facts.push({ id: 'night', emoji: '🌙', text: `${pct(s.nightShare)}% of your saves happened after 11 PM.`, key: 'night', vars: { pct: pct(s.nightShare) }, score: 0.5 + s.nightShare / 5 });

  // A post without a save time may have been the first.
  if (firstB?.author.handle && !s.undated && s.firstSaveLabel && s.period === 'year') {
    const handle = firstB.author.handle;
    facts.push({ id: 'first', emoji: '🌱', text: `Your first save of ${s.label} was on ${s.firstSaveLabel.replace(/, \d{4}$/, '')}, from @${handle}.`, key: 'first', vars: { year: s.label, date: firstDay, handle }, score: 0.35, mentionsAuthor: true });
  }

  return facts.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}

/**
 * Facts for the story's last slide: only what the earlier slides have not said.
 * The accounts slide already gives the top account's share, the total slide the
 * change from the period before (and the biggest day, when it charts days), the
 * "when" slide the busiest weekday, the streak slide the opened share and the
 * most-liked post; the persona's own reason covers late-night saving.
 */
export function storyFacts(s: WrappedStats, max = 3): FunFact[] {
  const told = new Set(['author', 'growth', 'weekday', 'read']);
  if (hasStreakSlide(s)) told.add('most-liked');
  if (s.timeline.unit === 'day') told.add('big-day');
  if (s.persona.id === 'night-owl') told.add('night');
  return s.allFacts.filter((f) => !told.has(f.id)).slice(0, max);
}

/* ------------------------------------------------------------------------ */
/* Sharing                                                                   */
/* ------------------------------------------------------------------------ */

export const WRAPPED_SITE = 'https://twtdash.vercel.app';

/** Headline for a period: "Your 2026 on X". */
export function periodHeadline(s: Pick<WrappedStats, 'period' | 'label'>, who: 'Your' | 'My' = 'Your'): string {
  if (s.period === 'year') return `${who} ${s.label} on X`;
  if (s.period === '12m') return `${who} last 12 months on X`;
  if (s.period === '30d') return `${who} last 30 days on X`;
  return `${who} X bookmarks, all time`;
}

/** The biggest category that is a real topic, or null when everything is in "Other". */
export function topInterest(s: Pick<WrappedStats, 'categories'>): WrappedCategory | null {
  return s.categories.find((c) => c.id !== FALLBACK_CATEGORY_ID) ?? null;
}

/** Enough dated posts for the longest streak to mean something. */
export const hasStreak = (s: Pick<WrappedStats, 'timed' | 'streak'>): boolean => s.timed >= RANK_MIN && !!s.streak;

/** Share of the saves opened in twtdash, as the story prints it. */
export const openedPct = (s: Pick<WrappedStats, 'readShare'>): number => pct(s.readShare);

/** The streak slide has something to say: a streak, or saves opened in twtdash. */
export const hasStreakSlide = (s: Pick<WrappedStats, 'timed' | 'streak' | 'readShare'>): boolean => hasStreak(s) || openedPct(s) > 0;

/** The topic a "mostly …" sentence may name: the top interest, if it is at least 30% of the saves and no other ties with it. */
export function mostlyCategory(s: Pick<WrappedStats, 'categories'>): WrappedCategory | null {
  const [top, second] = s.categories.filter((c) => c.id !== FALLBACK_CATEGORY_ID);
  return top && top.share >= 0.3 && top.count > (second?.count ?? 0) ? top : null;
}

/** The share post at three lengths, longest first. English; the dashboard passes drafts in its own language. */
export function shareDrafts(s: WrappedStats): string[] {
  const cat = mostlyCategory(s);
  const head = `${periodHeadline(s, 'My')}, wrapped`;
  const who = `I’m ${s.persona.name}`;
  const saves = `${fmtNumber(s.total)} ${s.total === 1 ? 'save' : 'saves'}`;
  const tail = `Made with twtdash ${WRAPPED_SITE}`;
  return [
    `${head}\n${who} — ${saves}${cat ? `, mostly ${cat.name}` : ''}.\nWhat’s yours? ${tail}`,
    `${head}\n${who} — ${saves}${cat ? `, mostly ${cat.name}` : ''}.\n${tail}`,
    `${head}\n${who}.\n${tail}`,
  ];
}

/** Prefilled post for the X intent (≤ 250 characters): the longest draft that fits. */
export function buildShareText(s: WrappedStats, drafts: string[] = shareDrafts(s)): string {
  return drafts.find((t) => t.length <= 250) ?? drafts[drafts.length - 1]!.slice(0, 250);
}

export function shareIntentUrl(s: WrappedStats, drafts?: string[]): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(buildShareText(s, drafts))}`;
}

/** WhatsApp chat picker with the post prefilled (no length limit there, so the longest draft). */
export function whatsappShareUrl(s: WrappedStats, drafts: string[] = shareDrafts(s)): string {
  return `https://wa.me/?text=${encodeURIComponent(drafts[0] ?? '')}`;
}
