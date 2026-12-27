/**
 * Saved posts from another tool: a table (CSV, or any separator) with a column of links to posts on X, or just a list
 * of links. Reads what is there and nothing more; lib/import-posts puts it into the library.
 *
 * The file is made by a program we don't know, or by hand, and may be broken or hostile. A post is what its link says
 * it is; every other field is a claim of the file, checked before it is used.
 */
import { normalizeTag } from './actions';
import { unguarded } from './export';
import { isXTime } from './format';
import { snowflakeToMs } from './parse';

export const FIELDS = ['link', 'text', 'author', 'handle', 'posted', 'saved', 'collection', 'tags', 'note'] as const;
export type Field = (typeof FIELDS)[number];
/** Which column holds what: an index, or undefined for none. */
export type Columns = Partial<Record<Field, number>>;

export interface Table {
  /** Names of the columns; empty strings where the file has no heading for one. */
  header: string[];
  /** The first row is a post already: the names are only "Column 1" and so on. */
  unnamed: boolean;
  rows: string[][];
  /** The line of the file each row starts on. Empty for a plain list. */
  lines: number[];
  /** Lines of rows that are left out: with more cells than there are columns, nobody can tell what is what. */
  broken: number[];
}

/** For a column of dates like 3/4/2026: whether the day comes first, where the person said so. */
export type DayFirst = Partial<Record<'posted' | 'saved', boolean>>;

/** How the dates of a column are read. */
export interface DateColumn {
  dayFirst: boolean;
  /** Nothing in the file tells which number is the day. */
  assumed: boolean;
  /** A date of the column, one that can be read in two ways if there is any, and when that is. */
  sample: string;
  at?: number;
}

export interface FoundPost {
  id: string;
  /** Who posted it, as the link or the file says; '' when neither does. */
  handle: string;
  name: string;
  text: string;
  /** When it was posted. */
  posted?: number;
  /** When the person saved it, where the file has a date that can be true. */
  saved?: number;
  collections: string[];
  tags: string[];
  note: string;
}

export interface Reading {
  posts: FoundPost[];
  /** Lines of rows with something in them, but no link to a post. */
  skipped: number[];
  /** See `Table`. */
  broken: number[];
  dates: Partial<Record<'posted' | 'saved', DateColumn>>;
}

export type ImportProblem = 'zip' | 'backup' | 'empty' | 'noLinks' | 'tooLarge';
export class ImportError extends Error {
  constructor(readonly problem: ImportProblem) {
    super(problem);
  }
}

export const MAX_FILE = 100_000_000;
/** Each column is a choice in nine menus. Past these, only links are looked for. */
export const MAX_COLUMNS = 200;
const DAY = 86_400_000;

/* ------------------------------------------------------------------ */
/* Bytes and rows                                                      */
/* ------------------------------------------------------------------ */

/** The text of a file, in the encodings spreadsheets write: UTF-8, UTF-16 (Excel's "Unicode text"), or the old Windows one. */
export function decode(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  if (bytes.length > MAX_FILE) throw new ImportError('tooLarge');
  // An .xlsx file, or any other zip.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3) throw new ImportError('zip');
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  else {
    // Without a mark at the start: Latin letters and separators have a zero byte beside them.
    const zeros = [0, 0];
    const n = Math.min(bytes.length, 2000);
    for (let i = 0; i < n; i++) if (!bytes[i]) zeros[i % 2]!++;
    if (zeros[1]! > n / 5) encoding = 'utf-16le';
    else if (zeros[0]! > n / 5) encoding = 'utf-16be';
  }
  try {
    return new TextDecoder(encoding, { fatal: encoding === 'utf-8' }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** After this many quotes that never close, a quote is a character like any other: looking for the end of each would take minutes. */
const LOST_QUOTES = 20;

/** Rows of cells. A quote inside a quoted cell that is not doubled is kept as text; a cell whose quote never closes ends with its line. `starts` gets where each row begins. */
export function parseRows(text: string, separator: string, starts?: number[]): string[][] {
  const rows: string[][] = [];
  const sep = separator.charCodeAt(0);
  const end = text.length;
  let row: string[] = [];
  let lost = 0;
  let i = 0;
  let start = 0;
  const finish = () => {
    if (row.some((c) => c.trim())) {
      rows.push(row);
      starts?.push(start);
    }
    row = [];
    start = i;
  };
  while (i < end) {
    let cell: string | undefined;
    if (text.charCodeAt(i) === 34 && lost < LOST_QUOTES) {
      let out = '';
      let from = i + 1;
      for (;;) {
        const q = text.indexOf('"', from);
        if (q < 0) {
          lost++;
          break;
        }
        if (text.charCodeAt(q + 1) === 34) {
          out += text.slice(from, q + 1);
          from = q + 2;
          continue;
        }
        let next = q + 1;
        while (text.charCodeAt(next) === 32 && sep !== 32) next++;
        const c = text.charCodeAt(next);
        if (next >= end || c === sep || c === 10 || c === 13) {
          cell = out + text.slice(from, q);
          i = next;
          break;
        }
        out += text.slice(from, q + 1);
        from = q + 1;
      }
    }
    if (cell === undefined) {
      const from = i;
      while (i < end) {
        const c = text.charCodeAt(i);
        if (c === sep || c === 10 || c === 13) break;
        i++;
      }
      cell = text.slice(from, i);
    }
    row.push(cell);
    if (i >= end) break;
    const c = text.charCodeAt(i++);
    if (c === sep) {
      if (i >= end) row.push('');
      continue;
    }
    if (c === 13 && text.charCodeAt(i) === 10) i++;
    finish();
  }
  finish();
  return rows;
}

/* ------------------------------------------------------------------ */
/* Links                                                               */
/* ------------------------------------------------------------------ */

/** A post on x.com or twitter.com, with or without https://. Not one on a site whose name only ends like that. */
const STATUS = /(?:https?:\/\/|(?<![\w.\-/@]))(?:www\.|mobile\.|m\.)?(?:x|twitter)\.com\/(?:#!\/)?(?:i\/web|(\w{1,15}))\/status(?:es)?\/([1-9]\d{0,18})(?!\d)/gi;

interface PostLink {
  id: string;
  handle: string;
}

/** Posts that a text links to, in its order. Ids that X cannot have given out yet are none. */
export function postLinks(text: string): PostLink[] {
  const out: PostLink[] = [];
  for (const m of text.matchAll(STATUS)) {
    const at = snowflakeToMs(m[2]);
    if (at !== undefined && at > Date.now() + DAY) continue;
    const handle = m[1] ?? '';
    out.push({ id: m[2]!, handle: handle.toLowerCase() === 'i' ? '' : handle });
  }
  return out;
}
const firstLink = (cell: string | undefined): PostLink | undefined => (cell && /\.com\//i.test(cell) ? postLinks(cell)[0] : undefined);
/** A cell that is a link and nothing else. */
const isLink = (cell: string | undefined) => !!cell && !/\s/.test(cell.trim()) && !!firstLink(cell);

/* ------------------------------------------------------------------ */
/* Table                                                               */
/* ------------------------------------------------------------------ */

const SEPARATORS = [',', ';', '\t', '|'];

/** The most frequent number of cells in a row, and how many rows have it. */
function usualWidth(rows: string[][]): { width: number; share: number } {
  const seen = new Map<number, number>();
  for (const r of rows) seen.set(r.length, (seen.get(r.length) ?? 0) + 1);
  const [width = 0, n = 0] = [...seen].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [];
  return { width, share: rows.length ? n / rows.length : 0 };
}

/** The separator with which the file makes sense as a table, or undefined when with none it does. */
function separatorOf(text: string): string | undefined {
  // Excel's own hint, on the first line.
  const hint = /^sep=(.)\r?\n/i.exec(text)?.[1];
  if (hint) return hint;
  const sample = text.slice(0, 200_000);
  let best: { sep: string; score: number } | undefined;
  for (const sep of SEPARATORS) {
    if (!sample.includes(sep)) continue;
    let rows = parseRows(sample, sep).slice(0, 200);
    if (sample.length < text.length && rows.length < 200) rows = rows.slice(0, -1);
    const { width, share } = usualWidth(rows);
    if (width < 2) continue;
    const linked = rows.filter((r) => r.some(isLink)).length / rows.length;
    const score = share + 2 * linked;
    if ((share >= 0.6 || linked >= 0.5) && (!best || score > best.score)) best = { sep, score };
  }
  return best?.sep;
}

/** The lines these places are on, in their order. */
function lineNumbers(text: string, places: readonly number[]): number[] {
  const ends = /\r\n?|\n/g;
  let line = 1;
  let end = ends.exec(text);
  return places.map((at) => {
    for (; end && end.index < at; end = ends.exec(text)) line++;
    return line;
  });
}

/** Where the names of the columns are, among the rows above the first post: files may open with a title. -1 when there are none. */
function headerAt(rows: string[][], width: number): number {
  const first = rows.slice(0, 10).findIndex((r) => r.some((c) => firstLink(c)));
  const above = first < 0 ? rows.slice(0, 1) : rows.slice(0, first);
  const known = above.map((r) => r.filter((c) => KNOWN_NAMES.has(plainName(c))).length);
  const filled = above.map((r) => r.filter((c) => c.trim()).length);
  const most = Math.max(0, ...known);
  const best = known.indexOf(most);
  if (best === 0 && most) return 0;
  if (best > 0 && (most > 1 || filled[0] === 1)) return best;
  // One cell alone at the top of a wide table is its title.
  return filled.findIndex((n) => n > 1 || width < 2);
}

/** A plain list: every link in the text is a post. */
const listOf = (text: string): Table => ({ header: [''], unnamed: true, lines: [], broken: [], rows: postLinks(text).map(({ id, handle }) => [`https://x.com/${handle || 'i'}/status/${id}`]) });

export function readTable(source: string): Table {
  const text = source.replace(/^\ufeff/, '').replace(/\0/g, '');
  if (!text.trim()) throw new ImportError('empty');
  // Data or a page of another kind: its commas are no table, but its links are links.
  const sep = /^\s*[[{<]/.test(text) ? undefined : separatorOf(text);
  if (/^\s*\{/.test(text) && /"app"\s*:\s*"twtdash"/.test(text.slice(0, 2000))) throw new ImportError('backup');
  let table = listOf(text);
  if (sep) {
    const starts: number[] = [];
    const body = text.replace(/^sep=.\r?\n/i, '');
    const all = parseRows(body, sep, starts);
    if (all.some((r) => r.some((c) => firstLink(c)))) {
      const usual = usualWidth(all).width;
      const at = headerAt(all, usual);
      // Without names, what is above the first post is a title.
      const from = at < 0 ? all.findIndex((r) => r.some((c) => firstLink(c))) : at + 1;
      const names = at < 0 ? [] : all[at]!;
      const rows = all.slice(from);
      const own = names.length || usual;
      // A separator at the end of each row makes no column. At the end of some, it may be one too many inside a cell.
      const width = usual > own && rows.every((r) => r.length < own || r.length >= usual) ? usual : own;
      const fits = (r: string[]) => r.length <= width && !(width > own && r.slice(own).some((c) => c.trim()));
      const lines = lineNumbers(body, starts.slice(from)).map((n) => n + (body === text ? 0 : 1));
      table = {
        header: Array.from({ length: Math.min(width, MAX_COLUMNS) }, (_, i) => (names[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)),
        unnamed: at < 0,
        rows: rows.filter(fits),
        lines: lines.filter((_, i) => fits(rows[i]!)),
        broken: lines.filter((_, i) => !fits(rows[i]!)),
      };
    }
  }
  if (!table.rows.length && !table.broken.length) throw new ImportError('noLinks');
  return table;
}

/* ------------------------------------------------------------------ */
/* What the columns mean                                               */
/* ------------------------------------------------------------------ */

const plainName = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

/** Names columns usually go by, the surest first; the last ones are in Hindi, as in our own spreadsheet. */
const NAMES: Record<Field, string[]> = {
  link: ['tweeturl', 'tweetlink', 'posturl', 'postlink', 'statusurl', 'permalink', 'url', 'link', 'sourceurl', 'bookmarkurl', 'xurl', 'xlink', 'twitterurl', 'links', 'urls', 'uri', 'href', 'address', 'लिंक'],
  text: ['fulltext', 'tweettext', 'posttext', 'text', 'tweetcontent', 'postcontent', 'content', 'tweet', 'post', 'body', 'message', 'highlight', 'quote', 'excerpt', 'description', 'title', 'पोस्ट'],
  author: ['authorname', 'author', 'displayname', 'fullname', 'accountname', 'postedby', 'creator', 'name', 'user', 'by', 'लेखक'],
  handle: ['authorhandle', 'handle', 'screenname', 'userscreenname', 'authorscreenname', 'authorusername', 'username', 'twitterhandle', 'twitterusername', 'xhandle', 'authorid', 'हैंडल'],
  posted: ['postedon', 'postedat', 'posted', 'posteddate', 'tweetedat', 'tweetdate', 'postdate', 'publishedat', 'published', 'publisheddate', 'dateposted', 'createdat', 'created', 'createddate', 'date', 'datetime', 'timestamp', 'time', 'पोस्टकीतारीख़'],
  saved: ['savedon', 'savedat', 'saved', 'saveddate', 'datesaved', 'bookmarkedat', 'bookmarkedon', 'bookmarkdate', 'bookmarked', 'datebookmarked', 'dateadded', 'addedat', 'addedon', 'added', 'highlightedat', 'सेवकीतारीख़'],
  collection: ['collections', 'collection', 'folders', 'folder', 'foldername', 'collectionname', 'bookmarkfolder', 'bookmarkfolders', 'list', 'lists', 'listname', 'board', 'boards', 'project', 'group', 'category', 'categories', 'कलेक्शन'],
  tags: ['tags', 'tag', 'mytags', 'documenttags', 'labels', 'label', 'topics', 'topic', 'keywords', 'टैग'],
  note: ['notes', 'note', 'mynote', 'mynotes', 'usernote', 'personalnote', 'annotation', 'annotations', 'memo', 'remark', 'remarks', 'comment', 'comments', 'नोट'],
};
const KNOWN_NAMES = new Set(Object.values(NAMES).flat());
/** Names that say "a date" without saying of what. */
const VAGUE_DATE = new Set(['date', 'datetime', 'timestamp', 'time', 'created', 'createdat', 'createddate']);

/** What the columns seem to be, for the person to check. `link` is always there. */
export function guessColumns(table: Table): Columns {
  const sample = table.rows.slice(0, 300);
  const width = table.header.length;
  const cells = (i: number) => sample.map((r) => r[i]?.trim() ?? '').filter(Boolean);
  const names = table.header.map(plainName);
  const out: Columns = {};
  const used = new Set<number>();
  const take = (field: Field, i: number) => {
    out[field] = i;
    used.add(i);
  };

  let best = -1;
  let link = 0;
  for (let i = 0; i < width; i++) {
    const list = cells(i);
    const n = list.reduce((sum, c) => sum + (isLink(c) ? 3 : firstLink(c) ? 1 : 0), 0) * 2 + (NAMES.link.includes(names[i]!) ? 1 : 0);
    if (n > best) [best, link] = [n, i];
  }
  take('link', link);

  /** Counts, not words: "comments" and "quote" are often numbers of them. */
  const numbers = (i: number) => {
    const list = cells(i);
    return list.length > 0 && list.every((c) => /^[\d.,\s]+[kKmM]?$/.test(c));
  };
  for (const field of FIELDS) {
    if (field === 'link') continue;
    const words = field !== 'posted' && field !== 'saved';
    // An empty column only when no other goes by one of the names.
    let empty: number | undefined;
    for (const name of NAMES[field]) {
      const fit = names.flatMap((x, at) => (x === name && !used.has(at) && !(words && numbers(at)) ? [at] : []));
      const i = fit.find((at) => table.rows.some((r) => r[at]?.trim()));
      empty ??= fit[0];
      if (i === undefined) continue;
      empty = i;
      break;
    }
    if (empty !== undefined) take(field, empty);
  }

  // "author" may hold "@name", and "username" the name people see: what is in it decides.
  const handles = (i: number | undefined) => i !== undefined && cells(i).length > 0 && cells(i).every((c) => /^@\w{1,15}$/.test(c));
  if (out.handle === undefined && handles(out.author)) {
    out.handle = out.author;
    delete out.author;
  }
  if (table.unnamed) {
    // No names to go by: "@…" is a handle, and the column with the most words is the post.
    const free = table.header.map((_, i) => i).filter((i) => !used.has(i));
    const handle = free.find((i) => handles(i));
    if (handle !== undefined) take('handle', handle);
    const [longest] = free
      .filter((i) => !used.has(i))
      .map((i) => ({ i, n: cells(i).reduce((sum, c) => sum + c.length, 0) / Math.max(1, sample.length) }))
      .filter((c) => c.n > 25)
      .sort((a, b) => b.n - a.n);
    if (longest) take('text', longest.i);
  }
  // "Date" is when it was posted or when it was saved. A post's id holds the first, so a date well after that is the second.
  if (out.posted !== undefined && out.saved === undefined && VAGUE_DATE.has(names[out.posted]!)) {
    const read = dateReader(sample.map((r) => r[out.posted!] ?? ''));
    let later = 0;
    let known = 0;
    for (const r of sample) {
      const at = snowflakeToMs(firstLink(r[link])?.id);
      const said = read(r[out.posted] ?? '');
      if (at === undefined || said === undefined) continue;
      known++;
      if (said > at + 1.5 * DAY) later++;
    }
    if (known && later / known > 0.5) {
      out.saved = out.posted;
      delete out.posted;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

const NUMERIC = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])\.?m?\.?)?/i;
const NUMERIC_24 = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/;

/** A date that can be true: X exists, and it is not in the future. */
const real = (ms: number) => (isXTime(ms) && ms <= Date.now() + DAY ? ms : undefined);

/** Local time, unless the day does not exist (31.02.). */
function local(y: number, m: number, d: number, h = 0, min = 0, s = 0): number | undefined {
  const at = new Date(y, m - 1, d, h, min, s);
  return at.getMonth() === m - 1 && at.getDate() === d ? real(at.getTime()) : undefined;
}

/**
 * 3/4/2026 is in March or in April: a column that has a 25 in one place tells which place is the day. So do `times`, where
 * it is known when each really was. With dots (3.4.2026) the day is always first.
 */
function dayOrder(values: readonly string[], times?: ReadonlyArray<number | undefined>): Omit<DateColumn, 'at'> {
  let first = 0;
  let second = 0;
  let dots = 0;
  let sample = '';
  let open: string | undefined;
  values.forEach((v, i) => {
    const s = v.trim();
    if (!sample && s) sample = s;
    const m = NUMERIC_24.exec(s);
    if (!m) return;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (/^\d+\./.test(s)) dots++;
    else if (a > 12) first++;
    else if (b > 12) second++;
    else if (a !== b) {
      const at = times?.[i];
      const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const near = (day: number, month: number) => at !== undefined && Math.abs(new Date(year, month - 1, day, 12).getTime() - at) < 2 * DAY;
      if (near(a, b) !== near(b, a)) near(a, b) ? first++ : second++;
      else open ??= s;
    }
  });
  const settled = !first !== !second;
  return {
    dayFirst: settled ? !!first : (!!dots && !open && !first) || !/-(US|PH|CA)\b/i.test(globalThis.navigator?.language ?? ''),
    assumed: !settled && open !== undefined,
    sample: open ?? sample,
  };
}

/** Reads the dates of one column. */
export function dateReader(column: readonly string[], dmy = dayOrder(column).dayFirst): (value: string) => number | undefined {
  return (value) => {
    const s = value.trim();
    if (!s || s.length > 80) return undefined;
    if (/^\d+(\.\d+)?$/.test(s)) {
      const n = Number(s);
      // Seconds or milliseconds since 1970, or a spreadsheet's days since 1900.
      if (n >= 1e12) return real(n);
      if (n >= 1e9) return real(n * 1000);
      return n > 35_000 && n < 80_000 ? real(new Date(1899, 11, 30, 0, 0, Math.round((n % 1) * 86_400)).setDate(30 + Math.floor(n))) : undefined;
    }
    const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?$/i.exec(s);
    if (iso) {
      const [, y, m, d, h, min, sec, zone] = iso;
      if (!zone || h === undefined) return local(+y!, +m!, +d!, +(h ?? 0), +(min ?? 0), +(sec ?? 0));
      const two = (x: string | undefined) => (x ?? '0').padStart(2, '0');
      return real(Date.parse(`${y}-${two(m)}-${two(d)}T${two(h)}:${min}:${two(sec)}${/^[a-z]/i.test(zone) ? 'Z' : zone.replace(/(\d{2}):?(\d{2})$/, '$1:$2')}`));
    }
    const twelve = NUMERIC.exec(s);
    const n = twelve?.[7] ? twelve : NUMERIC_24.exec(s);
    if (n) {
      const [, a, b, y, h, min, sec, half] = n;
      const hour = h === undefined ? 0 : half ? (Number(h) % 12) + (/p/i.test(half) ? 12 : 0) : Number(h);
      const year = y!.length === 2 ? 2000 + Number(y) : Number(y);
      // Where only one of the two can be a month, that is the one.
      const dayIsFirst = Number(b) > 12 ? false : Number(a) > 12 || /^\d+\./.test(s) || dmy;
      return local(year, Number(dayIsFirst ? b : a), Number(dayIsFirst ? a : b), hour, Number(min ?? 0), Number(sec ?? 0));
    }
    // "3:45 PM · Oct 16, 2026", as X writes it under a post; "October 16th, 2026 at 3:45 PM".
    const words = (/^\d{1,2}:\d{2}/.test(s) && s.includes('·') ? s.split('·').slice(0, 2).reverse().join(' ') : s).replace(/(\d)(st|nd|rd|th)\b/gi, '$1').replace(/\bat\b|·/gi, ' ');
    return /\d{4}/.test(words) && /[a-z]{3}/i.test(words) ? real(Date.parse(words)) : undefined;
  };
}

/* ------------------------------------------------------------------ */
/* Posts                                                               */
/* ------------------------------------------------------------------ */

/** X allows 25,000 letters; a note may be longer than a post. */
const MAX_TEXT = 30_000;
const MAX_NOTE = 100_000;
export const MAX_NAME = 60;
/** More than anybody gives to one post: such a cell is not a list of names. */
const MAX_EACH = 50;
/** The same for a post that is in many rows. More than MAX_COLLECTIONS, so that the preview still refuses such a column. */
const MAX_JOINED = 400;

const clean = (cell: string | undefined, max: number) => unguarded(cell ?? '').replace(/\r\n?/g, '\n').replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '');
/** X's own data has these three written out in the words of a post. */
const words = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function asList(cell: string): string[] | undefined {
  if (!/^\s*\[.*\]\s*$/s.test(cell)) return undefined;
  try {
    const list: unknown = JSON.parse(cell.replace(/'/g, '"'));
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : undefined;
  } catch {
    return cell.trim().slice(1, -1).split(',').map((x) => x.replace(/^\s*["']|["']\s*$/g, ''));
  }
}

const uniq = (list: string[]) => [...new Set(list)];

function tagsIn(cell: string): string[] {
  const parts = asList(cell) ?? (/[,;|\n]/.test(cell) ? cell.split(/[,;|\n]/) : /^\s*#/.test(cell) ? cell.split(/\s+(?=#)/) : [cell]);
  return uniq(parts.map(normalizeTag).filter(Boolean)).slice(0, MAX_EACH);
}

export const nameKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const tidyName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).replace(/[\ud800-\udbff]$/, '').trim();

/**
 * Collection names in a cell. A comma may be part of a name ("Food, drink"): it separates only where the column is
 * about several ("Folders"), and never inside the name of a collection that is here already.
 */
function namesIn(cell: string, several: boolean, known: ReadonlySet<string>): string[] {
  const list = asList(cell);
  if (list) return uniq(list.map(tidyName).filter(Boolean)).slice(0, MAX_EACH);
  if (known.has(nameKey(cell))) return [tidyName(cell)];
  const out: string[] = [];
  for (const part of cell.split(/[;|\n]/)) {
    const bits = several ? part.split(',') : [part];
    for (let i = 0; i < bits.length && out.length < MAX_EACH; i++) {
      // The longest run of bits that is a name we know; else one bit.
      let n = Math.min(bits.length - i, 6);
      while (n > 1 && !known.has(nameKey(bits.slice(i, i + n).join(',')))) n--;
      const name = tidyName(bits.slice(i, i + n).join(','));
      i += n - 1;
      if (name) out.push(name);
    }
  }
  return uniq(out);
}

/** "Priya Sharma (@priya)", "@priya", "https://x.com/priya" or just a name. */
function person(cell: string): { name: string; handle: string } {
  const s = cell.replace(/\s+/g, ' ').trim();
  const at = /^(.*?)\s*[([]?@(\w{1,15})[)\]]?$/.exec(s) ?? /^()(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(\w{1,15})\/?$/i.exec(s);
  return at ? { name: at[1]!.slice(0, 100), handle: at[2]! } : { name: s.slice(0, 100), handle: '' };
}

const joinNotes = (a: string, b: string) => (!b || a.length >= MAX_NOTE || a.includes(b) ? a : !a || b.includes(a) ? b : `${a}\n\n${b}`.slice(0, MAX_NOTE).replace(/[\ud800-\udbff]$/, ''));
const joinNames = (a: string[], b: string[]) => (!b.length || a.length >= MAX_JOINED ? a : uniq([...a, ...b]));

/** The posts of a table, each once and in its order. `known`: names of the collections that are here (see `nameKey`). */
export function readPosts(table: Table, columns: Columns, known: ReadonlySet<string> = new Set(), order: DayFirst = {}): Reading {
  const get = (row: string[], field: Field) => (columns[field] === undefined ? '' : (row[columns[field]] ?? ''));
  const dates: Reading['dates'] = {};
  const reader = (field: 'posted' | 'saved') => {
    if (columns[field] === undefined) return () => undefined;
    // The posts themselves say when they were posted.
    const found = dayOrder(table.rows.map((r) => get(r, field)), field === 'posted' ? table.rows.map((r) => snowflakeToMs(firstLink(get(r, 'link'))?.id)) : undefined);
    const dayFirst = (found.assumed ? order[field] : undefined) ?? found.dayFirst;
    const read = dateReader([], dayFirst);
    dates[field] = { ...found, dayFirst, at: read(found.sample) };
    return read;
  };
  const posted = reader('posted');
  const saved = reader('saved');
  const heading = columns.collection === undefined ? '' : plainName(table.header[columns.collection] ?? '');
  const several = heading === '' || /s$/.test(heading) || heading === 'कलेक्शन';
  const width = table.header.length;
  const posts = new Map<string, FoundPost>();
  const skipped: number[] = [];
  for (const [i, row] of table.rows.entries()) {
    // Past the columns that can be chosen (MAX_COLUMNS) there may be one of links.
    const link = firstLink(get(row, 'link')) ?? (row.length > width ? firstLink(row.find(isLink)) : undefined);
    if (!link) {
      skipped.push(table.lines[i] ?? i + 1);
      continue;
    }
    const cell = (field: Field, max: number) => clean(get(row, field), max);
    const by = person(cell('author', 200));
    const own = person(cell('handle', 200));
    const given = own.handle || (/^\w{1,15}$/.test(own.name) ? own.name : '');
    const at = snowflakeToMs(link.id) ?? posted(cell('posted', 80));
    const when = saved(cell('saved', 80));
    const next: FoundPost = {
      id: link.id,
      handle: link.handle || given || by.handle,
      name: by.name || (given === own.name ? '' : own.name),
      text: words(cell('text', MAX_TEXT)),
      ...(at === undefined ? {} : { posted: at }),
      // Nobody saves a post before it exists. A day of room, for time zones.
      ...(when === undefined || (at !== undefined && when < at - DAY) ? {} : { saved: at === undefined ? when : Math.max(when, at) }),
      collections: namesIn(cell('collection', 2000), several, known),
      tags: tagsIn(cell('tags', 4000)),
      note: cell('note', MAX_NOTE),
    };
    // The text column of a table of links only may be the link once more.
    if (isLink(next.text)) next.text = '';
    const same = posts.get(link.id);
    if (!same) {
      posts.set(link.id, next);
      continue;
    }
    // One row for each folder, or for each passage that was marked.
    posts.set(link.id, {
      ...same,
      handle: same.handle || next.handle,
      name: same.name || next.name,
      text: next.text.length > same.text.length ? next.text : same.text,
      ...(same.saved === undefined && next.saved !== undefined ? { saved: next.saved } : {}),
      collections: joinNames(same.collections, next.collections),
      tags: joinNames(same.tags, next.tags),
      note: joinNotes(same.note, next.note),
    });
  }
  return { posts: [...posts.values()], skipped, broken: table.broken, dates };
}
