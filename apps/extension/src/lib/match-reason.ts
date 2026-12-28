/**
 * Why a post is among the results, when its tile or row does not show it. Pure.
 * A tile shows the first lines of the words, of the quoted post and of the note. What lies past them, and what a tile
 * never shows (tags, descriptions of pictures, addresses), is named in one line. A row shows one text (rowText) and nothing else.
 */
import { cutAtWord, excerpt, highlightRegex } from '@/components/TweetText';
import type { MessageKey } from '@/i18n';
import type { Bookmark } from './types';

export type ReasonField = 'tag' | 'note' | 'quote' | 'link' | 'name' | 'picture' | 'summary';
export interface MatchReason {
  field: ReasonField;
  /** The words around the match, on one line. */
  text: string;
}

export const REASON_LABEL: Record<ReasonField, MessageKey> = {
  tag: 'common.tag',
  note: 'common.note',
  quote: 'match.quote',
  link: 'match.link',
  name: 'match.name',
  picture: 'media.image',
  summary: 'card.aiSummary',
};

/** Characters that surely are inside the 5 lines of a quoted post and the 3 of a note on the narrowest tile. */
const QUOTE_SEEN = 150;
const NOTE_SEEN = 90;
const NOTE_LINES = 3;
/** The same for the two lines of an article's opening. */
const PREVIEW_SEEN = 70;
const MAX = 80;

/** Far more than the three lines a tile shows of a note, at any width. */
const NOTE_ON_TILE = 600;
/** The start of a note, for a tile: laying out a very long one, of which no more is seen, held up the page for many seconds. A match further on is in the line below (matchReason). */
export const tileNote = (note: string): string => (note.length > NOTE_ON_TILE ? note.slice(0, NOTE_ON_TILE).replace(/[\ud800-\udbff]$/, '') : note);

const compiled = new WeakMap<string[], RegExp[]>();
/** One expression per word looked for. The list is the same object for every tile of a search. */
function wordsOf(terms: string[]): RegExp[] {
  let list = compiled.get(terms);
  if (!list) compiled.set(terms, (list = terms.map((x) => highlightRegex([x])).filter((x): x is RegExp => !!x)));
  return list;
}

/** Where `re` first matches, or -1. `search` ignores and keeps the expression's own position. */
const at = (text: string | undefined, re: RegExp) => (text ? text.search(re) : -1);

const within = (i: number, seen: number) => i >= 0 && i < seen;

/**
 * The one text a row shows: the post's words, or what stands in for them when it has none. An address alone is not
 * words: the title of what it leads to says more. Empty when there is nothing but media, or nothing at all.
 */
export function rowText(b: Bookmark): string {
  if (b.text.replace(/https?:\/\/\S+/g, '').trim()) return b.text;
  return b.article?.title || b.card?.title || b.summary || b.quoted?.text || b.poll?.options.map((o) => o.label).join(' / ') || b.text.trim();
}

/**
 * The first word looked for that the tile (or the row) does not show, and where the post has it.
 * A row names its author; a table's row gives the handle instead; where there is no room for either, it is 'words'. `showSummary`: tiles draw the AI summary.
 */
export function matchReason(b: Bookmark, terms: string[] | undefined, on: 'tile' | 'row' | 'table' | 'words' = 'tile', showSummary = true): MatchReason | null {
  if (!terms?.length) return null;
  const titles = [b.card?.title, b.article?.title];
  const handle = `@${b.author.handle}`;
  // The post's own words count as shown wherever the match is: a tile starts them there (tileText), and so does a row.
  const shown = [on === 'words' ? '' : on === 'table' ? handle : b.author.name || handle, ...(on === 'tile' ? [b.text, ...titles, showSummary ? b.summary : ''] : [rowText(b)])];
  for (const re of wordsOf(terms)) {
    const inQuote = at(b.quoted?.text, re);
    const inNote = at(b.note, re);
    if (on === 'tile' && (within(inQuote, QUOTE_SEEN) || (within(inNote, NOTE_SEEN) && b.note.slice(0, inNote).split('\n').length <= NOTE_LINES) || within(at(b.article?.preview, re), PREVIEW_SEEN))) continue;
    if (shown.some((x) => at(x, re) >= 0)) continue;
    const tag = b.tags.find((x) => at(`#${x}`, re) >= 0);
    if (tag) return { field: 'tag', text: `#${tag}` };
    if (inNote >= 0) return { field: 'note', text: cutAtWord(excerpt(b.note, re), MAX) };
    if (inQuote >= 0) return { field: 'quote', text: cutAtWord(excerpt(b.quoted!.text, re), MAX) };
    const name = [handle, b.author.name].find((x) => at(x, re) >= 0);
    if (name) return { field: 'name', text: name };
    // Last, the words: only a row that shows a title in place of a bare address comes this far with a match in them.
    const link = [...titles, b.card?.description, b.article?.preview, ...b.links.map((l) => l.display), b.text].find((x) => at(x, re) >= 0);
    if (link) return { field: 'link', text: cutAtWord(excerpt(link, re), MAX) };
    const alt = b.media.find((m) => at(m.alt, re) >= 0)?.alt;
    if (alt) return { field: 'picture', text: cutAtWord(excerpt(alt, re), MAX) };
    if (at(b.summary, re) >= 0) return { field: 'summary', text: cutAtWord(excerpt(b.summary!, re), MAX) };
    // Found by another spelling, a category or a collection: nothing to mark.
  }
  return null;
}

/** Characters that surely are inside a folded tile's 8 lines (258px at 15px, the narrowest tile). */
const TILE_SEEN = 220;
const TILE_LINES = 7;
const LEAD_IN = 60;
const LONGEST = 200;

/** Where the word that runs up to `end` begins. Looks back a little further than anyone needs, never through a whole post. */
function wordStart(text: string, end: number): number {
  let i = end;
  while (i > 0 && end - i <= LONGEST && !/\s/.test(text[i - 1]!)) i--;
  return i;
}

/**
 * A folded post's words, from shortly before the first match when that lies past the fold. Line breaks stay.
 * Only for posts that are folded (isLongPost) and not opened with "Show more".
 */
export function tileText(text: string, terms: string[] | undefined): string {
  if (!terms?.length) return text;
  const hits = wordsOf(terms)
    .map((re) => text.search(re))
    .filter((i) => i >= 0);
  if (!hits.length) return text;
  const first = Math.min(...hits);
  if (first < TILE_SEEN && text.slice(0, first).split('\n').length <= TILE_LINES) return text;
  // At the start of a word (an address is one word); in a script without spaces, of a character.
  const space = text.slice(first - LEAD_IN, first).search(/\s/);
  let from = space >= 0 ? first - LEAD_IN + space + 1 : wordStart(text, first);
  if (first - from > LONGEST) from = first - LEAD_IN;
  if (/[\udc00-\udfff]/.test(text[from]!)) from++;
  return `… ${text.slice(from).trimStart()}`;
}
