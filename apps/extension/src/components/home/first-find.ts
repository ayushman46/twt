/** Right after the first import: something of the person's own to search for, for whom no word comes to mind. */
import { fromAuthor } from '@/lib/query';
import type { BackfillInfo } from '@/lib/storage';
import type { Bookmark } from '@/lib/types';

const DAY = 86_400_000;

export interface FirstWord {
  /** As it is written in the posts, or the person's name. */
  label: string;
  person: boolean;
  /** The search. */
  q: string;
}

/** The first import of the bookmarks reached the end, and that was days ago at most. An older library knows its way around. */
export function justImported(info: BackfillInfo | undefined, now: number): boolean {
  if (!info?.completedAt) return false;
  const age = now - (info.startedAt ?? info.completedAt);
  return age >= 0 && age < 7 * DAY;
}

/** Work and study, fine on a shared screen. Not news, health, coins or jokes. */
const FINE = new Set(['ai', 'dev', 'design', 'startups', 'marketing', 'productivity', 'science', 'learning', 'tools']);
/** Enough posts to take a word from. */
const MAX_READ = 3000;
/** A search that finds one post is luck, and one that finds a tenth of the library is no search. */
const LEAST = 3;
const SHOWN = 3;

/** A name in the middle of a sentence: after a small letter or a comma, not after a full stop. */
const NAME = /(?<=[\p{Ll}\p{N},;] )\p{Lu}[\p{L}\p{N}]{3,}(?![\p{L}\p{N}])/gu;
/** Written with a capital in English, and still no name to look for. */
const NO_NAME = new Set(
  'monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december twitter thread http https american english'.split(' '),
);

/** Not to be offered by twtdash, whoever is looking on. A short list for the plain cases, not a filter. */
const RUDE = /fuck|motherf|\bshit|\bbitch|\bcunt|\bwhore|\bslut|\bsex|\bnudes?\b|horny|porn|nsfw|onlyfans|hentai|\bxxx|chutiya|chod\b|\bnazi|hitler|epstein|🔞/iu;

/** Up to three searches that find something: names the posts mention, then who wrote several of them. */
export function firstWords(bookmarks: readonly Bookmark[]): FirstWord[] {
  const posts: Bookmark[] = [];
  for (const b of bookmarks) if (!b.archived && FINE.has(b.category) && posts.push(b) === MAX_READ) break;
  const most = Math.max(12, posts.length / 10);

  const names = new Map<string, { label: string; posts: number; small: number }>();
  const texts = posts.map((b) => b.text.replace(/https?:\/\/\S+|[@#]\w+/g, ' '));
  for (const [i, text] of texts.entries()) {
    // German writes every noun with a capital.
    if (posts[i]!.lang === 'de') continue;
    for (const label of new Set(text.match(NAME))) {
      const key = label.toLowerCase();
      const seen = names.get(key);
      if (seen) seen.posts++;
      else if (!NO_NAME.has(key) && !RUDE.test(label)) names.set(key, { label, posts: 1, small: 0 });
    }
  }
  for (const [key, n] of names) if (n.posts < LEAST || n.posts > most) names.delete(key);
  // "How To Ship" is a headline: a word that is mostly written small is no name.
  for (const text of texts) for (const w of new Set(text.match(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}]{3,}/gu))) if (names.has(w)) names.get(w)!.small++;

  const people = new Map<string, { label: string; posts: number; q: string }>();
  for (const { author } of posts) {
    const key = author.handle.toLowerCase();
    const seen = people.get(key);
    if (seen) seen.posts++;
    else if (key) people.set(key, { label: author.name.trim() || `@${author.handle}`, posts: 1, q: fromAuthor(author.handle) });
  }
  const byPosts = (a: { posts: number }, b: { posts: number }) => b.posts - a.posts;
  const who = [...people.values()].filter((p) => p.posts >= LEAST && !RUDE.test(p.label) && !RUDE.test(p.q)).sort(byPosts);
  const words = [...names.values()]
    .filter((n) => n.small * 2 < n.posts)
    .sort(byPosts)
    .slice(0, who.length ? SHOWN - 1 : SHOWN);
  return [...words.map(({ label }) => ({ label, person: false, q: label })), ...who.slice(0, SHOWN - words.length).map(({ label, q }) => ({ label, person: true, q }))];
}
