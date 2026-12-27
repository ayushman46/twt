/**
 * Links from the Shelf as citations: BibTeX (.bib) and RIS (.ris), the two formats reference managers read.
 *
 * Only what is known goes in: the title, the address, the site, the day the link was saved, and an identifier
 * where the address itself holds one (arXiv, DOI, ISBN). Whoever posted a link did not write what it leads to, so there is
 * no author and no date of publication, except for papers the person looked up (paper-lookup.ts): those have what Crossref
 * or DataCite says, and its type of work. The one year given without that is arXiv's: its numbers begin with the year and
 * month of submission. The day of saving is the date of access, which both formats have a field for; never the date of the work.
 */
import { format } from 'date-fns';
import { isValidTime } from './format';
import { oneLine, paperDoi, type PaperAuthor, type PaperFacts, type PaperKind } from './paper-facts';
import type { Resource } from './resources';

export type CiteFormat = 'bibtex' | 'ris';
export type Citable = Pick<Resource, 'key' | 'type' | 'subtype' | 'id' | 'url' | 'title' | 'domain' | 'lastSavedAt' | 'lastSavedKnown'>;

/** Papers that were looked up, by DOI. */
export type Papers = ReadonlyMap<string, PaperFacts>;
const NO_PAPERS: Papers = new Map();

/** What was found about this link: with no authors named, it is as if it had not been looked up. */
export function paperOf(r: Citable, papers: Papers): PaperFacts | undefined {
  const doi = paperDoi(r);
  const p = doi ? papers.get(doi) : undefined;
  return p?.authors.length && !isElsewhere(r, p) ? p : undefined;
}

/** The first letters of the longer Latin words, so that "transformer" is "transformers". */
const stems = (s: string) => new Set(plain(s).split('-').flatMap((w) => (/^[a-z]{4,}$/.test(w) ? [w.slice(0, 5)] : [])));

/**
 * Any site can have a paper's DOI in an address. Where the title we have and what is known of the paper have no word in
 * common, the link is taken to lead to something else: no author is better than a wrong one. arXiv and doi.org lead to the paper itself.
 */
function isElsewhere(r: Citable, p: PaperFacts): boolean {
  if (r.subtype === 'arxiv' || r.domain === 'doi.org' || !p.title) return false;
  const [ours, theirs] = [stems(r.title), stems(p.title)];
  if (ours.size < 3 || theirs.size < 2) return false;
  // A card may have the name of the journal alone.
  for (const w of stems(`${p.container ?? ''} ${p.series ?? ''} ${p.publisher ?? ''}`)) theirs.add(w);
  return ![...ours].some((w) => theirs.has(w));
}

/** An address with nothing that could end a field: spaces, braces and backslashes in their %-form. */
const address = (url: string) => oneLine(url).replace(/[\s{}\\"<>^`|]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

/** "2401.12345" was submitted in 2024, "hep-th/9901001" in 1999. */
export function arxivYear(id: string): number | undefined {
  const m = /^(?:[a-z-]+(?:\.[a-z]{2})?\/)?(\d{2})(\d{2})/i.exec(id);
  if (!m || +m[2]! < 1 || +m[2]! > 12) return undefined;
  const yy = +m[1]!;
  // arXiv opened in 1991; old-style numbers ended in 2007.
  return id.includes('/') && yy >= 91 ? 1900 + yy : 2000 + yy;
}

/** What both formats say about a link. */
function facts(r: Citable, p?: PaperFacts) {
  // The Shelf keeps numbers in small letters; arXiv writes the class of an old one in capitals (math.GT/0309136).
  const arxiv = r.subtype === 'arxiv' ? r.id?.replace(/\.[a-z]{2}(?=\/)/, (c) => c.toUpperCase()) : undefined;
  return {
    title: p?.title ?? (oneLine(r.title) || address(r.url)),
    url: address(r.url),
    site: oneLine(r.domain),
    arxiv,
    year: p?.year ?? (arxiv ? arxivYear(arxiv) : undefined),
    doi: r.subtype === 'doi' && r.id ? oneLine(r.id) : undefined,
    isbn: r.subtype === 'isbn' && r.id ? r.id : undefined,
    /** Only a day that is known: an import that had none keeps an order, not a date. */
    saved: r.lastSavedKnown && isValidTime(r.lastSavedAt) ? r.lastSavedAt : undefined,
  };
}

/* BibTeX */

/**
 * Characters TeX gives a meaning. The braces are commands and not \{ and \}: BibTeX counts braces without looking at the
 * backslash, so a lone \{ in a title would swallow every entry after it.
 */
const TEX: Record<string, string> = {
  '\\': '{\\textbackslash}',
  '{': '{\\textbraceleft}',
  '}': '{\\textbraceright}',
  '~': '{\\textasciitilde}',
  '^': '{\\textasciicircum}',
  '<': '{\\textless}',
  '>': '{\\textgreater}',
  '|': '{\\textbar}',
  '#': '\\#',
  $: '\\$',
  '%': '\\%',
  '&': '\\&',
  _: '\\_',
};
const tex = (s: string) => s.replace(/[\\{}~^<>|#$%&_]/g, (c) => TEX[c]!);

/** Four letters and digits that stay the same for a link, so that a key does too in every later file (FNV-1a). */
function mark(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36).padStart(4, '0').slice(-4);
}

const plain = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** "arxiv-2401.12345", "example-how-we-scaled-k3f9": letters, digits, "-" and "." only. */
export function citeKey(r: Citable): string {
  if (r.subtype === 'arxiv' && r.id) return `arxiv-${r.id.replace(/[^\w.]+/g, '-')}`;
  const words = plain(r.title).split('-').slice(0, 4).join('-').slice(0, 40);
  return [plain(r.domain.split('.').slice(0, -1).join('-') || r.domain).slice(0, 30) || 'link', words, mark(r.key)].filter(Boolean).join('-').replace(/-{2,}/g, '-');
}

/** A name as BibTeX reads it: "Family, Given". One that has a comma or the word "and" in it, or stands alone, is held together by braces. */
function bibName(a: PaperAuthor): string {
  const part = (s: string) => (/,|\band\b/i.test(s) ? `{${tex(s)}}` : tex(s));
  if (!a.family) return `{${tex(a.name ?? '')}}`;
  return [a.family, a.suffix, a.given].flatMap((s) => (s ? [part(s)] : [])).join(', ');
}

type Fields = Array<[string, string | undefined]>;

/** The type of the work, where all that this type asks for is known; else none. */
function bibWork(p: PaperFacts): [string, Fields] | undefined {
  const t = (s: string | undefined) => s && tex(s);
  const pages = t(p.pages?.replace(/^([\w.:]+)\s*[-–—]+\s*([\w.:]+)$/, '$1--$2'));
  const numbers: Fields = [['volume', t(p.volume)], ['number', t(p.issue)], ['pages', pages]];
  if (!p.year) return undefined;
  switch (p.kind) {
    case 'article':
      return p.container ? ['article', [['journal', t(p.container)], ...numbers]] : undefined;
    case 'proceedings':
      return p.container ? ['inproceedings', [['booktitle', t(p.container)], ['series', t(p.series)], ['pages', pages], ['publisher', t(p.publisher)]]] : undefined;
    case 'chapter':
      return p.container && p.publisher ? ['incollection', [['booktitle', t(p.container)], ['series', t(p.series)], ['pages', pages], ['publisher', t(p.publisher)]]] : undefined;
    case 'book':
      return p.publisher ? ['book', [['series', t(p.series)], ['volume', t(p.volume)], ['publisher', t(p.publisher)]]] : undefined;
    case 'thesis':
      return p.publisher ? ['phdthesis', [['type', 'Thesis'], ['school', t(p.publisher)]]] : undefined;
    case 'report':
      return p.publisher ? ['techreport', [['institution', t(p.publisher)]]] : undefined;
    default:
      return undefined;
  }
}

function bibEntry(r: Citable, key: string, p?: PaperFacts): string {
  const f = facts(r, p);
  // @misc: the one type that asks for nothing we do not know.
  const [type, work] = (p && bibWork(p)) || ['misc', [['howpublished', f.arxiv ? undefined : tex(p?.container ?? p?.publisher ?? f.site)]] as Fields];
  const fields: Fields = [
    ['author', p?.authors.map(bibName).join(' and ')],
    ['title', tex(f.title)],
    ...work,
    ['year', f.year?.toString()],
    ['note', p?.retracted && 'Retracted'],
    ['eprint', f.arxiv],
    ['archivePrefix', f.arxiv && 'arXiv'],
    ['doi', f.doi?.replace(/[\s{}\\]/g, encodeURIComponent)],
    ['isbn', f.isbn],
    ['url', f.url],
    ['urldate', f.saved !== undefined ? format(f.saved, 'yyyy-MM-dd') : undefined],
  ];
  return `@${type}{${key},\n${fields.flatMap(([k, v]) => (v ? [`  ${k} = {${v}}`] : [])).join(',\n')}\n}\n`;
}

export function toBibtex(list: readonly Citable[], papers: Papers = NO_PAPERS): string {
  const used = new Set<string>();
  return list
    .map((r) => {
      // From the link alone: looking a paper up does not change its key.
      const base = citeKey(r);
      let key = base;
      for (let n = 2; used.has(key.toLowerCase()); n++) key = `${base}-${n}`;
      used.add(key.toLowerCase());
      return bibEntry(r, key, paperOf(r, papers));
    })
    .join('\n');
}

/* RIS */

const RIS_TYPE: Record<PaperKind, string> = { article: 'JOUR', proceedings: 'CONF', chapter: 'CHAP', book: 'BOOK', preprint: 'UNPB', thesis: 'THES', report: 'RPRT', data: 'DATA', software: 'COMP', other: 'GEN' };

function risRecord(r: Citable, p?: PaperFacts): string {
  const f = facts(r, p);
  const pages = /^([\w.:]+)\s*[-–—]+\s*([\w.:]+)$/.exec(p?.pages ?? '');
  const lines: Array<[string, string | undefined]> = [
    // An electronic source: true of every link, whatever else it is.
    ['TY', p ? RIS_TYPE[p.kind] : 'ELEC'],
    ...(p?.authors ?? []).map((a): [string, string | undefined] => ['AU', a.family ? [a.family, a.given, a.suffix].filter(Boolean).join(', ') : a.name]),
    ['TI', f.title],
    ['T2', f.arxiv ? 'arXiv' : p ? (p.container ?? p.series) : f.site],
    ['PB', p?.publisher],
    ['VL', p?.volume],
    ['IS', p?.issue],
    ['SP', pages?.[1] ?? p?.pages],
    ['EP', pages?.[2]],
    ['PY', f.year?.toString()],
    ['N1', p?.retracted && 'Retracted'],
    ['AN', f.arxiv && `arXiv:${f.arxiv}`],
    ['DO', f.doi],
    ['SN', f.isbn],
    ['UR', f.url],
    ['Y2', f.saved !== undefined ? format(f.saved, 'yyyy/MM/dd/') : undefined],
  ];
  return [...lines.flatMap(([tag, v]) => (v ? [`${tag}  - ${v}`] : [])), 'ER  - ', ''].join('\r\n');
}

export const toRis = (list: readonly Citable[], papers: Papers = NO_PAPERS): string => list.map((r) => risRecord(r, paperOf(r, papers))).join('\r\n');

export const CITE: Record<CiteFormat, { name: string; ext: string; mime: string; build: (list: readonly Citable[], papers?: Papers) => string }> = {
  bibtex: { name: 'BibTeX', ext: 'bib', mime: 'application/x-bibtex;charset=utf-8', build: toBibtex },
  ris: { name: 'RIS', ext: 'ris', mime: 'application/x-research-info-systems;charset=utf-8', build: toRis },
};
