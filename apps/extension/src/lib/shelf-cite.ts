/**
 * Links from the Shelf as citations: BibTeX (.bib) and RIS (.ris), the two formats reference managers read.
 *
 * Only what the library knows goes in: the title, the address, the site, the day the link was saved, and an identifier
 * where the address itself holds one (arXiv, DOI, ISBN). There is no author, as whoever posted a link did not write what it
 * leads to, and no date of publication. The one year given is arXiv's: its numbers begin with the year and month of submission.
 * The day of saving is the date of access, which both formats have a field for; never the date of the work.
 */
import { format } from 'date-fns';
import { isValidTime } from './format';
import type { Resource } from './resources';

export type CiteFormat = 'bibtex' | 'ris';
export type Citable = Pick<Resource, 'key' | 'type' | 'subtype' | 'id' | 'url' | 'title' | 'domain' | 'lastSavedAt' | 'lastSavedKnown'>;

/** One line, without control characters, marks that turn the writing direction around, or half an emoji. */
const oneLine = (s: string) =>
  s
    .replace(/\p{Surrogate}/gu, '\ufffd')
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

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
function facts(r: Citable) {
  // The Shelf keeps numbers in small letters; arXiv writes the class of an old one in capitals (math.GT/0309136).
  const arxiv = r.subtype === 'arxiv' ? r.id?.replace(/\.[a-z]{2}(?=\/)/, (c) => c.toUpperCase()) : undefined;
  return {
    title: oneLine(r.title) || address(r.url),
    url: address(r.url),
    site: oneLine(r.domain),
    arxiv,
    year: arxiv ? arxivYear(arxiv) : undefined,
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

function bibEntry(r: Citable, key: string): string {
  const f = facts(r);
  const fields: Array<[string, string | undefined]> = [
    ['title', tex(f.title)],
    ['howpublished', f.arxiv ? undefined : tex(f.site)],
    ['year', f.year?.toString()],
    ['eprint', f.arxiv],
    ['archivePrefix', f.arxiv && 'arXiv'],
    ['doi', f.doi?.replace(/[\s{}\\]/g, encodeURIComponent)],
    ['isbn', f.isbn],
    ['url', f.url],
    ['urldate', f.saved !== undefined ? format(f.saved, 'yyyy-MM-dd') : undefined],
  ];
  // @misc: the one type that asks for nothing we do not know.
  return `@misc{${key},\n${fields.flatMap(([k, v]) => (v ? [`  ${k} = {${v}}`] : [])).join(',\n')}\n}\n`;
}

export function toBibtex(list: readonly Citable[]): string {
  const used = new Set<string>();
  return list
    .map((r) => {
      const base = citeKey(r);
      let key = base;
      for (let n = 2; used.has(key.toLowerCase()); n++) key = `${base}-${n}`;
      used.add(key.toLowerCase());
      return bibEntry(r, key);
    })
    .join('\n');
}

/* RIS */

function risRecord(r: Citable): string {
  const f = facts(r);
  const lines: Array<[string, string | undefined]> = [
    // An electronic source: true of every link, whatever else it is.
    ['TY', 'ELEC'],
    ['TI', f.title],
    ['T2', f.arxiv ? 'arXiv' : f.site],
    ['PY', f.year?.toString()],
    ['AN', f.arxiv && `arXiv:${f.arxiv}`],
    ['DO', f.doi],
    ['SN', f.isbn],
    ['UR', f.url],
    ['Y2', f.saved !== undefined ? format(f.saved, 'yyyy/MM/dd/') : undefined],
  ];
  return [...lines.flatMap(([tag, v]) => (v ? [`${tag}  - ${v}`] : [])), 'ER  - ', ''].join('\r\n');
}

export const toRis = (list: readonly Citable[]): string => list.map(risRecord).join('\r\n');

export const CITE: Record<CiteFormat, { name: string; ext: string; mime: string; build: (list: readonly Citable[]) => string }> = {
  bibtex: { name: 'BibTeX', ext: 'bib', mime: 'application/x-bibtex;charset=utf-8', build: toBibtex },
  ris: { name: 'RIS', ext: 'ris', mime: 'application/x-research-info-systems;charset=utf-8', build: toRis },
};
