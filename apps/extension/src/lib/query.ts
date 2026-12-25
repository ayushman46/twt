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
 *
 * A minus in front of any operator means "not" (-lang:hi, -in:Work, -after:2025-01-01). -word hides the
 * posts that searching for the word as typed would find. Dates are days in the user's own time zone.
 * A value that cannot be read ("after:yesterday", "has:vidoe") filters nothing and is listed in `warnings`.
 */
import { foldText, foldLine, hasPhrase, hasTerm, postText, tokenize } from './search-text';
import type { Bookmark, Category, Collection, Facet } from './types';

export { foldText } from './search-text';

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

/** Part of a query that could not be used as written. */
export interface QueryWarning {
  /**
   * unknown-operator: `form:dan`; searched for as plain words.
   * missing-value: `from: dan`; the operator has nothing after its colon.
   * unknown-value: `has:vidoe`; ignored.
   * bad-date / bad-number: `after:yesterday`, `min_likes:lots`; ignored.
   * unknown-name: no category or collection is called that (only from `queryWarnings`).
   */
  reason: 'unknown-operator' | 'missing-value' | 'unknown-value' | 'bad-date' | 'bad-number' | 'unknown-name';
  /** The token as typed (`-has:vidoe`) and where it starts in the query. */
  token: string;
  index: number;
  /** Lower-case operator name (`has`) and its value as typed (`vidoe`). */
  key: string;
  value: string;
  /** The token as it was probably meant (`-has:video`), when one is close. */
  suggestion?: string;
  /** The query ends with this token, so it may still be being typed: hold the message back until typing stops. */
  atEnd: boolean;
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
  notCollections: string[];
  has: string[];
  notHas: string[];
  is: string[];
  notIs: string[];
  lang: string[];
  notLang: string[];
  domains: string[];
  notDomains: string[];
  /** Words and phrases to hide (lower case). Those also in `excludeExact` were quoted: whole words only. */
  exclude: string[];
  excludeExact: string[];
  after?: number;
  before?: number;
  /** Saved to the library at or after this time (`saved:7d`, `saved:2026-01-01`). */
  saved?: number;
  minLikes?: number;
  minViews?: number;
  /** The same tests turned round: `-after:x` keeps only what `after:x` would hide. */
  notAfter?: number;
  notBefore?: number;
  notSaved?: number;
  notMinLikes?: number;
  notMinViews?: number;
  /** Tokens that were not understood. `queryWarnings` adds the names nothing in this library has. */
  warnings: QueryWarning[];
}

const TOKEN_RE = /(-?)([a-z_]+):("([^"]*)"|\S+)|(-?)"([^"]*)"|(\S+)/gi;

/** "500", "1.5k", "2m", "1,000", "1,00,000". */
function parseNumber(v: string): number | undefined {
  const plain = /^\d+(,\d{2,3})+$/.test(v) ? v.replace(/,/g, '') : v;
  const m = plain.toLowerCase().match(/^(\d+(?:\.\d+)?)([km])?$/);
  if (!m) return undefined;
  const n = parseFloat(m[1]!);
  return Math.round(m[2] === 'k' ? n * 1_000 : m[2] === 'm' ? n * 1_000_000 : n);
}

/**
 * "2025-01-31" (also "2025-01" and "2025") as the start of that day in the user's time zone, the one posts are
 * dated in, or relative "7d" / "2w" / "3m" / "1y" (= that long ago). Undefined when it is not a real date.
 */
export function parseDate(v: string): number | undefined {
  const rel = v.toLowerCase().match(/^(\d+)([dwmy])$/);
  if (rel) {
    const n = parseInt(rel[1]!, 10);
    const day = 86_400_000;
    const mult = rel[2] === 'd' ? day : rel[2] === 'w' ? 7 * day : rel[2] === 'm' ? 30 * day : 365 * day;
    return Date.now() - n * mult;
  }
  const iso = v.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2] ?? 1), Number(iso[3] ?? 1)];
    const date = new Date(y, m - 1, d);
    // 31 February rolls over into March.
    return y >= 1000 && date.getMonth() === m - 1 && date.getDate() === d ? date.getTime() : undefined;
  }
  // Without a year the engine guesses one ("may 5" is 2001).
  const t = /\d{4}/.test(v) ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : undefined;
}

/** Words that join terms rather than being searched for ("llm and rag", "क्रिकेट या फ़ुटबॉल"). */
export const JOINERS = new Set(['and', 'or', '&', '|', 'और', 'या']);

/**
 * Words that only hold a phrase together, in English, Hinglish and Hindi ("jobs in bangalore", "UPSC ki taiyari").
 * Next to any other word they are not searched for or highlighted: a post without "ki" is as good a match.
 * Leave out words people look for in their own right, or that are also a name: it (IT jobs), us (US visa),
 * who (WHO), pe (PE ratio), main.
 */
export const FILLERS: ReadonlySet<string> = new Set(
  [
    'a an the in on at to of for from by with is are how what',
    'aur ya ka ke ki ko ne se me mein par wala wali wale vala vali vale hai hain kya kaise liye',
    'का के की को ने से में मे पर वाला वाली वाले है हैं क्या कैसे लिए लिये',
  ].flatMap((line) => line.split(' ').map(foldText)),
);

/** Is there nothing to look for in this word when the search has others? */
export const isFiller = (word: string) => tokenize(word).every((t) => JOINERS.has(t) || FILLERS.has(t));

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
    notCollections: [],
    has: [],
    notHas: [],
    is: [],
    notIs: [],
    lang: [],
    notLang: [],
    domains: [],
    notDomains: [],
    exclude: [],
    excludeExact: [],
    after: undefined,
    before: undefined,
    saved: undefined,
    minLikes: undefined,
    minViews: undefined,
    warnings: [],
  };
}

/** Is `b` one slip away from `a` (a letter wrong, missing, extra, or two swapped)? */
export function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

const closest = (v: string, known: Iterable<string>) => (v.length > 2 ? [...known].find((k) => oneEditApart(v, k)) : undefined);

/** Add one token to `q`; free-text words go to `words`. */
function applyToken(q: ParsedQuery, words: string[], m: RegExpExecArray): void {
  if (m[2]) {
    const neg = m[1] === '-';
    const key = m[2].toLowerCase();
    const value = (m[4] ?? m[3] ?? '').trim();
    const v = value.toLowerCase();
    if (!v) return;
    const warn = (reason: QueryWarning['reason'], suggestion?: string) => {
      const token = m[0];
      q.warnings.push({ reason, token, index: m.index, key, value, ...(suggestion ? { suggestion: `${m[1]}${suggestion}` } : null), atEnd: m.index + token.length === m.input.length });
    };
    const check = (list: string[], ok: (v: string) => boolean, known: Iterable<string>) => {
      if (ok(v)) return void list.push(v);
      const near = closest(v, known);
      warn('unknown-value', near && `${key}:${near}`);
    };
    // Of two dates or numbers for one operator the last counts, unless it cannot be read.
    const setNumber = (field: 'after' | 'before' | 'saved' | 'minLikes' | 'minViews', n: number | undefined) => {
      if (n === undefined) return warn(field === 'minLikes' || field === 'minViews' ? 'bad-number' : 'bad-date');
      q[neg ? NEGATED[field] : field] = n;
    };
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
        (neg ? q.notCollections : q.collections).push(v);
        break;
      case 'has':
        check(neg ? q.notHas : q.has, isHasValue, HAS_VALUES);
        break;
      case 'is':
        check(neg ? q.notIs : q.is, isIsValue, IS_VALUES);
        break;
      case 'lang':
        (neg ? q.notLang : q.lang).push(v);
        break;
      case 'domain':
      case 'url':
      case 'site':
        (neg ? q.notDomains : q.domains).push(v.replace(/^https?:\/\//, '').replace(/^www\./, ''));
        break;
      case 'after':
      case 'since':
        setNumber('after', parseDate(value));
        break;
      case 'before':
      case 'until':
        setNumber('before', parseDate(value));
        break;
      case 'saved':
      case 'saved_after':
        setNumber('saved', parseDate(value));
        break;
      case 'min_likes':
      case 'minlikes':
      case 'likes':
        setNumber('minLikes', parseNumber(v.replace(/^>/, '')));
        break;
      case 'min_views':
      case 'minviews':
      case 'views':
        setNumber('minViews', parseNumber(v.replace(/^>/, '')));
        break;
      default:
        // Unknown operator: treat as plain text ("http:" etc.)
        words.push(m[0]);
        if (!value.startsWith('//')) {
          const near = closest(key, OPERATOR_KEYS);
          warn('unknown-operator', near && `${near}:${m[3]}`);
        }
    }
  } else if (m[6] !== undefined) {
    const phrase = m[6].trim();
    if (phrase) {
      if (m[5] === '-') {
        q.exclude.push(phrase.toLowerCase());
        q.excludeExact.push(phrase.toLowerCase());
      } else {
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
      const key = /^-?([a-z_]+):$/i.exec(w)?.[1]?.toLowerCase();
      if (key && OPERATOR_KEYS.has(key)) q.warnings.push({ reason: 'missing-value', token: w, index: m.index, key, value: '', atEnd: m.index + w.length === m.input.length });
    }
  }
}

const NEGATED = { after: 'notAfter', before: 'notBefore', saved: 'notSaved', minLikes: 'notMinLikes', minViews: 'notMinViews' } as const;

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
      const alternatives = group.map((t) => {
        const alt = emptyQuery(t.m[0]);
        const altWords: string[] = [];
        applyToken(alt, altWords, t.m);
        alt.text = altWords.join(' ');
        q.highlight.push(...alt.highlight);
        q.warnings.push(...alt.warnings);
        return alt;
      });
      // A side that was not understood ("has:vidoe OR cat:ai") is left out, not taken to match everything.
      const usable = alternatives.filter((alt) => !isEmptyQuery(alt));
      if (usable.length) q.any.push(usable);
    }
  }
  q.text = words.join(' ');
  // `"deep work" in`: with a phrase to look for, a lone "in" is no word to look for as well.
  if (q.phrases.length && words.every(isFiller)) q.text = '';
  // "llm and rag", "jobs in pune": the words in between are never something to highlight, unless quoted.
  const typed = new Set(tokens.filter((t) => t.kind === 'word').map((t) => t.m[0]));
  const terms = q.highlight.filter((w) => !(typed.has(w) && isFiller(w)));
  if (terms.length) q.highlight = terms;
  return q;
}

/** How many filters the query carries, not counting its words, phrases and exclusions (for the Filters button). */
export function operatorCount(q: ParsedQuery): number {
  const lists = [q.any, q.from, q.notFrom, q.cats, q.notCats, q.tags, q.notTags, q.collections, q.notCollections, q.has, q.notHas, q.is, q.notIs, q.lang, q.notLang, q.domains, q.notDomains];
  const values = [q.after, q.before, q.saved, q.minLikes, q.minViews, q.notAfter, q.notBefore, q.notSaved, q.notMinLikes, q.notMinViews];
  return lists.reduce((n, l) => n + l.length, 0) + values.filter((v) => v !== undefined).length;
}

export function hasOperators(q: ParsedQuery): boolean {
  return operatorCount(q) + q.exclude.length + q.phrases.length > 0;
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
  matchText?: (text: string) => TextHits;
}

export interface TextHits {
  has(id: string): boolean;
  /** Set when the hits are for another spelling than the one typed (see `SearchHits`). */
  corrections?: readonly unknown[];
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

const nameKey = (s: string) => foldLine(s);

/** The category or collection a `cat:` / `in:` value names: its id, else its exact name, else the start of its name. */
export function resolveByName<T extends { id: string; name: string }>(value: string, list: T[]): T | undefined {
  const v = value.toLowerCase();
  const f = nameKey(value);
  if (!f) return undefined;
  return list.find((c) => c.id.toLowerCase() === v) ?? list.find((c) => nameKey(c.name) === f) ?? list.find((c) => nameKey(c.name).startsWith(f));
}

/** `-in:` hides a collection, so it takes the exact id or name only. */
function resolveExact(value: string, list: Collection[]): Collection | undefined {
  const hit = resolveByName(value, list);
  return hit && (hit.id.toLowerCase() === value.toLowerCase() || nameKey(hit.name) === nameKey(value)) ? hit : undefined;
}

/** Everything in the query that could not be used as written, in the order it was typed. */
export function queryWarnings(q: ParsedQuery, ctx: Pick<FilterContext, 'categories' | 'collections'>): QueryWarning[] {
  const out = [...q.warnings];
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(q.raw); m; m = TOKEN_RE.exec(q.raw)) {
    const key = m[2]?.toLowerCase();
    const value = (m[4] ?? m[3] ?? '').trim();
    if (!key || !value) continue;
    const isCat = key === 'cat' || key === 'category';
    if (!isCat && key !== 'in' && key !== 'collection') continue;
    const known = isCat ? resolveByName(value, ctx.categories) : m[1] ? resolveExact(value, ctx.collections) : resolveByName(value, ctx.collections);
    if (known) continue;
    const names = isCat ? ctx.categories : ctx.collections;
    const near = names.find((c) => oneEditApart(nameKey(value), nameKey(c.name))) ?? names.find((c) => oneEditApart(value.toLowerCase(), c.id.toLowerCase()));
    const named = near && (/\s/.test(near.name) ? `"${near.name}"` : near.name);
    out.push({ reason: 'unknown-name', token: m[0], index: m.index, key, value, ...(named ? { suggestion: `${m[1]}${key}:${named}` } : null), atEnd: m.index + m[0].length === q.raw.length });
  }
  return out.sort((a, b) => a.index - b.index);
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

const hasNote = (b: Bookmark) => !!b.note.trim();
const hasSummary = (b: Bookmark) => !!b.summary;
const hasTags = (b: Bookmark) => b.tags.length > 0;
const hasCollection = (b: Bookmark) => b.collections.length > 0;
const isStarred = (b: Bookmark) => b.starred === 1;
const isLiked = (b: Bookmark) => b.sources.includes('like');
const isBookmarked = (b: Bookmark) => b.sources.includes('bookmark');

/** What `has:` takes. */
const HAS_CHECKS = new Map<string, Predicate>([
  ...Object.entries(FACET_ALIASES).map(([name, facet]): [string, Predicate] => [name, (b) => b.facets.includes(facet)]),
  ['note', hasNote],
  ['notes', hasNote],
  ['summary', hasSummary],
  ['gist', hasSummary],
  ['tags', hasTags],
  ['tag', hasTags],
  ['collection', hasCollection],
  ['collections', hasCollection],
]);

/** What `is:` takes: its own values, and anything `has:` does. */
const IS_CHECKS = new Map<string, Predicate>([
  ...HAS_CHECKS,
  ['starred', isStarred],
  ['star', isStarred],
  ['favorite', isStarred],
  ['unread', (b) => b.read === 0],
  ['read', (b) => b.read === 1],
  ['archived', (b) => b.archived === 1],
  ['liked', isLiked],
  ['like', isLiked],
  ['bookmarked', isBookmarked],
  ['bookmark', isBookmarked],
  ['ai', (b) => b.categorySource === 'ai'],
  ['partial', (b) => !!b.partial],
  ['uncategorized', (b) => b.category === 'other'],
]);

// Read by the parser, which runs after this module has loaded.
const HAS_VALUES = [...HAS_CHECKS.keys()];
const IS_VALUES = [...IS_CHECKS.keys()];
const isHasValue = (v: string) => HAS_CHECKS.has(v);
const isIsValue = (v: string) => IS_CHECKS.has(v);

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

type Predicate = (b: Bookmark) => boolean;

/** Cards show a shortened link, so something that looks like an address is looked for in the full one too. */
const inUrls = (b: Bookmark, term: string) => /[./]/.test(term) && b.links.some((l) => foldText(l.url).includes(term));

/** `"system design"`: those words, whole and side by side, in one of the fields word search reads. */
function phraseTest(phrase: string): Predicate {
  const p = foldLine(phrase);
  return (b) => hasPhrase(postText(b).all, p) || inUrls(b, p);
}

/** `-word`: whatever searching for the word as typed finds. Its other spellings and its category's name do not count. */
function excludeTest(word: string): Predicate | null {
  const terms = tokenize(word);
  if (!terms.length) return null;
  return (b) => terms.some((t) => hasTerm(postText(b), t) || inUrls(b, t));
}

/** One alternative of an OR group: its operator (if any) and its free text (if any) must both hold. */
function compileAlternative(alt: ParsedQuery, ctx: FilterContext): Predicate {
  const ops = hasOperators(alt) ? compileOperators(alt, ctx) : null;
  const text = alt.text.trim();
  if (!text) return ops ?? (() => true);
  let hits: TextHits | undefined;
  const words = tokenize(text);
  const inText: Predicate = ctx.matchText
    ? (b) => {
        hits ??= ctx.matchText!(text);
        // A guess at a misspelt word is for a search that found nothing, not for one side of an OR.
        return hits.has(b.id) && !hits.corrections?.length;
      }
    : (b) => words.every((w) => hasTerm(postText(b), w));
  return ops ? (b) => ops(b) && inText(b) : inText;
}

/** Every operator of `q` as one test (free text aside, which the search index handles). */
function compileOperators(q: ParsedQuery, ctx: FilterContext): Predicate {
  const idOf = (c: { id: string } | undefined) => c?.id;
  const known = (id: string | undefined): id is string => id !== undefined;
  const cats = q.cats.map((c) => idOf(resolveByName(c, ctx.categories))).filter(known);
  const notCats = q.notCats.map((c) => idOf(resolveByName(c, ctx.categories))).filter(known);
  const cols = q.collections.map((c) => idOf(resolveByName(c, ctx.collections))).filter(known);
  const notCols = q.notCollections.map((c) => idOf(resolveExact(c, ctx.collections))).filter(known);
  // A post is in every collection named (so an unknown one leaves nothing), but in any of the categories.
  if (cols.length < q.collections.length || (q.cats.length && !cats.length)) return () => false;

  const tags = q.tags.map(foldText);
  const notTags = q.notTags.map(foldText);
  const exact = new Set(q.excludeExact);
  const phrases = q.phrases.map(phraseTest);
  const exclude = q.exclude.map((x) => (exact.has(x) ? phraseTest(x) : excludeTest(x))).filter((t): t is Predicate => !!t);
  // From the start of the domain or of one of its parts: "x.com" is not netflix.com.
  const sameDomain = (domain: string, d: string) => domain.startsWith(d) || domain.includes(`.${d}`);
  const onDomain = (b: Bookmark, d: string) => b.links.some((l) => sameDomain(l.domain, d)) || sameDomain(b.card?.domain ?? '', d);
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
    if (notCols.length && notCols.some((c) => b.collections.includes(c))) return false;
    if (q.has.length && !q.has.every((h) => HAS_CHECKS.get(h)?.(b) ?? true)) return false;
    if (q.notHas.length && q.notHas.some((h) => HAS_CHECKS.get(h)?.(b))) return false;
    if (q.is.length && !q.is.every((v) => IS_CHECKS.get(v)?.(b) ?? true)) return false;
    if (q.notIs.length && q.notIs.some((v) => IS_CHECKS.get(v)?.(b))) return false;
    if (q.lang.length && !q.lang.includes(b.lang)) return false;
    if (q.notLang.length && q.notLang.includes(b.lang)) return false;
    if (q.domains.length && !q.domains.every((d) => onDomain(b, d))) return false;
    if (q.notDomains.length && q.notDomains.some((d) => onDomain(b, d))) return false;
    if (q.after !== undefined && b.createdAt < q.after) return false;
    if (q.before !== undefined && b.createdAt > q.before) return false;
    if (q.saved !== undefined && b.savedAt < q.saved) return false;
    if (q.minLikes !== undefined && b.metrics.likes < q.minLikes) return false;
    if (q.minViews !== undefined && b.metrics.views < q.minViews) return false;
    if (q.notAfter !== undefined && b.createdAt >= q.notAfter) return false;
    if (q.notBefore !== undefined && b.createdAt <= q.notBefore) return false;
    if (q.notSaved !== undefined && b.savedAt >= q.notSaved) return false;
    if (q.notMinLikes !== undefined && b.metrics.likes >= q.notMinLikes) return false;
    if (q.notMinViews !== undefined && b.metrics.views >= q.notMinViews) return false;
    if (phrases.length && !phrases.every((test) => test(b))) return false;
    if (exclude.length && exclude.some((test) => test(b))) return false;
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
