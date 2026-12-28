/**
 * Recall — spaced resurfacing for saved posts.
 *
 * Everything that decides *what* to show and *when* is a pure function here
 * (scheduling, the daily queue, streaks, local-day maths) so it can be unit
 * tested across time zones. A thin layer persists state:
 *  - `db.recall`            one row per post that has entered Recall
 *  - `local:recallPrefs`    cards per day + category filter
 *  - `local:recallStats`    streak days, lifetime reviews
 *  - `local:recallSession`  today's planned queue, so reloads never reshuffle
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { storage, type WxtStorageItem } from 'wxt/utils/storage';
import { markOpened, setArchived, setImported, setRead } from './actions';
import { db } from './db';
import type { Bookmark, RecallCard } from './types';

export type RecallRating = 'again' | 'good' | 'mastered' | 'notUseful';

export const DAY_MS = 86_400_000;
export const CARDS_PER_DAY_OPTIONS = [5, 10, 20, 30] as const;
export const DEFAULT_CARDS_PER_DAY = 10;
/** SM-2 starting ease; with the fixed ladder below it yields about 3 → 7 → 14 → 31 → 68 → 150 days. */
export const DEFAULT_EASE = 2.2;
export const MIN_EASE = 1.3;
export const MAX_EASE = 3;
export const MAX_INTERVAL = 365;
/** Intervals (days) for the first consecutive "Good" ratings; later ones multiply by ease. */
export const GOOD_STEPS = [3, 7, 14] as const;
/** "Again soon" the first time on a day: the card goes to the back of today's session and is due again this soon. */
export const AGAIN_DELAY_MS = 10 * 60_000;
/** A day keeps the streak alive with a finished session or at least this many reviews. */
export const STREAK_MIN_REVIEWS = 5;
/** `due` for cards that never come back (largest valid Date). */
export const NEVER = 8_640_000_000_000_000;
const TWO_WEEKS = 14 * DAY_MS;

/* ───────────────────────── Local-day maths ───────────────────────── */

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

function zonedParts(ms: number, tz: string) {
  const p: Record<string, number> = {};
  for (const x of formatter(tz).formatToParts(ms)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year!, m: p.month!, d: p.day!, h: p.hour! % 24, min: p.minute!, s: p.second! };
}

/** Offset of `tz` from UTC at instant `ms`, in ms (IST → +19 800 000). */
function tzOffset(ms: number, tz: string): number {
  const p = zonedParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(ms / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function splitKey(key: string): [number, number, number] {
  const [y, m, d] = key.split('-').map(Number);
  return [y!, m!, d!];
}

/** Local calendar day ("2026-10-24") of an instant — the device zone unless `tz` is given. */
export function dayKey(ms: number, tz?: string): string {
  if (!tz) {
    const d = new Date(ms);
    return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  const p = zonedParts(ms, tz);
  return ymd(p.y, p.m, p.d);
}

/** Instant of local midnight at the start of `key`. */
export function dayStart(key: string, tz?: string): number {
  const [y, m, d] = splitKey(key);
  if (!tz) return new Date(y, m - 1, d).getTime();
  const guess = Date.UTC(y, m - 1, d);
  const off = tzOffset(guess, tz);
  const t = guess - off;
  const off2 = tzOffset(t, tz);
  return off2 === off ? t : guess - off2;
}

/** Calendar arithmetic on day keys (no time zone involved). */
export function addDays(key: string, n: number): string {
  const [y, m, d] = splitKey(key);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Whole days from `a` to `b` (b − a). */
export function diffDays(a: string, b: string): number {
  const [y1, m1, d1] = splitKey(a);
  const [y2, m2, d2] = splitKey(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY_MS);
}

/** Next local midnight after `ms`. */
export function nextDayStart(ms: number, tz?: string): number {
  return dayStart(addDays(dayKey(ms, tz), 1), tz);
}

/** Whole hours and minutes left (both 0 when under a minute), for the UI to phrase. */
export function countdownParts(ms: number): { h: number; m: number } {
  const mins = Math.floor(Math.max(0, ms) / 60_000);
  return { h: Math.floor(mins / 60), m: mins % 60 };
}

/** "6h 12m", "12m", "under a minute" (English; the dashboard phrases countdownParts itself). */
export function fmtCountdown(ms: number): string {
  const { h, m } = countdownParts(ms);
  if (!h && !m) return 'under a minute';
  return h ? `${h}h ${m}m` : `${m}m`;
}

/* ───────────────────────── Scheduling ───────────────────────── */

export function newCard(id: string, now: number): RecallCard {
  return { id, due: now, interval: 0, ease: DEFAULT_EASE, reps: 0, lapses: 0, state: 'new' };
}

/**
 * Posts answered together must not all come back together: each gets its own few days more or less.
 * Fixed by the post and the step it is on, so a button's hint and the schedule always agree.
 */
function spread(days: number, id: string, reps: number): number {
  const r = mix(fnv1a(id, fnv1a(String(reps)))) / 4294967296;
  if (days < 7) return days + (r < 0.5 ? 0 : 1);
  const by = days < 14 ? 1 : days <= 20 ? 2 : Math.round(days / 10);
  return days - by + Math.floor(r * (2 * by + 1));
}

/** Interval (days) a "Good" rating would give this post. */
export function goodInterval(id: string, card: RecallCard | undefined): number {
  const reps = (card?.reps ?? 0) + 1;
  const prev = card?.interval ?? 0;
  const raw = reps <= GOOD_STEPS.length ? GOOD_STEPS[reps - 1]! : Math.round(prev * (card?.ease ?? DEFAULT_EASE));
  // Always grow, never past a year.
  return Math.min(MAX_INTERVAL, Math.max(spread(raw, id, reps), prev + 1));
}

/** Was this card already sent back with "Again soon" earlier today? A second "Again" then means tomorrow. */
export function againToday(card: RecallCard | undefined, now: number, tz?: string): boolean {
  return !!card && card.lastRating === 'again' && card.lastReviewedAt !== undefined && dayKey(card.lastReviewedAt, tz) === dayKey(now, tz);
}

/**
 * Apply a rating and return the card's next state (pure).
 * - again:     lapse → back later today (end of this session), ease −0.2 if it had
 *              graduated, ladder restarts; a second "Again" on the same day → tomorrow
 * - good:      climb the ladder (about 3, 7, 14 days) then × ease
 * - mastered / notUseful: retired, never resurfaces
 */
export function schedule(card: RecallCard | undefined, id: string, rating: RecallRating, now: number, tz?: string, opts: { alone?: boolean } = {}): RecallCard {
  const c = card ?? newCard(id, now);
  const base: RecallCard = {
    ...c,
    id,
    lastReviewedAt: now,
    lastRating: rating,
    firstReviewedAt: c.firstReviewedAt ?? now,
    reviews: (c.reviews ?? 0) + 1,
  };
  delete base.postponed;
  const at = (days: number) => dayStart(addDays(dayKey(now, tz), days), tz);
  switch (rating) {
    case 'again': {
      const graduated = c.state === 'review';
      const lapsed = c.state !== 'new' && c.reps > 0;
      const later = againRequeues(card, now, tz, opts.alone);
      return {
        ...base,
        state: 'learning',
        reps: 0,
        interval: later ? 0 : 1,
        lapses: c.lapses + (lapsed ? 1 : 0),
        ease: graduated ? Math.max(MIN_EASE, +(c.ease - 0.2).toFixed(2)) : c.ease,
        // "Later today" never spills past midnight.
        due: later ? Math.min(now + AGAIN_DELAY_MS, at(1) - 1) : at(1),
      };
    }
    case 'good': {
      const interval = goodInterval(id, c);
      return {
        ...base,
        // Learned from the second "Good" in a row, whether that was 6 days or 8.
        state: c.reps > 0 || interval >= 7 ? 'review' : 'learning',
        reps: c.reps + 1,
        interval,
        ease: Math.min(MAX_EASE, c.ease),
        due: at(interval),
      };
    }
    case 'mastered':
    case 'notUseful':
      return { ...base, state: 'done', reps: c.reps + 1, due: NEVER };
  }
}

export type IntervalUnit = 'later' | 'today' | 'tomorrow' | 'days' | 'weeks' | 'months' | 'year';

/** An interval in days as a unit and count, for the UI to phrase ("in 2 weeks" → weeks, 2). */
export function intervalParts(days: number): { unit: IntervalUnit; count: number } {
  if (days <= 0) return { unit: 'today', count: 0 };
  if (days === 1) return { unit: 'tomorrow', count: 1 };
  if (days < 14) return { unit: 'days', count: days };
  if (days < 60) return { unit: 'weeks', count: Math.round(days / 7) };
  if (days < 365) return { unit: 'months', count: Math.round(days / 30) };
  return { unit: 'year', count: 1 };
}

/** "tomorrow", "in 3 days", "in 2 weeks", "in 5 months". */
export function fmtInterval(days: number): string {
  const { unit, count } = intervalParts(days);
  if (unit === 'today' || unit === 'tomorrow' || unit === 'later') return unit;
  return unit === 'year' ? 'in a year' : `in ${count} ${unit}`;
}

/** What a rating does to the card: when it comes back, or never / archived. */
export type RatingHint = { unit: IntervalUnit | 'never' | 'archive'; count: number };

/**
 * Does "Again" put this card back into today's session (rather than tomorrow)?
 * Not the second time on one day, and not when it is the only card left
 * (`alone`): showing the same card straight back teaches nothing.
 */
export function againRequeues(card: RecallCard | undefined, now: number, tz?: string, alone = false): boolean {
  return !alone && !againToday(card, now, tz);
}

/** Short hint shown under each rating button: exactly what the rating will do (the view phrases it). */
export function ratingHint(id: string, card: RecallCard | undefined, rating: RecallRating, now = Date.now(), tz?: string, alone = false): RatingHint {
  if (rating === 'again') return againRequeues(card, now, tz, alone) ? { unit: 'later', count: 0 } : intervalParts(1);
  if (rating === 'good') return intervalParts(goodInterval(id, card));
  return { unit: rating === 'mastered' ? 'never' : 'archive', count: 0 };
}

/* ───────────────────────── Daily queue ───────────────────────── */

function engagement(b: Bookmark): number {
  const m = b.metrics;
  return m.likes + 2 * m.retweets + 2 * m.bookmarks + 2 * m.quotes;
}

/** Not opened here yet: unread, or an old bookmark that came in marked as read so as not to be a pile of homework (`imported`). */
const neverOpened = (b: Bookmark) => !b.read || !!b.imported;

/**
 * How much a post deserves a resurfacing slot (before daily jitter):
 * starred, never opened, substantial (threads, articles, long reads), popular,
 * annotated. Fresh saves and contentless posts are held back.
 */
export function recallPriority(b: Bookmark, now: number): number {
  let s = 0;
  if (b.starred) s += 3;
  if (neverOpened(b)) {
    s += 1.25;
    if (now - b.savedAt > TWO_WEEKS) s += 1.5;
  }
  const f = b.facets;
  if (f.includes('thread') || f.includes('article') || f.includes('long')) s += 1.5;
  else if (b.text.length > 280) s += 0.75;
  s += Math.min(2, Math.log10(engagement(b) + 1) / 2.5);
  if (b.note && /\S/.test(b.note)) s += 0.75;
  if (b.summary) s += 0.25;
  if (now - b.savedAt < 2 * DAY_MS) s -= 2;
  if (b.text.length < 40 && !b.media.length && !b.card && !b.article && !b.quoted && !b.poll) s -= 1;
  return s;
}

export type RecallReason = 'again' | 'due' | 'new' | 'starred' | 'unopened' | 'thread' | 'article' | 'long' | 'popular';

/** Why this post is in today's session — shown as small chips on the card (the view names them). */
export function recallReasons(b: Bookmark, card: RecallCard | undefined, now: number): RecallReason[] {
  const out: RecallReason[] = [];
  if (card && card.state !== 'new' && card.reviews) out.push(card.lastRating === 'again' ? 'again' : 'due');
  else out.push('new');
  if (b.starred) out.push('starred');
  if (neverOpened(b) && now - b.savedAt > TWO_WEEKS) out.push('unopened');
  if (b.facets.includes('thread')) out.push('thread');
  else if (b.facets.includes('article')) out.push('article');
  else if (b.facets.includes('long')) out.push('long');
  if (engagement(b) >= 10_000) out.push('popular');
  return out.slice(0, 3);
}

/** 32-bit FNV-1a. */
function fnv1a(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** murmur3 finalizer — spreads FNV's low-entropy outputs over [0, 2^32). */
function mix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic per-day random number in [0, 1) for a post. */
export function dayRandom(day: string, id: string): number {
  return mix(fnv1a(id, fnv1a(day))) / 4294967296;
}

/** Daily jitter range: rotates picks between days without drowning out priority. */
const JITTER = 2;

interface Scored {
  id: string;
  s: number;
}

const cmpId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Higher score first; id breaks ties so input order never matters. */
const cmpScored = (a: Scored, b: Scored) => b.s - a.s || cmpId(a.id, b.id);

/** What is seldom worth learning by heart: left out of new picks until you say otherwise. */
export const OFF_AT_FIRST: ReadonlySet<string> = new Set(['humor', 'sports']);
/** An old job advert (not advice about careers) is a door that has closed. */
const ADVERT_LASTS = 60 * DAY_MS;
const ADVERT = /\b(?:we(?:['’]re| are)|is|are|now) hiring\b|\bhiring (?:for|an?)\b|\bjob openings?\b|\bvacanc(?:y|ies)\b|\bapply (?:by|before|here|now)\b|\bwalk-?in (?:interview|drive)|भर्ती|वैकेंसी|रिक्तियां/i;

/** Would Recall rather not bring this up by itself? Starred and noted posts are always welcome. */
export function offAtFirst(b: Bookmark, now: number): boolean {
  if (b.starred || (b.note && /\S/.test(b.note))) return false;
  return OFF_AT_FIRST.has(b.category) || (b.category === 'career' && now - b.savedAt > ADVERT_LASTS && ADVERT.test(b.text));
}

function insertTopK(list: Scored[], id: string, s: number, k: number) {
  const n = list.length;
  if (n >= k) {
    const worst = list[n - 1]!;
    if (s < worst.s || (s === worst.s && id > worst.id)) return;
  }
  const item = { id, s };
  let i = n;
  while (i > 0 && cmpScored(item, list[i - 1]!) < 0) i--;
  list.splice(i, 0, item);
  if (list.length > k) list.pop();
}

export interface QueueInput {
  /** The whole library (archived and partial rows are skipped). */
  bookmarks: readonly Bookmark[];
  byId?: ReadonlyMap<string, Bookmark>;
  /** Recall rows with `due <= now` (rows in any state; retired ones are ignored). */
  dueCards: readonly RecallCard[];
  /** Every id that already has a Recall row — those are never "new". */
  knownIds: ReadonlySet<string>;
  /** Ids to leave out (already reviewed today / already planned). */
  exclude?: ReadonlySet<string>;
  /** How many cards to return. */
  limit: number;
  /** Category ids to draw from; empty or missing means what is on to start with (see offAtFirst). */
  categories?: readonly string[];
  /** With no category picked: draw from all of them, jokes and sports too. */
  everything?: boolean;
  /** Local day key — seeds the daily shuffle. */
  day: string;
  now: number;
}

const NO_IDS: ReadonlySet<string> = new Set();

/** At least this share of a session is posts you have not gone over yet, however many are due. */
export const NEW_SHARE = 0.4;

/** Put off with "Read later". (A card without any answer can only be that, and older ones carry no mark.) */
const promised = (c: RecallCard) => c.state === 'new' || !!c.postponed;

/** How late a card is, measured by its own interval: two days late matters after 3 days, hardly after 60. */
const overdue = (c: RecallCard, now: number) => (now - c.due) / (Math.max(1, c.interval) * DAY_MS);

/** Both lists in their own order, spread evenly through each other. `a` begins. */
function interleave(a: readonly string[], b: readonly string[]): string[] {
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) out.push(j >= b.length || (i < a.length && i * b.length <= j * a.length) ? a[i++]! : b[j++]!);
  return out;
}

/**
 * Today's queue: due reviews (the most overdue for their interval first) and
 * new picks, mixed. New picks get NEW_SHARE of the places; what one kind
 * leaves free goes to the other. They are the best-scoring posts per category
 * (priority + seeded daily jitter). A category's share grows with the square root of
 * what is unseen in it, and no category gets more than a third while others have
 * posts, so a session never turns into ten posts about the same thing. What is off
 * to start with only fills places nothing else can. Pure and deterministic; one O(n) pass.
 */
export function buildQueue(input: QueueInput): string[] {
  const { limit, now, day } = input;
  if (limit <= 0) return [];
  const exclude = input.exclude ?? NO_IDS;
  const cats = input.categories?.length ? new Set(input.categories) : null;
  const playable = (b: Bookmark | undefined): b is Bookmark => !!b && !b.archived && !b.partial && (!cats || cats.has(b.category));

  let due: string[] = [];
  if (input.dueCards.length) {
    let byId = input.byId;
    if (!byId) {
      const m = new Map<string, Bookmark>();
      for (const b of input.bookmarks) m.set(b.id, b);
      byId = m;
    }
    due = input.dueCards
      .filter((c) => c.state !== 'done' && c.due <= now && !exclude.has(c.id) && playable(byId.get(c.id)))
      // A post put off with "Read later" was promised for today: no other card is more pressing.
      .sort((a, b) => Number(promised(b)) - Number(promised(a)) || overdue(b, now) - overdue(a, now) || cmpId(a.id, b.id))
      .slice(0, limit)
      .map((c) => c.id);
  }
  const need = Math.max(Math.ceil(limit * NEW_SHARE), limit - due.length);

  const taken = new Set(due);
  const known = input.knownIds.size ? input.knownIds : null;
  const skip = exclude.size ? exclude : null;
  const planned = taken.size ? taken : null;
  const seed = fnv1a(day);
  const buckets = new Map<string, Bucket>();
  const resting: Scored[] = [];
  const choosy = !cats && !input.everything;
  const list = input.bookmarks;
  for (let i = 0; i < list.length; i++) {
    const b = list[i]!;
    if (b.archived || b.partial || (cats && !cats.has(b.category))) continue;
    const id = b.id;
    if ((known && known.has(id)) || (skip && skip.has(id)) || (planned && planned.has(id))) continue;
    let top = resting;
    if (!choosy || !offAtFirst(b, now)) {
      let bucket = buckets.get(b.category);
      if (!bucket) buckets.set(b.category, (bucket = { top: [], unseen: 0, taken: 0, luck: dayRandom(day, b.category) }));
      bucket.unseen++;
      top = bucket.top;
    }
    const p = recallPriority(b, now);
    // Can't beat this category's worst pick even with maximum jitter: skip the hash.
    if (top.length >= need && p + JITTER < top[top.length - 1]!.s) continue;
    insertTopK(top, id, p + (mix(fnv1a(id, seed)) / 4294967296) * JITTER, need);
  }

  const picks = share([...buckets.values()], need);
  // Nothing else to show: better a joke than an empty day.
  for (let i = 0; i < resting.length && picks.length + due.length < limit; i++) picks.push(resting[i]!.id);
  return interleave(due.slice(0, limit - picks.length), picks);
}

/** One category's best posts, and how many it has that Recall never showed. */
interface Bucket {
  top: Scored[];
  unseen: number;
  taken: number;
  /** Today's, from 0 to 1. */
  luck: number;
}

/**
 * Deals `need` places out by share: the k-th place of a category costs k less a daily bit of luck, so one whose share is
 * a third of a place gets one every third day. Then round by round, best post first.
 */
function share(buckets: Bucket[], need: number): string[] {
  buckets.sort((a, b) => cmpScored(a.top[0]!, b.top[0]!));
  const most = Math.ceil(need / 3);
  const claim = (b: Bucket) => (b.taken < b.top.length ? Math.sqrt(b.unseen) / (b.taken + 1 - b.luck) : 0);
  let left = need;
  for (; left > 0; left--) {
    let next: Bucket | undefined;
    for (const b of buckets) {
      if (!claim(b)) continue;
      const over = b.taken >= most;
      if (!next || (over === (next.taken >= most) ? claim(b) > claim(next) : !over)) next = b;
    }
    if (!next) break;
    next.taken++;
  }
  const out: string[] = [];
  for (let round = 0; out.length < need - left; round++) for (const b of buckets) if (round < b.taken) out.push(b.top[round]!.id);
  return out;
}

/* ───────────────────────── Streaks ───────────────────────── */

export interface RecallStats {
  totalReviews: number;
  longest: number;
  /** Local days that count toward the streak (sorted). */
  activeDays: string[];
  /** Days with nothing to review: they keep a streak alive without extending it. */
  restDays: string[];
  /** Reviews per local day (recent history). */
  daily: Record<string, number>;
}

export const EMPTY_STATS: RecallStats = { totalReviews: 0, longest: 0, activeDays: [], restDays: [], daily: {} };

export interface StreakInfo {
  current: number;
  longest: number;
  /** Today already counts toward the streak. */
  todayCounts: boolean;
  /** A streak is running but today hasn't been earned yet. */
  atRisk: boolean;
}

export function computeStreak(stats: RecallStats, today: string): StreakInfo {
  const active = new Set(stats.activeDays);
  const rest = new Set(stats.restDays);
  const todayCounts = active.has(today);
  let d = todayCounts || rest.has(today) ? today : addDays(today, -1);
  let current = 0;
  for (let guard = active.size + rest.size + 1; guard > 0; guard--) {
    if (active.has(d)) current++;
    else if (!rest.has(d)) break;
    d = addDays(d, -1);
  }
  return { current, longest: Math.max(stats.longest, current), todayCounts, atRisk: current > 0 && !todayCounts && !rest.has(today) };
}

/** The first day Recall was used; none before the first answer. Days before it were not missed. */
export function firstDay(stats: RecallStats): string | undefined {
  let first: string | undefined;
  for (const d of [...stats.activeDays, ...Object.keys(stats.daily)]) if (!first || d < first) first = d;
  return first;
}

export const MAX_DAYS_KEPT = 1200;
export const MAX_DAILY_KEPT = 400;
/** Far above what anyone can do; a higher number is damage. */
const MAX_REVIEWS_A_DAY = 10_000;
const MAX_REVIEWS = 10_000_000;
const MAX_STREAK = 36_500;

function withActiveDay(stats: RecallStats, day: string): RecallStats {
  if (stats.activeDays.includes(day)) return stats;
  const activeDays = [...stats.activeDays, day].sort().slice(-MAX_DAYS_KEPT);
  const next = { ...stats, activeDays, restDays: stats.restDays.filter((d) => d !== day) };
  return { ...next, longest: Math.max(next.longest, computeStreak(next, day).current) };
}

/** Count `count` reviews on `day`; the day joins the streak at STREAK_MIN_REVIEWS. */
export function recordReviews(stats: RecallStats, day: string, count = 1): RecallStats {
  const daily: Record<string, number> = { ...stats.daily, [day]: (stats.daily[day] ?? 0) + count };
  const keys = Object.keys(daily);
  if (keys.length > MAX_DAILY_KEPT) for (const k of keys.sort().slice(0, keys.length - MAX_DAILY_KEPT)) delete daily[k];
  const next = { ...stats, totalReviews: stats.totalReviews + count, daily };
  return daily[day]! >= STREAK_MIN_REVIEWS ? withActiveDay(next, day) : next;
}

/** A finished session always counts, however short. */
export function markDayComplete(stats: RecallStats, day: string): RecallStats {
  return withActiveDay(stats, day);
}

export function markRestDay(stats: RecallStats, day: string): RecallStats {
  if (stats.activeDays.includes(day) || stats.restDays.includes(day)) return stats;
  return { ...stats, restDays: [...stats.restDays, day].sort().slice(-MAX_DAYS_KEPT) };
}

/* ───────────────────────── Persistence ───────────────────────── */

export interface RecallPrefs {
  cardsPerDay: number;
  /** Category ids to include; empty means none was picked: see `everything`. */
  categories: string[];
  /** With no category picked: every one of them. Else jokes and sports are off to start with. */
  everything: boolean;
  /** From the second time on, show only the opening of a post until asked for the rest (lib/recall-opening). */
  hideFirst: boolean;
}

export const DEFAULT_RECALL_PREFS: RecallPrefs = { cardsPerDay: DEFAULT_CARDS_PER_DAY, categories: [], everything: false, hideFirst: true };

export interface RecallSession {
  /** Local day this plan belongs to. */
  day: string;
  /** Planned queue in order (reviewed ids stay in place). */
  ids: string[];
  /** Ids rated today. */
  reviewed: string[];
  /** cardsPerDay and category filter the plan was built for. */
  limit: number;
  filter: string;
  /** Extra cards added with "Keep going". */
  bonus: number;
  /** Library size when planned — an empty plan is retried once the library changes. */
  libSize: number;
  completedAt?: number;
  /** Bumped on every write, so UIs can ignore storage events that arrive out of order. */
  rev?: number;
}

export const recallPrefsItem = storage.defineItem<RecallPrefs>('local:recallPrefs', { fallback: DEFAULT_RECALL_PREFS });
export const recallStatsItem = storage.defineItem<RecallStats>('local:recallStats', { fallback: EMPTY_STATS });
export const recallSessionItem = storage.defineItem<RecallSession | null>('local:recallSession', { fallback: null });

export function normalizePrefs(p: Partial<RecallPrefs> | null | undefined): RecallPrefs {
  const n = Number(p?.cardsPerDay);
  const categories = Array.isArray(p?.categories) ? [...new Set(p.categories.filter((c) => typeof c === 'string'))] : [];
  return {
    cardsPerDay: (CARDS_PER_DAY_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_CARDS_PER_DAY,
    categories,
    everything: p?.everything === true && !categories.length,
    hideFirst: p?.hideFirst !== false,
  };
}

/**
 * Stats as the app can use them, from storage or a backup file. Only real days up to tomorrow (time zones) count:
 * the newest days are the ones kept, so days from the future would push out the user's own, today included.
 */
export function normalizeStats(s: Partial<RecallStats> | null | undefined, now = Date.now()): RecallStats {
  const last = addDays(dayKey(now), 1);
  const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= last && addDays(d, 0) === d;
  const days = (v: unknown) => (Array.isArray(v) ? v.filter(isDay) : []);
  const count = (v: unknown, max: number) => (typeof v === 'number' && v > 0 ? Math.min(max, Math.floor(v)) : 0);
  return {
    totalReviews: count(s?.totalReviews, MAX_REVIEWS),
    longest: count(s?.longest, MAX_STREAK),
    activeDays: days(s?.activeDays),
    restDays: days(s?.restDays),
    daily: Object.fromEntries(
      Object.entries(s?.daily ?? {})
        .filter(([d]) => isDay(d))
        .map(([d, n]) => [d, count(n, MAX_REVIEWS_A_DAY)]),
    ),
  };
}

/**
 * `stats` as it is to be stored: with the days that `stored` has and `normalizeStats` leaves out as not here yet. A clock
 * that is behind for a while must not cost the person their history; those days count again once it is right.
 */
export function withDaysAhead(stats: RecallStats, stored: Partial<RecallStats> | null | undefined, now = Date.now()): RecallStats {
  const last = addDays(dayKey(now), 1);
  const every = normalizeStats(stored, Date.UTC(9998, 0, 1));
  const ahead = (days: string[], have: string[]) => [...new Set([...have, ...days.filter((d) => d > last)])].sort();
  const daily = Object.entries(every.daily).filter(([d]) => d > last && !(d in stats.daily));
  const activeDays = ahead(every.activeDays, stats.activeDays);
  if (!daily.length && activeDays.length === stats.activeDays.length && !every.restDays.some((d) => d > last)) return stats;
  return { ...stats, activeDays, restDays: ahead(every.restDays, stats.restDays), daily: { ...stats.daily, ...Object.fromEntries(daily) } };
}

export async function getRecallPrefs(): Promise<RecallPrefs> {
  return normalizePrefs(await recallPrefsItem.getValue());
}

/**
 * The choice without categories deleted since; with none left, as if nobody had chosen. The stored choice keeps them,
 * so undoing the deletion brings the filter back. No categories at all means they are not loaded yet.
 */
export function withoutDeleted(prefs: RecallPrefs, existing: Iterable<string>): RecallPrefs {
  const ids = new Set(existing);
  if (!ids.size || prefs.categories.every((c) => ids.has(c))) return prefs;
  return { ...prefs, categories: prefs.categories.filter((c) => ids.has(c)) };
}

/** What Recall draws from now. */
const livePrefs = async (prefs: RecallPrefs) => withoutDeleted(prefs, await db.categories.toCollection().primaryKeys());

export async function updateRecallPrefs(patch: Partial<RecallPrefs>): Promise<RecallPrefs> {
  const next = normalizePrefs({ ...(await getRecallPrefs()), ...patch });
  await recallPrefsItem.setValue(next);
  return next;
}

/** What a plan was drawn from. The empty key is also that of plans made before jokes and sports were off: those stay for their day. */
export const filterKey = (p: Pick<RecallPrefs, 'categories' | 'everything'>) => (p.everything ? '*' : [...p.categories].sort().join(','));

const nextRev = (s: RecallSession | null | undefined) => (s?.rev ?? 0) + 1;

/** Is `next` at least as new as `prev`? (Storage events can land after a newer local write.) */
export function isNewerSession(prev: RecallSession | null | undefined, next: RecallSession | null): boolean {
  return !prev || !next || next.day !== prev.day || (next.rev ?? 0) >= (prev.rev ?? 0);
}

/** Does `session` still describe today's plan for these prefs? */
export function sessionMatches(session: RecallSession | null | undefined, prefs: RecallPrefs, today: string, libSize?: number): boolean {
  if (!session || session.day !== today || session.limit !== prefs.cardsPerDay || session.filter !== filterKey(prefs)) return false;
  // An empty plan (nothing to review) is worth retrying when new posts arrive.
  if (!session.ids.length && libSize !== undefined && libSize !== session.libSize) return false;
  // Planned over the first posts of an import: a short plan grows with the library, until the first answer.
  if (!session.reviewed.length && session.ids.length < session.limit && libSize !== undefined && libSize > session.libSize) return false;
  return true;
}

/** Planned ids not rated yet, in order. */
export function pendingIds(session: RecallSession | null | undefined): string[] {
  if (!session) return [];
  const done = new Set(session.reviewed);
  return session.ids.filter((id) => !done.has(id));
}

/** Can this post be shown in a session right now? */
export function isPlayable(b: Bookmark | undefined, card: RecallCard | undefined): b is Bookmark {
  return !!b && !b.archived && card?.state !== 'done';
}

/** Those of `ids` that can be shown right now: not archived, deleted or done with elsewhere. */
async function playableIds(ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const [bs, cs] = await Promise.all([db.bookmarks.bulkGet(ids), db.recall.bulkGet(ids)]);
  return ids.filter((_, i) => isPlayable(bs[i], cs[i]));
}

/** Pending posts answered "Again" today: promised for later today, so a new plan keeps them (unless the filter leaves them out). */
async function comingBack(session: RecallSession, categories: readonly string[], now: number, tz?: string): Promise<string[]> {
  const ids = await playableIds(pendingIds(session));
  const [bs, cs] = await Promise.all([db.bookmarks.bulkGet(ids), db.recall.bulkGet(ids)]);
  return ids.filter((_, i) => againToday(cs[i], now, tz) && (!categories.length || categories.includes(bs[i]!.category)));
}

// Every write goes through one queue so rapid ratings never interleave read-modify-write cycles.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

interface TimeOpts {
  now?: number;
  tz?: string;
}

async function queueInputs(now: number) {
  const [dueCards, keys] = await Promise.all([db.recall.where('due').belowOrEqual(now).toArray(), db.recall.toCollection().primaryKeys()]);
  return { dueCards, knownIds: new Set(keys as string[]) };
}

export interface LibrarySource {
  bookmarks: readonly Bookmark[];
  byId?: ReadonlyMap<string, Bookmark>;
}

/**
 * Return today's plan, building (and persisting) it when the day, cards-per-day
 * or category filter changed. Ratings already given today are kept.
 */
export function ensureTodaySession(lib: LibrarySource, opts: TimeOpts = {}): Promise<RecallSession> {
  return serial(async () => {
    const now = opts.now ?? Date.now();
    const today = dayKey(now, opts.tz);
    const [prefs, current] = await Promise.all([getRecallPrefs().then(livePrefs), recallSessionItem.getValue()]);
    if (current && sessionMatches(current, prefs, today, lib.bookmarks.length)) return current;
    const sameDay = current?.day === today;
    const reviewed = sameDay ? current.reviewed : [];
    const bonus = sameDay ? current.bonus : 0;
    const again = sameDay ? await comingBack(current, prefs.categories, now, opts.tz) : [];
    const { dueCards, knownIds } = await queueInputs(now);
    const fill = buildQueue({
      bookmarks: lib.bookmarks,
      byId: lib.byId,
      dueCards,
      knownIds,
      exclude: new Set([...reviewed, ...again]),
      limit: Math.max(0, prefs.cardsPerDay + bonus - reviewed.length - again.length),
      categories: prefs.categories,
      everything: prefs.everything,
      day: today,
      now,
    });
    const session: RecallSession = {
      day: today,
      ids: [...reviewed, ...fill, ...again],
      reviewed,
      limit: prefs.cardsPerDay,
      filter: filterKey(prefs),
      bonus,
      libSize: lib.bookmarks.length,
      completedAt: sameDay && !fill.length && !again.length ? current.completedAt : undefined,
      rev: nextRev(current),
    };
    const stored = await recallStatsItem.getValue();
    if (!session.ids.length && lib.bookmarks.length) await recallStatsItem.setValue(withDaysAhead(markRestDay(normalizeStats(stored, now), today), stored, now));
    else if (fill.length) {
      // An earlier plan today found nothing (another filter, fewer posts); now there is something to review after all.
      const stats = normalizeStats(stored, now);
      if (stats.restDays.includes(today)) await recallStatsItem.setValue(withDaysAhead({ ...stats, restDays: stats.restDays.filter((d) => d !== today) }, stored, now));
    }
    await recallSessionItem.setValue(session);
    return session;
  });
}

/**
 * Drop a plan of which nothing can be shown any more, so that the day is planned again. Asks the disk first: the screen
 * may be a moment behind an answer just taken back, or one given in another tab. Gives the plan that stands.
 */
export function dropPlan(planned: RecallSession): Promise<RecallSession | null> {
  return serial(async () => {
    if ((await playableIds(planned.ids)).length) return recallSessionItem.getValue();
    const session = await recallSessionItem.getValue();
    if (!session || session.day !== planned.day || session.rev !== planned.rev) return session;
    await recallSessionItem.removeValue();
    return null;
  });
}

/** "Keep going": append `count` more cards to today's plan. */
export function extendSession(lib: LibrarySource, count = 5, opts: TimeOpts = {}): Promise<RecallSession | null> {
  return serial(async () => {
    const now = opts.now ?? Date.now();
    const today = dayKey(now, opts.tz);
    const [prefs, session] = await Promise.all([getRecallPrefs().then(livePrefs), recallSessionItem.getValue()]);
    if (!session || session.day !== today) return session;
    const { dueCards, knownIds } = await queueInputs(now);
    const fill = buildQueue({ bookmarks: lib.bookmarks, byId: lib.byId, dueCards, knownIds, exclude: new Set(session.ids), limit: count, categories: prefs.categories, everything: prefs.everything, day: today, now });
    const next: RecallSession = { ...session, ids: [...session.ids, ...fill], bonus: session.bonus + count, rev: nextRev(session) };
    await recallSessionItem.setValue(next);
    return next;
  });
}

export interface ReviewResult {
  id: string;
  rating: RecallRating;
  card: RecallCard;
  session: RecallSession | null;
  stats: RecallStats;
  /** This rating finished today's session. */
  completed: boolean;
  /** "Again soon" sent the card to the back of today's session (it is still pending). */
  requeued: boolean;
  /** State needed to take this review back, and the local day it was counted on (see undoReview). */
  undo: { prevCard?: RecallCard; prevSession: RecallSession | null; prevStats: RecallStats; prevRead?: 0 | 1; prevImported?: 1; prevArchived?: 0 | 1; day: string };
}

/**
 * Rate a card: reschedule it, mark the post read (or archive it for
 * "Not useful"), tick today's session and streak.
 */
export function review(id: string, rating: RecallRating, opts: TimeOpts = {}): Promise<ReviewResult> {
  return serial(async () => {
    const now = opts.now ?? Date.now();
    const today = dayKey(now, opts.tz);
    const [prevCard, bookmark, prevSession, rawStats] = await Promise.all([db.recall.get(id), db.bookmarks.get(id), recallSessionItem.getValue(), recallStatsItem.getValue()]);
    const prevStats = normalizeStats(rawStats, now);
    // "Again" (first time today, with other cards still waiting) keeps the card in today's session, at the back.
    // Posts archived or deleted since the plan was made are not waiting: the view does not show them either.
    const alone = !(prevSession?.day === today && (await playableIds(pendingIds(prevSession).filter((x) => x !== id))).length);
    const requeue = rating === 'again' && againRequeues(prevCard, now, opts.tz, alone);
    const card = schedule(prevCard, id, rating, now, opts.tz, { alone });
    await db.recall.put(card);
    if (rating === 'notUseful') {
      if (bookmark && !bookmark.archived) await setArchived([id], true);
    } else if (bookmark && neverOpened(bookmark)) {
      // Now it was; an old import stops counting as unopened too.
      await markOpened([id]);
    }

    let session = prevSession;
    if (session && session.day === today) {
      if (requeue) session = { ...session, ids: [...session.ids.filter((x) => x !== id), id], reviewed: session.reviewed.filter((x) => x !== id) };
      else if (!session.reviewed.includes(id)) session = { ...session, reviewed: [...session.reviewed, id], ids: session.ids.includes(id) ? session.ids : [...session.ids, id] };
    } else {
      // Rated outside today's plan (e.g. a tab left open past midnight): keep the
      // rating and force a re-plan on next load.
      session = { day: today, ids: [id], reviewed: requeue ? [] : [id], limit: -1, filter: '', bonus: 0, libSize: 0 };
    }
    session = { ...session, rev: nextRev(prevSession) };
    let stats = recordReviews(prevStats, today);
    let completed = false;
    if (session.limit !== -1 && !session.completedAt && alone && !requeue) {
      session = { ...session, completedAt: now };
      stats = markDayComplete(stats, today);
      completed = true;
    }
    await Promise.all([recallSessionItem.setValue(session), recallStatsItem.setValue(withDaysAhead(stats, rawStats, now))]);
    return { id, rating, card, session, stats, completed, requeued: requeue, undo: { prevCard, prevSession, prevStats, prevRead: bookmark?.read, prevImported: bookmark?.imported, prevArchived: bookmark?.archived, day: today } };
  });
}

/** Remove one review given on `day` from the stats; `prev` is how they stood just before it. */
function withoutReview(stats: RecallStats, prev: RecallStats, day: string, dayComplete: boolean): RecallStats {
  const daily = { ...stats.daily };
  const left = Math.max(0, (daily[day] ?? 0) - 1);
  if (left) daily[day] = left;
  else delete daily[day];
  const next = { ...stats, totalReviews: Math.max(0, stats.totalReviews - 1), daily };
  // The day stays in the streak while it is still earned: enough reviews, a finished session, or one finished earlier that day.
  const earnedEarlier = prev.activeDays.includes(day) && (prev.daily[day] ?? 0) < STREAK_MIN_REVIEWS;
  if (earnedEarlier || !stats.activeDays.includes(day) || left >= STREAK_MIN_REVIEWS || dayComplete) return next;
  const dropped: RecallStats = { ...next, activeDays: stats.activeDays.filter((d) => d !== day), restDays: prev.restDays.includes(day) ? [...stats.restDays, day].sort() : stats.restDays, longest: 0 };
  const latest = dropped.activeDays.at(-1);
  // The record goes back a day if the run up to this day was the record.
  const before = prev.activeDays.includes(day) && computeStreak(prev, day).current >= prev.longest ? prev.longest - 1 : prev.longest;
  return { ...dropped, longest: Math.max(before, latest ? computeStreak(dropped, latest).current : 0) };
}

/**
 * Take one review back: the card's schedule, the post's read/archived state
 * and this review's share of today's session and stats. Reviews given after it
 * stay. Undoing the same review twice (or one that a newer rating of the same
 * card replaced) changes nothing.
 */
export function undoReview(r: ReviewResult): Promise<{ session: RecallSession | null; stats: RecallStats }> {
  return serial(async () => {
    const { prevCard, prevSession, prevStats, prevRead, prevImported, prevArchived, day } = r.undo;
    const [card, session, rawStats] = await Promise.all([db.recall.get(r.id), recallSessionItem.getValue(), recallStatsItem.getValue()]);
    const stats = normalizeStats(rawStats);
    if (!card || card.lastReviewedAt !== r.card.lastReviewedAt || card.reviews !== r.card.reviews) return { session, stats };
    // First: leaving the archive clears a "Not useful" schedule, and the one put back below must stay.
    if (r.rating === 'notUseful' && prevArchived === 0) await setArchived([r.id], false);
    if (prevCard) await db.recall.put(prevCard);
    else await db.recall.delete(r.id);
    if (r.rating !== 'notUseful' && prevRead === 0) await setRead([r.id], false);
    if (prevImported && prevRead === 1) await setImported([r.id]);

    let next = session;
    if (session && session.day === day) {
      const before = prevSession?.day === day ? prevSession : null;
      // Rated outside a plan (see `review`): there is no queue to put the card back into.
      const unplanned = !before && session.limit === -1;
      const reviewed = before?.reviewed.includes(r.id) ? session.reviewed : session.reviewed.filter((x) => x !== r.id);
      const ids = session.ids.filter((x) => x !== r.id);
      if (unplanned) next = ids.length ? { ...session, ids, reviewed } : prevSession;
      else {
        // Back to the front of what is left today.
        const done = new Set(reviewed);
        const at = ids.findIndex((x) => !done.has(x));
        ids.splice(at < 0 ? ids.length : at, 0, r.id);
        next = { ...session, ids, reviewed, completedAt: before?.completedAt };
      }
      next = next && { ...next, rev: nextRev(session) };
    }
    const nextStats = withoutReview(stats, prevStats, day, next?.day === day && !!next.completedAt);
    await Promise.all([recallSessionItem.setValue(next), recallStatsItem.setValue(withDaysAhead(nextStats, rawStats))]);
    return { session: next, stats: nextStats };
  });
}

/** Posts marked "Done with it" that are still in the library, the latest first. */
export async function doneWithPosts(): Promise<Bookmark[]> {
  const cards = (await db.recall.where('state').equals('done').toArray()).filter((c) => c.lastRating !== 'notUseful').sort((a, b) => (b.lastReviewedAt ?? 0) - (a.lastReviewedAt ?? 0));
  return (await db.bookmarks.bulkGet(cards.map((c) => c.id))).filter((b): b is Bookmark => !!b && !b.archived);
}

/** "Bring back": a post marked "Done with it" is reviewed again, from tomorrow, on the first step. Gives the card as it was. */
export function bringBack(id: string, opts: TimeOpts = {}): Promise<RecallCard | undefined> {
  return serial(async () => {
    const now = opts.now ?? Date.now();
    const card = await db.recall.get(id);
    if (!card || card.state !== 'done') return undefined;
    await db.recall.put({ ...card, state: 'learning', reps: 0, interval: 1, due: nextDayStart(now, opts.tz) });
    return card;
  });
}

/** Retires it again, unless it was answered (or reset) in the meantime. */
export function undoBringBack(before: RecallCard): Promise<boolean> {
  return serial(async () => {
    const card = await db.recall.get(before.id);
    if (!card || card.state === 'done' || card.reviews !== before.reviews || card.lastReviewedAt !== before.lastReviewedAt) return false;
    await db.recall.put(before);
    return true;
  });
}

/** "Skip": no scheduling change, the card moves to the end of today's queue. */
export function skipCard(id: string): Promise<RecallSession | null> {
  return serial(async () => {
    const session = await recallSessionItem.getValue();
    if (!session || !session.ids.includes(id)) return session;
    const next = { ...session, ids: [...session.ids.filter((x) => x !== id), id], rev: nextRev(session) };
    await recallSessionItem.setValue(next);
    return next;
  });
}

export interface Postponed {
  id: string;
  session: RecallSession | null;
  undo: { prevCard?: RecallCard; due: number };
}

/** "Read later": out of today's session and back tomorrow, without an answer. Neither the schedule's steps nor the streak notice. */
export function postpone(id: string, opts: TimeOpts = {}): Promise<Postponed> {
  return serial(async () => {
    const now = opts.now ?? Date.now();
    const [prevCard, session] = await Promise.all([db.recall.get(id), recallSessionItem.getValue()]);
    const due = nextDayStart(now, opts.tz);
    await db.recall.put({ ...(prevCard ?? newCard(id, now)), due, postponed: true });
    const next = session && session.ids.includes(id) ? { ...session, ids: session.ids.filter((x) => x !== id), rev: nextRev(session) } : session;
    if (next !== session) await recallSessionItem.setValue(next);
    return { id, session: next, undo: { prevCard, due } };
  });
}

/** Takes "Read later" back: the post is next again today. Nothing happens once the day is over or it was answered elsewhere. */
export function undoPostpone(p: Postponed, opts: TimeOpts = {}): Promise<RecallSession | null | undefined> {
  return serial(async () => {
    const [card, session] = await Promise.all([db.recall.get(p.id), recallSessionItem.getValue()]);
    if (!card || card.due !== p.undo.due || card.reviews !== p.undo.prevCard?.reviews) return undefined;
    if (p.undo.prevCard) await db.recall.put(p.undo.prevCard);
    else await db.recall.delete(p.id);
    if (!session || session.day !== dayKey(opts.now ?? Date.now(), opts.tz) || session.ids.includes(p.id)) return session;
    const done = new Set(session.reviewed);
    const ids = [...session.ids];
    const at = ids.findIndex((x) => !done.has(x));
    ids.splice(at < 0 ? ids.length : at, 0, p.id);
    // The day stays earned if finishing without this post had earned it.
    const next = { ...session, ids, completedAt: undefined, rev: nextRev(session) };
    await recallSessionItem.setValue(next);
    return next;
  });
}

/** Credit the day when the plan ran out without a final rating (e.g. leftovers were archived elsewhere). */
export function completeSession(opts: TimeOpts = {}): Promise<{ session: RecallSession | null; stats: RecallStats }> {
  return serial(async () => {
    const now = opts.now ?? Date.now();
    const today = dayKey(now, opts.tz);
    const [session, rawStats] = await Promise.all([recallSessionItem.getValue(), recallStatsItem.getValue()]);
    let stats = normalizeStats(rawStats, now);
    if (!session || session.day !== today || session.completedAt || !session.reviewed.length) return { session, stats };
    const next = { ...session, completedAt: now, rev: nextRev(session) };
    stats = markDayComplete(stats, today);
    await Promise.all([recallSessionItem.setValue(next), recallStatsItem.setValue(withDaysAhead(stats, rawStats, now))]);
    return { session: next, stats };
  });
}

/** Forget all review history, schedules and streaks (bookmarks and prefs are untouched). */
export function resetRecall(): Promise<void> {
  return serial(async () => {
    await db.recall.clear();
    await Promise.all([recallSessionItem.removeValue(), recallStatsItem.removeValue()]);
  });
}

/* ───────────────────────── Summary (Home widget / sidebar badge) ───────────────────────── */

export interface RecallSummary {
  /** Cards left in today's session (an estimate until the session is planned). */
  dueToday: number;
  streak: number;
  /** Today's session is finished. */
  doneToday: boolean;
  reviewedToday: number;
  /** reviewedToday + dueToday */
  planned: number;
  longest: number;
  /** Today already counts toward the streak. */
  todayCounts: boolean;
  /** A streak is running and today hasn't been earned yet. */
  streakAtRisk: boolean;
}

/**
 * How many cards buildQueue would plan right now, up to `slots`, without
 * reading the whole library: due cards whose post is still playable, then
 * posts that never entered Recall. (What is off to start with counts too: it fills the places that stay free.)
 */
async function countPlannable(categories: readonly string[], reviewed: ReadonlySet<string>, slots: number, now: number): Promise<number> {
  const cats = categories.length ? new Set(categories) : null;
  const [dueCards, knownKeys] = await Promise.all([db.recall.where('due').belowOrEqual(now).toArray(), db.recall.toCollection().primaryKeys()]);
  const dueIds = dueCards.filter((c) => c.state !== 'done' && !reviewed.has(c.id)).map((c) => c.id);
  let n = 0;
  for (const b of await db.bookmarks.bulkGet(dueIds)) if (b && !b.archived && !b.partial && (!cats || cats.has(b.category))) n++;
  if (n >= slots) return slots;

  const pool = () => (cats ? db.bookmarks.where('[archived+category]').anyOf([...cats].map((c) => [0, c])) : db.bookmarks.where('archived').equals(0));
  const known = new Set<string>(knownKeys);
  for (const id of reviewed) known.add(id);
  // Among this many posts enough are new to Recall, if the pool has them. The full list is the fallback (partial rows).
  const enough = known.size + slots;
  for (const limit of [enough, 0]) {
    const keys = await (limit ? pool().limit(limit) : pool()).primaryKeys();
    const fresh = keys.filter((id) => !known.has(id));
    for (let i = 0; i < fresh.length; i += 200) {
      const ids = fresh.slice(i, i + 200);
      for (const b of await db.bookmarks.bulkGet(ids)) if (b && !b.partial && ++n >= slots) return slots;
      for (const id of ids) known.add(id);
    }
    if (keys.length < enough) break;
  }
  return n;
}

/** Dexie-only part of the summary (safe inside liveQuery). */
export async function summarize(prefsIn: RecallPrefs, session: RecallSession | null, statsIn: RecallStats, now: number, tz?: string): Promise<RecallSummary> {
  const prefs = await livePrefs(normalizePrefs(prefsIn));
  const stats = normalizeStats(statsIn, now);
  const today = dayKey(now, tz);
  const streak = computeStreak(stats, today);
  const reviewedToday = session?.day === today ? session.reviewed.length : 0;
  let dueToday: number;
  if (session && sessionMatches(session, prefs, today)) {
    dueToday = (await playableIds(pendingIds(session))).length;
  } else {
    const slots = Math.max(0, prefs.cardsPerDay + (session?.day === today ? session.bonus : 0) - reviewedToday);
    if (!slots) dueToday = 0;
    else {
      dueToday = await countPlannable(prefs.categories, new Set(session?.day === today ? session.reviewed : []), slots, now);
    }
  }
  return {
    dueToday,
    streak: streak.current,
    doneToday: reviewedToday > 0 && dueToday === 0,
    reviewedToday,
    planned: reviewedToday + dueToday,
    longest: streak.longest,
    todayCounts: streak.todayCounts,
    streakAtRisk: streak.atRisk,
  };
}

export async function getRecallSummary(now = Date.now()): Promise<RecallSummary> {
  const [prefs, session, stats] = await Promise.all([recallPrefsItem.getValue(), recallSessionItem.getValue(), recallStatsItem.getValue()]);
  return summarize(prefs, session, stats, now);
}

/* ───────────────────────── React hooks ───────────────────────── */

/**
 * Storage item as React state: `undefined` until first read, then follows
 * changes from any tab. The setter only updates local state (for optimistic UI).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useStoredItem<T>(item: WxtStorageItem<T, any>): [T | undefined, (v: T) => void] {
  const [value, setValue] = useState<T | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void item.getValue().then((v) => alive && setValue(v));
    const unwatch = item.watch((v) => setValue(v));
    return () => {
      alive = false;
      unwatch();
    };
  }, [item]);
  return [value, setValue];
}

/** `Date.now()` that refreshes at local midnight, on focus and every `everyMs` (if given). */
export function useClock(everyMs?: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const bump = () => setNow(Date.now());
    const midnight = window.setTimeout(bump, Math.min(nextDayStart(now) - Date.now() + 500, 2 ** 31 - 1));
    const interval = everyMs ? window.setInterval(bump, everyMs) : undefined;
    const onVisible = () => document.visibilityState === 'visible' && bump();
    window.addEventListener('focus', bump);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(midnight);
      window.clearInterval(interval);
      window.removeEventListener('focus', bump);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [now, everyMs]);
  return now;
}

/** Live Recall summary for a Home widget or sidebar badge. `undefined` while loading. */
export function useRecallSummary(): RecallSummary | undefined {
  const [prefs] = useStoredItem(recallPrefsItem);
  const [session] = useStoredItem(recallSessionItem);
  const [stats] = useStoredItem(recallStatsItem);
  const now = useClock();
  const day = dayKey(now);
  return useLiveQuery(
    () => (prefs && session !== undefined && stats ? summarize(prefs, session, stats, Date.now()) : undefined),
    [prefs, session, stats, day],
  );
}
