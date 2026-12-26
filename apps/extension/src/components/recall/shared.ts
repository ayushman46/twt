import { t, type MessageKey } from '@/i18n';
import { addDays, countdownParts, dayStart, type RatingHint, type RecallRating } from '@/lib/recall';
import type { Bookmark, RecallCard } from '@/lib/types';

/** One post of today's session: the live bookmark and its schedule. */
export interface RecallRow {
  id: string;
  b?: Bookmark;
  card?: RecallCard;
}
export type PlayableRow = RecallRow & { b: Bookmark };

export type EndGroup = 'soon' | 'later' | 'done' | 'archived';

/** Today's posts by what happens to them next, in the order they were answered. "Soon" is within a week. Empty groups are left out. */
export function endGroups(rows: readonly PlayableRow[], today: string): Array<{ id: EndGroup; posts: Bookmark[] }> {
  const week = dayStart(addDays(today, 8));
  const of = ({ b, card }: PlayableRow): EndGroup => {
    if (b.archived || card?.lastRating === 'notUseful') return 'archived';
    if (card?.state === 'done') return 'done';
    return card && card.due >= week ? 'later' : 'soon';
  };
  return (['soon', 'later', 'done', 'archived'] as const).map((id) => ({ id, posts: rows.filter((r) => of(r) === id).map((r) => r.b) })).filter((g) => g.posts.length);
}

/** Pixels after which letting go answers, however slowly. */
export const SWIPE_AT = 96;
/** A flick: this far, at this many pixels per millisecond, the way it went. */
const FLICK_AT = 32;
const FLICK_SPEED = 0.5;

/** Does letting go here answer the post? `speed` is signed like `dx`. */
export const swipeAnswers = (dx: number, speed: number) => Math.abs(dx) >= SWIPE_AT || (Math.abs(dx) >= FLICK_AT && speed * Math.sign(dx) >= FLICK_SPEED);

export interface Outlook {
  tomorrow: number;
  week: number;
  mastered: number;
  inRotation: number;
}

export const RATINGS: ReadonlyArray<{ id: RecallRating; key: string }> = [
  { id: 'again', key: '1' },
  { id: 'good', key: '2' },
  { id: 'mastered', key: '3' },
  { id: 'notUseful', key: '4' },
];

export const ratingLabel = (r: RecallRating) => t(`recall.rating.${r}` as MessageKey);

/** "later today", "in 3 days", "won’t come back"… */
export const hintText = (h: RatingHint) => t(`recall.when.${h.unit}` as MessageKey, { count: h.count });

/** "6h 12m" until the next session, in the UI language. */
export function countdown(ms: number): string {
  const { h, m } = countdownParts(ms);
  if (h) return t('recall.countdownHm', { h, m });
  return m ? t('recall.countdownM', { m }) : t('recall.countdownSoon');
}

/** Whole days, then 30-day months and 365-day years. */
export function savedAgo(savedAt: number, now: number): string {
  const days = Math.floor((now - savedAt) / 86_400_000);
  if (days < 1) return t('recall.savedToday');
  if (days < 2) return t('recall.savedYesterday');
  if (days < 30) return t('recall.savedDaysAgo', { count: days });
  const months = Math.floor(days / 30);
  if (days < 365 && months < 12) return t('recall.savedMonthsAgo', { count: months });
  return t('recall.savedYearsAgo', { count: Math.max(1, Math.floor(days / 365)) });
}

const SAID_MAX = 240;

/** A post as it is read out: its words, a link as the site it leads to. Without words, what it links to or what its picture shows; the site alone says little. */
export function spokenText(b: Pick<Bookmark, 'text' | 'article' | 'card' | 'media'>, max = SAID_MAX): string {
  const words = b.text
    .replace(/https?:\/\/(?:www\.)?([^\s/?#]+)\S*/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const title = b.article?.title || b.card?.title || b.media.find((m) => m.alt?.trim())?.alt;
  const said = (!b.text.replace(/https?:\/\/\S+/gi, '').trim() && title) || words || t('common.mediaPost');
  if (said.length <= max) return said;
  // Never half a word, or half a character where there are no spaces.
  const space = said.lastIndexOf(' ', max);
  return `${space > max / 2 ? said.slice(0, space) : [...said.slice(0, max)].slice(0, -1).join('')}…`;
}

/** What to call a post in one line: its words without links, else its headline. */
export function postLine(b: Bookmark): string {
  const words = b.text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  return words || b.article?.title || b.card?.title || t('common.mediaPost');
}
