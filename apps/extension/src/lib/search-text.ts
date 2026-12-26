/**
 * What a post's searchable text is and what counts as a match in it, shared by the library search
 * (scan-search) and the query operators ("exact phrase", -word), so that `x` and `-x` always agree.
 */
import type { Bookmark } from './types';

/*
 * Unicode folding for matching (search haystacks, query terms, classifier).
 *
 * Makes visually identical / interchangeable spellings compare equal:
 *  - NFKC: precomposed vs combining forms, and "fancy" X text (𝐈𝐏𝐋, ｆｕｌｌｗｉｄｔｈ) → plain
 *  - curly quotes → straight (we’re = we're); the other hyphens (also the non-breaking one) and the minus sign → "-"
 *  - zero-width joiners/non-joiners, soft hyphens, BOM, emoji variation selectors → removed (zero-width space → space)
 *  - Indic nukta (बाज़ार = बाजार), Devanagari chandrabindu → anusvara (हाँ = हां),
 *    Gurmukhi tippi → bindi and addak dropped, Malayalam atomic chillus → consonant + virama
 *  - danda / double danda (। ॥) → space, so they end words
 *  - Indic digits (२०२६, ২০২৬, ௨௦௨௬ …) → ASCII digits
 *  - Devanagari nasal + virama + stop, or न् + sibilant → anusvara (हिन्दी = हिंदी, साइन्स = साइंस). Before any other
 *    letter the nasal is said as written: न्यूज़, तुम्हारा
 * Idempotent, and nothing but lower-casing for ASCII text.
 */
const FOLD_MAP: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2010': '-',
  '\u2011': '-',
  '\u2212': '-',
  '\u00ad': '',
  '\u200b': ' ',
  '\u200c': '',
  '\u200d': '',
  '\u2060': '',
  '\ufeff': '',
  '\ufe0e': '',
  '\ufe0f': '',
  '\u0901': '\u0902',
  '\u0964': ' ',
  '\u0965': ' ',
  '\u0a70': '\u0a02',
  '\u0a71': '',
  '\u0d7a': '\u0d23\u0d4d',
  '\u0d7b': '\u0d28\u0d4d',
  '\u0d7c': '\u0d30\u0d4d',
  '\u0d7d': '\u0d32\u0d4d',
  '\u0d7e': '\u0d33\u0d4d',
  '\u0d7f': '\u0d15\u0d4d',
};
// Brahmic blocks share one layout: nukta at +0x3C (none in Tamil/Malayalam), digits at +0x66…+0x6F.
for (let block = 0x0900; block <= 0x0d00; block += 0x80) {
  if (block !== 0x0b80 && block !== 0x0d00) FOLD_MAP[String.fromCharCode(block + 0x3c)] = '';
  for (let d = 0; d < 10; d++) FOLD_MAP[String.fromCharCode(block + 0x66 + d)] = String(d);
}
/** `FOLD_MAP` by character code, and which codes it has. */
const FOLDED: string[] = [];
const FOLDS = new Uint8Array(0x10000);
for (const [ch, to] of Object.entries(FOLD_MAP)) {
  FOLDED[ch.charCodeAt(0)] = to;
  FOLDS[ch.charCodeAt(0)] = 1;
}

/** `s` with the characters of `FOLD_MAP` replaced: one walk, a third faster than a regular expression with a callback. */
function applyFoldMap(s: string): string {
  let out = '';
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!FOLDS[c]) continue;
    out += s.slice(from, i) + FOLDED[c]!;
    from = i + 1;
  }
  return from ? out + s.slice(from) : s;
}

const NASAL_RE = /[\u0919\u091e\u0923\u0928\u092e]\u094d(?=[\u0915-\u0918\u091a-\u091d\u091f-\u0922\u0924-\u0927\u092a-\u092d])|\u0928\u094d(?=[\u0936-\u0938])/g;
const NON_ASCII_RE = /[^\x00-\x7f]/;
const GURMUKHI_SHA_RE = /\u0a38\u0a3c/g;

/** Lower-case and Unicode-fold text so equivalent spellings match (see above). */
export function foldText(s: string): string {
  if (!NON_ASCII_RE.test(s)) return s.toLowerCase();
  // NFKC turns Gurmukhi sha into sa + nukta; keep it as sha before nuktas are dropped.
  const lower = s.normalize('NFKC').toLowerCase();
  const t = applyFoldMap(lower.includes('\u0a3c') ? lower.replace(GURMUKHI_SHA_RE, '\u0a36') : lower);
  return t.includes('\u094d') ? t.replace(NASAL_RE, '\u0902') : t;
}

/* ------------------------------------------------------------ Post text */

/** A post's searchable text, folded, with runs of whitespace (line breaks too) as one space. */
export interface PostText {
  /** Every field in `FIELDS` order, `FIELD_SEP` between them. */
  all: string;
  /** Where each field but the last ends in `all`. */
  ends: readonly number[];
}

/** Author, tags, note, the text itself (and the post it quotes), link titles, summary and image descriptions. */
export const FIELDS = ['who', 'tags', 'note', 'body', 'extra'] as const;

/** Between fields, and between the parts of one, so that a phrase never matches across two of them. */
const FIELD_SEP = '\u0002';
const SEP = '\u0001';

// Folding has already made the other Unicode spaces plain ones.
const BREAK = /[\t-\r\u2028\u2029]/;
/** Folded, on one line, with single spaces. */
const foldSpaces = (s: string) => {
  const f = foldText(s);
  return BREAK.test(f) || f.includes('  ') ? f.replace(/\s+/g, ' ') : f;
};
export const foldLine = (s: string) => foldSpaces(s).trim();

function buildText(b: Bookmark): PostText {
  let raw = `${b.author.name}${SEP}@${b.author.handle}${FIELD_SEP}`;
  // Tags are shown as #tag, so "#llm" and "llm" both find them.
  for (const t of b.tags) raw += `#${t}${SEP}`;
  raw += `${FIELD_SEP}${b.note}${FIELD_SEP}${b.text}`;
  if (b.quoted) raw += SEP + b.quoted.text;
  raw += FIELD_SEP;
  // Folded apart from the rest: shortened links end in "…", and plain ASCII text folds much faster.
  let more = '';
  const extra = (s: string | undefined) => {
    if (s) more += s + SEP;
  };
  extra(b.card?.title);
  extra(b.card?.description);
  extra(b.article?.title);
  extra(b.article?.preview);
  extra(b.summary);
  for (const l of b.links) extra(l.display);
  for (const m of b.media) extra(m.alt);
  const all = foldSpaces(raw) + foldSpaces(more);
  const ends: number[] = [];
  for (let i = all.indexOf(FIELD_SEP); i >= 0 && ends.length < FIELDS.length - 1; i = all.indexOf(FIELD_SEP, i + 1)) ends.push(i);
  return { all, ends };
}

/** Rows are immutable snapshots: an edited post is a new object, so its text is never stale. */
const texts = new WeakMap<Bookmark, PostText>();

export function postText(b: Bookmark): PostText {
  let t = texts.get(b);
  if (!t) texts.set(b, (t = buildText(b)));
  return t;
}

/* ------------------------------------------------------------- Matching */

// Marks (\p{M}) are part of words: Indic vowel signs, viramas, combining accents.
const WORD = /[\p{L}\p{M}\p{N}]/u;
/** Is the character at `i` part of a word? */
export function isWordAt(s: string, i: number): boolean {
  const c = s.charCodeAt(i);
  if (c < 128) return (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || (c >= 65 && c <= 90);
  return i >= 0 && i < s.length && WORD.test(s[i]!);
}

/** Scripts written without spaces: every position may start a word. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Emoji, including the regional indicators flags are made of. */
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

/** Terms this short only match at the start of a word: "ai" must not find "chai" or "trained". */
const SHORT = 3;
export const isShort = (t: string) => t.length <= SHORT && !(t.length && (EMOJI.test(t) || UNSPACED.test(t)));

/**
 * Best match of `term` anywhere in `field`: 3 = whole word, 2 = word prefix,
 * 1 = inside a word (never for short terms), 0 = absent.
 */
export function quality(field: string, term: string): number {
  let best = 0;
  let short: boolean | undefined;
  for (let i = field.indexOf(term); i >= 0; i = field.indexOf(term, i + 1)) {
    if (i > 0 && isWordAt(field, i - 1)) {
      if (best) continue;
      if (!(short ??= isShort(term))) best = 1;
      continue;
    }
    if (!isWordAt(field, i + term.length)) return 3;
    best = 2;
  }
  return best;
}

/** Does the text contain `term` as typed (a short term at a word start only)? */
export const hasTerm = (t: PostText, term: string, short = isShort(term)) => t.all.includes(term) && (!short || quality(t.all, term) >= 2);

/** Is `phrase` in `text` as whole words? */
export function hasPhrase(text: string, phrase: string): boolean {
  const first = phrase.codePointAt(0);
  const openStart = !isWordAt(phrase, 0) || UNSPACED.test(String.fromCodePoint(first ?? 0));
  const openEnd = !isWordAt(phrase, phrase.length - 1) || UNSPACED.test(phrase[phrase.length - 1]!);
  for (let i = text.indexOf(phrase); i >= 0; i = text.indexOf(phrase, i + 1)) {
    if ((openStart || i === 0 || !isWordAt(text, i - 1)) && (openEnd || !isWordAt(text, i + phrase.length))) return true;
  }
  return false;
}

/* --------------------------------------------------------------- Tokens */

const LEAD = /[\p{L}\p{N}#@$]/u;
const TRAIL = /[\p{L}\p{M}\p{N}+#]/u;

/** Punctuation around a word goes; an emoji on its own is a word. */
function trimToken(t: string): string {
  const chars = Array.from(t);
  let a = 0;
  let z = chars.length;
  while (a < z && !LEAD.test(chars[a]!)) a++;
  while (z > a && !TRAIL.test(chars[z - 1]!)) z--;
  if (a < z) return chars.slice(a, z).join('');
  return EMOJI.test(t) ? chars.filter((c) => /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}]/u.test(c)).join('') : '';
}

/** Between words: spaces and commas, but not the commas inside a number (10,000 or 1,00,000). "15,16" is two numbers. */
const BETWEEN = /\s+|(?<!\d),|,(?!(?:\d\d,)*\d{3}(?!\d))/;

export function tokenize(text: string): string[] {
  return foldText(text)
    .split(BETWEEN)
    .map(trimToken)
    .filter(Boolean);
}
