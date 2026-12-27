/**
 * Who wrote a paper, and where and when it came out, as Crossref and DataCite answer it. Nothing here asks them:
 * that is paper-lookup.ts. An answer comes from outside, so every value is checked for its type and size, and becomes
 * one line of plain text; what does not fit is left out.
 */
import type { Resource } from './resources';

export type PaperKind = 'article' | 'proceedings' | 'chapter' | 'book' | 'preprint' | 'thesis' | 'report' | 'data' | 'software' | 'other';

/** A person has a family name and mostly a given one; a group, or a person with a single name, has `name` alone. */
export interface PaperAuthor {
  family?: string;
  given?: string;
  suffix?: string;
  name?: string;
}

/** What is remembered of a paper. With no authors: it was asked for, and neither service named any. */
export interface PaperFacts {
  /** Its DOI, in small letters. */
  id: string;
  /** When it was asked for. */
  at: number;
  authors: PaperAuthor[];
  kind: PaperKind;
  title?: string;
  year?: number;
  /** The journal, the proceedings or the book it is in. */
  container?: string;
  series?: string;
  publisher?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  /** arXiv's own class for it, the first of those it is listed under: "cs.CL". */
  primaryClass?: string;
  /** Withdrawn after it came out, says Crossref. */
  retracted?: true;
}

/** One line, without control characters, marks that turn the writing direction around, or half an emoji. */
export const oneLine = (s: string) =>
  s
    .replace(/\p{Surrogate}/gu, '\ufffd')
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Collections of the ACL Anthology whose papers have no DOI, or one that is not made of the Anthology's number. */
const ACL_WITHOUT = new Set('tacl cl lrec coling ccl rocling paclic jeptalnrecital amta mtsummit eamt icon ranlp gwc clib tal lilt ijclclp nodalida'.split(' '));

/**
 * The DOI of a paper in the ACL Anthology, for the years and meetings whose DOIs are the Anthology's own number after a prefix.
 * It can name no other paper. Some workshops never registered theirs: then nobody knows the DOI, and nothing is found.
 */
function aclDoi(id: string): string | undefined {
  const bare = id.replace(/v\d+$/, '');
  const old = /^([a-z])(\d{2})-\d{4,5}$/.exec(bare);
  if (old) {
    const [letter, year] = [old[1]!, +old[2]!];
    if ((year === 14 && 'pdwse'.includes(letter)) || (year === 15 && 'pn'.includes(letter))) return `10.3115/v1/${bare.toUpperCase()}`;
    return year >= 15 && year <= 19 && 'pndwkse'.includes(letter) ? `10.18653/v1/${bare.toUpperCase()}` : undefined;
  }
  const venue = /^20[2-9]\d\.([a-z\d_]+)-[\w-]+\.\d+$/.exec(bare)?.[1];
  return venue && !ACL_WITHOUT.has(venue) ? `10.18653/v1/${bare}` : undefined;
}

/** The DOI that the address of a link holds, or that its site makes of the number in it. */
export function doiOf({ subtype, id }: Pick<Resource, 'subtype' | 'id'>): string | undefined {
  if (!id) return undefined;
  switch (subtype) {
    case 'doi':
      return id;
    // arXiv gives every paper one, without the class old numbers have ("math.GT/0309136").
    case 'arxiv':
      return `10.48550/arxiv.${id.replace(/\.[a-z]{2}(?=\/)/i, '')}`;
    case 'acl':
      return aclDoi(id);
    case 'ssrn':
      return /^\d{3,9}$/.test(id) ? `10.2139/ssrn.${id}` : undefined;
    default:
      return undefined;
  }
}

/** The DOI to ask for, in small letters, or nothing for a link that has none. */
export function paperDoi(r: Pick<Resource, 'subtype' | 'id'>): string | undefined {
  const doi = doiOf(r) ?? '';
  // Not "10.1/..": in an address, that would be another page.
  return doi.length <= 300 && /^10\.\d{4,9}(?:\.\d+)*\/(?!\.{1,2}$)[^\s\p{C}]+$/u.test(doi) ? doi.toLowerCase() : undefined;
}

export const isArxivDoi = (doi: string) => doi.startsWith('10.48550/');

/* Reading an answer */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const TAG = /<\/?[a-z][\w:-]*(?:\s+[\w:-]+\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))*\s*\/?>/gi;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—' };
const decode = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,5}));/gi, (all, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const n = dec ? Number(dec) : parseInt(hex!, 16);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });

/** Plain words from a value that may have HTML or MathML in it, once or twice escaped ("&amp;lt;i&amp;gt;"). Longer than `max` is not a name or a title. */
function words(v: unknown, max: number): string | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
  if (typeof v !== 'string' || v.length > max * 4) return undefined;
  let s = v;
  for (let i = 0; i < 3; i++) s = decode(s.replace(TAG, ''));
  s = oneLine(s);
  return s && s.length <= max && !NO_VALUE.test(s) ? s : undefined;
}
/** What DataCite has written where nothing is known: ":unav", "(:unkn) unknown". */
const NO_VALUE = /^\(?:(?:unac|unal|unap|unas|unav|unkn|none|null|tba)(?!\w)/i;
const first = (v: unknown, max: number) => words(list(v)[0], max);

const yearOf = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && /^\d{4}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1400 && n <= new Date().getFullYear() + 2 ? n : undefined;
};

/** The longest list there is has some 15,000 names. */
const MAX_AUTHORS = 20_000;

function authorsOf(v: unknown, read: (a: Obj) => PaperAuthor | undefined): PaperAuthor[] {
  const all = list(v);
  // Half a list would look like the whole one.
  if (all.length > MAX_AUTHORS) return [];
  const out: PaperAuthor[] = [];
  for (const x of all) {
    const a = obj(x);
    const one = read(a);
    // Nor may one be missing, or lose half their name, because it was too long to be one.
    if (Object.values(a).some((s) => typeof s === 'string' && s.length > 300 && !words(s, 300))) return [];
    if (one) out.push(one);
  }
  return out;
}

const person = (family: string | undefined, given: string | undefined, suffix?: string): PaperAuthor | undefined => {
  if (family && given) return { family, given, ...(suffix ? { suffix } : {}) };
  const name = family ?? given;
  return name ? { name } : undefined;
};

/** Without the fields that have no value: this is stored. */
const compact = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const CROSSREF: Record<string, PaperKind> = {
  'journal-article': 'article',
  'proceedings-article': 'proceedings',
  'book-chapter': 'chapter', 'book-section': 'chapter', 'book-part': 'chapter', 'reference-entry': 'chapter',
  book: 'book', monograph: 'book', 'edited-book': 'book', 'reference-book': 'book',
  'posted-content': 'preprint',
  dissertation: 'thesis',
  report: 'report', 'report-component': 'report',
  dataset: 'data',
};
const own = <T>(map: Record<string, T>, key: unknown): T | undefined => (typeof key === 'string' && Object.hasOwn(map, key) ? map[key] : undefined);

/** The answer has to be about the paper that was asked for. */
const isFor = (doi: unknown, id: string) => typeof doi === 'string' && doi.toLowerCase() === id;

function withSubtitle(title: string | undefined, sub: string | undefined): string | undefined {
  if (!title || !sub || title.toLowerCase().includes(sub.toLowerCase())) return title;
  return `${title}${/[.:?!]$/.test(title) ? '' : ':'} ${sub}`;
}

/** Wiley gives "n/a-n/a" and "no-no" for an article that has no pages yet. */
const pagesOf = (v: unknown) => {
  const s = words(v, 60);
  return s && !/^(n\/a|no|0)(?:\s*[-–]+\s*\1)?$/i.test(s) ? s : undefined;
};

/** `https://api.crossref.org/works/<doi>` */
export function readCrossref(json: unknown, id: string, at: number): PaperFacts | undefined {
  const m = obj(obj(json).message);
  if (!isFor(m.DOI, id)) return undefined;
  const kind = own(CROSSREF, m.type) ?? 'other';
  const names = list(m['container-title']).flatMap((x) => words(x, 500) ?? []);
  // "Lecture Notes in Computer Science", then the book itself.
  const inBook = kind === 'chapter' || kind === 'proceedings';
  return compact<PaperFacts>({
    id,
    at,
    kind,
    authors: authorsOf(m.author, (a) => (a.name !== undefined ? person(words(a.name, 300), undefined) : person(words(a.family, 300), words(a.given, 300), words(a.suffix, 20)))),
    title: withSubtitle(first(m.title, 2000), first(m.subtitle, 2000)),
    year: yearOf(list(list(obj(m.issued)['date-parts'])[0])[0]),
    container: kind === 'book' ? undefined : inBook ? names.at(-1) : names[0],
    series: kind === 'book' || (inBook && names.length > 1) ? names[0] : undefined,
    // A preprint is known by its server, not by the company behind it.
    publisher: (kind === 'preprint' ? words(obj(list(m.institution)[0]).name, 300) : undefined) ?? words(m.publisher, 300),
    volume: words(m.volume, 40),
    issue: words(m.issue, 40),
    pages: pagesOf(m.page) ?? words(m['article-number'], 60),
    retracted: list(m['updated-by']).some((u) => obj(u).type === 'retraction') || undefined,
  });
}

const DATACITE: Record<string, PaperKind> = {
  JournalArticle: 'article', DataPaper: 'article',
  ConferencePaper: 'proceedings',
  BookChapter: 'chapter',
  Book: 'book',
  Preprint: 'preprint',
  Dissertation: 'thesis',
  Report: 'report',
  Dataset: 'data',
  Software: 'software',
};

/** From "Computation and Language (cs.CL)". arXiv names the class a paper was submitted to first. */
function arxivClass(subjects: unknown): string | undefined {
  const first = list(subjects).map(obj).find((s) => s.subjectScheme === 'arXiv');
  return /\(([a-z-]{2,12}(?:\.[a-z-]{2,20})?)\)$/i.exec(words(first?.subject, 200) ?? '')?.[1];
}

/** `https://api.datacite.org/dois/<doi>` */
export function readDatacite(json: unknown, id: string, at: number): PaperFacts | undefined {
  const m = obj(obj(obj(json).data).attributes);
  if (!isFor(m.doi, id)) return undefined;
  const kind = own(DATACITE, obj(m.types).resourceTypeGeneral) ?? 'other';
  const c = obj(m.container);
  const [from, to] = [words(c.firstPage, 30), words(c.lastPage, 30)];
  return compact<PaperFacts>({
    id,
    at,
    kind,
    authors: authorsOf(m.creators, (a) => {
      const name = words(a.name, 300);
      if (a.nameType === 'Organizational') return person(name, undefined);
      const [family, given] = [words(a.familyName, 300), words(a.givenName, 300)];
      if (family && given) return person(family, given);
      // "Vaswani, Ashish", where the parts are not given apart.
      const parts = a.nameType === 'Personal' ? name?.split(/,\s+/) : undefined;
      return parts?.length === 2 ? person(parts[0], parts[1]) : person(name ?? family, name ? undefined : given);
    }),
    title: words(obj(list(m.titles)[0]).title, 2000),
    year: yearOf(m.publicationYear),
    container: words(c.title, 500),
    publisher: words(typeof m.publisher === 'string' ? m.publisher : obj(m.publisher).name, 300),
    volume: words(c.volume, 40),
    issue: words(c.issue, 40),
    pages: from && to ? `${from}-${to}` : from,
    primaryClass: isArxivDoi(id) ? arxivClass(m.subjects) : undefined,
  });
}
