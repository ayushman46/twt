/**
 * Citations, read back by strict readers written for these tests from the rules of the formats, not from the code
 * that writes them. BibTeX: braces are counted even after a backslash, values are brace-delimited, keys have no
 * special characters. RIS: "XX  - value" lines ending in CRLF, TY first, ER last.
 */
import { describe, expect, it } from 'vitest';
import { buildShelf, classifyUrl } from '../resources';
import { arxivYear, citationCount, citeKey, toBibtex, toRis, type Citable } from '../shelf-cite';
import type { PaperAuthor, PaperFacts } from '../paper-facts';
import type { Bookmark } from '../types';

const DAY = new Date(2026, 4, 9, 15).getTime();
const link = (patch: Partial<Citable> = {}): Citable => ({ key: 'web:example.com/a', type: 'article', subtype: 'web', id: undefined, url: 'https://example.com/a', title: 'A title', domain: 'example.com', lastSavedAt: DAY, lastSavedKnown: true, ...patch }) as Citable;
const paper = (id: string, title = 'Attention Is All You Need') => link({ key: `arxiv:${id}`, type: 'paper', subtype: 'arxiv', id, url: `https://arxiv.org/abs/${id}`, title, domain: 'arxiv.org' } as Partial<Citable>);

interface Entry {
  type: string;
  key: string;
  fields: Record<string, string>;
}

function readBibtex(src: string): Entry[] {
  let i = 0;
  const fail = (why: string): never => {
    throw new Error(`${why} at ${i}: ${JSON.stringify(src.slice(Math.max(0, i - 30), i + 30))}`);
  };
  const space = () => {
    while (/\s/.test(src[i] ?? '')) i++;
  };
  const take = (re: RegExp): string => {
    re.lastIndex = i;
    const m = re.exec(src) ?? fail(`expected ${re}`);
    i += m[0].length;
    return m[0];
  };
  const out: Entry[] = [];
  for (space(); i < src.length; space()) {
    take(/@/y);
    const type = take(/[a-z]+/y);
    take(/\{/y);
    const key = take(/[^\s,{}()"'#%~\\=]+/y);
    const fields: Record<string, string> = {};
    for (space(); src[i] === ','; space()) {
      i++;
      space();
      if (src[i] === '}') break;
      const name = take(/[A-Za-z]+/y);
      take(/\s*=\s*\{/y);
      const from = i;
      for (let depth = 1; depth; i++) {
        if (i >= src.length) fail('unbalanced braces');
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
      }
      if (name in fields) fail(`${name} twice`);
      fields[name] = src.slice(from, i - 1);
    }
    take(/\}/y);
    out.push({ type, key, fields });
  }
  return out;
}

const COMMANDS: Record<string, string> = { textbackslash: '\\', textbraceleft: '{', textbraceright: '}', textasciitilde: '~', textasciicircum: '^', textless: '<', textgreater: '>', textbar: '|' };
/** What TeX prints for a field; anything it would trip over is an error. A group ("{NLP}") prints what is in it. */
function printed(s: string): string {
  let out = '';
  let open = 0;
  for (let i = 0; i < s.length; ) {
    const cmd = /^\{\\([a-z]+)\}/.exec(s.slice(i));
    const esc = /^\\([#$%&_])/.exec(s.slice(i));
    if (cmd) {
      if (!COMMANDS[cmd[1]!]) throw new Error(`unknown command ${cmd[0]}`);
      out += COMMANDS[cmd[1]!];
      i += cmd[0].length;
    } else if (esc) {
      out += esc[1];
      i += 2;
    } else if (/^\{[\p{L}\p{N}]/u.test(s.slice(i))) {
      if (open++) throw new Error(`a group in a group in ${s}`);
      i++;
    } else if (s[i] === '}' && open) {
      open--;
      i++;
    } else {
      if (/[\\{}#$%&_~^]/.test(s[i]!)) throw new Error(`unescaped ${s[i]} in ${s}`);
      out += s[i++];
    }
  }
  if (open) throw new Error(`an open group in ${s}`);
  return out;
}

/** Names in an author field, split as BibTeX does: at "and" outside braces, then at commas outside braces. */
function readNames(field: string): string[][] {
  const split = (s: string, re: RegExp) => {
    const out = [''];
    let depth = 0;
    for (let i = 0; i < s.length; ) {
      re.lastIndex = i;
      const m = depth ? null : re.exec(s);
      if (m) {
        out.push('');
        i += m[0].length;
        continue;
      }
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth--;
      out.push((out.pop() ?? '') + s[i++]!);
    }
    return out;
  };
  // A whole part in braces is one word; what is inside prints as usual.
  const bare = (s: string) => printed(/^\{(?!\\)([\s\S]*)\}$/.exec(s)?.[1] ?? s);
  return split(field, /\s+and\s+/iy).map((n) => split(n, /,\s*/y).map(bare));
}

/** `AU` may come many times; its values are joined with " / ". */
function readRis(src: string): Array<Record<string, string>> {
  if (/(^|[^\r])\n|\r(?!\n)/.test(src)) throw new Error('a line that does not end in CRLF');
  const out: Array<Record<string, string>> = [];
  let open: Record<string, string> | null = null;
  for (const line of src.split('\r\n')) {
    if (!line) continue;
    const m = /^([A-Z][A-Z0-9]) {2}- (.*)$/.exec(line);
    if (!m) throw new Error(`not a RIS line: ${line}`);
    const [, tag, value] = m as unknown as [string, string, string];
    if (tag === 'TY') {
      if (open) throw new Error('TY inside a record');
      open = { TY: value };
    } else if (!open) throw new Error(`${tag} outside a record`);
    else if (tag === 'ER') {
      out.push(open);
      open = null;
    } else {
      if (tag in open && tag !== 'AU') throw new Error(`${tag} twice`);
      open[tag] = tag in open ? `${open[tag]} / ${value}` : value;
    }
  }
  if (open) throw new Error('no ER');
  return out;
}

const NASTY = [
  '50% off: R&D at $5 #1 snake_case',
  'An open { brace',
  'A closing } brace',
  '}} @misc{evil, title={x}} {{',
  'C:\\path\\{x} ~ ^ < > | "quoted"',
  'ends in a backslash \\',
  'हिंदी शीर्षक · 日本語 · Ünïcode · 🧪',
];

describe('BibTeX', () => {
  it('writes an article as @misc with only what is known', () => {
    expect(readBibtex(toBibtex([link()]))).toEqual([{ type: 'misc', key: 'example-title', fields: { title: 'A title', howpublished: 'example.com', url: 'https://example.com/a', urldate: '2026-05-09' } }]);
  });

  it('reads an arXiv paper’s number and year from its address', () => {
    expect(readBibtex(toBibtex([paper('1706.03762')]))[0]).toEqual({
      type: 'misc',
      key: 'arxiv-1706.03762',
      fields: { title: 'Attention Is All You Need', year: '2017', eprint: '1706.03762', archivePrefix: 'arXiv', url: 'https://arxiv.org/abs/1706.03762', urldate: '2026-05-09' },
    });
    expect(readBibtex(toBibtex([paper('math.gt/0309136')]))[0]).toMatchObject({ key: 'arxiv-math.gt-0309136', fields: { eprint: 'math/0309136', primaryClass: 'math.GT', year: '2003' } });
  });

  it('keeps a DOI and an ISBN', () => {
    const [doi, isbn] = readBibtex(
      toBibtex([link({ type: 'paper', subtype: 'doi', id: '10.1002/(sici)1097_x', key: 'doi:x' } as Partial<Citable>), link({ type: 'book', subtype: 'isbn', id: '9780735211292', key: 'isbn:x' } as Partial<Citable>)]),
    );
    expect(doi!.fields.doi).toBe('10.1002/(sici)1097_x');
    expect(isbn!.fields.isbn).toBe('9780735211292');
  });

  it.each(NASTY)('survives in a title: %s', (title) => {
    const list = readBibtex(toBibtex([link({ title }), link({ key: 'web:b', title: 'Next' })]));
    expect(list).toHaveLength(2);
    expect(printed(list[0]!.fields.title!)).toBe(title);
    expect(list[1]!.fields.title).toBe('Next');
  });

  it('keeps line breaks, control and direction marks out, and a broken emoji whole', () => {
    const [e] = readBibtex(toBibtex([link({ title: 'one\r\ntwo\u0000\t three\u202e four \ud83e' })]));
    expect(e!.fields.title).toBe('one two three four \ufffd');
  });

  it('an address cannot end its field', () => {
    const [e] = readBibtex(toBibtex([link({ url: 'https://example.com/a}b{c\\d e?x=1&y=%20#z_~' })]));
    expect(e!.fields.url).toBe('https://example.com/a%7Db%7Bc%5Cd%20e?x=1&y=%20#z_~');
  });

  it('says no date where the day of saving is not known', () => {
    expect(readBibtex(toBibtex([link({ lastSavedKnown: false })]))[0]!.fields).not.toHaveProperty('urldate');
  });

  it('gives every entry its own key, and a link the same key every time', () => {
    const twice = [link(), link(), link({ key: 'web:other' })];
    const keys = readBibtex(toBibtex(twice)).map((e) => e.key);
    expect(new Set(keys).size).toBe(3);
    expect(citeKey(link())).toBe(keys[0]);
    expect(citeKey(link({ title: 'हिंदी' }))).toMatch(/^example-[a-z0-9]{4}$/);
  });
});

describe('RIS', () => {
  it('writes an article and a paper', () => {
    expect(readRis(toRis([link(), paper('1706.03762')]))).toEqual([
      { TY: 'ELEC', TI: 'A title', T2: 'example.com', UR: 'https://example.com/a', Y2: '2026/05/09/' },
      { TY: 'ELEC', TI: 'Attention Is All You Need', T2: 'arXiv', PY: '2017', AN: 'arXiv:1706.03762', UR: 'https://arxiv.org/abs/1706.03762', Y2: '2026/05/09/' },
    ]);
  });

  it.each([...NASTY, 'ER  - ', 'x\r\nER  - \r\nTY  - BOOK'])('survives in a title: %j', (title) => {
    const list = readRis(toRis([link({ title }), link()]));
    expect(list).toHaveLength(2);
    expect(list[0]!.TI).toBe(title.replace(/\s+/g, ' ').trim());
  });
});

describe('what is never claimed', () => {
  it('no author and no handle, though the post has both', () => {
    const post = {
      id: '1', url: 'https://x.com/ana/status/1', text: 'read this', lang: 'en', createdAt: DAY, savedAt: DAY, capturedAt: DAY, updatedAt: DAY,
      author: { id: '1', name: 'Ana Rao', handle: 'ana_rao', avatar: '', verified: false },
      media: [], links: [{ url: 'https://arxiv.org/abs/2401.12345', display: '', domain: '' }], hashtags: [], mentions: [],
      metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 }, isReply: false, isNote: false, sources: ['bookmark'],
      category: 'ai', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 0, note: 'private note', facets: [],
    } as Bookmark;
    const { resources } = buildShelf([post]);
    expect(resources).toHaveLength(1);
    for (const text of [toBibtex(resources), toRis(resources)]) {
      expect(text).toContain('2401.12345');
      expect(text).not.toMatch(/ana.?rao|author|private note|^A[U1-4]/im);
    }
  });

  it('a year only where the number holds one', () => {
    expect([arxivYear('hep-th/9901001'), arxivYear('2401.12345'), arxivYear('hep-th/0703001'), arxivYear('2413.1'), arxivYear('nonsense')]).toEqual([1999, 2024, 2007, undefined, undefined]);
  });
});

describe('papers that were looked up', () => {
  const doi = (id: string, title = 'DOI ' + id) => link({ key: `doi:${id}`, type: 'paper', subtype: 'doi', id, url: `https://doi.org/${id}`, title, domain: 'doi.org' } as Partial<Citable>);
  const found = (id: string, p: Partial<PaperFacts>) => new Map([[id, { id, at: 1, kind: 'other', authors: [{ family: 'Rao', given: 'Ana' }], ...p } as PaperFacts]]);
  const both = (r: Citable, papers: Map<string, PaperFacts>) => {
    const [bib, ris] = [readBibtex(toBibtex([r, link()], papers)), readRis(toRis([r, link()], papers))];
    expect([bib.length, ris.length, bib[1]!.type, ris[1]!.TY]).toEqual([2, 2, 'misc', 'ELEC']);
    return { bib: bib[0]!, ris: ris[0]! };
  };

  it('a journal article', () => {
    const { bib, ris } = both(
      doi('10.1038/nature14539'),
      found('10.1038/nature14539', { kind: 'article', title: 'Deep learning', year: 2015, container: 'Nature', publisher: 'Springer', volume: '521', issue: '7553', pages: '436-444', authors: [{ family: 'LeCun', given: 'Yann' }, { family: 'Bengio', given: 'Yoshua' }] }),
    );
    expect(bib).toEqual({
      type: 'article',
      key: 'lecun2015deep',
      fields: { author: 'LeCun, Yann and Bengio, Yoshua', title: 'Deep learning', journal: 'Nature', volume: '521', number: '7553', pages: '436--444', year: '2015', doi: '10.1038/nature14539', url: 'https://doi.org/10.1038/nature14539', urldate: '2026-05-09' },
    });
    expect(ris).toEqual({ TY: 'JOUR', AU: 'LeCun, Yann / Bengio, Yoshua', TI: 'Deep learning', T2: 'Nature', PB: 'Springer', VL: '521', IS: '7553', SP: '436', EP: '444', PY: '2015', DO: '10.1038/nature14539', UR: 'https://doi.org/10.1038/nature14539', Y2: '2026/05/09/' });
  });

  it('an arXiv paper stays @misc with its number, also one with an old number', () => {
    const { bib, ris } = both(paper('1706.03762', 'arXiv 1706.03762'), found('10.48550/arxiv.1706.03762', { kind: 'preprint', title: 'Attention Is All You Need', year: 2017, publisher: 'arXiv' }));
    expect(bib).toMatchObject({ type: 'misc', key: 'rao2017attention', fields: { author: 'Rao, Ana', title: 'Attention Is All You Need', eprint: '1706.03762', year: '2017' } });
    expect(bib.fields).not.toHaveProperty('howpublished');
    expect(ris).toMatchObject({ TY: 'UNPB', AU: 'Rao, Ana', T2: 'arXiv', PY: '2017', AN: 'arXiv:1706.03762' });
    expect(both(paper('math.gt/0309136'), found('10.48550/arxiv.math/0309136', { kind: 'preprint' })).bib.fields.author).toBe('Rao, Ana');
  });

  it.each([
    ['proceedings', { container: 'Proc. X' }, 'inproceedings', 'CONF'],
    ['chapter', { container: 'A book', publisher: 'P' }, 'incollection', 'CHAP'],
    ['book', { publisher: 'P' }, 'book', 'BOOK'],
    ['thesis', { publisher: 'A university' }, 'phdthesis', 'THES'],
    ['report', { publisher: 'P' }, 'techreport', 'RPRT'],
    ['data', { publisher: 'Zenodo' }, 'misc', 'DATA'],
    ['software', { publisher: 'Zenodo' }, 'misc', 'COMP'],
    // What the type asks for is not there: no type.
    ['article', {}, 'misc', 'JOUR'],
    ['article', { container: 'J', year: undefined }, 'misc', 'JOUR'],
  ] as const)('%s with %j is @%s and %s', (kind, more, type, ty) => {
    const { bib, ris } = both(doi('10.1/x'.replace('10.1', '10.1234')), found('10.1234/x', { kind, year: 2020, ...more } as Partial<PaperFacts>));
    expect([bib.type, ris.TY]).toEqual([type, ty]);
  });

  it('names keep their parts, whatever is in them', () => {
    const authors: PaperAuthor[] = [
      { family: 'van der Waals', given: 'J. D.' }, { family: 'Müller', given: 'Jörg', suffix: 'Jr.' }, { name: 'The Research and Development Team, Inc.' }, { name: 'Suharto' },
      { family: 'Rock and Roll', given: 'A, B' }, { name: 'others' }, { family: '} and {Evil', given: '\\input{x} % &' }, { family: '山田', given: '太郎' }, ...NASTY.map((name) => ({ name })),
    ];
    const { bib, ris } = both(doi('10.1234/x'), found('10.1234/x', { authors }));
    expect(readNames(bib.fields.author!)).toEqual(authors.map((a) => (a.family ? [a.family, a.suffix, a.given].filter(Boolean) : [a.name])));
    expect(ris.AU!.split(' / ')).toHaveLength(authors.length);
    expect(ris.AU).toMatch(/^van der Waals, J\. D\. \/ Müller, Jörg, Jr\. \/ The Research/);
  });

  it.each(NASTY)('survives in every field: %s', (x) => {
    for (const kind of ['article', 'proceedings', 'chapter', 'book', 'thesis', 'report', 'other'] as const) {
      const { bib } = both(doi('10.1234/x'), found('10.1234/x', { kind, year: 2020, title: x, container: x, series: x, publisher: x, volume: x, issue: x, pages: x }));
      for (const [k, v] of Object.entries(bib.fields)) if (!/^(author|url|doi|urldate|year|type)$/.test(k)) expect(printed(v)).toBe(x);
    }
  });

  it('a thesis is not said to be a doctoral one', () => {
    // Without a type, every style prints "PhD thesis" for @phdthesis.
    expect(both(doi('10.1234/x'), found('10.1234/x', { kind: 'thesis', year: 2020, publisher: 'U' })).bib.fields.type).toBe('Thesis');
  });

  it('a retracted paper has a note', () => {
    const { bib, ris } = both(doi('10.1234/x'), found('10.1234/x', { kind: 'article', container: 'J', year: 2020, retracted: true }));
    expect([bib.fields.note, ris.N1]).toEqual(['Retracted', 'Retracted']);
  });

  it('a page elsewhere that only has a paper’s DOI in its address does not get its authors', () => {
    const at = (title: string, domain = 'evil.test') => ({ ...doi('10.1234/x', title), domain, url: `https://${domain}/doi/10.1234/x` }) as Citable;
    const nature = found('10.1234/x', { kind: 'article', title: 'Deep residual learning for image recognition', container: 'Nature Communications', year: 2020 });
    const has = (r: Citable) => /author/.test(toBibtex([r], nature));
    expect(has(at('Free coins for everyone who signs up today'))).toBe(false);
    for (const title of ['Deep Residual Learning', 'Image recognition with residuals', 'Nature Communications | Home page', 'DOI 10.1234/x', 'Article', 'हिंदी में गहन अधिगम के बारे में लेख']) expect(has(at(title)), title).toBe(true);
    // doi.org leads to the paper, whatever its card says.
    expect(has(at('Just a moment, checking your browser', 'doi.org'))).toBe(true);
  });

  it('one that was not found is written as before', () => {
    const list = [paper('1706.03762'), doi('10.1234/x')];
    const none = new Map([...found('10.1234/x', { authors: [], title: 'Never this' }), ...found('10.48550/arxiv.1706.03762', { authors: [] })]);
    expect([toBibtex(list, none), toRis(list, none)]).toEqual([toBibtex(list), toRis(list)]);
  });
});

/* 1.5.0: what a PhD student who writes in LaTeX asked for. */

const facts = (id: string, p: Partial<PaperFacts> = {}): PaperFacts => ({ id, at: 1, kind: 'article', authors: [{ family: 'Rao', given: 'Ana' }], ...p });
const known = (...ps: PaperFacts[]) => new Map(ps.map((p) => [p.id, p]));
const at = (doi: string, title = 'DOI ' + doi, more: Partial<Citable> = {}) => link({ key: `doi:${doi}`, type: 'paper', subtype: 'doi', id: doi, url: `https://doi.org/${doi}`, title, domain: 'doi.org', ...more } as Partial<Citable>);
const keysIn = (s: string) => readBibtex(s).map((e) => e.key);

describe('keys', () => {
  const keyFor = (author: PaperAuthor, title: string | undefined, year: number | undefined = 2020) => keysIn(toBibtex([at('10.1234/x', 'On the card of a link')], known(facts('10.1234/x', { authors: [author], title, year }))))[0];

  it.each([
    [{ family: 'Vaswani', given: 'A' }, 'Attention Is All You Need', 'vaswani2020attention'],
    [{ family: 'Bender', given: 'E' }, 'On the Dangers of Stochastic Parrots: Can Language Models Be Too Big? 🦜', 'bender2020dangers'],
    [{ family: 'Hérnández-Lobato', given: 'J' }, '“The” U-Net, again', 'hernandezlobato2020unet'],
    [{ family: 'Groß', given: 'X' }, '1000 genomes', 'gross2020genomes'],
    [{ family: 'Østergård', given: 'X' }, 'Łódź', 'ostergard2020lodz'],
    [{ family: 'van den Oord', given: 'A' }, 'WaveNet: A Generative Model', 'vandenoord2020wavenet'],
    [{ family: "Dell'Acqua", given: 'F' }, 'Navigating the Jagged Frontier', 'dellacqua2020navigating'],
    [{ family: 'McFowland III', given: 'E' }, 'How to do it', 'mcfowland2020'],
    [{ name: 'The ATLAS Collaboration' }, 'Observation of a new particle', 'atlas2020observation'],
    [{ name: 'Suharto' }, undefined, 'suharto2020'],
    // No Latin form: no wrong name, a key of the other kind.
    [{ family: '山田', given: '太郎' }, 'Deep Learning', 'card-link'],
  ] as Array<[PaperAuthor, string | undefined, string]>)('%j, %j: %s', (author, title, key) => {
    expect(keyFor(author, title)).toBe(key);
  });

  it('are readable without authors, in letters that LaTeX takes', () => {
    const k = (patch: Partial<Citable>) => citeKey(link(patch));
    expect(k({ type: 'paper', subtype: 'doi', id: '10.1145/3442188.3445922', title: 'On the Dangers of Stochastic Parrots', domain: 'dl.acm.org', key: 'doi:x' })).toBe('dangers-stochastic-parrots');
    expect(k({ type: 'paper', subtype: 'doi', id: '10.1145/3442188.3445922', title: 'DOI 10.1145/3442188.3445922', key: 'doi:x' })).toBe('doi-10.1145-3442188.3445922');
    expect(k({ type: 'paper', subtype: 'openreview', id: 'nZeVKeeFYf9', title: 'OpenReview paper' })).toBe('openreview-nZeVKeeFYf9');
    expect(k({ type: 'paper', subtype: 'ssrn', id: '4573321', title: 'SSRN paper' })).toBe('ssrn-4573321');
    expect(k({ type: 'paper', subtype: 'acl', id: 'n19-1423', title: classifyUrl('https://aclanthology.org/n19-1423.pdf')!.title })).toBe('acl-n19-1423');
    expect(k({ type: 'repo', subtype: 'github', id: 'facebook/react', title: 'facebook/react', domain: 'github.com' })).toBe('facebook-react');
    expect(k({ title: 'हिंदी शीर्षक' })).toMatch(/^example-[a-z0-9]{4}$/);
    for (const title of NASTY) expect(k({ title })).toMatch(/^[a-z0-9]+(-[a-z0-9]+)+$/);
  });

  it('two papers that would share a key are told apart in the same way in every file', () => {
    const a = facts('10.1234/a', { title: 'Deep learning', year: 2020, at: 10 });
    const b = facts('10.1234/b', { title: 'Deep nets', year: 2020, at: 20 });
    const all = known(b, a);
    const [A, B] = [at('10.1234/a'), at('10.1234/b')];
    expect(keysIn(toBibtex([A, B], all))).toEqual(['rao2020deep', 'rao2020deepb']);
    expect(keysIn(toBibtex([B, A], all))).toEqual(['rao2020deepb', 'rao2020deep']);
    expect(keysIn(toBibtex([B], all))).toEqual(['rao2020deepb']);
    // Links without authors: the one saved first keeps the short key.
    const [first, second] = [link({ key: 'web:1', title: 'Attention heads explained', firstSavedAt: 1 }), link({ key: 'web:2', title: 'Attention heads: explained', firstSavedAt: 2 })];
    const shelf = [second, first];
    const alone = keysIn(toBibtex([second], undefined, shelf));
    expect(alone[0]).toMatch(/^attention-heads-explained-[a-z0-9]{4}$/);
    expect(keysIn(toBibtex([first, second], undefined, shelf))).toEqual(['attention-heads-explained', alone[0]]);
  });

  it('do not differ in capitals alone', () => {
    const open = (id: string) => link({ key: `openreview:${id}`, type: 'paper', subtype: 'openreview', id, title: 'OpenReview paper' } as Partial<Citable>);
    const keys = keysIn(toBibtex([open('aBc'), open('AbC')]));
    expect(new Set(keys.map((k) => k.toLowerCase())).size).toBe(2);
  });

  it('one paper behind two links is one entry', () => {
    const acl = link({ key: 'acl:n19-1423', type: 'paper', subtype: 'acl', id: 'n19-1423', title: 'BERT', domain: 'aclanthology.org' } as Partial<Citable>);
    const papers = known(facts('10.18653/v1/n19-1423', { title: 'BERT: Pre-training', year: 2019 }));
    const list = [acl, at('10.18653/v1/n19-1423')];
    expect([readBibtex(toBibtex(list, papers)).length, readRis(toRis(list, papers)).length, citationCount(list, papers)]).toEqual([1, 1, 1]);
    expect(citationCount(list, new Map())).toBe(2);
  });
});

describe('capitals in a title', () => {
  const title = (s: string) => readBibtex(toBibtex([link({ title: s })]))[0]!.fields.title;
  it.each([
    ['LoRA: Low-Rank Adaptation of Large Language Models', '{LoRA}: Low-Rank Adaptation of Large Language Models'],
    ['U-Net: Convolutional Networks for Biomedical Image Segmentation', '{U-Net}: Convolutional Networks for Biomedical Image Segmentation'],
    ['BERT: Pre-training of Deep Bidirectional Transformers', '{BERT}: Pre-training of Deep Bidirectional Transformers'],
    ['A Survey of NLP (and GPT-4) in 3D', 'A Survey of {NLP} (and {GPT-4}) in {3D}'],
    ['Auto-Encoding Variational Bayes', 'Auto-Encoding Variational {Bayes}'],
    ['Vitamin C and R&D in C++', 'Vitamin {C} and {R\\&D} in {C++}'],
    ['Measuring poverty from satellite images in Kenya and Ghana', 'Measuring poverty from satellite images in {Kenya} and {Ghana}'],
    ['Reading the news: How people in Kenya follow local politics', 'Reading the news: How people in {Kenya} follow local politics'],
    ['Attention Is All You Need', 'Attention Is All You Need'],
    ['DEEP LEARNING FOR ALL', 'DEEP LEARNING FOR ALL'],
  ])('%s', (s, tex) => {
    expect(title(s)).toBe(tex);
    expect(printed(tex)).toBe(s);
  });
});

describe('types of entry', () => {
  const entry = (r: Citable, p: PaperFacts) => readBibtex(toBibtex([r], known(p)))[0]!;
  it('a preprint on arXiv has its class; one that was looked up in 1.4.0 has none', () => {
    const id = '10.48550/arxiv.2106.09685';
    expect(entry(paper('2106.09685'), facts(id, { kind: 'preprint', primaryClass: 'cs.CL' }))).toMatchObject({ type: 'misc', fields: { eprint: '2106.09685', archivePrefix: 'arXiv', primaryClass: 'cs.CL' } });
    expect(entry(paper('2106.09685'), facts(id, { kind: 'preprint' })).fields).not.toHaveProperty('primaryClass');
  });
  it('a paper in the ACL Anthology is @inproceedings with its DOI, which is there only once a registry knew it', () => {
    const r = link({ key: 'acl:n19-1423', type: 'paper', subtype: 'acl', id: 'n19-1423', url: 'https://aclanthology.org/N19-1423/', title: 'BERT', domain: 'aclanthology.org' } as Partial<Citable>);
    expect(entry(r, facts('10.18653/v1/n19-1423', { kind: 'proceedings', year: 2019, title: 'BERT: Pre-training', container: 'Proc. of NAACL', pages: '4171-4186' }))).toMatchObject({ type: 'inproceedings', key: 'rao2019bert', fields: { booktitle: 'Proc. of NAACL', pages: '4171--4186', doi: '10.18653/v1/N19-1423' } });
    expect(toBibtex([r])).not.toContain('10.18653');
  });
  it('SSRN is named, not the company that owns it', () => {
    const r = link({ key: 'ssrn:4573321', type: 'paper', subtype: 'ssrn', id: '4573321', title: 'SSRN paper', domain: 'papers.ssrn.com' } as Partial<Citable>);
    expect(entry(r, facts('10.2139/ssrn.4573321', { kind: 'preprint', publisher: 'Elsevier BV' }))).toMatchObject({ type: 'misc', fields: { howpublished: 'SSRN', doi: '10.2139/ssrn.4573321' } });
    expect(readRis(toRis([r], known(facts('10.2139/ssrn.4573321', { kind: 'preprint', publisher: 'Elsevier BV' }))))[0]).toMatchObject({ TY: 'UNPB', PB: 'SSRN' });
  });
  it('a conference paper that Springer registers as a chapter is one; a chapter stays one', () => {
    const chapter = (container: string) => entry(at('10.1234/x'), facts('10.1234/x', { kind: 'chapter', year: 2015, container, publisher: 'Springer' })).type;
    for (const c of ['Medical Image Computing and Computer-Assisted Intervention – MICCAI 2015', 'Computer Vision – ECCV 2014', 'Proceedings of X', "Advances in Cryptology — CRYPTO '99"]) expect(chapter(c), c).toBe('inproceedings');
    for (const c of ['Handbook of Statistics', 'The Economy since 2008']) expect(chapter(c), c).toBe('incollection');
  });
});
