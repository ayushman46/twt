/**
 * "Remember first, then read": how much of a post Recall gives away before you ask for it.
 * Pure and without React, so the popup and Home use the same words as the Recall screen.
 */
import type { Bookmark, RecallCard } from './types';

/** Shorter posts are read in one look: hiding a part of them would only cost a tap. */
export const HIDE_FROM = 90;
/** Longest opening, and the least that must stay hidden for the question to be one. */
const OPENING_MAX = 80;
const REST_MIN = 40;

/** Full stops that end no sentence: titles, initials, "Rs.", list numbers. */
const NOT_AN_END = '\\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|No|Rs|Fig|approx|[A-Z])|\\.[a-z]|(?:^|\\s)\\d{1,2}';
const FIRST_SENTENCE = new RegExp(`^[\\s\\S]{12,${OPENING_MAX}}?(?:(?=\\n)|(?:[?!।…]|(?<!${NOT_AN_END})\\.)[.?!।…]*(?=\\s+[^a-z\\s]))`);

const words = (text: string) =>
  text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n\s*/g, '\n')
    .trim();

/** At most `max` characters, ending with a whole word where there are words, never inside a character. */
function cut(text: string, max: number): string {
  const head = text.slice(0, max + 1);
  const space = head.search(/\s\S*$/);
  let out = space > max / 2 ? head.slice(0, space) : text.slice(0, max);
  if (/[\ud800-\udbff]$/.test(out)) out = out.slice(0, -1);
  // Not between a letter and its vowel sign either.
  if (space <= max / 2) while (out && /^\p{M}/u.test(text.slice(out.length))) out = out.slice(0, -1);
  return `${out.replace(/[\s,;:–—-]+$/, '')}…`;
}

/**
 * The first line or sentence of a post that waits to be asked for, or null when the post is simply shown:
 * the first time round, when it is short, when a picture or a poll carries it.
 */
export function openingOf(b: Pick<Bookmark, 'text' | 'media' | 'poll'>, card: Pick<RecallCard, 'reviews'> | undefined): string | null {
  if (!card?.reviews || b.media.length || b.poll) return null;
  const text = words(b.text);
  if (text.length < HIDE_FROM) return null;
  const first = FIRST_SENTENCE.exec(text)?.[0].trim();
  const opening = first && text.length - first.length >= REST_MIN ? first : cut(text, Math.min(OPENING_MAX, Math.floor(text.length * 0.45)));
  return opening.replace(/\s+/g, ' ');
}
