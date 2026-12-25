/**
 * Full-text search by scanning the library's text.
 *
 * Building an inverted index (MiniSearch) for a 10k-post library cost several
 * seconds of main-thread time at startup. Instead the folded text of the posts
 * is joined into blocks, and a word is found by a plain substring scan over
 * those: a few ms for 10k posts. The text is prepared on demand, or during idle
 * time via `warm()`, and only the blocks a change touches are joined again.
 *
 * Precise first, forgiving second. Posts with every word as typed (whole, or the start of a word) come
 * first. Then the same word in the other script or in English, words found inside longer ones, and the
 * post's category or collection. Only when nothing at all matches is a word taken for a typing slip.
 */
import { equivalentsOf, latinPattern, sameSound, soundOf, type Sound, type WordForm } from './crossscript';
import { perfStat } from './perf';
import { FILLERS, JOINERS, oneEditApart } from './query';
import { FIELDS, foldText, isShort, isWordAt, postText, quality, tokenize, type PostText } from './search-text';
import type { Bookmark } from './types';

export { tokenize } from './search-text';

const DEVA_TEST = /[\u0900-\u097f]/;
const DEVA_WORD = /[\u0900-\u097f]+/g;

/* ----------------------------------------------- The library as text */

/** The text of up to `BLOCK` posts in a row. */
interface Block {
  entries: PostText[];
  text: string;
  /** Where each post starts in `text`, and one more for the end. */
  starts: Uint32Array;
}

const BLOCK = 256;

interface View {
  list: Bookmark[];
  blocks: Block[];
  /** Which of `labels` each post has: the names of its category and collections ("marketing" finds the Marketing category). */
  labelOf: Uint32Array;
  labels: string[];
  /** `devaByKey` has the Devanagari words of these posts. */
  devaRead?: boolean;
}

function makeBlock(entries: PostText[]): Block {
  const starts = new Uint32Array(entries.length + 1);
  for (let i = 0; i < entries.length; i++) starts[i + 1] = starts[i]! + entries[i]!.all.length + 1;
  return { entries, starts, text: entries.map((e) => e.all).join('\n') };
}

const entryAt = (view: View, i: number) => view.blocks[Math.floor(i / BLOCK)]!.entries[i % BLOCK]!;

/**
 * Every Devanagari word seen so far by its consonants, to look up what a Latin word may sound like.
 * It only grows; a word no post has any more is searched for and not found.
 */
const devaByKey = new Map<string, string[]>();
const devaSeen = new Set<string>();
const devaRead = new WeakSet<PostText>();

function readDevanagari(e: PostText) {
  if (devaRead.has(e)) return;
  devaRead.add(e);
  if (!DEVA_TEST.test(e.all)) return;
  for (const w of e.all.match(DEVA_WORD)!) {
    if (devaSeen.has(w)) continue;
    devaSeen.add(w);
    const { key } = soundOf(w);
    if (key.length < 2) continue;
    const same = devaByKey.get(key);
    if (same) same.push(w);
    else devaByKey.set(key, [w]);
  }
}

/* ------------------------------------------------------------- Terms */

/** A search word plus the ways it may be written in the other script ("cricket" ↔ "क्रिकेट", "virat" ↔ "विराट"). */
interface Term {
  t: string;
  /** Same word from the Hindi/Hinglish ↔ English dictionary, and Devanagari words that sound like it: whole words only. */
  alts: WordForm[];
}

const WHOLE: ReadonlySet<string> = new Set(['']);

function soundAlikes(view: View, sound: Sound): WordForm[] {
  if (sound.key.length < 2) return [];
  if (!view.devaRead) {
    for (const { entries } of view.blocks) entries.forEach(readDevanagari);
    view.devaRead = true;
  }
  return (devaByKey.get(sound.key) ?? []).filter((w) => sameSound(sound, soundOf(w))).map((base) => ({ base, tails: WHOLE }));
}

/** Does the dictionary have this Latin word in Devanagari letters? Then no other word is what it sounds like. */
const isListed = (alts: WordForm[], key: string) => alts.some((a) => DEVA_TEST.test(a.base) && soundOf(a.base).key === key);

/** The Latin words in the library that a Devanagari word may be: इंटरव्यू → interview. */
function latinAlikes(view: View, t: string): WordForm[] {
  const sound = soundOf(t);
  const pattern = latinPattern(sound);
  if (!pattern) return [];
  const found = new Set<string>();
  for (const { text } of view.blocks) {
    for (const { 0: w, index: i } of text.matchAll(pattern)) if (!(i > 0 && isWordAt(text, i - 1)) && !isWordAt(text, i + w.length)) found.add(w);
  }
  return [...found].filter((w) => w.length > 3 && soundOf(w).key === sound.key && sameSound(soundOf(w), sound) && !isListed(equivalentsOf(w), sound.key)).map((base) => ({ base, tails: WHOLE }));
}

function termOf(view: View, t: string): Term {
  // A form that starts with the word as typed is found by looking for that ("kitab" → kitaben).
  const alts = equivalentsOf(t).filter((a) => !a.base.startsWith(t));
  // A Hindi word the dictionary has is complete there.
  if (!alts.length && /^[\u0900-\u097f]{3,30}$/.test(t)) return { t, alts: latinAlikes(view, t) };
  if (!/^[a-z]{4,30}$/.test(t)) return { t, alts };
  const sound = soundOf(t);
  // When the dictionary has the word in Devanagari letters (data → डेटा), others that sound alike (देता) are not it.
  return { t, alts: isListed(alts, sound.key) ? alts : [...alts, ...soundAlikes(view, sound)] };
}

/** Is there one of the word's forms at `i` in `text`, as a whole word? */
function isForm(text: string, i: number, { base, tails }: WordForm): boolean {
  if (i > 0 && isWordAt(text, i - 1)) return false;
  const from = i + base.length;
  let end = from;
  // No tail is longer than four characters.
  while (end - from < 5 && isWordAt(text, end)) end++;
  return tails.has(text.slice(from, end));
}

/* ----------------------------------------------------------- Scoring */

// Match quality decides the order: a whole word, then a prefix, then the same word in the other script, then
// a fragment. The field (at most 7 with the extra ones) only breaks ties within a tier: author > tags > note >
// text > link titles.
const TIER = [0, 4, 20, 30];
const WEIGHT: Record<(typeof FIELDS)[number], number> = { who: 5, tags: 4, note: 3, body: 2, extra: 1 };
const WEIGHTS = FIELDS.map((f) => WEIGHT[f]);
/** From here on the word is in the post as typed: whole, or the start of a word. */
const EXACT = TIER[2]!;
/** The same word in the other script: below any word as typed, above a fragment. */
const ALT_SCORE = 12;
/** Being in a matching category or collection ranks below any match in the post itself. */
const LABEL_SCORE = 2;
/** Added when a post has every word as typed, so that no other kind of match outranks it. */
const EXACT_BONUS = 50;
/** The words stand next to each other in the order typed. */
const ADJACENT_BONUS = 4;

/**
 * Raise `scores` for the posts with `needle` in them. `tierAt` says what an occurrence is worth (0: nothing);
 * a post gets its best one plus the field's weight, and a little for each further field.
 */
function scan(view: View, needle: string, scores: Float32Array, tierAt: (text: string, i: number) => number) {
  if (!needle) return;
  view.blocks.forEach(({ text, starts, entries }, b) => {
    let i = text.indexOf(needle);
    let post = 0;
    while (i >= 0) {
      while (starts[post + 1]! <= i) post++;
      const end = starts[post + 1]!;
      const { ends } = entries[post]!;
      const from = starts[post]!;
      let best = 0;
      let fields = 0;
      let last = -1;
      for (; i >= 0 && i < end; i = text.indexOf(needle, i + 1)) {
        const tier = tierAt(text, i);
        if (!tier) continue;
        let f = 0;
        while (f < ends.length && ends[f]! <= i - from) f++;
        if (f !== last) {
          fields++;
          last = f;
        }
        if (tier + WEIGHTS[f]! > best) best = tier + WEIGHTS[f]!;
      }
      if (best) {
        const at = b * BLOCK + post;
        scores[at] = Math.max(scores[at]!, best + (fields - 1) * 0.5);
      }
    }
  });
}

function scanTyped(view: View, t: string, scores: Float32Array) {
  const short = isShort(t);
  scan(view, t, scores, (text, i) => {
    if (i > 0 && isWordAt(text, i - 1)) return short ? 0 : TIER[1]!;
    return isWordAt(text, i + t.length) ? TIER[2]! : TIER[3]!;
  });
}

/** What `term` is worth in every post, 0 where it is not found. */
function scoreTerm(view: View, term: Term): Float32Array {
  const scores = new Float32Array(view.list.length);
  scanTyped(view, term.t, scores);
  for (const a of term.alts) scan(view, a.base, scores, (text, i) => (isForm(text, i, a) ? ALT_SCORE : 0));
  const labels = view.labels.map((label) => {
    const q = quality(label, term.t);
    return q ? LABEL_SCORE + q * 0.3 : term.alts.some((a) => hasForm(label, a)) ? LABEL_SCORE : 0;
  });
  if (labels.some(Boolean)) for (let i = 0; i < scores.length; i++) scores[i] ||= labels[view.labelOf[i]!]!;
  return scores;
}

function hasForm(text: string, form: WordForm): boolean {
  for (let i = text.indexOf(form.base); i >= 0; i = text.indexOf(form.base, i + 1)) if (isForm(text, i, form)) return true;
  return false;
}

/* ------------------------------------------------------------- Query */

/** One word of the search and its worth in every post. */
interface Scored {
  t: string;
  scores: Float32Array;
}

/** Words that must all match, or a choice between them: "react OR vue tutorial" is [[react], [vue]] and [[tutorial]]. */
type Group = Scored[][];

/**
 * The words of a search in groups. OR (or |) joins the words on either side of it; one that joins nothing is dropped,
 * and so are words like "in" and "ki" (`FILLERS`), unless there is nothing else to look for.
 */
function groupsOf(text: string, skipFillers = true): string[][][] {
  const items: Array<'or' | string[]> = [];
  for (const w of text.split(/\s+/)) {
    if (w === 'OR' || w === '|') items.push('or');
    else {
      const words = tokenize(w).filter((t) => !JOINERS.has(t) && !(skipFillers && FILLERS.has(t)));
      if (words.length) items.push(words);
    }
  }
  const groups: string[][][] = [];
  let joined = false;
  for (const item of items) {
    if (item === 'or') joined = groups.length > 0;
    else {
      if (joined) groups[groups.length - 1]!.push(item);
      else groups.push([item]);
      joined = false;
    }
  }
  if (groups.length) return groups;
  if (skipFillers) return groupsOf(text, false);
  // Only joiners: "and" is then the word being looked for.
  return tokenize(text).map((t) => [[t]]);
}

export interface Labeler {
  key: string;
  of: (b: Bookmark) => string;
}

/** A word nothing matched, and the spellings in the library that were searched for instead (most frequent first). */
export interface Correction {
  typed: string;
  used: string[];
}

/** Search results: id → score, plus how far the search had to go to find them. */
export class SearchHits extends Map<string, number> {
  /** No post contains every word, so these match any of them. */
  partial = false;
  /**
   * Nothing matched as typed, so every hit is for a spelling one letter away ("typograhy" → typography).
   * Empty in every other case.
   */
  corrections: Correction[] = [];
  /**
   * Posts found through another spelling of a word: its other script, or its Hindi or English equivalent
   * ("monsoon" → मानसून). They rank below posts with every word as typed. Empty when `corrections` is not.
   */
  translated = new Set<string>();
}

/** Typing slips: at most this many words of a search, each at least this long. */
const MAX_FIXED = 2;
const FIXABLE = /^[a-z]{5,30}$/;

export class SearchIndex {
  private list: Bookmark[] = [];
  private warmHandle: number | null = null;
  /** Lists are immutable snapshots, so this is valid per list. */
  private view: View | null = null;
  /** The last view's blocks, to reuse those that have not changed. */
  private blocks: Block[] = [];
  private labeler: Labeler | null = null;

  /**
   * O(1): remember the current library. Its text is prepared on demand.
   * `labels` names each post's category and collections; change its `key` when those names change.
   */
  sync(list: Bookmark[], labels?: Labeler) {
    if (list !== this.list || (labels?.key ?? '') !== (this.labeler?.key ?? '')) this.view = null;
    this.labeler = labels ?? null;
    this.list = list;
  }

  private prepare(): View {
    const { list, labeler } = this;
    if (this.view?.list === list) return this.view;
    const blocks: Block[] = [];
    for (let from = 0; from < list.length; from += BLOCK) {
      const entries: PostText[] = [];
      const old = this.blocks[blocks.length];
      let same = !!old;
      for (let i = from; i < Math.min(from + BLOCK, list.length); i++) {
        const e = postText(list[i]!);
        if (same && old!.entries[i - from] !== e) same = false;
        entries.push(e);
      }
      blocks.push(same && old!.entries.length === entries.length ? old! : makeBlock(entries));
    }
    const labels: string[] = [''];
    const ids = new Map<string, number>([['', 0]]);
    const labelOf = new Uint32Array(list.length);
    if (labeler) {
      list.forEach((b, i) => {
        const raw = labeler.of(b);
        let id = ids.get(raw);
        if (id === undefined) {
          ids.set(raw, (id = labels.length));
          labels.push(foldText(raw));
        }
        labelOf[i] = id;
      });
    }
    this.blocks = blocks;
    return (this.view = { list, blocks, labels, labelOf });
  }

  /** Prepare the text in small idle-time chunks so the first search is instant. */
  warm() {
    if (this.warmHandle !== null) return;
    const list = this.list;
    let i = 0;
    const idle: (cb: (d: { timeRemaining(): number }) => void) => number =
      (globalThis as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback ?? ((cb) => setTimeout(() => cb({ timeRemaining: () => 8 }), 16) as unknown as number);
    const step = (deadline: { timeRemaining(): number }) => {
      while (i < list.length && deadline.timeRemaining() > 2) {
        for (const end = Math.min(i + 50, list.length); i < end; i++) readDevanagari(postText(list[i]!));
      }
      if (i < list.length && list === this.list) this.warmHandle = idle(step);
      else this.warmHandle = null;
    };
    this.warmHandle = idle(step);
  }

  /**
   * id → score. Every word must match, or one of the words an OR joins. When no post has them all, a word
   * found nowhere is taken for a typing slip (`corrections`); failing that, any of the words will do (`partial`).
   */
  search(text: string): SearchHits {
    const t0 = performance.now();
    const out = new SearchHits();
    const words = groupsOf(text);
    if (!words.length) return out;
    const view = this.prepare();
    const byWord = new Map<string, Scored>();
    for (const t of new Set(words.flat(2))) byWord.set(t, { t, scores: scoreTerm(view, termOf(view, t)) });
    const groups: Group[] = words.map((g) => g.map((alt) => alt.map((t) => byWord.get(t)!)));

    // As typed, with the words that are not searched for: a post with that very phrase comes first.
    const phrase = groups.every((g) => g.length === 1) ? tokenize(text).join(' ') : '';
    collect(view, groups, phrase, out);
    if (!out.size) findFixed(view, groups, byWord, phrase, out);
    if (!out.size && byWord.size > 1) {
      const all = [...byWord.values()];
      for (let i = 0; i < view.list.length; i++) {
        let sum = 0;
        let translated = false;
        for (const { scores } of all) {
          const v = scores[i]!;
          sum += v + (v >= EXACT ? EXACT_BONUS : 0);
          translated ||= v >= ALT_SCORE && v < EXACT;
        }
        if (sum) out.set(view.list[i]!.id, sum / all.length);
        if (translated) out.translated.add(view.list[i]!.id);
      }
      out.partial = out.size > 0;
    }
    perfStat('search', performance.now() - t0);
    return out;
  }
}

/** Posts with at least one alternative of every group, best first by score; having more than one alternative ranks higher. */
function collect(view: View, groups: Group[], phrase: string, out: SearchHits) {
  const together = phrase.includes(' ') ? phrase : '';
  for (let i = 0; i < view.list.length; i++) {
    let sum = 0;
    let exact = true;
    let translated = false;
    for (const g of groups) {
      let best = 0;
      let bestExact = false;
      let bestAlt = false;
      let found = 0;
      for (const alt of g) {
        let s = 0;
        let e = true;
        let a = false;
        for (const { scores } of alt) {
          const v = scores[i]!;
          if (!v) {
            s = 0;
            break;
          }
          s += v;
          if (v < EXACT) e = false;
          if (v < EXACT && v >= ALT_SCORE) a = true;
        }
        if (!s) continue;
        found++;
        s /= alt.length;
        if ((e && !bestExact) || (e === bestExact && s > best)) {
          best = s;
          bestExact = e;
          bestAlt = a;
        }
      }
      if (!found) {
        sum = 0;
        break;
      }
      sum += best + Math.min(found - 1, 4);
      exact &&= bestExact;
      translated ||= bestAlt;
    }
    if (!sum) continue;
    const adjacent = together && entryAt(view, i).all.includes(together);
    out.set(view.list[i]!.id, sum / groups.length + (adjacent ? ADJACENT_BONUS : 0) + (exact ? EXACT_BONUS : 0));
    if (translated) out.translated.add(view.list[i]!.id);
  }
}

/**
 * Nothing matched. If that is because of a word that is nowhere in the library, look for words one slip
 * away from it: a letter wrong, missing, extra or two swapped, with the first letter right.
 */
function findFixed(view: View, groups: Group[], byWord: Map<string, Scored>, phrase: string, out: SearchHits) {
  if (byWord.size > 8) return;
  const corrections: Correction[] = [];
  const fixed = new Map<Scored, Scored>();
  for (const [t, word] of byWord) {
    if (word.scores.some((s) => s > 0)) continue;
    const bare = t.replace(/^[#@]/, '');
    const used = FIXABLE.test(bare) && fixed.size < MAX_FIXED ? nearestWords(view, bare) : [];
    // One word that cannot be helped leaves nothing to find, unless it is only one side of an OR.
    if (!used.length && groups.some((g) => g.every((alt) => alt.includes(word)))) return;
    if (!used.length) continue;
    const scores = new Float32Array(view.list.length);
    // The most frequent spelling a little ahead. All stay below `EXACT`: none of this was typed.
    used.forEach((w, k) => scan(view, w, scores, (text, i) => (isForm(text, i, { base: w, tails: WHOLE }) ? 8 - k : 0)));
    corrections.push({ typed: t, used });
    fixed.set(word, { t, scores });
  }
  if (!corrections.length) return;
  collect(view, groups.map((g) => g.map((alt) => alt.map((w) => fixed.get(w) ?? w))), phrase, out);
  out.translated.clear();
  if (out.size) out.corrections = corrections;
}

/** How likely a slip is: two letters swapped or one doubled or dropped come before a wrong or stray letter. */
function slipCost(typed: string, word: string): number {
  if (!oneEditApart(typed, word)) return 0;
  if (typed.length === word.length) return [...typed].sort().join('') === [...word].sort().join('') ? 1 : 2;
  const [long, short] = typed.length > word.length ? [typed, word] : [word, typed];
  let i = 0;
  while (i < short.length && long[i] === short[i]) i++;
  return word.length > typed.length || long[i] === long[i - 1] ? 1 : 2;
}

const HAS_NON_LETTER = /[^\p{L}\p{M}]/u;

/**
 * The words in the library most likely meant by `typed`. A word one slip away still has the first or the
 * second half of `typed` in it (or the two letters at the middle swapped), which a plain scan finds fast.
 */
function nearestWords(view: View, typed: string): string[] {
  const mid = typed.length >> 1;
  const tail = typed.slice(mid);
  // In a long word the letters before the middle are telling enough to cover that swap too, which saves a scan.
  const long = mid > 3;
  const head = typed.slice(0, long ? mid - 1 : mid);
  const swapped = typed.slice(0, mid - 1) + typed[mid]! + typed[mid - 1]! + typed.slice(mid + 1);
  const costs = new Map<string, number>();
  const costOf = (word: string) => {
    let cost = costs.get(word);
    if (cost === undefined) {
      // "inteview" is one slip from "interview", so it also means "interviews".
      const single = word.endsWith('s') && !typed.endsWith('s') ? word.slice(0, -1) : word;
      costs.set(word, (cost = HAS_NON_LETTER.test(word) ? 0 : slipCost(typed, word) || slipCost(typed, single)));
    }
    return cost;
  };
  /** The word around `at`, when it has the right first letter and about the right length. */
  const consider = (text: string, at: number) => {
    let a = at;
    while (a > 0 && at - a <= typed.length && isWordAt(text, a - 1)) a--;
    if (text[a] !== typed[0]) return;
    let z = at;
    while (z - a <= typed.length + 2 && isWordAt(text, z)) z++;
    if (z - a >= typed.length - 1 && z - a <= typed.length + 2) costOf(text.slice(a, z));
  };
  for (const { text } of view.blocks) {
    for (let i = text.indexOf(head); i >= 0; i = text.indexOf(head, i + 1)) if (i === 0 || !isWordAt(text, i - 1)) consider(text, i);
    for (let i = text.indexOf(tail); i >= 0; i = text.indexOf(tail, i + 1)) consider(text, i);
    if (!long) for (let i = text.indexOf(swapped); i >= 0; i = text.indexOf(swapped, i + 1)) consider(text, i);
  }
  const best = Math.min(...[...costs.values()].filter(Boolean));
  const words = [...costs].filter(([, cost]) => cost === best).map(([w]) => w);
  if (words.length < 2) return words;
  const posts = (w: string) => {
    const scores = new Float32Array(view.list.length);
    scan(view, w, scores, (text, i) => (isForm(text, i, { base: w, tails: WHOLE }) ? 1 : 0));
    return scores.reduce((n, s) => n + (s ? 1 : 0), 0);
  };
  return words
    .slice(0, 12)
    .map((w): [string, number] => [w, posts(w)])
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    .slice(0, 3)
    .map(([w]) => w);
}

export const searchIndex = new SearchIndex();
