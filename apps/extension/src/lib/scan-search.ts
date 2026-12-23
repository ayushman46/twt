/**
 * Full-text search by scanning precomputed lowercase haystacks.
 *
 * Building an inverted index (MiniSearch) for a 10k-post library cost several
 * seconds of main-thread time at startup. A substring scan over cached
 * haystacks needs no index, answers a query over 10k posts in a few ms, and
 * builds each haystack lazily (or during idle time via `warm()`).
 */
import { normalizeText, skeleton, stem, synonymsOf } from './crossscript';
import { perfStat } from './perf';
import { foldText } from './query';
import type { Bookmark } from './types';

interface Entry {
  sig: string;
  all: string;
  who: string;
  body: string;
  extra: string;
  note: string;
  tags: string;
  /** Names of its category and collections ("marketing" finds the Marketing category). */
  labels: string;
  /** Consonant skeletons of its Devanagari words, space-padded; built on first use. */
  deva?: string;
}

// Marks (\p{M}) are part of words: Indic vowel signs, viramas, combining accents.
const WORD = /[\p{L}\p{M}\p{N}]/u;
const SEP = '\u0001';

function signature(b: Bookmark): string {
  return `${b.updatedAt}|${b.note.length}|${b.tags.length}|${b.summary?.length ?? 0}`;
}

/** Haystacks and terms are folded the same way (`foldText`: case, NFKC, nukta, ZWJ, Indic digits…). */
function build(b: Bookmark, sig: string, label: string): Entry {
  const who = foldText(`${b.author.name} @${b.author.handle}`);
  const body = foldText(b.quoted ? `${b.text}\n${b.quoted.text}` : b.text);
  const extraParts: string[] = [];
  if (b.card?.title) extraParts.push(b.card.title);
  if (b.card?.description) extraParts.push(b.card.description);
  if (b.article) extraParts.push(b.article.title, b.article.preview ?? '');
  if (b.summary) extraParts.push(b.summary);
  for (const l of b.links) extraParts.push(l.display);
  for (const m of b.media) if (m.alt) extraParts.push(m.alt);
  const extra = foldText(extraParts.join(' '));
  const note = foldText(b.note);
  // Tags are shown as #tag, so "#llm" and "llm" both find them.
  const tags = foldText(b.tags.map((t) => `#${t}`).join(' '));
  const labels = foldText(label);
  return { sig, who, body, extra, note, tags, labels, all: who + SEP + body + SEP + extra + SEP + note + SEP + tags + SEP + labels };
}

/** Terms this short only match at the start of a word: "ai" must not find "chai" or "trained". */
const SHORT = 3;
const isShort = (t: string) => t.length <= SHORT;

/**
 * Best match of `term` anywhere in `field`: 3 = whole word, 2 = word prefix,
 * 1 = inside a word (never for short terms), 0 = absent.
 */
function quality(field: string, term: string): number {
  let best = 0;
  for (let i = field.indexOf(term); i >= 0; i = field.indexOf(term, i + 1)) {
    if (i > 0 && WORD.test(field[i - 1]!)) {
      if (!isShort(term)) best = 1;
      continue;
    }
    const end = i + term.length;
    if (end === field.length || !WORD.test(field[end]!)) return 3;
    best = 2;
  }
  return best;
}

const matches = (e: Entry, t: string) => e.all.includes(t) && (!isShort(t) || quality(e.all, t) >= 2);

/** A search word plus the ways it may be written in the other script ("cricket" ↔ "क्रिकेट", "virat" ↔ "विराट"). */
interface Term {
  t: string;
  /** Same word from the Hindi/Hinglish ↔ English dictionary: matched at a word start. */
  alts: string[];
  /** Consonant skeleton of a Latin word, to find it written in Devanagari. */
  skel: string | null;
}

const termCache = new Map<string, Term>();

function termOf(t: string): Term {
  let term = termCache.get(t);
  if (term) return term;
  const base = normalizeText(t);
  const alts = new Set<string>();
  for (const a of [...synonymsOf(stem(base)), ...synonymsOf(base)]) {
    const f = foldText(a);
    if (f !== t && f.length >= 2) alts.add(f);
  }
  term = { t, alts: [...alts], skel: /^[a-z]{4,}$/.test(t) ? skeleton(t) : null };
  if (termCache.size > 500) termCache.clear();
  termCache.set(t, term);
  return term;
}

const DEVA_WORD = /[ऀ-ॿ]+/g;
const DEVA_TEST = /[ऀ-ॿ]/;

/** Indexes (ascending) of entries with any Devanagari text. */
function devanagariPosts(entries: Entry[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < entries.length; i++) if (DEVA_TEST.test(entries[i]!.all)) out.push(i);
  return out;
}

/** Union of two ascending index lists, ascending. */
function union(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const x = j >= b.length || (i < a.length && a[i]! <= b[j]!) ? a[i++]! : b[j++]!;
    if (out[out.length - 1] !== x) out.push(x);
  }
  return out;
}

function devaSkeletons(e: Entry): string {
  if (e.deva === undefined) {
    const words = e.all.match(DEVA_WORD);
    e.deva = words ? ` ${words.map((w) => skeleton(w)).filter(Boolean).join(' ')} ` : ' ';
  }
  return e.deva;
}

/** 2 = the word itself, 1 = only as written in the other script, 0 = no match. */
function matchTerm(e: Entry, term: Term): number {
  if (matches(e, term.t)) return 2;
  for (const a of term.alts) if (e.all.includes(a) && quality(e.all, a) >= 2) return 1;
  if (term.skel && devaSkeletons(e).includes(` ${term.skel} `)) return 1;
  return 0;
}

// Match quality decides the order (a whole word beats a prefix beats a fragment);
// the field only breaks ties within a tier (author > tags > note > text > link titles).
const TIER = [0, 10, 20, 30];

function termScore(e: Entry, t: string): number {
  let best = 0;
  let fields = 0;
  const field = (text: string, weight: number) => {
    const q = quality(text, t);
    if (!q) return;
    fields++;
    best = Math.max(best, TIER[q]! + weight);
  };
  field(e.who, 5);
  field(e.tags, 4);
  field(e.note, 3);
  field(e.body, 2);
  field(e.extra, 1);
  // Being in a matching category or collection ranks below any match in the post itself.
  const q = quality(e.labels, t);
  if (q) {
    fields++;
    best = Math.max(best, TIER[1]! + q * 0.5);
  }
  return fields ? best + (fields - 1) * 0.5 : 0;
}

/** Cross-script matches rank below the word as typed. */
const ALT_PENALTY = 8;

function score(e: Entry, terms: Term[]): number {
  let s = 0;
  for (const term of terms) {
    let best = termScore(e, term.t);
    for (const a of term.alts) best = Math.max(best, termScore(e, a) - ALT_PENALTY);
    if (!best && term.skel && devaSkeletons(e).includes(` ${term.skel} `)) best = TIER[2]! - ALT_PENALTY;
    s += best;
  }
  return s;
}

export function tokenize(text: string): string[] {
  return foldText(text)
    .split(/[\s,]+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}#@$]+|[^\p{L}\p{M}\p{N}+#]+$/gu, ''))
    .filter(Boolean);
}

/** Words that join terms rather than being searched for ("llm and rag", "क्रिकेट या फ़ुटबॉल"). */
const JOINERS = new Set(['and', 'or', '&', '|', 'और', 'या']);

/** Every match of `next` also matches `prev` when each earlier term grew in place (typing on). */
function refines(prev: string[], next: string[]): boolean {
  return next.length >= prev.length && prev.every((t, i) => (isShort(t) ? isShort(next[i]!) && next[i]!.startsWith(t) : next[i]!.includes(t)));
}

export interface Labeler {
  key: string;
  of: (b: Bookmark) => string;
}

/** Search results: id → score, plus whether they only match some of the words. */
export class SearchHits extends Map<string, number> {
  /** No post contains every word, so these match any of them. */
  partial = false;
}

export class SearchIndex {
  private entries = new Map<string, Entry>();
  private list: Bookmark[] = [];
  private warmHandle: number | null = null;
  /** Entries in list order. Lists are immutable snapshots, so this is valid per list. */
  private view: { list: Bookmark[]; entries: Entry[]; deva?: number[] } | null = null;
  /** Indexes of the last query's direct all-terms matches; a refined query only rescans these. */
  private last: { list: Bookmark[]; terms: string[]; hits: number[] } | null = null;

  private labeler: Labeler | null = null;

  /**
   * O(1): remember the current library. Haystacks are built on demand.
   * `labels` names each post's category and collections; change its `key` when those names change.
   */
  sync(list: Bookmark[], labels?: Labeler) {
    if (list !== this.list) this.view = this.last = null;
    if ((labels?.key ?? '') !== (this.labeler?.key ?? '')) {
      this.labeler = labels ?? null;
      this.entries.clear();
      this.view = this.last = null;
    }
    this.list = list;
    if (this.entries.size > list.length * 1.5 + 100) this.entries.clear();
  }

  private entry(b: Bookmark): Entry {
    const sig = signature(b);
    const cached = this.entries.get(b.id);
    if (cached && cached.sig === sig) return cached;
    const e = build(b, sig, this.labeler?.of(b) ?? '');
    this.entries.set(b.id, e);
    return e;
  }

  /** Pre-build haystacks in small idle-time chunks so the first search is instant. */
  warm() {
    if (this.warmHandle !== null) return;
    const list = this.list;
    let i = 0;
    const idle: (cb: (d: { timeRemaining(): number }) => void) => number =
      (globalThis as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback ?? ((cb) => setTimeout(() => cb({ timeRemaining: () => 8 }), 16) as unknown as number);
    const step = (deadline: { timeRemaining(): number }) => {
      while (i < list.length && deadline.timeRemaining() > 2) {
        for (const end = Math.min(i + 200, list.length); i < end; i++) this.entry(list[i]!);
      }
      if (i < list.length && list === this.list) this.warmHandle = idle(step);
      else this.warmHandle = null;
    };
    this.warmHandle = idle(step);
  }

  /**
   * id → score. Every word must match; "OR" between words (or nothing matching
   * them all) matches any of them instead, and the latter sets `partial`.
   */
  search(text: string): SearchHits {
    const t0 = performance.now();
    const out = new SearchHits();
    const all = tokenize(text);
    const words = all.filter((t) => !JOINERS.has(t));
    const terms = words.length ? words : all;
    if (!terms.length) return out;
    const anyWord = terms.length > 1 && /(^|\s)(OR|\|)(\s|$)/.test(text);
    const parts = terms.map(termOf);
    const list = this.list;
    if (this.view?.list !== list) this.view = { list, entries: list.map((b) => this.entry(b)) };
    const view = this.view;
    const entries = view.entries;
    if (!anyWord) {
      // Direct matches only shrink as a word grows, so they narrow from the last query's direct hits.
      // Other-script matches don't; Devanagari ones can only be in posts with Devanagari text,
      // and Latin ones (a Hindi word's English equivalent) need the whole library.
      const prev = this.last;
      let candidates = prev && prev.list === list && refines(prev.terms, terms) ? prev.hits : null;
      if (candidates && parts.some((p) => p.alts.length || p.skel)) {
        candidates = parts.some((p) => p.alts.some((a) => !DEVA_TEST.test(a))) ? null : union(candidates, (view.deva ??= devanagariPosts(entries)));
      }
      const hits: number[] = [];
      const direct: number[] = [];
      const n = candidates ? candidates.length : entries.length;
      for (let k = 0; k < n; k++) {
        const i = candidates ? candidates[k]! : k;
        const e = entries[i]!;
        let how = 2;
        for (const p of parts) {
          how = Math.min(how, matchTerm(e, p));
          if (!how) break;
        }
        if (how) {
          hits.push(i);
          if (how === 2) direct.push(i);
          out.set(list[i]!.id, score(e, parts));
        }
      }
      this.last = { list, terms, hits: direct };
    }
    if (!out.size && terms.length > 1) {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        if (parts.some((p) => matchTerm(e, p))) out.set(list[i]!.id, score(e, parts));
      }
      out.partial = !anyWord && out.size > 0;
    }
    perfStat('search', performance.now() - t0);
    return out;
  }
}

export const searchIndex = new SearchIndex();
