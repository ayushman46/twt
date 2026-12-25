import { ALIASES, FILLERS, LISTED, SOUNDS } from "./aliases";
import type { DemoPost } from "./posts";

/**
 * The home page demo's search: a compact port of the extension's own matching
 * (apps/extension/src/lib/scan-search.ts and crossscript.ts) for the 24 posts
 * in posts.ts. Same rules: every word must match; a word as typed ranks above
 * the same word in Hindi, Hinglish or English, which ranks above a fragment
 * and a category name; words like "in" and "ki" count only when there are no
 * others; only when nothing matches is a word taken for a typing slip. Left out: operators (from:, OR, quotes). tests/demo-search.mjs runs
 * both side by side and fails when the results or their order differ.
 */

const WORD = /[\p{L}\p{M}\p{N}]/u;
const WORDS = /[\p{L}\p{M}\p{N}]+/gu;
const JOINERS = new Set(["and", "or", "&", "|", "और", "या"]);

/** Lower case, and Hindi spelling variants folded (ज़ = ज, हाँ = हां, हिन्दी = हिंदी). */
export function fold(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200c\u200d\u2060\ufeff\u00ad\u093c]/g, "")
    .replace(/[\u200b\u0964\u0965]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\u0901/g, "\u0902")
    .replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/[\u0919\u091e\u0923\u0928\u092e]\u094d(?=[\u0915-\u0939])/g, "\u0902");
}

const HINDI_SUFFIXES = ["ियों", "ियां", "ाओं", "ाएं", "ों", "ें", "ां", "ीं"];

function stem(word: string): string {
  if (/[\u0900-\u097f]/.test(word)) {
    const suffix = HINDI_SUFFIXES.find((s) => word.length > s.length + 1 && word.endsWith(s));
    return suffix ? word.slice(0, -suffix.length) : word;
  }
  if (!/^[a-z]+$/.test(word) || word.length <= 3 || word === "news") return word;
  let w = word;
  if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(?:ll|ss|zz|ff)$/.test(w) && w !== word) w = w.slice(0, -1);
  return w.length > 4 && w.endsWith("e") ? w.slice(0, -1) : w;
}

/* ------------------------------------------------- Hindi, Hinglish, English */

/** Dictionary words `word` may be a form of. */
function dictionaryForms(word: string): string[] {
  const out = [word];
  const cut = (end: string, as = "") => word.endsWith(end) && out.push(word.slice(0, -end.length) + as);
  if (/^[a-z]+$/.test(word)) {
    cut("ies", "y");
    cut("es");
    cut("s");
  } else {
    cut("ियों", "ी");
    cut("ियां", "ी");
    cut("ों", "ा");
    cut("े", "ा");
  }
  return [...out, stem(word)];
}

/** A Latin word as its consonants and the vowels before, between and after them. */
function soundOf(word: string): { key: string; vowels: string[] } {
  const s = word
    .replace(/ph/g, "f")
    .replace(/sh/g, "s")
    .replace(/ch/g, "C")
    .replace(/ck/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/[cq]/g, "k")
    .replace(/C/g, "c")
    .replace(/x/g, "ks")
    .replace(/w(?=[aeiouy])/g, "v")
    .replace(/w/g, "u")
    .replace(/z/g, "j")
    .replace(/h/g, "")
    .replace(/y(?=[aeiou])/g, "")
    .replace(/oo/g, "U");
  let key = "";
  const vowels = [""];
  for (const ch of s) {
    if ("aeiouyU".includes(ch)) vowels[key.length] += ch;
    else if (ch !== key[key.length - 1] || vowels[key.length]) {
      key += ch;
      vowels.push("");
    }
  }
  return { key, vowels };
}

const CONSONANTS: Record<string, string> = {
  क: "k", ख: "k", ग: "g", घ: "g", ङ: "n", च: "c", छ: "c", ज: "j", झ: "j", ञ: "n", ट: "t", ठ: "t", ड: "d", ढ: "d", ण: "n",
  त: "t", थ: "t", द: "d", ध: "d", न: "n", प: "p", फ: "f", ब: "b", भ: "b", म: "m", र: "r", ल: "l", व: "v", श: "s", ष: "s", स: "s",
};
/** The Latin letters each Devanagari vowel may be written with. */
const VOWELS: Record<string, string> = {
  अ: "_", आ: "a", "ा": "a", इ: "iey", ई: "iey", "ि": "iey", "ी": "iey", उ: "uU", ऊ: "uU", "ु": "uU", "ू": "uU",
  ए: "ea", ऐ: "ea", "े": "ea", "ै": "ea", ऍ: "ea", "ॅ": "ea", ऎ: "ea", "ॆ": "ea", ओ: "oU", औ: "oua", "ो": "oU", "ौ": "oua", ऑ: "oa", "ॉ": "oa", ऒ: "oU", "ॊ": "oU",
};
const ENDINGS: Array<[string, string]> = [["ियों", "ी"], ["ियां", "ी"], ["ाओं", "ा"], ["ाएं", "ा"], ["ों", ""], ["ें", ""]];

/** A Devanagari word as its consonants and the vowels around them, "_" being the unwritten one. */
function soundOfHindi(word: string): { key: string; vowels: string[] } {
  const ending = ENDINGS.find(([end]) => word.length > end.length + 1 && word.endsWith(end));
  const w = (ending ? word.slice(0, -ending[0].length) + ending[1] : word)
    .replace(/ज्ञ/g, "ग")
    .replace(/ं(?=[पफबभम])/g, "म्")
    .replace(/ं/g, "न्");
  let key = "";
  const vowels = [""];
  const consonant = (c: string) => {
    if (c === key[key.length - 1] && !vowels[key.length]) return;
    key += c;
    vowels.push("");
  };
  for (let i = 0; i < w.length; i++) {
    const ch = w[i]!;
    if (VOWELS[ch]) vowels[key.length] += ` ${VOWELS[ch]}`;
    else if (ch === "ृ" || ch === "ऋ") {
      consonant("r");
      vowels[key.length] += " iu";
    } else if (ch >= "क" && ch <= "ह") {
      if (CONSONANTS[ch] && ch !== "ह" && ch !== "य") consonant(CONSONANTS[ch]!);
      const next = w[i + 1];
      if (next === "्") i++;
      else if (next === "ृ") continue;
      else if (!next || !VOWELS[next] || (next >= "अ" && next <= "औ")) vowels[key.length] += " _";
    }
  }
  return { key, vowels };
}

/** The vowels actually written in a Devanagari word, as the sets of Latin letters that fit. */
const written = (deva: string) => deva.split(" ").filter((v) => v && v !== "_");

function vowelFits(key: string, latin: string[], deva: string[], i: number): boolean {
  const l = latin[i]!;
  const d = deva[i]!;
  const said = written(d);
  if (said.length) return l !== "" && [...l].some((v) => said.some((set) => set.includes(v)));
  if (!d) return l === "";
  if (l === "") return i > 1 || latin[0] !== "";
  if (l === "a" || l === "e" || l === "u") return true;
  const next = key[i];
  const n = key.length;
  if (l === "o") return (next === "r" && !latin[i + 1]) || next === "n" || next === "m" || (i === n - 1 && !latin[n]);
  if (l === "ea" || l === "ou") return next === "r";
  return l === "i" && next === "r" && !latin[i + 1];
}

/** Can a Latin word with these vowels be the Devanagari one with the same consonants? */
function sameSound(key: string, latin: string[], deva: string[]): boolean {
  const n = key.length;
  const end = latin[n]!;
  const devaEnd = written(deva[n]!);
  if (n < 3 && (n < 2 || !/(?:[aiouU]|ee)$/.test(end) || !devaEnd.length)) return false;
  if (!latin[0] !== !deva[0]) return false;
  if (written(deva[0]!).length && !vowelFits(key, latin, deva, 0)) return false;
  for (let i = 1; i < n; i++) if (!vowelFits(key, latin, deva, i)) return false;
  if (devaEnd.length) return end !== "" && devaEnd[devaEnd.length - 1]!.includes(end[end.length - 1]!);
  if (end === "a") return !deva.some((d, i) => i > 0 && i < n && d === " _" && !latin[i]);
  return end === "" || end === "e" || end === "ue";
}

/* ------------------------------------------------------------------- Terms */

export interface Term {
  text: string;
  /** Words in the posts that are the same word in the other language or script. */
  alts: string[];
}

const listedForm = (word: string) => dictionaryForms(word).find((f) => ALIASES[f] ?? LISTED[f]) ?? "";

/** `latin`: the English and Hinglish words in the posts. */
function toTerm(text: string, latin: string[]): Term {
  const form = listedForm(text);
  const alts = new Set(ALIASES[form]);
  if (/^[a-z]{4,30}$/.test(text)) {
    const { key, vowels } = soundOf(text);
    // The dictionary has this word in Devanagari: others that sound like it are not it.
    if (!LISTED[form]?.includes(key)) for (const [word, k, v] of SOUNDS) if (k === key && sameSound(key, vowels, v)) alts.add(word);
  }
  // A Hindi word the dictionary does not have may be an English one: ट्रैक्टर is "tractor".
  if (!form && /^[\u0900-\u097f]{3,30}$/.test(text)) {
    const { key, vowels } = soundOfHindi(text);
    if (key.length > 2)
      for (const word of latin) {
        const said = soundOf(word);
        if (said.key === key && sameSound(key, said.vowels, vowels) && !LISTED[listedForm(word)]?.includes(key)) alts.add(word);
      }
  }
  return { text, alts: [...alts] };
}

const tokenize = (query: string) =>
  fold(query)
    .split(/[\s,]+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}#@$]+|[^\p{L}\p{M}\p{N}+#]+$/gu, ""))
    .filter(Boolean);

export function toTerms(query: string, entries: Entry[] = []): Term[] {
  const all = tokenize(query);
  const joined = all.filter((t) => !JOINERS.has(t));
  const told = joined.filter((t) => !FILLERS.includes(t));
  const words = told.length ? told : joined;
  const latin = /[\u0900-\u097f]/.test(query) ? [...new Set(entries.flatMap((e) => e.fields.flatMap(([f]) => f.match(WORDS) ?? [])))].filter((w) => /^[a-z]{4,}$/.test(w)) : [];
  return [...new Set(words.length ? words : all)].map((w) => toTerm(w, latin));
}

/* ----------------------------------------------------------------- Scoring */

/** Searched fields with their weight, which only breaks ties: person, tags, text, link. */
export interface Entry {
  fields: Array<[string, number]>;
  label: string;
}

export function indexPosts(posts: DemoPost[], categories: Record<string, string>): Map<string, Entry> {
  const line = (s: string) => fold(s).replace(/\s+/g, " ");
  return new Map(
    posts.map((p) => [
      p.id,
      {
        fields: [
          [line(`${p.name}\u0001@${p.handle}`), 5],
          [line(p.tags.map((t) => `#${t}`).join("\u0001")), 4],
          [line(p.text), 2],
          [line(`${p.title ?? ""}\u0001${p.more ?? ""}`), 1],
        ],
        label: fold(categories[p.category] ?? ""),
      },
    ]),
  );
}

/** 3 = a whole word, 2 = the start of one, 1 = inside one (never for short terms), 0 = absent. */
function quality(field: string, term: string): number {
  let best = 0;
  for (let i = field.indexOf(term); i >= 0; i = field.indexOf(term, i + 1)) {
    if (i > 0 && WORD.test(field[i - 1]!)) {
      if (term.length > 3) best = Math.max(best, 1);
      continue;
    }
    const end = i + term.length;
    if (end === field.length || !WORD.test(field[end]!)) return 3;
    best = 2;
  }
  return best;
}

const TIER = [0, 4, 20, 30];
/** From here on the word is in the post as typed: whole, or the start of a word. */
const EXACT = 20;
const EXACT_BONUS = 50;
const ADJACENT_BONUS = 4;

/** The best field's worth, and a little for each further one. */
function best(e: Entry, worth: (field: string) => number): number {
  const found = e.fields.map(([field, weight]) => [worth(field), weight] as const).filter(([w]) => w);
  return found.length ? Math.max(...found.map(([w, weight]) => w + weight)) + (found.length - 1) * 0.5 : 0;
}

const whole = (word: string, worth: number) => (field: string) => (quality(field, word) === 3 ? worth : 0);

function scoreTerm(e: Entry, { text, alts }: Term): number {
  const score = Math.max(best(e, (f) => TIER[quality(f, text)]!), ...alts.map((a) => best(e, whole(a, 12))));
  if (score) return score;
  const q = quality(e.label, text);
  return q ? 2 + q * 0.3 : alts.some((a) => quality(e.label, a) === 3) ? 2 : 0;
}

/* ------------------------------------------------------------ Typing slips */

/** A letter wrong, missing, extra, or two swapped. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/** How likely a slip is: letters swapped, doubled or dropped (1) come before a wrong or stray one (2). 0 = not a slip. */
function slipCost(typed: string, word: string): number {
  if (!oneEditApart(typed, word)) return 0;
  if (typed.length === word.length) return [...typed].sort().join("") === [...word].sort().join("") ? 1 : 2;
  const [long, short] = typed.length > word.length ? [typed, word] : [word, typed];
  let i = 0;
  while (i < short.length && long[i] === short[i]) i++;
  return word.length > typed.length || long[i] === long[i - 1] ? 1 : 2;
}

function nearestWords(entries: Entry[], typed: string): string[] {
  if (!/^[a-z]{5,30}$/.test(typed)) return [];
  const counts = new Map<string, number>();
  for (const e of entries) {
    const words = new Set(e.fields.flatMap(([f]) => f.match(WORDS) ?? []));
    for (const w of words) if (w[0] === typed[0] && !/[^\p{L}\p{M}]/u.test(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  const near = [...counts]
    .map(([w, n]) => ({ w, n, cost: slipCost(typed, w) || (w.endsWith("s") && !typed.endsWith("s") ? slipCost(typed, w.slice(0, -1)) : 0) }))
    .filter((c) => c.cost);
  const least = Math.min(...near.map((c) => c.cost));
  return near
    .filter((c) => c.cost === least)
    .sort((x, y) => y.n - x.n || (x.w < y.w ? -1 : 1))
    .slice(0, 3)
    .map((c) => c.w);
}

/* ------------------------------------------------------------------ Search */

/**
 * Posts matching every word, best first; failing that, with a mistyped word
 * put right; failing that, posts matching any of the words (`partial`).
 * `terms` are the words to mark in them.
 */
export function search(posts: DemoPost[], index: Map<string, Entry>, query: string): { posts: DemoPost[]; terms: Term[]; partial?: boolean } {
  const entries = posts.map((p) => index.get(p.id)!);
  const terms = toTerms(query, entries);
  if (!terms.length) return { posts, terms };
  const typed = tokenize(query);
  const together = typed.length > 1 ? typed.join(" ") : "";

  const ranked = (scores: number[][], any = false) =>
    posts
      .map((post, i) => {
        const s = scores.map((of) => of[i]!);
        if (any ? !s.some(Boolean) : !s.every(Boolean)) return { post, total: 0 };
        const sum = s.reduce((a, b) => a + b + (any && b >= EXACT ? EXACT_BONUS : 0), 0) / s.length;
        const adjacent = !any && together && entries[i]!.fields.some(([f]) => f.includes(together));
        return { post, total: sum + (adjacent ? ADJACENT_BONUS : 0) + (!any && s.every((v) => v >= EXACT) ? EXACT_BONUS : 0) };
      })
      .filter((r) => r.total)
      .sort((a, b) => b.total - a.total)
      .map((r) => r.post);

  const scores = terms.map((t) => entries.map((e) => scoreTerm(e, t)));
  const every = ranked(scores);
  if (every.length) return { posts: every, terms };

  const lost = terms.filter((_, i) => !scores[i]!.some(Boolean));
  const fixes = new Map(lost.map((t) => [t, nearestWords(entries, t.text.replace(/^[#@]/, ""))]));
  if (lost.length && lost.length < 3 && [...fixes.values()].every((f) => f.length)) {
    const fixed = ranked(
      terms.map((t, i) => {
        const words = fixes.get(t);
        return words ? entries.map((e) => Math.max(...words.map((w, k) => best(e, whole(w, 8 - k))))) : scores[i]!;
      }),
    );
    if (fixed.length) return { posts: fixed, terms: terms.map((t) => ({ text: t.text, alts: fixes.get(t) ?? t.alts })) };
  }
  const some = terms.length > 1 ? ranked(scores, true) : [];
  return { posts: some, terms, partial: some.length > 0 };
}

/** Splits text into runs, marking the words that match any of the terms. */
export function markWords(text: string, terms: Term[]): Array<{ text: string; hit: boolean }> {
  if (!terms.length) return [{ text, hit: false }];
  const out: Array<{ text: string; hit: boolean }> = [];
  for (const run of text.split(/([\p{L}\p{M}\p{N}]+)/u)) {
    if (!run) continue;
    const word = fold(run);
    const hit =
      WORD.test(run) &&
      terms.some((t) => {
        const typed = t.text.replace(/^[#@$]/, "");
        return (typed.length > 3 ? word.includes(typed) : word.startsWith(typed)) || t.alts.includes(word);
      });
    const last = out.at(-1);
    if (last && last.hit === hit) last.text += run;
    else out.push({ text: run, hit });
  }
  return out;
}
