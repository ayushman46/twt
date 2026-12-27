/** Which saved post Home puts in front of you today. Pure apart from the small memory at the end. */
import { dayRandom } from '@/lib/recall';
import type { Bookmark, RecallCard } from '@/lib/types';
import { savedTimeKnown } from './saved-time';

const DAY = 86_400_000;
/** A post counts as rediscovered once it has been out of sight this long. */
const OLD_AFTER = 14 * DAY;

export interface FeaturedInput {
  bookmarks: readonly Bookmark[];
  /** Local day key: the order changes once a day, not on every visit. */
  day: string;
  now: number;
  /** Posts dismissed from Home. */
  hidden: ReadonlySet<string>;
  /** Shown elsewhere on the page (the first Recall card). */
  skip?: string;
  /** What Recall has shown or is about to show: Home is for the others. */
  recall?: RecallSeen;
}

export interface RecallSeen {
  /** Answered "Done with it": they are not meant to come back. */
  done: ReadonlySet<string>;
  /** Today's session. */
  plan: ReadonlySet<string>;
  /** Gone over in the last seven days. */
  recent: ReadonlySet<string>;
}

const RECENT = 7 * DAY;
/** With fewer than this, there is nothing to look through. */
const ENOUGH = 3;

/** What Home leaves to Recall, from the Recall cards and today's plan. */
export function recallSeen(cards: readonly RecallCard[], plan: Iterable<string>, now: number): RecallSeen {
  const done = new Set<string>();
  const recent = new Set<string>();
  for (const c of cards) {
    if (c.state === 'done') done.add(c.id);
    if (c.lastReviewedAt !== undefined && c.lastReviewedAt > now - RECENT) recent.add(c.id);
  }
  return { done, plan: new Set(plan), recent };
}

/** The words of a post on one line, without links; the title of what it links to when it has none. */
export function plainText(b: Pick<Bookmark, 'text' | 'card' | 'article'>): string {
  const words = b.text.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return words || b.article?.title || b.card?.title || '';
}

/** Whether `plainText` would find anything: one look instead of a clean-up, for a library of any size. */
export const hasWords = (b: Pick<Bookmark, 'text' | 'card' | 'article'>): boolean => /(?:^|\s)(?!https?:\/\/)\S/.test(b.text) || !!b.article?.title || !!b.card?.title;

/** The words of a post in a list. One that only quotes shows what it quotes, whose language X does not tell. */
export function listWords(b: Pick<Bookmark, 'text' | 'lang' | 'card' | 'article' | 'quoted'>): { text: string; lang?: string } {
  const own = plainText(b);
  return own || !b.quoted ? { text: own, lang: b.lang } : { text: plainText({ text: b.quoted.text }) };
}

/**
 * Today's order of posts to rediscover, best first: old ones that Recall leaves alone. Where those are too few,
 * others follow at the end: newer saves, then what was gone over in Recall this week, then today's session, last
 * what you were done with.
 */
export function featuredOrder({ bookmarks, day, now, hidden, skip, recall }: FeaturedInput): Bookmark[] {
  const order = bookmarks
    .filter((b) => !b.archived && !b.partial && !hidden.has(b.id) && b.id !== skip && hasWords(b))
    .map((b) => {
      const n = b.text.length;
      // Chance decides, with better odds for something with enough to read. Nothing here may depend on
      // read, starred or notes: opening or starring the post would swap it out from under you.
      const s = dayRandom(day, b.id) + (n >= 60 && n <= 700 ? 0.5 : 0);
      return { b, s };
    })
    .sort((x, y) => y.s - x.s || (x.b.id < y.b.id ? -1 : 1))
    .map((x) => x.b);
  const group = (b: Bookmark) => {
    if (recall?.done.has(b.id)) return 4;
    if (recall?.plan.has(b.id)) return 3;
    if (recall?.recent.has(b.id)) return 2;
    return b.savedAt < now - OLD_AFTER && savedTimeKnown(b) ? 0 : 1;
  };
  const groups: Bookmark[][] = [[], [], [], [], []];
  for (const b of order) groups[group(b)]!.push(b);
  const out = groups[0]!;
  for (let i = 1; i < groups.length && out.length < ENOUGH; i++) out.push(...groups[i]!);
  return out;
}

/** The next two posts in today's order after the one on show, leaving out what is on the page already. */
export function runnersUp(order: readonly Bookmark[], turn: number, exclude: ReadonlySet<string>): Bookmark[] {
  const out: Bookmark[] = [];
  const lead = order[turn % order.length]?.id;
  for (let i = 1; i < order.length && out.length < 2; i++) {
    const b = order[(turn + i) % order.length]!;
    if (b.id !== lead && !exclude.has(b.id)) out.push(b);
  }
  return out;
}

const INDIC = /^(hi|mr|bn|pa|gu|ta|te|kn|ml)\b/;
const LINK = /[([]?https?:\/\/\S+/g;
/** Full stops that end no sentence: titles, initials ("U.S. dollar") and the numbers of a list ("1. Write"). */
const NOT_AN_END = '\\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|No|Rs|Fig|approx|[A-Z])|\\.[a-z]|(?:^|\\s)\\d{1,2}';
/** A first line, or a first sentence with something other than a lowercase word after it, of 16 to 110 characters. */
const OPENING = new RegExp(`^([\\s\\S]{16,110}?)(\\n+|(?:[?!।:…]|(?<!${NOT_AN_END})\\.)[.?!।:…]*(?=\\s+[^a-z\\s])\\s*)`);

/** Pixels for the words on a wide page: the 400 of the lead less its heading line, byline, follow-up posts and gaps. */
const ROOM = 189;
/** The same for a post of words alone, inside its tile. */
const TILE_ROOM = 155;
/** Line heights of the two headline sizes in globals.css: Latin, then Indian scripts. */
const LEADING = { l: [38, 43], m: [32, 36] } as const;

export interface LeadParts {
  /** The opening words, set large. A post without a short opening is all headline, cut where the room ends. */
  headline: string;
  /** Everything after the headline, in the post's order. */
  body: string;
  /** Headline size, named in globals.css (`.fp-…`): `l` for a few words that have the lead to themselves, else `m`. */
  size: 'l' | 'm';
  /** Nothing but words: the wide page sets them on a tile that fills the lead. */
  solo: boolean;
  /** How many lines of the body fit, so that every post takes the same height. */
  lines: number;
  /** How many lines of the headline fit: only a post of many short lines, or one in a narrow column, needs more. */
  headLines: number;
  /** The one thing shown under the words. */
  attachment?: 'poll' | 'article' | 'quote' | 'link';
  /** The post has no words of its own: these are the title of what it links to. */
  borrowed: boolean;
}

/** How Home sets a post: which words become the headline, how large, and how much of the rest there is room for. */
export function leadParts(b: Pick<Bookmark, 'text' | 'lang' | 'media' | 'card' | 'article' | 'poll' | 'quoted'>): LeadParts {
  const attachment = b.poll ? 'poll' : b.article ? 'article' : b.quoted ? 'quote' : b.card ? 'link' : undefined;
  const picture = !!(b.media.length || b.card?.image);
  const own = b.text
    .replace(LINK, ' ')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim();
  const text = own || b.article?.title || b.card?.title || '';
  // Nothing else on Home leads to these addresses, so they stay, after the words.
  const links = b.card || b.article || b.quoted || b.media.length ? '' : (b.text.match(LINK) ?? []).map((u) => u.replace(/^[([]|[)\].,;:!?]+$/g, '')).join('\n');

  let headline = '';
  let body = text;
  const m = attachment || text.length <= 110 ? null : OPENING.exec(text);
  if (m) [headline, body] = [(m[1]! + m[2]!).trim(), text.slice(m[0].length).trim()];
  else [headline, body] = [text, ''];

  body = [body, links].filter(Boolean).join('\n');
  const n = headline.length;
  const solo = !attachment && !picture;
  const size = solo && n <= (body ? 60 : 110) ? 'l' : 'm';
  // Indian scripts are set with more leading, so fewer lines fit.
  const indic = INDIC.test(b.lang ?? '') ? 1 : 0;
  const lines = n > 60 || indic ? 1 : 2;
  const below = attachment === 'poll' ? 14 + b.poll!.options.length * 28 : attachment ? 72 : 0;
  const room = (solo ? TILE_ROOM : ROOM) - below - (body ? 12 + lines * (indic ? 31 : 27) : 0);
  const headLines = Math.max(1, Math.floor(room / LEADING[size][indic]));
  return { headline, body, size, solo, lines, headLines, attachment, borrowed: !own };
}

/** Where columns 2 and up begin when a list is read downwards in `n` columns and no column is much taller than the rest. */
export function columnStarts(heights: readonly number[], n: number): number[] {
  if (heights.length < n) return [];
  let best: number[] = [];
  let least = Infinity;
  // Equal sums of squares would need equal columns: the smallest sum is the most even split.
  const split = (from: number, left: number, starts: number[], cost: number) => {
    if (cost >= least) return;
    if (left === 1) {
      const last = heights.slice(from).reduce((a, h) => a + h, 0);
      if (cost + last * last < least) [best, least] = [starts, cost + last * last];
      return;
    }
    let sum = 0;
    for (let i = from; i <= heights.length - left; i++) {
      sum += heights[i]!;
      split(i + 1, left - 1, [...starts, i + 1], cost + sum * sum);
    }
  };
  split(0, n, [], 0);
  return best;
}

/** What Home remembers on this device: dismissed posts, and how far today's order has been shuffled. */
export interface HomeMemory {
  hidden: string[];
  day: string;
  turn: number;
  /** Page loads that showed Home, up to the number after which the first search goes (see FirstSearch). */
  visits: number;
  /** Something was searched for from there. */
  searched?: boolean;
  /** What stands with it right after the first import has been shown: that comes once. */
  found?: boolean;
}

/** Help with the first search may still come on this many visits, or until something was searched for. */
export const FIRST_VISITS = 3;

export const HOME_KEY = 'twtdash:home';
const HIDDEN_MAX = 2000;

/** With `day`, as of that day: the turn is that of the day it was made on. Without, as it was stored. */
export function readMemory(day?: string): HomeMemory {
  try {
    const m = JSON.parse(localStorage.getItem(HOME_KEY) ?? 'null') as Partial<HomeMemory> | null;
    const hidden = Array.isArray(m?.hidden) ? m.hidden.filter((x) => typeof x === 'string') : [];
    // A memory from before visits were counted is that of someone who knows the place.
    const visits = Number.isInteger(m?.visits) ? Math.max(0, m!.visits!) : m ? FIRST_VISITS : 0;
    const made = typeof m?.day === 'string' ? m.day : '';
    return { hidden, day: day ?? made, turn: (day ?? made) === made && Number.isInteger(m?.turn) ? m!.turn! : 0, visits, ...(m?.searched === true && { searched: true }), ...(m?.found === true && { found: true }) };
  } catch {
    return { hidden: [], day: day ?? '', turn: 0, visits: 0 };
  }
}

/** False when it could not be stored. */
export function writeMemory(m: HomeMemory): boolean {
  try {
    localStorage.setItem(HOME_KEY, JSON.stringify({ ...m, hidden: m.hidden.slice(-HIDDEN_MAX) }));
    return true;
  } catch {
    return false;
  }
}
