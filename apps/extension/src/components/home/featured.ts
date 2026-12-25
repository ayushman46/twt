/** Which saved post Home puts in front of you today. Pure apart from the small memory at the end. */
import { dayRandom } from '@/lib/recall';
import type { Bookmark } from '@/lib/types';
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
}

/** The words of a post on one line, without links; the title of what it links to when it has none. */
export function plainText(b: Pick<Bookmark, 'text' | 'card' | 'article'>): string {
  const words = b.text.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return words || b.article?.title || b.card?.title || '';
}

/** Today's order of posts to rediscover, best first. A small or new library falls back to everything in it. */
export function featuredOrder({ bookmarks, day, now, hidden, skip }: FeaturedInput): Bookmark[] {
  const all: Bookmark[] = [];
  const old: Bookmark[] = [];
  for (const b of bookmarks) {
    if (b.archived || b.partial || hidden.has(b.id) || b.id === skip || !plainText(b)) continue;
    all.push(b);
    if (b.savedAt < now - OLD_AFTER && savedTimeKnown(b)) old.push(b);
  }
  return (old.length ? old : all)
    .map((b) => {
      const n = b.text.length;
      // Chance decides, with better odds for something with enough to read. Nothing here may depend on
      // read, starred or notes: opening or starring the post would swap it out from under you.
      const s = dayRandom(day, b.id) + (n >= 60 && n <= 700 ? 0.5 : 0);
      return { b, s };
    })
    .sort((x, y) => y.s - x.s || (x.b.id < y.b.id ? -1 : 1))
    .map((x) => x.b);
}

/** What Home remembers on this device: dismissed posts, and how far today's order has been shuffled. */
export interface HomeMemory {
  hidden: string[];
  day: string;
  turn: number;
}

const KEY = 'twtdash:home';
const HIDDEN_MAX = 2000;

export function readMemory(day: string): HomeMemory {
  try {
    const m = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<HomeMemory> | null;
    const hidden = Array.isArray(m?.hidden) ? m.hidden.filter((x) => typeof x === 'string') : [];
    return { hidden, day, turn: m?.day === day && Number.isInteger(m.turn) ? m.turn! : 0 };
  } catch {
    return { hidden: [], day, turn: 0 };
  }
}

export function writeMemory(m: HomeMemory) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...m, hidden: m.hidden.slice(-HIDDEN_MAX) }));
  } catch {
    /* storage blocked: it holds until the page closes */
  }
}
