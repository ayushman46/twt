/** Words shops leave out of a book's address ("Beginning-Infinity" for The Beginning of Infinity). */
const SMALL = new Set('a an the and or of in on at to for from with by as is it that how your you'.split(' '));
/** What the address says about the edition, not the book. */
const EDITION = /\s+(?:(?:kindle )?e-?book|kindle(?: edition)?|(?:mass market )?paperback|hardcover|unabridged)$/i;

interface Word {
  text: string;
  plain: string;
  start: number;
  end: number;
}

const words = (s: string): Word[] => [...s.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu)].map((m) => ({ text: m[0], plain: m[0].toLowerCase().replace(/['’]/g, ''), start: m.index, end: m.index + m[0].length }));
const capital = (s: string) => /^[\p{Lu}\p{N}]/u.test(s);

/** The title in `text` that the address's first words (`slug`) belong to, and how many of them it covers. */
function named(slug: Word[], text: string): { title: string; covered: number } | null {
  const said = words(text);
  /** Only a space or a hyphen between two words: a comma or a line break ends a title. */
  const joined = (i: number) => /^[ \u00a0-]+$/.test(text.slice(said[i - 1]!.end, said[i]!.start));
  let best: { title: string; covered: number } | null = null;
  for (let from = 0; from < said.length; from++) {
    if (said[from]!.plain !== slug[0]!.plain) continue;
    let covered = 1;
    let last = from;
    const title = [capital(said[from]!.text) ? said[from]!.text : slug[0]!.text];
    while (covered < slug.length) {
      let i = last + 1;
      const small: string[] = [];
      while (i < said.length && joined(i) && said[i]!.plain !== slug[covered]!.plain && SMALL.has(said[i]!.plain) && small.length < 3) small.push(said[i++]!.text);
      if (i >= said.length || !joined(i) || said[i]!.plain !== slug[covered]!.plain) break;
      title.push(...small, capital(said[i]!.text) ? said[i]!.text : slug[covered]!.text);
      last = i;
      covered++;
    }
    if (covered < 2 || covered <= (best?.covered ?? 0)) continue;
    if (covered < slug.length) {
      // The rest of the address is dropped only where the post itself ends the title: at a mark, or where its capitals stop.
      const next = said[last + 1];
      const ends = !next || !joined(last + 1);
      const capitals = said.slice(from, last + 1).every((w) => capital(w.text) || SMALL.has(w.plain)) && !!next && !capital(next.text);
      if (!ends && !capitals) continue;
    }
    const before = said[from - 1];
    if (before && joined(from) && /^(?:The|A|An)$/.test(before.text)) title.unshift(before.text);
    best = { title: title.join(' '), covered };
  }
  return best;
}

/**
 * A book's name, when all we have of it is its address: "Beginning Infinity Explanations Transform World".
 * The post that shared it often says the name properly ("The Beginning of Infinity"); then that is used.
 * Otherwise the address's words stay as they are, without the edition: nothing is added or guessed.
 */
export function bookTitle(fromAddress: string, posts: readonly string[]): string {
  const clean = fromAddress.replace(EDITION, '').trim() || fromAddress;
  const slug = words(clean);
  if (slug.length < 2) return clean;
  let best: ReturnType<typeof named> = null;
  for (const text of posts) {
    const hit = named(slug, text);
    if (hit && hit.covered > (best?.covered ?? 0)) best = hit;
  }
  return best?.title ?? clean;
}
