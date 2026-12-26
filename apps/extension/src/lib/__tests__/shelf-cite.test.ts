/**
 * Citations, read back by strict readers written for these tests from the rules of the formats, not from the code
 * that writes them. BibTeX: braces are counted even after a backslash, values are brace-delimited, keys have no
 * special characters. RIS: "XX  - value" lines ending in CRLF, TY first, ER last.
 */
import { describe, expect, it } from 'vitest';
import { buildShelf } from '../resources';
import { arxivYear, citeKey, toBibtex, toRis, type Citable } from '../shelf-cite';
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
/** What TeX prints for a field; anything it would trip over is an error. */
function printed(s: string): string {
  let out = '';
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
    } else {
      if (/[\\{}#$%&_~^]/.test(s[i]!)) throw new Error(`unescaped ${s[i]} in ${s}`);
      out += s[i++];
    }
  }
  return out;
}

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
      if (tag in open) throw new Error(`${tag} twice`);
      open[tag] = value;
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
    expect(readBibtex(toBibtex([link()]))).toEqual([{ type: 'misc', key: expect.stringMatching(/^example-a-title-[a-z0-9]{4}$/), fields: { title: 'A title', howpublished: 'example.com', url: 'https://example.com/a', urldate: '2026-05-09' } }]);
  });

  it('reads an arXiv paper’s number and year from its address', () => {
    expect(readBibtex(toBibtex([paper('1706.03762')]))[0]).toEqual({
      type: 'misc',
      key: 'arxiv-1706.03762',
      fields: { title: 'Attention Is All You Need', year: '2017', eprint: '1706.03762', archivePrefix: 'arXiv', url: 'https://arxiv.org/abs/1706.03762', urldate: '2026-05-09' },
    });
    expect(readBibtex(toBibtex([paper('math.gt/0309136')]))[0]).toMatchObject({ key: 'arxiv-math.gt-0309136', fields: { eprint: 'math.GT/0309136', year: '2003' } });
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
