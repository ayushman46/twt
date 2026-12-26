/**
 * What the library's search field offers while you type. Pure and cheap: it looks through names (people, tags,
 * collections, categories), never through posts, so it can run on every key.
 */
import { withFilter, type FilterKey } from './query';
import { foldLine } from './search-text';

export type SuggestionKind = 'recent' | 'person' | 'tag' | 'collection' | 'category' | 'value';

export interface Suggestion {
  kind: SuggestionKind;
  /** Unique in the list. */
  id: string;
  /** The name, or the whole search for a recent one. */
  label: string;
  /** Posts that have it. */
  count?: number;
  /** The whole search once this is taken. */
  query: string;
}

export interface SuggestSource {
  authors: ReadonlyArray<{ handle: string; name: string; count: number }>;
  /** Most used first. */
  tags: ReadonlyArray<readonly [name: string, count: number]>;
  /** `name` as it is shown. */
  collections: ReadonlyArray<{ id: string; name: string; count: number }>;
  categories: ReadonlyArray<{ id: string; name: string; count: number }>;
  /** Named values of `has:`, `is:` and `saved:`. */
  values: Partial<Record<FilterKey, ReadonlyArray<{ value: string; name: string; count?: number }>>>;
}

export const MAX_ROWS = 8;
const MIN_LETTERS = 2;
/** Of each kind for a plain word, so that no kind fills the list. */
const EACH = { person: 3, tag: 3, collection: 2, category: 2 } as const;

const KEYS: Record<string, FilterKey> = { from: 'from', by: 'from', author: 'from', cat: 'cat', category: 'cat', tag: 'tag', in: 'in', collection: 'in', has: 'has', is: 'is', saved: 'saved', saved_after: 'saved' };
/** The operator being typed at the end: `from:`, `-tag:rea`, `in:"read la`. */
const OPERATOR = /(^|\s)(-?)([a-z_]+):(?:"([^"]*)|([^\s"]*))$/i;
/** The same with one or two more words after it, for a name written without quotes: `tag:machine learning`. */
const OPERATOR_WORDS = /(?:^|\s)(-?)([a-z_]+):([^\s":]+(?:\s+[^\s":]+){1,2})$/i;
/** Up to three plain words at the end ("maya ch" is one name). */
const WORD = /[^\s":]+$/u;

/** 0: the whole name. 1: its beginning. 2: the beginning of a word in it. -1: no match. */
function rank(name: string, typed: string): number {
  if (!typed) return 1;
  const at = name.indexOf(typed);
  if (at <= 0) return at < 0 ? -1 : name.length === typed.length ? 0 : 1;
  for (let i = at; i > 0; i = name.indexOf(typed, i + 1)) if (!/[\p{L}\p{M}\p{N}]/u.test(name[i - 1]!)) return 2;
  return -1;
}

export interface Named {
  names: string[];
  count: number;
}

/** Names folded once per list: the library hands out the same arrays until something in it changes. */
const folded = new WeakMap<object, Named[]>();

function fold<T>(list: readonly T[], named: (x: T) => Named): Named[] {
  let known = folded.get(list);
  if (!known) {
    known = list.map((x) => {
      const { names, count } = named(x);
      return { names: names.map(foldLine), count };
    });
    folded.set(list, known);
  }
  return known;
}

/** Fold a library's names ahead of the first key, one list per idle moment. Returns a function that stops it. */
export function warmSuggestions(src: SuggestSource): () => void {
  const jobs = [() => fold(src.authors, person), () => fold(src.tags, tagged), () => fold(src.collections, thing), () => fold(src.categories, thing)];
  let id = 0;
  const next = () => {
    jobs.shift()?.();
    if (jobs.length) id = requestIdleCallback(next);
  };
  id = requestIdleCallback(next);
  return () => cancelIdleCallback(id);
}

/** The best few of a list, by how well they match and then by use. */
function best<T>(list: readonly T[], typed: string, named: (x: T) => Named, max: number): Array<{ x: T; r: number }> {
  const known = fold(list, named);
  const hits: Array<{ x: T; r: number; n: number }> = [];
  for (let i = 0; i < list.length; i++) {
    let r = -1;
    for (const name of known[i]!.names) {
      const at = rank(name, typed);
      if (at >= 0 && (r < 0 || at < r)) r = at;
    }
    if (r >= 0) hits.push({ x: list[i]!, r, n: known[i]!.count });
  }
  return hits.sort((a, b) => a.r - b.r || b.n - a.n).slice(0, max);
}

/** The names that match, best first; with nothing typed the most used. For a list with a field over it. */
export const findNamed = <T,>(list: readonly T[], typed: string, named: (x: T) => Named, max: number): T[] => best(list, foldLine(typed), named, max).map(({ x }) => x);

const person = (a: SuggestSource['authors'][number]): Named => ({ names: [a.handle, a.name], count: a.count });
const tagged = ([name, count]: SuggestSource['tags'][number]): Named => ({ names: [name], count });
const thing = (c: { name: string; count: number }): Named => ({ names: [c.name], count: c.count });

/** What `in:` is given for a collection: its name, or its id when the name would find another one or cannot be typed. */
export function collectionWord(c: { id: string; name: string }, all: ReadonlyArray<{ id: string; name: string }>): string {
  const name = foldLine(c.name);
  return /"/.test(c.name) || !name || all.filter((x) => foldLine(x.name) === name).length > 1 ? c.id : c.name.toLowerCase();
}

/** Rows for a kind of value, put after `head` (the search before what is being typed). */
function rows(kind: Exclude<SuggestionKind, 'recent'>, key: FilterKey, typed: string, head: string, neg: boolean, src: SuggestSource, max: number): Suggestion[] {
  const row = (id: string, label: string, count: number | undefined, value: string, exact: boolean): Suggestion => ({ kind, id: `${kind}:${id}`, label, count, query: `${withFilter(head, key, value, { neg, exact })} ` });
  switch (kind) {
    case 'person':
      // As in the search itself, "@ma" is the beginning of a handle and nothing else.
      const who = typed.replace(/^@/, '');
      // Found by the handle: it is said, or the row looks like a mistake.
      const label = (x: SuggestSource['authors'][number]) => (!x.name ? `@${x.handle}` : who && rank(foldLine(x.name), who) < 0 ? `${x.name} @${x.handle}` : x.name);
      return best(src.authors, who, person, typed.startsWith('@') ? Infinity : max).filter(({ x }) => !typed.startsWith('@') || foldLine(x.handle).startsWith(typed.slice(1))).slice(0, max).map(({ x }) => row(x.handle, label(x), x.count, x.handle, true));
    case 'tag':
      return best(src.tags, typed.replace(/^#/, ''), tagged, max).map(({ x }) => row(x[0], x[0], x[1], x[0], true));
    case 'collection':
      return best(src.collections, typed, thing, max).map(({ x }) => row(x.id, x.name, x.count, collectionWord(x, src.collections), false));
    case 'category':
      return best(src.categories, typed, thing, max).map(({ x }) => row(x.id, x.name, x.count, x.id, false));
    case 'value':
      return best(src.values[key] ?? [], typed, (v) => ({ names: [v.value, v.name], count: v.count ?? 0 }), max).map(({ x }) => row(`${key}:${x.value}`, x.name, x.count, x.value, false));
  }
}

const KIND_OF: Partial<Record<FilterKey, Exclude<SuggestionKind, 'recent'>>> = { from: 'person', tag: 'tag', in: 'collection', cat: 'category', has: 'value', is: 'value', saved: 'value' };

/** What to offer for this text with the caret at its end. Empty: nothing worth a list. */
export function suggest(query: string, src: SuggestSource, recent: readonly string[] = []): Suggestion[] {
  if (!query.trim()) return recent.map((q) => ({ kind: 'recent', id: `recent:${q}`, label: q, query: q }));

  const op = OPERATOR.exec(query);
  if (op) {
    const key = KEYS[op[3]!.toLowerCase()];
    const kind = key && KIND_OF[key];
    if (!kind) return [];
    const typed = foldLine(op[4] ?? op[5] ?? '');
    const found = rows(kind, key, typed, query.slice(0, op.index), op[2] === '-', src, MAX_ROWS);
    // Written out already: nothing left to offer.
    return found.length === 1 && found[0]!.query.trim() === query.trim() ? [] : found;
  }

  // Inside a quoted phrase the words are meant as they are.
  if ((query.split('"').length - 1) % 2) return [];
  const named = OPERATOR_WORDS.exec(query);
  const namedKey = named && KEYS[named[2]!.toLowerCase()];
  const namedKind = namedKey && KIND_OF[namedKey];
  if (named && namedKey && namedKind) {
    const found = rows(namedKind, namedKey, foldLine(named[3]!), query.slice(0, named.index), named[1] === '-', src, MAX_ROWS);
    if (found.length) return found;
  }
  // The last one, two or three words, the longest first: "maya ch" is Maya Chen before "ch" is anybody else.
  const starts: number[] = [];
  for (let end = query.length; starts.length < 3; ) {
    const m = WORD.exec(query.slice(0, end));
    if (!m || /^-/.test(m[0]) || (m[0] === 'OR' && starts.length)) break;
    // The value of an operator is no word of its own: the text is never cut inside `tag:machine`.
    if (m.index && !/\s/.test(query[m.index - 1]!)) break;
    starts.unshift(m.index);
    const before = query.slice(0, m.index).trimEnd();
    if (!before) break;
    end = before.length;
  }
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  for (const start of starts) {
    const typed = foldLine(query.slice(start));
    if ([...typed].length < MIN_LETTERS) continue;
    const head = query.slice(0, start);
    for (const [kind, key] of [['person', 'from'], ['tag', 'tag'], ['collection', 'in'], ['category', 'cat']] as const) {
      for (const s of rows(kind, key, typed, head, false, src, EACH[kind])) {
        const full = out.length >= MAX_ROWS || out.filter((o) => o.kind === kind).length >= EACH[kind];
        if (full || seen.has(s.id)) continue;
        seen.add(s.id);
        out.push(s);
      }
    }
  }
  return out;
}
