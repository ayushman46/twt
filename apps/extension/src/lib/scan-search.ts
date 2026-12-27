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
 * first. Then its other forms (restoring, restored), the same word in the other script or in English, words of
 * its family (contaminated, contamination), words found inside longer ones, and the post's category or collection.
 * Only when nothing at all matches is a word taken for a typing slip, or are words that mean nearly the same looked for.
 */
import { equivalentsOf, latinPattern, sameSound, soundOf, type Sound, type WordForm } from './crossscript';
import { perfStat } from './perf';
import { FILLERS, FILLERS_BESIDE_OR, heldTogether, JOINERS, oneEditApart } from './query';
import { relatedTo } from './related-words';
import { FIELDS, foldText, hasPhrase, isShort, isWordAt, postText, quality, tokenize, type PostText } from './search-text';
import type { Bookmark } from './types';
import { familyOf, isListedWord, wordsOf } from './word-forms';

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
  /** Where its words start, read in idle time or when a search first looks for whole words. */
  words?: Words;
}

/** Where words start, sorted by their first two letters: those of bucket `k` are at `from[k]` up to `from[k + 1]`. */
interface Words {
  at: Uint32Array;
  from: Uint32Array;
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
  /** What the last few words were worth, as each key typed asks for the words before it again. */
  scored: Map<string, Scored>;
}

/** `isWordAt` for every character code, for reading a whole library. */
let wordCodes: Uint8Array | null = null;

const A = 97;
/** The bucket of words that do not start with two letters from a to z. */
const OTHER = 26 * 26;
function bucketAt(text: string, i: number): number {
  const a = text.charCodeAt(i) - A;
  const b = text.charCodeAt(i + 1) - A;
  return a >= 0 && a < 26 && b >= 0 && b < 26 ? a * 26 + b : OTHER;
}

function wordsIn(block: Block): Words {
  if (block.words) return block.words;
  const codes = (wordCodes ??= Uint8Array.from({ length: 0x10000 }, (_, c) => (isWordAt(String.fromCharCode(c), 0) ? 1 : 0)));
  const { text } = block;
  const found = new Uint32Array((text.length >> 1) + 1);
  const bucket = new Uint16Array(found.length);
  const from = new Uint32Array(OTHER + 2);
  let n = 0;
  let before = 0;
  for (let i = 0; i < text.length; i++) {
    const is = codes[text.charCodeAt(i)]!;
    if (is && !before) {
      const k = bucketAt(text, i);
      from[k + 1]!++;
      bucket[n] = k;
      found[n++] = i;
    }
    before = is;
  }
  for (let k = 0; k <= OTHER; k++) from[k + 1]! += from[k]!;
  const next = from.slice();
  const at = new Uint32Array(n);
  for (let w = 0; w < n; w++) at[next[bucket[w]!]!++] = found[w]!;
  return (block.words = { at, from });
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
  /** Its other forms (restore, restored), and words made from it or that it was made from (restoration). */
  own: WordForm[];
  kin: WordForm[];
}

const WHOLE: ReadonlySet<string> = new Set(['']);
const PLURAL: ReadonlySet<string> = new Set(['', 's']);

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

function altsOf(view: View, t: string): WordForm[] {
  // A form that starts with the word as typed is found by looking for that ("kitab" → kitaben).
  const alts = equivalentsOf(t).filter((a) => !a.base.startsWith(t));
  // A Hindi word the dictionary has is complete there.
  if (!alts.length && /^[\u0900-\u097f]{3,30}$/.test(t)) return latinAlikes(view, t);
  if (!/^[a-z]{4,30}$/.test(t)) return alts;
  const sound = soundOf(t);
  // When the dictionary has the word in Devanagari letters (data → डेटा), others that sound alike (देता) are not it.
  return isListed(alts, sound.key) ? alts : [...alts, ...soundAlikes(view, sound)];
}

const termOf = (view: View, t: string): Term => ({ t, alts: altsOf(view, t), ...familyOf(t) });

/** Is there one of the word's forms at `i` in `text`, as a whole word? */
function isForm(text: string, i: number, { base, tails }: WordForm): boolean {
  if (i > 0 && isWordAt(text, i - 1)) return false;
  const from = i + base.length;
  let end = from;
  // No tail is longer than this.
  while (end - from < 16 && isWordAt(text, end)) end++;
  return tails.has(text.slice(from, end));
}

/* ----------------------------------------------------------- Scoring */

// Match quality decides the order: a whole word, then a prefix, then another form of the word, then the same word in the
// other script, then a word of its family, then a fragment. The field (at most 7 with the extra ones) only breaks ties
// within a tier: author > tags > note > text > link titles.
const TIER = [0, 4, 36, 46];
const WEIGHT: Record<(typeof FIELDS)[number], number> = { who: 5, tags: 4, note: 3, body: 2, extra: 1 };
const WEIGHTS = FIELDS.map((f) => WEIGHT[f]);
/** From here on the word is in the post as typed: whole, or the start of a word. */
const EXACT = TIER[2]!;
/** Another form of the word: below any word as typed. */
const FORM_SCORE = 28;
/** The same word in the other script. */
const ALT_SCORE = 20;
/** A word of its family: above a fragment. */
const KIN_SCORE = 12;
/** A word taken to be the one that was misspelt: above its family, and never as sure as a word as typed. */
const GUESS_SCORE = 20;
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

/** Words to look for, what one is worth, and where that goes. `seen` collects which of them posts have. */
interface Wanted {
  forms: WordForm[];
  worth: number;
  scores: Float32Array;
  seen?: Set<string>;
  /** How many of them to collect. */
  most?: number;
}

/** Raise the scores of posts that have one of the words. Only words with the same first two letters are looked at. */
function scanWords(view: View, wanted: Wanted[]) {
  const looks = wanted.flatMap(({ forms, ...w }) => forms.map((form) => ({ ...w, form, bucket: bucketAt(form.base, 0) })));
  if (!looks.length) return;
  view.blocks.forEach((block, b) => {
    const { text, starts, entries } = block;
    const { at, from } = wordsIn(block);
    for (const { form, bucket, worth, scores, seen, most = MAX_SEEN } of looks) {
      let post = 0;
      for (let k = from[bucket]!; k < from[bucket + 1]!; k++) {
        const i = at[k]!;
        if (!text.startsWith(form.base, i) || !isForm(text, i, form)) continue;
        while (starts[post + 1]! <= i) post++;
        const { ends } = entries[post]!;
        let f = 0;
        while (f < ends.length && ends[f]! <= i - starts[post]!) f++;
        const value = worth + WEIGHTS[f]!;
        if (value > scores[b * BLOCK + post]!) scores[b * BLOCK + post] = value;
        if (seen && seen.size < most) {
          let end = i + form.base.length;
          while (isWordAt(text, end)) end++;
          seen.add(text.slice(i, end));
        }
      }
    }
  });
}

/** From `view.scored`, or made now. The one used last goes last, and the first goes when there are too many. */
function remembered(view: View, key: string, make: () => Scored): Scored {
  const word = view.scored.get(key) ?? make();
  view.scored.delete(key);
  if (view.scored.size >= MAX_SCORED) view.scored.delete(view.scored.keys().next().value!);
  view.scored.set(key, word);
  return word;
}

/** What the word is worth in every post, 0 where it is not found. */
function scoreWord(view: View, t: string): Scored {
  return remembered(view, t, () => {
    const seen = new Set<string>();
    const scores = scoreTerm(view, termOf(view, t), seen);
    // "oncall", "cheatsheet": posts may have it in two.
    if (/^[a-z]{6,20}$/.test(t) && !scores.some((s) => s > 0)) {
      const halves = Array.from({ length: t.length - 3 }, (_, i) => [t.slice(0, i + 2), t.slice(i + 2)]);
      scanWords(view, [{ forms: halves.flatMap(([a, b]) => ['-', ' '].map((c) => ({ base: a + c + b, tails: PLURAL }))), worth: FORM_SCORE, scores, seen }]);
    }
    return { t, scores, seen };
  });
}

function scoreTerm(view: View, term: Term, seen: Set<string>): Float32Array {
  const scores = new Float32Array(view.list.length);
  scanTyped(view, term.t, scores);
  scanWords(view, [{ forms: term.alts, worth: ALT_SCORE, scores }, { forms: term.own, worth: FORM_SCORE, scores, seen }, { forms: term.kin, worth: KIN_SCORE, scores, seen }]);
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
  /** The other forms of the word that posts have, to mark them there. */
  seen: Set<string>;
}

/** Words kept in `View.scored`, and in `Scored.seen`. */
const MAX_SCORED = 16;
const MAX_SEEN = 12;

/** Words that must all match, or a choice between them: "react OR vue tutorial" is [[react], [vue]] and [[tutorial]]. */
type Group = Scored[][];

/**
 * The words of a search in groups. OR (or |) joins the words on either side of it; one that joins nothing is dropped,
 * and so are words like "in" and "ki" (`FILLERS`) and "that tweet about" (`heldTogether`), unless there is nothing else to look for.
 */
function groupsOf(text: string, skipFillers = true): string[][][] {
  const items: Array<'or' | string[]> = [];
  const typed = text.split(/\s+/).filter(Boolean);
  const held = skipFillers ? heldTogether(typed) : [];
  const fillers = typed.some((w) => w === 'OR' || w === '|') ? FILLERS_BESIDE_OR : FILLERS;
  for (const [i, w] of typed.entries()) {
    if (w === 'OR' || w === '|') items.push('or');
    else if (held[i]) continue;
    else {
      const words = tokenize(w).filter((t) => !JOINERS.has(t) && !(skipFillers && fillers.has(t)));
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

/** The words that stood in for one that was typed, and which posts of the library (by place) were found through them. */
interface StoodIn {
  typed: string;
  words: Iterable<string>;
  at: ArrayLike<number>;
}

/** Search results: id → score, plus how far the search had to go to find them. */
export class SearchHits extends Map<string, number> {
  /** No post contains every word, so these match some of them. */
  partial = false;
  /**
   * Nothing has every word as typed, so words that mean nearly the same were looked for too ("yearly" → annual). `used`: those the
   * hits have. Empty in every other case, also when none of the hits has one.
   */
  related: Correction[] = [];
  /** What `related` and `corrections` are read from, for any list of these posts. See `wordsUsed`. */
  stood: { list: Bookmark[]; related: StoodIn[]; corrections: StoodIn[] } = { list: [], related: [], corrections: [] };
  /** With `partial` or `related`: the posts left out as they have too little of what was typed. See `listed`. */
  weaker = new Map<string, number>();
  /**
   * Nothing matched as typed, so the hits are for a spelling a slip or two away ("typograhy" → typography). With `partial`
   * they have some of the words, of which one may be a spelling like that. Empty in every other case.
   */
  corrections: Correction[] = [];
  /**
   * Posts found through another spelling of a word: its other script, or its Hindi or English equivalent
   * ("monsoon" → मानसून). They rank below posts with every word as typed. Empty when `corrections` is not.
   */
  translated = new Set<string>();
  /** The words in these posts that stand for the ones typed: their other forms. To mark them. */
  also: string[] = [];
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
    return (this.view = { list, blocks, labels, labelOf, scored: new Map() });
  }

  /** Prepare the text in small idle-time chunks so the first search is instant. */
  warm() {
    if (this.warmHandle !== null) return;
    const list = this.list;
    let i = 0;
    let b = 0;
    const idle: (cb: (d: { timeRemaining(): number }) => void) => number =
      (globalThis as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback ?? ((cb) => setTimeout(() => cb({ timeRemaining: () => 8 }), 16) as unknown as number);
    const step = (deadline: { timeRemaining(): number }) => {
      while (i < list.length && deadline.timeRemaining() > 2) {
        for (const end = Math.min(i + 50, list.length); i < end; i++) readDevanagari(postText(list[i]!));
      }
      if (list !== this.list) {
        this.warmHandle = null;
        return;
      }
      let left = i < list.length;
      if (!left) {
        const { blocks } = this.prepare();
        while (b < blocks.length && deadline.timeRemaining() > 2) wordsIn(blocks[b++]!);
        left = b < blocks.length;
      }
      this.warmHandle = left ? idle(step) : null;
    };
    this.warmHandle = idle(step);
  }

  /**
   * id → score. Every word must match, or one of the words an OR joins. When no post has them all, a word
   * found nowhere is taken for a typing slip (`corrections`); failing that, some of the words will do (`partial`), or
   * words that mean nearly the same (`related`; not when asked for the words as they are).
   */
  search(text: string, { related = true }: { related?: boolean } = {}): SearchHits {
    const t0 = performance.now();
    const out = new SearchHits();
    const words = groupsOf(text);
    if (!words.length) return out;
    const view = this.prepare();
    const byWord = new Map<string, Scored>();
    for (const t of new Set(words.flat(2))) byWord.set(t, scoreWord(view, t));
    let groups: Group[] = words.map((g) => g.map((alt) => alt.map((t) => byWord.get(t)!)));

    // As typed, with the words that are not searched for: a post with that very phrase comes first.
    const phrase = groups.every((g) => g.length === 1) ? tokenize(text).join(' ') : '';
    const pairs = pairsOf(text);
    collect(view, groups, phrase, out, words.length < tokenize(text).length ? pairs : []);
    if (phrase.includes(' ')) keepOrder(view, groups, phrase, out);
    if (!out.size) {
      const asTyped = !related || words.some((g) => g.length > 1);
      const fixed = findFixed(view, byWord);
      const guesses = () => new Set([...fixed.values()].map((f) => f.word));
      if (fixed.size) {
        const typed = groups;
        groups = typed.map((g) => g.map((alt) => alt.map((w) => fixed.get(w)?.word ?? w)));
        collect(view, groups, phrase, out);
        // A guess is not stretched further: other forms of the words only when no post has those guessed and typed.
        const guessed = guesses();
        const plain = view.list.filter((b, i) => out.has(b.id) && groups.every((g) => g.some((alt) => alt.every((w) => w.scores[i]! >= (guessed.has(w) ? GUESS_SCORE : EXACT)))));
        if (plain.length) {
          const keep = new Set(plain.map((b) => b.id));
          for (const id of [...out.keys()]) if (!keep.has(id)) out.delete(id);
        }
        if (!out.size) {
          // Not even with those is every word in one post, so they are less sure to be what was meant.
          for (const [word, f] of fixed) if (!f.sure) fixed.delete(word);
          groups = typed.map((g) => g.map((alt) => alt.map((w) => fixed.get(w)?.word ?? w)));
          const left = guesses();
          collectAny(view, groups, pairs, out, (w) => asTyped || left.has(w));
        }
        if (fixed.size) out.translated.clear();
        out.stood.corrections = [...fixed.values()].map(({ word, correction }) => ({ typed: correction.typed, words: correction.used, at: word.scores }));
      } else collectAny(view, groups, pairs, out, () => asTyped);
    }
    out.stood.list = view.list;
    if (out.size) Object.assign(out, readUsed(out, out));
    out.also = [...new Set(groups.flat(2).flatMap((w) => [...w.seen]))];
    perfStat('search', performance.now() - t0);
    return out;
  }
}

const MAX_PAIRS = 12;
/** "in the", "of a": every post has those. */
const SMALL = new Set('a an the in on at to of for from by with is are and or'.split(' '));
/** Every two words that stand side by side in the search, those not searched for too: "did you", "would do". */
function pairsOf(text: string): string[] {
  const said = tokenize(text);
  return [...new Set(said.slice(1).flatMap((t, i) => (SMALL.has(t) || SMALL.has(said[i]!) ? [] : [`${said[i]} ${t}`])))].slice(0, MAX_PAIRS);
}
const pairsIn = (text: string, pairs: string[]) => pairs.reduce((n, pair) => (hasPhrase(text, pair) ? n + 1 : n), 0);

/** What a match counts for when not every word is there, by how sure it is. */
const surety = (v: number) => (v >= TIER[3]! ? 1 : v >= EXACT ? 0.8 : v >= FORM_SCORE ? 0.85 : v >= ALT_SCORE ? 0.8 : v >= KIN_SCORE ? 0.7 : v >= TIER[1]! ? 0.3 : 0.2);

/** Words that say little about a post. Beside others they count for less, and a post with nothing else is not listed. */
const LIGHT = new Set(
  (
    'get gets getting got make makes making made use uses using used want wants wanted need needs needed know knows go goes going come say says saying said think take put give gives keep keeps let try trying find look looking ' +
    'good better best great nice new old big small more most less much many lot few other same thing things something someone people person way ways one two first last every all only even still ever never now today own without actually vs versus'
  ).split(' '),
);
const LIGHT_WEIGHT = 0.25;
/** What a related word counts for, beside `surety`. */
const RELATED_SURETY = 0.6;
/** Less than this of what the best post has, and it is left out. */
const ENOUGH = 0.5;
/** What two words that stand side by side as typed count for, "did you" too: a part of what the best word there does. */
const PAIR = 0.1;
const CLOSE = 0.75;
/** A word of up to three letters that only starts a longer one ("out" in output) is hardly a sign, unlike "typog". */
const SHORT_START = 0.5;
/** So many posts tell which related words were of use: in a large library the rest would only take time. */
const MOST_COUNTED = 300;

/** Where posts have words that mean nearly the same as this one. */
function scoreRelated(view: View, t: string): Scored | null {
  const words = relatedTo(t);
  if (!words.length) return null;
  return remembered(view, `~${t}`, () => {
    const w = { t, scores: new Float32Array(view.list.length), seen: new Set<string>() };
    scanWords(view, [{ forms: words.flatMap((x) => [{ base: x, tails: WHOLE }, ...familyOf(x).own]), worth: GUESS_SCORE, most: 60, ...w }]);
    return w;
  });
}

/**
 * No post has every word. Those with some of them, or with words that mean nearly the same, the most telling words first: a word
 * few posts have says more than one that many do. `asTyped`: words to look for as they are, without related ones.
 */
function collectAny(view: View, groups: Group[], pairs: string[], out: SearchHits, asTyped: (word: Scored) => boolean) {
  const words = [...new Set(groups.flat(2))].map((word) => {
    const near = asTyped(word) ? null : scoreRelated(view, word.t);
    let typed = 0;
    let all = 0;
    for (let i = 0; i < view.list.length; i++) {
      if (word.scores[i]) typed++;
      if (word.scores[i] || near?.scores[i]) all++;
    }
    const light = LIGHT.has(word.t);
    const worth = (n: number) => Math.log(1 + view.list.length / Math.max(n, 1)) * (light ? LIGHT_WEIGHT : 1);
    return { t: word.t, short: word.t.length < 4, scores: word.scores, near, light, weight: worth(typed), nearWeight: worth(all) * RELATED_SURETY };
  });
  if (words.length < 2 && !words[0]?.near) return;
  const onlyLight = words.every((w) => w.light);
  const sums = new Float32Array(view.list.length);
  let best = 0;
  for (let i = 0; i < view.list.length; i++) {
    let sum = 0;
    let telling = onlyLight;
    for (const { short, scores, near, weight, nearWeight, light } of words) {
      const value = Math.max(scores[i] ? weight * surety(scores[i]!) : 0, near?.scores[i] ? nearWeight : 0) * (short && scores[i]! >= EXACT && scores[i]! < TIER[3]! ? SHORT_START : 1);
      sum += value;
      telling ||= !!value && !light;
    }
    if (telling) sums[i] = sum;
    if (telling && sum > best) best = sum;
  }
  const unit = PAIR * Math.max(...words.map((w) => w.weight));
  // Further down the pairs could not bring a post near the top, and in a large library reading for them takes time.
  const close = best * CLOSE;
  /** Per word: the posts that a related word counts for. */
  const through = words.map((w) => (w.near ? new Uint8Array(view.list.length) : null));
  for (let i = 0; i < view.list.length; i++) {
    if (!sums[i]) continue;
    const { id } = view.list[i]!;
    words.forEach(({ scores, near, weight, nearWeight }, k) => {
      if (near?.scores[i] && !(scores[i] && weight * surety(scores[i]!) >= nearWeight)) through[k]![i] = 1;
    });
    if (sums[i]! < best * ENOUGH) {
      out.weaker.set(id, sums[i]!);
      continue;
    }
    // Only the order: what is listed is settled without them.
    out.set(id, sums[i]! + (sums[i]! < close ? 0 : unit * pairsIn(entryAt(view, i).all, pairs)));
    if (words.some(({ scores }) => isAlt(scores[i]!))) out.translated.add(id);
  }
  out.partial = out.size > 0 && words.length > 1;
  out.stood.related = words.flatMap(({ t, near }, k) => (near ? [{ typed: t, words: near.seen, at: through[k]! }] : []));
}

/**
 * What to tell people about the posts they are shown: the related words and spellings that these very posts have, most frequent
 * first. A filter may leave out every post that had one, and then nothing is said of it.
 */
export function wordsUsed(posts: Bookmark[], hits: SearchHits): Pick<SearchHits, 'related' | 'corrections'> {
  // Nothing filtered out: the search has already read them.
  return posts.length === hits.size && posts.every((b) => hits.has(b.id)) ? hits : readUsed(new Set(posts.map((b) => b.id)), hits);
}

function readUsed(shown: { has(id: string): boolean }, { stood }: SearchHits): Pick<SearchHits, 'related' | 'corrections'> {
  const read = ({ typed, words, at }: StoodIn): Correction[] => {
    const times = new Map<string, number>();
    let there = 0;
    for (let i = 0; i < stood.list.length; i++) {
      const b = stood.list[i]!;
      if (!at[i] || !shown.has(b.id)) continue;
      if (++there > MOST_COUNTED) break;
      const { all } = postText(b);
      for (const w of words) if (hasPhrase(all, w)) times.set(w, (times.get(w) ?? 0) + 1);
    }
    return there ? [{ typed, used: [...times].sort((a, b) => b[1] - a[1]).map(([w]) => w) }] : [];
  };
  return {
    related: stood.related.flatMap(read).filter((c) => c.used.length),
    // The posts may have only another form of it ("typographic"): then the word itself is named.
    corrections: stood.corrections.flatMap((c) => read(c).map((x) => (x.used.length ? x : { ...x, used: [...c.words] }))),
  };
}

/**
 * The posts of a list that a search found, and their scores. What has too little of the words to stand beside the best post of
 * the library is listed after all when the list (a category, one person's posts) has nothing better.
 */
export function listed(list: Bookmark[], hits: SearchHits): { posts: Bookmark[]; scores: Map<string, number> } {
  const posts = list.filter((b) => hits.has(b.id));
  if (posts.length || !hits.weaker.size) return { posts, scores: hits };
  const rest = list.filter((b) => hits.weaker.has(b.id));
  const best = rest.reduce((n, b) => Math.max(n, hits.weaker.get(b.id)!), 0);
  return { posts: rest.filter((b) => hits.weaker.get(b.id)! >= best * ENOUGH), scores: hits.weaker };
}

/** Posts with at least one alternative of every group, best first by score; having more than one alternative ranks higher. */
function collect(view: View, groups: Group[], phrase: string, out: SearchHits, pairs: string[] = []) {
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
          if (isAlt(v)) a = true;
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
    // Posts with every word as typed keep their order.
    const near = exact || adjacent || !pairs.length ? 0 : Math.min(pairsIn(entryAt(view, i).all, pairs), ADJACENT_BONUS - 1);
    out.set(view.list[i]!.id, sum / groups.length + (adjacent ? ADJACENT_BONUS : near) + (exact ? EXACT_BONUS : 0));
    if (translated) out.translated.add(view.list[i]!.id);
  }
}

interface Fixed {
  word: Scored;
  correction: Correction;
  /** One slip that is easily made, or one in a long word. */
  sure: boolean;
}

/**
 * Nothing matched. If that is because of a word that is nowhere in the library, look for words one slip
 * away from it: a letter wrong, missing, extra or two swapped, with the first letter right. A long word may have two.
 */
function findFixed(view: View, byWord: Map<string, Scored>): Map<Scored, Fixed> {
  const fixed = new Map<Scored, Fixed>();
  if (byWord.size > 8) return fixed;
  for (const [t, word] of byWord) {
    if (fixed.size >= MAX_FIXED) break;
    const bare = t.replace(/^[#@]/, '');
    if (!FIXABLE.test(bare) || word.scores.some((s) => s > 0) || isListedWord(bare) || relatedTo(bare).length) continue;
    const { words: used, cost } = nearestWords(view, bare);
    if (!used.length) continue;
    // The most frequent spelling a little ahead, then its other forms. All stay below `EXACT`: none of this was typed.
    const meant = remembered(view, `?${used.join(' ')}`, () => {
      const w = { t: used[0]!, scores: new Float32Array(view.list.length), seen: new Set<string>() };
      scanWords(view, [...used.map((base, k) => ({ forms: [{ base, tails: WHOLE }], worth: GUESS_SCORE + 2 - k, scores: w.scores })), ...used.map((x) => ({ forms: Object.values(familyOf(x)).flat(), worth: KIN_SCORE, ...w }))]);
      return w;
    });
    fixed.set(word, { word: meant, correction: { typed: t, used }, sure: cost < 2 || (cost < 4 && bare.length > 9) });
  }
  return fixed;
}

const isLoose = (v: number) => (v >= FORM_SCORE && v < EXACT) || (v >= KIN_SCORE && v < ALT_SCORE);
const isAlt = (v: number) => v >= ALT_SCORE && v < FORM_SCORE;
const oneOf = (w: Scored) => `(?:${[w.t, ...w.seen].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;

/**
 * Some posts have the very phrase that was typed ("design systems"). Then other forms of its words count only where they too
 * stand near one another in that order: "a design system" does, "system design" is something else.
 */
function keepOrder(view: View, groups: Group[], phrase: string, out: SearchHits) {
  const words = groups.map((g) => g[0]!).flat();
  const loose: number[] = [];
  let typed = false;
  for (let i = 0; i < view.list.length; i++) {
    if (!out.has(view.list[i]!.id)) continue;
    if (words.some((w) => isAlt(w.scores[i]!))) continue;
    if (words.some((w) => isLoose(w.scores[i]!))) loose.push(i);
    else typed ||= hasPhrase(entryAt(view, i).all, phrase);
  }
  if (!typed || !loose.length) return;
  const near = new RegExp(words.map(oneOf).join('[^\\u0001\\u0002]{1,24}?'));
  for (const i of loose) if (!near.test(entryAt(view, i).all)) out.delete(view.list[i]!.id);
}

/** Words this long may have two slips. */
const LONG = 9;

/** The number of slips between two words, 3 for more than two: a letter wrong, missing or extra, or two swapped. */
function slips(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let n = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, before[j - 2]! + 1);
      row.push(n);
      if (n < least) least = n;
    }
    if (least > 2) return 3;
    before = last;
    last = row;
  }
  return Math.min(last[b.length]!, 3);
}

/** How likely a slip is: two letters swapped or one doubled or dropped come before a wrong or stray letter, and one slip before two. */
function slipCost(typed: string, word: string): number {
  if (!oneEditApart(typed, word)) return typed.length >= LONG && word.length >= LONG - 1 && slips(typed, word) === 2 ? 4 : 0;
  if (typed.length === word.length) return [...typed].sort().join('') === [...word].sort().join('') ? 1 : 2;
  const [long, short] = typed.length > word.length ? [typed, word] : [word, typed];
  let i = 0;
  while (i < short.length && long[i] === short[i]) i++;
  return word.length > typed.length || long[i] === long[i - 1] ? 1 : 2;
}

const HAS_NON_LETTER = /[^\p{L}\p{M}]/u;
/** How much longer than the word as typed another form of the word meant may be: vulnerabilty, vulnerabilities. */
const LONGER = 4;

/** The words in the library most likely meant by `typed` (most frequent first), all with the same first letter. */
function nearestWords(view: View, typed: string): { words: string[]; cost: number } {
  // A word one slip away still has the first or the second half of `typed` in it (or the two letters at the middle
  // swapped), and one two slips away one of its thirds. That rules most words out at once.
  const mid = typed.length >> 1;
  const third = Math.floor(typed.length / 3);
  const parts =
    typed.length >= LONG
      ? [typed.slice(0, third), typed.slice(third, 2 * third), typed.slice(2 * third)]
      : [typed.slice(0, mid), typed.slice(mid), typed.slice(0, mid - 1) + typed[mid]! + typed[mid - 1]! + typed.slice(mid + 1)];
  const costOf = (word: string): number => {
    if (!parts.some((p) => word.includes(p)) || HAS_NON_LETTER.test(word)) return 0;
    const cost = slipCost(typed, word);
    if (cost || !/^[a-z]+$/.test(word)) return cost;
    // "inteview" is one slip from "interview", so it also means "interviews" and "interviewing".
    let best = 0;
    for (const w of wordsOf(word, true)) {
      const c = w[0] === typed[0] && Math.abs(w.length - typed.length) < 3 ? slipCost(typed, w) : 0;
      if (c && (!best || c < best)) best = c;
    }
    return best;
  };
  const first = bucketAt(`${typed[0]}a`, 0);
  const costs = new Map<string, { cost: number; times: number }>();
  for (const block of view.blocks) {
    const { text } = block;
    const { at, from } = wordsIn(block);
    for (let k = from[first]!; k < from[first + 26]!; k++) {
      const a = at[k]!;
      let z = a + 1;
      while (z - a <= typed.length + LONGER && isWordAt(text, z)) z++;
      if (z - a < typed.length - 3 || z - a > typed.length + LONGER) continue;
      const word = text.slice(a, z);
      const known = costs.get(word);
      if (known) known.times++;
      else costs.set(word, { cost: costOf(word), times: 1 });
    }
  }
  const cost = Math.min(...[...costs.values()].map((c) => c.cost).filter(Boolean));
  const words = [...costs]
    .filter(([, c]) => c.cost === cost)
    .sort((x, y) => y[1].times - x[1].times || (x[0] < y[0] ? -1 : 1))
    .slice(0, 3)
    .map(([w]) => w);
  return { words, cost };
}

export const searchIndex = new SearchIndex();
