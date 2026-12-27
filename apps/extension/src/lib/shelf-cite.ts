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
import { doiOf, oneLine, paperDoi, type PaperAuthor, type PaperFacts, type PaperKind } from './paper-facts';
import { brandOf, isUnnamedPaper, type Resource } from './resources';

export type CiteFormat = 'bibtex' | 'ris';
export type Citable = Pick<Resource, 'key' | 'type' | 'subtype' | 'id' | 'url' | 'title' | 'domain' | 'lastSavedAt' | 'lastSavedKnown'> & Partial<Pick<Resource, 'firstSavedAt'>>;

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

/** Two links to one paper, on arXiv and through doi.org say, are one citation: the first. */
function distinct<T extends Citable>(links: readonly T[], papers: Papers): T[] {
  const seen = new Set<string>();
  return links.filter((r) => {
    const id = paperOf(r, papers)?.id;
    if (!id) return true;
    return !seen.has(id) && !!seen.add(id);
  });
}
export const citationCount = (links: readonly Citable[], papers: Papers): number => distinct(links, papers).length;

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
  // An old number may have its class in it (math.GT/0309136); arXiv itself gives the two apart. The Shelf keeps both in small letters.
  const arxiv = r.subtype === 'arxiv' ? r.id?.replace(/\.[a-z]{2}(?=\/)/, '') : undefined;
  const inNumber = r.subtype === 'arxiv' ? /^([a-z-]+)\.([a-z]{2})\//.exec(r.id ?? '') : null;
  return {
    title: p?.title ?? (oneLine(r.title) || address(r.url)),
    url: address(r.url),
    site: oneLine(r.domain),
    arxiv,
    arxivClass: arxiv ? (p?.primaryClass ?? (inNumber ? `${inNumber[1]}.${inNumber[2]!.toUpperCase()}` : undefined)) : undefined,
    year: p?.year ?? (arxiv ? arxivYear(arxiv) : undefined),
    // One made of a site's own number may not exist: it counts once a registry has answered for it.
    doi: !arxiv && (r.subtype === 'doi' || p) ? oneLine(doiOf(r) ?? '') || undefined : undefined,
    isbn: r.subtype === 'isbn' && r.id ? r.id : undefined,
    /** Who put it out. SSRN registers under the name of the company that owns it. */
    publisher: p?.id.startsWith('10.2139/ssrn.') ? 'SSRN' : p?.publisher,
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

/* Keys */

/** Latin letters that do not come apart into a letter and its mark. */
const LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ħ: 'h', ŋ: 'n' };
/** "Müller-Lüdenscheidt" as "mullerludenscheidt". Nothing is left of a word in another script. */
const ascii = (s: string) =>
  s
    .toLowerCase()
    .replace(/[ßæœøłđðþıħŋ]/g, (c) => LETTERS[c]!)
    .normalize('NFKD')
    .replace(/[^a-z0-9]/g, '');

const SMALL = new Set('a an the on of in for to and or with without from by at as is are be do does can how why what when via using into over under its it we you your our very'.split(' '));
/** The words of a title that say something, in the letters of a key: "On the Dangers of Stochastic Parrots" has "dangers", "stochastic", "parrots". */
const titleWords = (title: string) => title.split(/[\s/:|—–]+/).flatMap((w) => ((k) => (k && !SMALL.has(k) && !/^\d+$/.test(k) ? [k.slice(0, 24)] : []))(ascii(w)));

/** "vaswani" for Ashish Vaswani, "atlas" for the ATLAS Collaboration. */
function nameWord(a: PaperAuthor | undefined): string {
  if (a?.family) return ascii(a.family.replace(/[\s,]+(?:jr\.?|sr\.?|i{2,3}|iv)$/i, '')).slice(0, 30);
  return titleWords(a?.name ?? '')[0] ?? '';
}

/**
 * The key of a paper whose authors are known: "vaswani2017attention". Made of what the registry said alone, so it does not
 * depend on how the post that shared the link called it. Nothing when the first author's name has no Latin form.
 */
function authorKey(p: PaperFacts): string | undefined {
  const name = nameWord(p.authors[0]);
  return name ? `${name}${p.year ?? ''}${titleWords(p.title ?? '')[0] ?? ''}` : undefined;
}

/** "b", "c" … for a key that another paper has already. */
const letter = (n: number) => (n < 26 ? String.fromCharCode(97 + n) : `x${n}`);

/**
 * The key of a link whose authors are not known, short and readable: "arxiv-2401.12345", "ssrn-4573321",
 * "dangers-stochastic-parrots", "example-k3f9" for a title in another script. It always has a "-", which those with an author never have.
 */
export function citeKey(r: Citable): string {
  if (r.id && (r.subtype === 'arxiv' || (r.type === 'paper' && isUnnamedPaper(r)))) return `${r.subtype}-${r.id.replace(/[^a-z\d.]+/gi, '-').slice(0, 60)}`;
  const words = titleWords(r.title).slice(0, 3);
  const site = ascii(brandOf(r.domain)) || 'link';
  return (words.length > 1 ? words : words.length ? [site, ...words] : [site, mark(r.key)]).join('-');
}

/**
 * Which key each link has. `among` is the whole Shelf and `papers` all that were ever looked up, whatever is being cited:
 * two that would have the same key are told apart in the same way in every file. The one saved or looked up first keeps the short one.
 */
function keysOf(among: readonly Citable[], papers: Papers): (r: Citable) => string {
  const used = new Set<string>();
  const byPaper = new Map<string, string>();
  for (const p of [...papers.values()].filter((p) => p.authors.length).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))) {
    const base = authorKey(p);
    if (!base) continue;
    let key = base;
    for (let n = 1; used.has(key); n++) key = base + letter(n);
    used.add(key);
    byPaper.set(p.id, key);
  }
  const byLink = new Map<string, string>();
  for (const r of [...among].sort((a, b) => (a.firstSavedAt ?? 0) - (b.firstSavedAt ?? 0) || (a.key < b.key ? -1 : 1))) {
    if (byLink.has(r.key)) continue;
    const base = citeKey(r);
    // BibTeX takes two keys that differ in capitals alone for one.
    let key = used.has(base.toLowerCase()) ? `${base}-${mark(r.key)}` : base;
    for (let n = 2; used.has(key.toLowerCase()); n++) key = `${base}-${mark(r.key)}-${n}`;
    used.add(key.toLowerCase());
    byLink.set(r.key, key);
  }
  return (r) => byPaper.get(paperOf(r, papers)?.id ?? '') ?? byLink.get(r.key) ?? citeKey(r);
}

/* Titles */

/** Names that a title in capitals has no other sign for. Only words that mean nothing else. */
const NAMES = new Set(
  'bayes bayesian gaussian gauss markov markovian fourier hilbert euclidean riemann riemannian boltzmann monte carlo turing newton newtonian nash shapley wasserstein kalman laplace laplacian lagrangian hamiltonian bernoulli poisson dirichlet cauchy lipschitz hessian jacobian einstein darwinian alzheimer alzheimer’s parkinson parkinson’s chinese english french german spanish arabic hindi japanese korean russian turkish indian african european american asian africa europe asia america india china germany france japan twitter facebook wikipedia google python javascript linux android'.split(' '),
);

/** Whether a word loses something when a style writes the title in small letters. `name`: capitals mean something in this title, and this is not a word that has one anyway. */
function keepsCapitals(word: string, name: boolean): boolean {
  if (/^\p{Lu}$/u.test(word)) return word !== 'A';
  if (name && /^\p{Lu}/u.test(word)) return true;
  if (NAMES.has(word.toLowerCase().replace("'", '’')) && /^\p{Lu}/u.test(word)) return true;
  // "NLP", "LoRA", "GPT-4", "U-Net", "3D", "C++"; not "Pre-Training".
  return word.split(/[-–]/).some((w, _, all) => /.\p{Lu}|\p{Lu}\p{N}|\p{Lu}[+#]/su.test(w) || (all.length > 1 && /^\p{Lu}$/u.test(w)) || NAMES.has(w.toLowerCase()) && /^\p{Lu}/u.test(w));
}

const wordOf = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}+#]*)$/su;

/** A title for BibTeX, with braces around the words whose capitals a style must keep. */
function bibTitle(title: string): string {
  // All of it in capitals says nothing about any word of it.
  if (!/\p{Ll}/u.test(title)) return tex(title);
  const words = title.split(/(\s+)/);
  const starts = words.map((_, i) => i === 0 || /[:.?!–—]$/.test(words[i - 2] ?? ''));
  // "Attention in Title Case", or "In a sentence, where only names have capitals"?
  const plainWords = words.filter((w, i) => !starts[i] && ascii(w).length > 3 && !SMALL.has(ascii(w)) && !/.\p{Lu}/su.test(w));
  const small = plainWords.filter((w) => /^\P{L}*\p{Ll}/u.test(w)).length;
  const sentence = small > 1 && plainWords.length - small <= small;
  return words
    .map((w, i) => {
      const [, before = '', word = '', after = ''] = wordOf.exec(w) ?? [];
      return word && keepsCapitals(word, sentence && !starts[i]) ? `${tex(before)}{${tex(word)}}${tex(after)}` : tex(w);
    })
    .join('');
}

/** A name as BibTeX reads it: "Family, Given". One that has a comma or the word "and" in it, or stands alone, is held together by braces. */
function bibName(a: PaperAuthor): string {
  const part = (s: string) => (/,|\band\b/i.test(s) ? `{${tex(s)}}` : tex(s));
  if (!a.family) return `{${tex(a.name ?? '')}}`;
  return [a.family, a.suffix, a.given].flatMap((s) => (s ? [part(s)] : [])).join(', ');
}

/** Springer registers papers of conferences as chapters of a book: "Computer Vision – ECCV 2014". */
const inProceedings = (p: PaperFacts) => p.kind === 'chapter' && (/\b(?:proceedings|conference|symposium|workshops?|congress)\b/i.test(p.container ?? '') || /\b[A-Z]\w*[A-Z]\w*[ '’]+(?:20|19)?\d\d$/.test(p.container ?? ''));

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
      if (inProceedings(p)) return bibWork({ ...p, kind: 'proceedings' });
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
  const [type, work] = (p && bibWork(p)) || ['misc', [['howpublished', f.arxiv ? undefined : tex(p?.container ?? f.publisher ?? f.site)]] as Fields];
  const fields: Fields = [
    ['author', p?.authors.map(bibName).join(' and ')],
    ['title', bibTitle(f.title)],
    ...work,
    ['year', f.year?.toString()],
    ['note', p?.retracted && 'Retracted'],
    ['eprint', f.arxiv],
    ['archivePrefix', f.arxiv && 'arXiv'],
    ['primaryClass', f.arxivClass],
    ['doi', f.doi?.replace(/[\s{}\\]/g, encodeURIComponent)],
    ['isbn', f.isbn],
    ['url', f.url],
    ['urldate', f.saved !== undefined ? format(f.saved, 'yyyy-MM-dd') : undefined],
  ];
  return `@${type}{${key},\n${fields.flatMap(([k, v]) => (v ? [`  ${k} = {${v}}`] : [])).join(',\n')}\n}\n`;
}

/** `papers` may be all that are remembered, and `among` the whole Shelf: they make the keys the same in every file. */
export function toBibtex(list: readonly Citable[], papers: Papers = NO_PAPERS, among: readonly Citable[] = list): string {
  const keyOf = keysOf(among === list ? list : [...among, ...list], papers);
  const used = new Set<string>();
  return distinct(list, papers)
    .map((r) => {
      let key = keyOf(r);
      // The same link twice in the list.
      for (let n = 2; used.has(key); n++) key = `${keyOf(r)}-${n}`;
      used.add(key);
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
    ['TY', p ? RIS_TYPE[inProceedings(p) ? 'proceedings' : p.kind] : 'ELEC'],
    ...(p?.authors ?? []).map((a): [string, string | undefined] => ['AU', a.family ? [a.family, a.given, a.suffix].filter(Boolean).join(', ') : a.name]),
    ['TI', f.title],
    ['T2', f.arxiv ? 'arXiv' : p ? (p.container ?? p.series) : f.site],
    ['PB', f.publisher],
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

export const toRis = (list: readonly Citable[], papers: Papers = NO_PAPERS): string => distinct(list, papers).map((r) => risRecord(r, paperOf(r, papers))).join('\r\n');

export const CITE: Record<CiteFormat, { name: string; ext: string; mime: string; build: (list: readonly Citable[], papers?: Papers, among?: readonly Citable[]) => string }> = {
  bibtex: { name: 'BibTeX', ext: 'bib', mime: 'application/x-bibtex;charset=utf-8', build: toBibtex },
  ris: { name: 'RIS', ext: 'ris', mime: 'application/x-research-info-systems;charset=utf-8', build: toRis },
};
