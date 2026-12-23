/**
 * Search query language + library filtering.
 *
 *   from:handle  -from:handle  cat:ai  tag:react  in:"Reading list"
 *   from:dan     (start of a handle, or of a word in the display name)
 *   from:@dev    (start of a handle only)   from:"Dan Ortiz" / from:"devdan_codes"  (exactly that name or handle)
 *   a OR b       (uppercase OR, or |, between any mix of operators, phrases and words: either side matches)
 *   has:media|image|video|gif|link|poll|note|summary|tags
 *   is:thread|reply|quote|long|article|starred|unread|read|archived|liked
 *   after:2025-01-01  before:30d  min_likes:500  min_views:10k  lang:en
 *   saved:7d  saved:2026-01-01   (saved to the library since then; after:/before: are about when it was posted)
 *   domain:github.com  "exact phrase"  -exclude
 */
import type { Bookmark, Category, Collection, Facet } from './types';

export type ScopeKind = 'all' | 'unread' | 'starred' | 'archived' | 'category' | 'collection' | 'tag' | 'author' | 'facet' | 'likes';

export interface Scope {
  kind: ScopeKind;
  value?: string;
}

export type SortKey = 'relevance' | 'saved' | 'saved-asc' | 'newest' | 'oldest' | 'likes' | 'likes-asc' | 'views' | 'views-asc' | 'author' | 'author-desc';

export const SORT_LABELS: Record<SortKey, string> = {
  relevance: 'Best match',
  saved: 'Recently saved',
  'saved-asc': 'Oldest saved',
  newest: 'Newest posts',
  oldest: 'Oldest posts',
  likes: 'Most liked',
  'likes-asc': 'Least liked',
  views: 'Most viewed',
  'views-asc': 'Least viewed',
  author: 'Author A to Z',
  'author-desc': 'Author Z to A',
};

/** Orders offered in the Sort menu. The rest are reached from the table's column headers (and shown in the menu while active). */
export const SORT_MENU: SortKey[] = ['relevance', 'saved', 'saved-asc', 'newest', 'oldest', 'likes', 'views'];

export function isSortKey(v: unknown): v is SortKey {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(SORT_LABELS, v);
}

/** How a `from:` value is compared with a post's author. */
export interface AuthorTerm {
  value: string;
  /** loose: start of the handle or of a word in the name. handle: start of the handle (`from:@x`). exact: the whole handle or name (`from:"x"`). */
  mode: 'loose' | 'handle' | 'exact';
}

export interface ParsedQuery {
  raw: string;
  text: string;
  phrases: string[];
  highlight: string[];
  from: string[];
  notFrom: string[];
  /** The same values as `from` / `notFrom`, with how each one matches. */
  fromTerms: AuthorTerm[];
  notFromTerms: AuthorTerm[];
  /**
   * OR groups that involve an operator or a phrase (`from:a OR from:b`, `tag:x OR "y z" OR word`):
   * a post must match at least one alternative of every group. Each alternative is a one-token query.
   * (`word OR word` stays in `text`; the search index handles it.)
   */
  any: ParsedQuery[][];
  cats: string[];
  notCats: string[];
  tags: string[];
  notTags: string[];
  collections: string[];
  has: string[];
  notHas: string[];
  is: string[];
  notIs: string[];
  lang: string[];
  domains: string[];
  exclude: string[];
  after?: number;
  before?: number;
  /** Saved to the library at or after this time (`saved:7d`, `saved:2026-01-01`). */
  saved?: number;
  minLikes?: number;
  minViews?: number;
}

const TOKEN_RE = /(-?)([a-z_]+):("([^"]*)"|\S+)|(-?)"([^"]*)"|(\S+)/gi;

/*
 * Unicode folding for matching (search haystacks, query terms, classifier).
 *
 * Makes visually identical / interchangeable spellings compare equal:
 *  - NFKC: precomposed vs combining forms, and "fancy" X text (𝐈𝐏𝐋, ｆｕｌｌｗｉｄｔｈ) → plain
 *  - curly quotes → straight (we’re = we're)
 *  - zero-width joiners/non-joiners, soft hyphens, BOM → removed (zero-width space → space)
 *  - Indic nukta (बाज़ार = बाजार), Devanagari chandrabindu → anusvara (हाँ = हां),
 *    Gurmukhi tippi → bindi and addak dropped, Malayalam atomic chillus → consonant + virama
 *  - danda / double danda (। ॥) → space, so they end words
 *  - Indic digits (२०२६, ২০২৬, ௨௦௨௬ …) → ASCII digits
 *  - Devanagari nasal + virama + consonant → anusvara (हिन्दी = हिंदी)
 * Idempotent, and nothing but lower-casing for ASCII text.
 */
const FOLD_MAP: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u00ad': '',
  '\u200b': ' ',
  '\u200c': '',
  '\u200d': '',
  '\u2060': '',
  '\ufeff': '',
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
const FOLD_RE = new RegExp(`[${Object.keys(FOLD_MAP).join('')}]`, 'g');
const NASAL_RE = /[\u0919\u091e\u0923\u0928\u092e]\u094d(?=[\u0915-\u0939])/g;
const NON_ASCII_RE = /[^\x00-\x7f]/;
const GURMUKHI_SHA_RE = /\u0a38\u0a3c/g;

/** Lower-case and Unicode-fold text so equivalent spellings match (see above). */
export function foldText(s: string): string {
  if (!NON_ASCII_RE.test(s)) return s.toLowerCase();
  // NFKC turns Gurmukhi sha into sa + nukta; keep it as sha before nuktas are dropped.
  const t = s.normalize('NFKC').toLowerCase().replace(GURMUKHI_SHA_RE, '\u0a36').replace(FOLD_RE, (ch) => FOLD_MAP[ch] ?? ch);
  return t.includes('\u094d') ? t.replace(NASAL_RE, '\u0902') : t;
}

function parseNumber(v: string): number | undefined {
  const m = v.toLowerCase().match(/^(\d+(?:\.\d+)?)([km])?$/);
  if (!m) return undefined;
  const n = parseFloat(m[1]!);
  return Math.round(m[2] === 'k' ? n * 1_000 : m[2] === 'm' ? n * 1_000_000 : n);
}

/** "2025-01-31" or relative "7d" / "2w" / "3m" / "1y" (= that long ago). */
export function parseDate(v: string): number | undefined {
  const rel = v.toLowerCase().match(/^(\d+)([dwmy])$/);
  if (rel) {
    const n = parseInt(rel[1]!, 10);
    const day = 86_400_000;
    const mult = rel[2] === 'd' ? day : rel[2] === 'w' ? 7 * day : rel[2] === 'm' ? 30 * day : 365 * day;
    return Date.now() - n * mult;
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : undefined;
}

/** Words that join terms rather than being searched for ("llm and rag", "क्रिकेट या फ़ुटबॉल"). */
export const JOINERS = new Set(['and', 'or', '&', '|', 'और', 'या']);

/** Uppercase OR (or |) between two terms means "either". */
const isOr = (w: string) => w === 'OR' || w === '|';

const OPERATOR_KEYS = new Set([
  'from', 'by', 'author', 'cat', 'category', 'tag', 'in', 'collection', 'has', 'is', 'lang', 'domain', 'url', 'site', 'after', 'since', 'before', 'until',
  'saved', 'saved_after', 'min_likes', 'minlikes', 'likes', 'min_views', 'minviews', 'views',
]);

/** word: free text. op: an operator, a phrase or an exclusion. or: the joiner. none: nothing to search for (`from:""`). */
type TokenKind = 'word' | 'op' | 'or' | 'none';

function tokenKind(m: RegExpExecArray): TokenKind {
  if (m[2]) {
    if (!(m[4] ?? m[3] ?? '').trim()) return 'none';
    return OPERATOR_KEYS.has(m[2].toLowerCase()) ? 'op' : 'word';
  }
  if (m[6] !== undefined) return m[6].trim() ? 'op' : 'none';
  const w = m[7] ?? '';
  if (isOr(w)) return 'or';
  return w.startsWith('-') && w.length > 1 ? 'op' : 'word';
}

function emptyQuery(raw: string): ParsedQuery {
  return {
    raw,
    text: '',
    phrases: [],
    highlight: [],
    from: [],
    notFrom: [],
    fromTerms: [],
    notFromTerms: [],
    any: [],
    cats: [],
    notCats: [],
    tags: [],
    notTags: [],
    collections: [],
    has: [],
    notHas: [],
    is: [],
    notIs: [],
    lang: [],
    domains: [],
    exclude: [],
  };
}

/** Add one token to `q`; free-text words go to `words`. */
function applyToken(q: ParsedQuery, words: string[], m: RegExpExecArray): void {
  if (m[2]) {
    const neg = m[1] === '-';
    const key = m[2].toLowerCase();
    const value = (m[4] ?? m[3] ?? '').trim();
    const v = value.toLowerCase();
    if (!v) return;
    switch (key) {
      case 'from':
      case 'by':
      case 'author': {
        const handle = v.replace(/^@/, '');
        if (!handle) return;
        const mode: AuthorTerm['mode'] = m[4] !== undefined ? 'exact' : v.startsWith('@') ? 'handle' : 'loose';
        (neg ? q.notFrom : q.from).push(handle);
        (neg ? q.notFromTerms : q.fromTerms).push({ value: handle, mode });
        break;
      }
      case 'cat':
      case 'category':
        (neg ? q.notCats : q.cats).push(v);
        break;
      case 'tag':
        (neg ? q.notTags : q.tags).push(v.replace(/^#/, ''));
        break;
      case 'in':
      case 'collection':
        q.collections.push(v);
        break;
      case 'has':
        (neg ? q.notHas : q.has).push(v);
        break;
      case 'is':
        (neg ? q.notIs : q.is).push(v);
        break;
      case 'lang':
        q.lang.push(v);
        break;
      case 'domain':
      case 'url':
      case 'site':
        q.domains.push(v.replace(/^https?:\/\//, '').replace(/^www\./, ''));
        break;
      case 'after':
      case 'since':
        q.after = parseDate(value);
        break;
      case 'before':
      case 'until':
        q.before = parseDate(value);
        break;
      case 'saved':
      case 'saved_after':
        q.saved = parseDate(value);
        break;
      case 'min_likes':
      case 'minlikes':
      case 'likes':
        q.minLikes = parseNumber(v.replace(/^>/, ''));
        break;
      case 'min_views':
      case 'minviews':
      case 'views':
        q.minViews = parseNumber(v.replace(/^>/, ''));
        break;
      default:
        // Unknown operator: treat as plain text ("http:" etc.)
        words.push(m[0]);
    }
  } else if (m[6] !== undefined) {
    const phrase = m[6].trim();
    if (phrase) {
      if (m[5] === '-') q.exclude.push(phrase.toLowerCase());
      else {
        q.phrases.push(phrase.toLowerCase());
        q.highlight.push(phrase);
      }
    }
  } else if (m[7]) {
    const w = m[7];
    if (w.startsWith('-') && w.length > 1) q.exclude.push(w.slice(1).toLowerCase());
    else {
      words.push(w);
      q.highlight.push(w);
    }
  }
}

export function parseQuery(raw: string): ParsedQuery {
  const q = emptyQuery(raw);
  const tokens: Array<{ m: RegExpExecArray; kind: TokenKind }> = [];
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(raw))) {
    const kind = tokenKind(m);
    if (kind !== 'none') tokens.push({ m, kind });
  }
  const anyOp = tokens.some((t) => t.kind === 'op');
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i]!;
    if (first.kind === 'or') {
      // An OR that joins nothing ("from:dan OR" while typing) is dropped; in a text-only search it stays a word.
      if (!anyOp) words.push(first.m[0]);
      continue;
    }
    // Everything joined to this token by OR: a OR b OR c.
    const group = [first];
    const joiners: string[] = [];
    while (tokens[i + 1]?.kind === 'or' && tokens[i + 2] && tokens[i + 2]!.kind !== 'or') {
      joiners.push(tokens[i + 1]!.m[0]);
      group.push(tokens[i + 2]!);
      i += 2;
    }
    if (group.length === 1) applyToken(q, words, first.m);
    else if (group.every((t) => t.kind === 'word')) {
      // Words only: the search index reads the OR in the text.
      group.forEach((t, k) => {
        if (k) words.push(joiners[k - 1]!);
        applyToken(q, words, t.m);
      });
    } else {
      q.any.push(
        group.map((t) => {
          const alt = emptyQuery(t.m[0]);
          const altWords: string[] = [];
          applyToken(alt, altWords, t.m);
          alt.text = altWords.join(' ');
          q.highlight.push(...alt.highlight);
          return alt;
        }),
      );
    }
  }
  q.text = words.join(' ');
  // "llm and rag", "a OR b": the joiner is never something to highlight.
  const terms = q.highlight.filter((w) => !JOINERS.has(w.toLowerCase()));
  if (terms.length) q.highlight = terms;
  return q;
}

export function hasOperators(q: ParsedQuery): boolean {
  return (
    q.any.length + q.from.length + q.notFrom.length + q.cats.length + q.notCats.length + q.tags.length + q.notTags.length + q.collections.length + q.has.length + q.notHas.length + q.is.length + q.notIs.length + q.lang.length + q.domains.length + q.exclude.length + q.phrases.length > 0 ||
    q.after !== undefined ||
    q.before !== undefined ||
    q.saved !== undefined ||
    q.minLikes !== undefined ||
    q.minViews !== undefined
  );
}

export function isEmptyQuery(q: ParsedQuery): boolean {
  return !q.text.trim() && !hasOperators(q);
}

export interface FilterContext {
  categories: Category[];
  collections: Collection[];
  /**
   * Full-text matcher for a word inside an OR group (`from:dan OR agents`): the ids of posts that contain it.
   * The library passes the search index; without one, a plain substring check is used.
   */
  matchText?: (text: string) => { has(id: string): boolean };
}

const NAME_SPLIT = /[^\p{L}\p{M}\p{N}]+/u;

/** Does this author match a `from:` value? (See `AuthorTerm`.) */
export function authorMatches(author: { handle: string; name: string }, term: AuthorTerm): boolean {
  const handle = author.handle.toLowerCase();
  const v = term.value;
  if (term.mode === 'handle') return handle.startsWith(v);
  const name = foldText(author.name).replace(/\s+/g, ' ').trim();
  const fv = foldText(v).replace(/\s+/g, ' ').trim();
  if (term.mode === 'exact') return handle === v || (!!fv && name === fv);
  if (handle.startsWith(v)) return true;
  if (!fv) return false;
  return name.startsWith(fv) || name.split(NAME_SPLIT).some((w) => w.startsWith(fv));
}

/** The search for one account's posts, as a click on an @handle writes it: the quoted form matches exactly. */
export const fromAuthor = (handle: string) => `from:"${handle.replace(/^@/, '').replace(/"/g, '')}"`;

/** `-from:` hides one account: the handle exactly (or, quoted, that exact name). */
function authorExcluded(author: { handle: string; name: string }, term: AuthorTerm): boolean {
  if (author.handle.toLowerCase() === term.value) return true;
  return term.mode === 'exact' && authorMatches(author, term);
}

function resolveByName(v: string, list: Array<{ id: string; name: string }>): string | undefined {
  const f = foldText(v);
  return list.find((c) => c.id === v || foldText(c.name).startsWith(f))?.id;
}

function resolveCategory(v: string, cats: Category[]): string | undefined {
  return resolveByName(v, cats);
}

function resolveCollection(v: string, cols: Collection[]): string | undefined {
  return resolveByName(v, cols);
}

const FACET_ALIASES: Record<string, Facet> = {
  media: 'media',
  image: 'image',
  images: 'image',
  photo: 'image',
  photos: 'image',
  video: 'video',
  videos: 'video',
  gif: 'gif',
  link: 'link',
  links: 'link',
  poll: 'poll',
  thread: 'thread',
  threads: 'thread',
  reply: 'reply',
  replies: 'reply',
  quote: 'quote',
  quotes: 'quote',
  long: 'long',
  article: 'article',
  articles: 'article',
};

function hasCheck(b: Bookmark, v: string): boolean {
  const facet = FACET_ALIASES[v];
  if (facet) return b.facets.includes(facet);
  switch (v) {
    case 'note':
    case 'notes':
      return !!b.note.trim();
    case 'summary':
    case 'gist':
      return !!b.summary;
    case 'tags':
    case 'tag':
      return b.tags.length > 0;
    case 'collection':
      return b.collections.length > 0;
    default:
      return true;
  }
}

function isCheck(b: Bookmark, v: string): boolean {
  switch (v) {
    case 'starred':
    case 'star':
    case 'favorite':
      return b.starred === 1;
    case 'unread':
      return b.read === 0;
    case 'read':
      return b.read === 1;
    case 'archived':
      return b.archived === 1;
    case 'liked':
    case 'like':
      return b.sources.includes('like');
    case 'bookmarked':
    case 'bookmark':
      return b.sources.includes('bookmark');
    case 'ai':
      return b.categorySource === 'ai';
    case 'partial':
      return !!b.partial;
    case 'uncategorized':
      return b.category === 'other';
    default:
      return hasCheck(b, v);
  }
}

export function matchesScope(b: Bookmark, scope: Scope): boolean {
  switch (scope.kind) {
    case 'all':
      return b.archived === 0;
    case 'unread':
      return b.archived === 0 && b.read === 0;
    case 'starred':
      return b.starred === 1;
    case 'archived':
      return b.archived === 1;
    case 'category':
      return b.archived === 0 && b.category === scope.value;
    case 'collection':
      return b.collections.includes(scope.value ?? '');
    case 'tag':
      return b.archived === 0 && b.tags.includes(scope.value ?? '');
    case 'author':
      return b.author.handle.toLowerCase() === (scope.value ?? '').toLowerCase();
    case 'facet':
      return b.archived === 0 && b.facets.includes(scope.value as Facet);
    case 'likes':
      return b.archived === 0 && b.sources.includes('like');
  }
}

function searchableText(b: Bookmark): string {
  const text = [b.text, b.quoted?.text, b.card?.title, b.card?.description, b.article?.title, b.note, b.summary, b.author.name, b.author.handle, b.links.map((l) => l.url).join(' ')]
    .filter(Boolean)
    .join('\n');
  return foldText(text);
}

type Predicate = (b: Bookmark) => boolean;

/** One alternative of an OR group: its operator (if any) and its free text (if any) must both hold. */
function compileAlternative(alt: ParsedQuery, ctx: FilterContext): Predicate {
  const ops = hasOperators(alt) ? compileOperators(alt, ctx) : null;
  const text = alt.text.trim();
  if (!text) return ops ?? (() => true);
  let hits: { has(id: string): boolean } | undefined;
  const words = foldText(text).split(/\s+/).filter(Boolean);
  const inText: Predicate = ctx.matchText
    ? (b) => (hits ??= ctx.matchText!(text)).has(b.id)
    : (b) => {
        const hay = searchableText(b);
        return words.every((w) => hay.includes(w));
      };
  return ops ? (b) => ops(b) && inText(b) : inText;
}

/** Every operator of `q` as one test (free text aside, which the search index handles). */
function compileOperators(q: ParsedQuery, ctx: FilterContext): Predicate {
  const cats = q.cats.map((c) => resolveCategory(c, ctx.categories)).filter((c): c is string => !!c);
  const notCats = q.notCats.map((c) => resolveCategory(c, ctx.categories)).filter((c): c is string => !!c);
  const cols = q.collections.map((c) => resolveCollection(c, ctx.collections)).filter((c): c is string => !!c);
  const unknownCollection = q.collections.length > 0 && cols.length === 0;
  const unknownCategory = q.cats.length > 0 && cats.length === 0;
  if (unknownCollection || unknownCategory) return () => false;

  const tags = q.tags.map(foldText);
  const notTags = q.notTags.map(foldText);
  const phrases = q.phrases.map(foldText);
  const exclude = q.exclude.map(foldText);
  const groups = q.any.map((group) => group.map((alt) => compileAlternative(alt, ctx)));

  return (b) => {
    if (groups.length && !groups.every((alts) => alts.some((test) => test(b)))) return false;
    if (q.fromTerms.length && !q.fromTerms.some((f) => authorMatches(b.author, f))) return false;
    if (q.notFromTerms.length && q.notFromTerms.some((f) => authorExcluded(b.author, f))) return false;
    if (cats.length && !cats.includes(b.category)) return false;
    if (notCats.length && notCats.includes(b.category)) return false;
    if (tags.length && !tags.every((t) => b.tags.some((bt) => foldText(bt).startsWith(t)))) return false;
    if (notTags.length && notTags.some((t) => b.tags.some((bt) => foldText(bt) === t))) return false;
    if (cols.length && !cols.every((c) => b.collections.includes(c))) return false;
    if (q.has.length && !q.has.every((h) => hasCheck(b, h))) return false;
    if (q.notHas.length && q.notHas.some((h) => hasCheck(b, h))) return false;
    if (q.is.length && !q.is.every((v) => isCheck(b, v))) return false;
    if (q.notIs.length && q.notIs.some((v) => isCheck(b, v))) return false;
    if (q.lang.length && !q.lang.includes(b.lang)) return false;
    if (q.domains.length) {
      const domains = [...b.links.map((l) => l.domain), b.card?.domain ?? ''];
      if (!q.domains.every((d) => domains.some((x) => x === d || x.endsWith('.' + d) || x.includes(d)))) return false;
    }
    if (q.after !== undefined && b.createdAt < q.after) return false;
    if (q.before !== undefined && b.createdAt > q.before) return false;
    if (q.saved !== undefined && b.savedAt < q.saved) return false;
    if (q.minLikes !== undefined && b.metrics.likes < q.minLikes) return false;
    if (q.minViews !== undefined && b.metrics.views < q.minViews) return false;
    if (phrases.length || exclude.length) {
      const text = searchableText(b);
      if (phrases.some((p) => !text.includes(p))) return false;
      if (exclude.some((x) => text.includes(x))) return false;
    }
    return true;
  };
}

/** Apply every operator except free text (which is handled by the search index). */
export function applyOperators(list: Bookmark[], q: ParsedQuery, ctx: FilterContext): Bookmark[] {
  if (!hasOperators(q)) return list;
  return list.filter(compileOperators(q, ctx));
}

export function sortBookmarks(list: Bookmark[], sort: SortKey, scores?: Map<string, number>): Bookmark[] {
  const arr = [...list];
  switch (sort) {
    case 'relevance':
      if (scores) return arr.sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || b.savedAt - a.savedAt);
      return arr.sort((a, b) => b.savedAt - a.savedAt);
    case 'saved':
      return arr.sort((a, b) => b.savedAt - a.savedAt);
    case 'saved-asc':
      return arr.sort((a, b) => a.savedAt - b.savedAt);
    case 'newest':
      return arr.sort((a, b) => b.createdAt - a.createdAt);
    case 'oldest':
      return arr.sort((a, b) => a.createdAt - b.createdAt);
    case 'likes':
      return arr.sort((a, b) => b.metrics.likes - a.metrics.likes);
    case 'likes-asc':
      return arr.sort((a, b) => a.metrics.likes - b.metrics.likes);
    case 'views':
      return arr.sort((a, b) => b.metrics.views - a.metrics.views);
    case 'views-asc':
      return arr.sort((a, b) => a.metrics.views - b.metrics.views);
    case 'author':
    case 'author-desc': {
      // By handle, as the table shows it; an author's posts stay newest-saved first.
      const dir = sort === 'author' ? 1 : -1;
      const key = new Map(arr.map((b) => [b.id, b.author.handle.toLowerCase()]));
      return arr.sort((a, b) => {
        const x = key.get(a.id)!;
        const y = key.get(b.id)!;
        return x === y ? b.savedAt - a.savedAt : x < y ? -dir : dir;
      });
    }
  }
}

export const OPERATOR_HELP: Array<{ op: string; example: string; description: string }> = [
  { op: 'from:', example: 'from:paulg', description: 'Posts by an author (start of a handle or name)' },
  { op: 'cat:', example: 'cat:design', description: 'In a category' },
  { op: 'tag:', example: 'tag:react', description: 'With a tag' },
  { op: 'in:', example: 'in:"read later"', description: 'In a collection' },
  { op: 'has:', example: 'has:video', description: 'media, image, video, link, poll, note, summary' },
  { op: 'is:', example: 'is:thread', description: 'thread, reply, quote, long, starred, unread, liked' },
  { op: 'after:', example: 'after:30d', description: 'Posted after a date (or 7d, 3m, 1y ago)' },
  { op: 'before:', example: 'before:2025-01-01', description: 'Posted before a date' },
  { op: 'saved:', example: 'saved:7d', description: 'Saved in the last 7d, 3m, 1y (or since a date)' },
  { op: 'min_likes:', example: 'min_likes:1k', description: 'At least N likes' },
  { op: 'domain:', example: 'domain:github.com', description: 'Links to a site' },
  { op: 'lang:', example: 'lang:en', description: 'Post language' },
  { op: '-word', example: '-crypto', description: 'Exclude a word' },
  { op: '"\u2026"', example: '"system design"', description: 'Exact phrase' },
];
