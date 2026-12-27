/** "Look up authors": what is read from Crossref and DataCite, what is sent to them, and what is remembered. Never asks the network. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { db } from '../db';
import { paperDoi, readCrossref, readDatacite } from '../paper-facts';
import { doisOf, GAP_MS, knownPapers, lookUpPapers, toAsk } from '../paper-lookup';
import { classifyUrl } from '../resources';
import { announceWipe } from '../wipe-signal';

/* As the services answered on 27 December 2026, shortened. */
const NATURE = { status: 'ok', message: { DOI: '10.1038/nature14539', type: 'journal-article', title: ['Deep learning'], 'container-title': ['Nature'], publisher: 'Springer Science and Business Media LLC', volume: '521', issue: '7553', page: '436-444', issued: { 'date-parts': [[2015, 5, 27]] }, author: [{ given: 'Yann', family: 'LeCun', sequence: 'first', affiliation: [] }, { given: 'Yoshua', family: 'Bengio' }, { given: 'Geoffrey', family: 'Hinton' }] } };
const ATTENTION = { data: { id: '10.48550/arxiv.1706.03762', attributes: { doi: '10.48550/arxiv.1706.03762', titles: [{ title: 'Attention Is All You Need' }], container: {}, publisher: 'arXiv', publicationYear: 2017, types: { resourceTypeGeneral: 'Preprint' }, creators: [{ name: 'Vaswani, Ashish', nameType: 'Personal', givenName: 'Ashish', familyName: 'Vaswani' }, { name: 'Shazeer, Noam', nameType: 'Personal', givenName: 'Noam', familyName: 'Shazeer' }] } } };
const crossref = (m: object) => readCrossref({ message: { DOI: 'x', type: 'journal-article', ...m } }, 'x', 1)!;
const datacite = (a: object) => readDatacite({ data: { attributes: { doi: 'x', ...a } } }, 'x', 1)!;

describe('the DOI of a link', () => {
  it('is its own, or the one arXiv gives, without the class of an old number', () => {
    expect(paperDoi({ subtype: 'doi', id: '10.1038/Nature14539' })).toBe('10.1038/nature14539');
    expect(paperDoi({ subtype: 'arxiv', id: '1706.03762' })).toBe('10.48550/arxiv.1706.03762');
    expect(paperDoi({ subtype: 'arxiv', id: 'math.gt/0309136' })).toBe('10.48550/arxiv.math/0309136');
  });
  it('is not there for other links, or for what would be another address', () => {
    for (const id of ['10.1234/..', '10.1234/.', '10.1234/', '10.1234/a b', '../x', `10.1234/${'x'.repeat(400)}`, undefined]) expect(paperDoi({ subtype: 'doi', id })).toBeUndefined();
    expect(paperDoi({ subtype: 'github', id: '10.1234/x' })).toBeUndefined();
  });
});

describe('the DOI that a site makes of its own number', () => {
  const of = (url: string) => paperDoi(classifyUrl(url)!);
  it.each([
    ['https://aclanthology.org/N19-1423/', '10.18653/v1/n19-1423'],
    ['https://www.aclweb.org/anthology/N19-1423.pdf', undefined],
    ['https://aclanthology.org/2020.acl-main.747.pdf', '10.18653/v1/2020.acl-main.747'],
    ['https://aclanthology.org/2023.findings-emnlp.12v2.pdf', '10.18653/v1/2023.findings-emnlp.12'],
    ['https://aclanthology.org/D14-1162/', '10.3115/v1/d14-1162'],
    ['https://aclanthology.org/P15-1001/', '10.3115/v1/p15-1001'],
    ['https://aclanthology.org/D15-1166/', '10.18653/v1/d15-1166'],
    // No DOI made of the number: older, journals, LREC and COLING.
    ...['P02-1040', 'Q19-1026', 'J93-2004', 'L18-1001', 'C18-1001', '2020.tacl-1.54', '2020.lrec-1.1', '2020.coling-main.1', '2024.lrec-main.1'].map((id): [string, undefined] => [`https://aclanthology.org/${id}/`, undefined]),
    ['https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4573321', '10.2139/ssrn.4573321'],
    ['https://ssrn.com/abstract=4573321', '10.2139/ssrn.4573321'],
    ['https://papers.ssrn.com/sol3/papers.cfm?abstract_id=../../x', undefined],
    ['https://openreview.net/forum?id=nZeVKeeFYf9', undefined],
  ])('%s: %s', (url, doi) => {
    expect(of(url)).toBe(doi);
  });
});

describe('reading Crossref', () => {
  it('an article', () => {
    expect(readCrossref(NATURE, '10.1038/nature14539', 5)).toEqual({
      id: '10.1038/nature14539', at: 5, kind: 'article', title: 'Deep learning', year: 2015, container: 'Nature', publisher: 'Springer Science and Business Media LLC', volume: '521', issue: '7553', pages: '436-444',
      authors: [{ family: 'LeCun', given: 'Yann' }, { family: 'Bengio', given: 'Yoshua' }, { family: 'Hinton', given: 'Geoffrey' }],
    });
  });
  it('a chapter in a series, a preprint, and a book', () => {
    expect(crossref({ type: 'book-chapter', 'container-title': ['Lecture Notes in Computer Science', 'MICCAI 2015'] })).toMatchObject({ kind: 'chapter', series: 'Lecture Notes in Computer Science', container: 'MICCAI 2015' });
    expect(crossref({ type: 'posted-content', publisher: 'openRxiv', institution: [{ name: 'bioRxiv' }], 'container-title': [] })).toMatchObject({ kind: 'preprint', publisher: 'bioRxiv' });
    expect(crossref({ type: 'book', 'container-title': ['Springer Series in Statistics'], publisher: 'Springer' })).toMatchObject({ kind: 'book', series: 'Springer Series in Statistics' });
  });
  it('groups, single names, accents and suffixes', () => {
    expect(crossref({ author: [{ name: 'ATLAS Collaboration' }, { family: 'Suharto' }, { given: 'Prince' }, { family: 'Müller', given: 'Jörg', suffix: 'Jr.' }, {}, null, 7, 'x'] }).authors).toEqual([{ name: 'ATLAS Collaboration' }, { name: 'Suharto' }, { name: 'Prince' }, { family: 'Müller', given: 'Jörg', suffix: 'Jr.' }]);
  });
  it.each([
    ['Engineering a Reduced\n                    <i>Escherichia coli</i>\n                    Genome', 'Engineering a Reduced Escherichia coli Genome'],
    ['Discovery &amp; Data Mining', 'Discovery & Data Mining'],
    ['&lt;i&gt;p&lt;/i&gt;53 &amp;lt;b&amp;gt;x', 'p53 x'],
    ['H<sub>2</sub>O at 5 &lt; T &#x2013; <mml:math xmlns:mml="http://x"><mml:mi>k</mml:mi></mml:math>', 'H2O at 5 < T – k'],
    ['<img src=x onerror="a()">Hi\u0000\u202e', '<img src=x onerror="a()">Hi'],
    ['&#0;&#x110000;&constructor;', '&#0;&#x110000;&constructor;'],
  ])('a title %j is plain words', (title, plain) => {
    expect(crossref({ title: [title] }).title).toBe(plain);
  });
  it('leaves out what is missing, of a wrong type or far too long', () => {
    expect(crossref({ type: 'constructor', title: 'no list', author: 'x', issued: { 'date-parts': [[null]] }, volume: { a: 1 }, 'container-title': [7, ['x']], publisher: 'x'.repeat(5000), page: '' })).toEqual({ id: 'x', at: 1, kind: 'other', authors: [], container: '7' });
    for (const y of [99, 20155, '2015a', -1, 2015.5, {}]) expect(crossref({ issued: { 'date-parts': [[y]] } })).not.toHaveProperty('year');
    expect(crossref({ author: Array.from({ length: 20_001 }, () => ({ family: 'A', given: 'B' })) }).authors).toEqual([]);
    for (const bad of [null, 'x', 7, [], {}, { message: null }, { message: [] }, { message: 'Resource not found.' }]) expect(readCrossref(bad, 'x', 1)).toBeUndefined();
  });
  it('a hostile title does not take long', () => {
    const t0 = performance.now();
    for (const s of ['<a '.repeat(2600), `<a ${'x="" '.repeat(1500)}`, '&'.repeat(8000), `<a${' '.repeat(7900)}`]) crossref({ title: [s] });
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe('reading DataCite', () => {
  it('an arXiv paper', () => {
    expect(readDatacite(ATTENTION, '10.48550/arxiv.1706.03762', 5)).toEqual({ id: '10.48550/arxiv.1706.03762', at: 5, kind: 'preprint', title: 'Attention Is All You Need', year: 2017, publisher: 'arXiv', authors: [{ family: 'Vaswani', given: 'Ashish' }, { family: 'Shazeer', given: 'Noam' }] });
  });
  it('groups that are called persons, names in one piece, a publisher as an object, a year as text', () => {
    expect(
      datacite({
        creators: [{ name: 'The pandas development team', nameType: 'Personal', familyName: 'The pandas development team' }, { name: 'OpenAI', nameType: 'Personal', familyName: 'OpenAI' }, { name: 'Rao, Ana', nameType: 'Personal' }, { name: 'Univ. of X, Y', nameType: 'Organizational' }, { name: 'Acme, Inc.' }],
        publisher: { name: 'Zenodo' }, publicationYear: '2026', types: { resourceTypeGeneral: 'Software' },
      }),
    ).toMatchObject({ kind: 'software', publisher: 'Zenodo', year: 2026, authors: [{ name: 'The pandas development team' }, { name: 'OpenAI' }, { family: 'Rao', given: 'Ana' }, { name: 'Univ. of X, Y' }, { name: 'Acme, Inc.' }] });
    expect(readDatacite({ errors: [{ status: '404' }] }, 'x', 1)).toBeUndefined();
  });
});

describe('the class of an arXiv paper', () => {
  const ID = '10.48550/arxiv.2106.09685';
  const read = (subjects: unknown, id = ID) => readDatacite({ data: { attributes: { doi: id, subjects } } }, id, 1)!.primaryClass;
  // As DataCite answered on 27 December 2026: the class it was submitted to comes first, not the first of the alphabet.
  const LORA = [{ lang: 'en', subject: 'Computation and Language (cs.CL)', subjectScheme: 'arXiv' }, { lang: 'en', subject: 'Artificial Intelligence (cs.AI)', subjectScheme: 'arXiv' }, { subject: 'FOS: Computer and information sciences', subjectScheme: 'Fields of Science and Technology (FOS)' }];
  it('is the first one arXiv names', () => {
    expect(read(LORA)).toBe('cs.CL');
    expect(read([{ subject: 'High Energy Physics - Theory (hep-th)', subjectScheme: 'arXiv' }])).toBe('hep-th');
    expect(read(LORA.slice(2))).toBeUndefined();
    expect(read(LORA, '10.5281/zenodo.1')).toBeUndefined();
    for (const bad of [null, 'x', [null], [{ subjectScheme: 'arXiv' }], [{ subject: 'x (}\\evil)', subjectScheme: 'arXiv' }]]) expect(read(bad)).toBeUndefined();
  });
});

describe('an answer that is not what it seems', () => {
  it('is about another paper: no answer. Capitals make no difference', () => {
    expect(readCrossref(NATURE, '10.1038/nature14538', 1)).toBeUndefined();
    expect(readDatacite(ATTENTION, '10.48550/arxiv.1706.03761', 1)).toBeUndefined();
    expect(readCrossref({ message: { DOI: '10.1002/(SICI)1' } }, '10.1002/(sici)1', 1)).toBeDefined();
  });
  it('":unav" and its like are not a name, a title or a publisher', () => {
    for (const x of [':unav', '(:unav)', ':Unkn', '(:unkn) unknown', ':null', ':tba']) {
      expect(datacite({ creators: [{ name: x }], titles: [{ title: x }], publisher: x })).toEqual({ id: 'x', at: 1, kind: 'other', authors: [] });
    }
    expect(datacite({ creators: [{ name: ':nullsoft' }] }).authors).toHaveLength(1);
  });
  it('a list with a name that cannot be read is not given as the whole list', () => {
    expect(crossref({ author: [{ family: 'A', given: 'B' }, { name: 'x'.repeat(400) }] }).authors).toEqual([]);
    for (const n of [250, 350, 900]) expect(crossref({ author: [{ family: 'A', given: 'B'.repeat(n) }] }).authors).toEqual(n > 300 ? [] : [{ family: 'A', given: 'B'.repeat(n) }]);
    expect(datacite({ creators: [{ name: 'A' }, { name: 'x'.repeat(4000) }] }).authors).toEqual([]);
  });
  it('a subtitle belongs to the title', () => {
    expect(crossref({ title: ['Optuna'], subtitle: ['A Next-generation Framework'] }).title).toBe('Optuna: A Next-generation Framework');
    expect(crossref({ title: ['Why?'], subtitle: ['Because'] }).title).toBe('Why? Because');
    expect(crossref({ title: ['Optuna: a framework'], subtitle: ['A Framework'] }).title).toBe('Optuna: a framework');
    expect(crossref({ title: ['Optuna'], subtitle: [] }).title).toBe('Optuna');
  });
  it('"n/a-n/a" and "no-no" are not pages', () => {
    for (const page of ['n/a-n/a', 'n/a', 'no-no', 'N/A–N/A', '0-0']) expect(crossref({ page })).not.toHaveProperty('pages');
    expect(crossref({ page: 'n/a-n/a', 'article-number': 'e12' }).pages).toBe('e12');
  });
  it('a paper that was retracted says so', () => {
    expect(crossref({ 'updated-by': [{ type: 'correction' }, { type: 'retraction', DOI: '10.1/y' }] }).retracted).toBe(true);
    for (const x of [undefined, 'retraction', [{ type: 'correction' }], [null]]) expect(crossref({ 'updated-by': x })).not.toHaveProperty('retracted');
  });
});

/* Asking */

let asked: Array<{ url: string; init: RequestInit; at: number }> = [];
type Reply = (url: string, init: RequestInit) => Response | Promise<Response>;
const serve = (reply: Reply) =>
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    asked.push({ url, init, at: Date.now() });
    return reply(url, init);
  });
const real: Reply = (url) => (url.includes('crossref.org') ? (url.endsWith('10.1038/nature14539') ? Response.json(NATURE) : new Response('Resource not found.', { status: 404 })) : url.includes('arxiv.1706.03762') ? Response.json(ATTENTION) : new Response('{}', { status: 404 }));
/** The same answer for any arXiv number. */
const arxivFor = (url: string) => Response.json({ data: { attributes: { ...ATTENTION.data.attributes, doi: decodeURIComponent(url.split('/dois/')[1]!) } } });
const look = (dois: string[], signal = new AbortController().signal, onProgress?: (d: number, t: number) => void) => lookUpPapers(dois, { signal, onProgress });

beforeEach(async () => {
  fakeBrowser.reset();
  asked = [];
  await db.papers.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('looking papers up', () => {
  const ATT = '10.48550/arxiv.1706.03762';
  const NAT = '10.1038/nature14539';

  it('asks the right service, remembers the answers, and does not ask twice', async () => {
    serve(real);
    const seen: string[] = [];
    expect(await look([ATT, NAT, '10.5555/none'], undefined, (d, t) => seen.push(`${d}/${t}`))).toEqual({ failed: 0, cancelled: false });
    expect(asked.map((a) => a.url).sort()).toEqual([
      'https://api.crossref.org/works/10.1038/nature14539',
      'https://api.crossref.org/works/10.5555/none',
      'https://api.datacite.org/dois/10.48550/arxiv.1706.03762',
      'https://api.datacite.org/dois/10.5555/none',
    ]);
    expect(seen).toEqual(['0/3', '1/3', '2/3', '3/3']);
    const known = await knownPapers([ATT, NAT, '10.5555/none']);
    expect([...known.values()].map((p) => p.authors.length)).toEqual([2, 3, 0]);
    expect(await look([ATT, NAT, '10.5555/none'])).toEqual({ failed: 0, cancelled: false });
    expect(asked).toHaveLength(4);
    // Not found: worth asking again after a month. Found: never.
    expect(toAsk([ATT, NAT, '10.5555/none'], known, Date.now() + 40 * 86_400_000)).toEqual(['10.5555/none']);
  });

  it('sends the DOI and nothing else', async () => {
    serve(real);
    const links = [{ subtype: 'arxiv', id: '1706.03762', title: 'SECRET title', url: 'https://x.test/SECRET' }, { subtype: 'arxiv', id: '1706.03762' }, { subtype: 'web', id: 'SECRET' }, { subtype: 'doi', id: '10.1002/(sici)1097/x?y#z<1::a>&b=ü' }];
    await look(doisOf(links));
    expect(asked).toHaveLength(3);
    for (const { url, init } of asked) {
      expect(url).not.toMatch(/SECRET/);
      const { signal, ...rest } = init;
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(rest).toEqual({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
      const u = new URL(url);
      expect([u.search, u.hash]).toEqual(['', '']);
      expect(decodeURIComponent(u.pathname)).toMatch(/^\/(works|dois)\/10\.\d+\/\S+$/);
    }
    expect(asked.some((a) => decodeURIComponent(a.url).endsWith('/works/10.1002/(sici)1097/x?y#z<1::a>&b=ü'))).toBe(true);
  });

  it('starts fewer than five requests a second, two at a time', async () => {
    let open = 0;
    let most = 0;
    serve(async (url) => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 700));
      open--;
      return arxivFor(url);
    });
    await look(Array.from({ length: 6 }, (_, i) => `10.48550/arxiv.2401.0000${i}`));
    expect(most).toBe(2);
    const gaps = asked.slice(1).map((a, i) => a.at - asked[i]!.at);
    // A timer may fire a little early.
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(GAP_MS - 20);
  }, 15_000);

  it('a cancel ends the requests on their way, and what was found stays', async () => {
    const ctrl = new AbortController();
    serve((url, init) => (url.includes('1706.03762') ? Response.json(ATTENTION) : new Promise((_, no) => init.signal!.addEventListener('abort', () => no(init.signal!.reason as Error)))));
    const done = look([ATT, '10.48550/arxiv.2', '10.48550/arxiv.3', '10.48550/arxiv.4'], ctrl.signal);
    await vi.waitFor(async () => expect([asked.length, await db.papers.count()]).toEqual([3, 1]), { timeout: 4000 });
    ctrl.abort();
    expect(await done).toEqual({ failed: 3, cancelled: true });
    expect(asked).toHaveLength(3);
    expect(await db.papers.count()).toBe(1);
  });

  it('says nothing about progress after a cancel, wherever it was', async () => {
    serve(arxivFor);
    for (const when of ['reading what is known', 'storing an answer']) {
      const ctrl = new AbortController();
      const said: string[] = [];
      const spy =
        when === 'storing an answer'
          ? vi.spyOn(db.papers, 'put').mockImplementation((async () => ctrl.abort()) as never)
          : vi.spyOn(db.papers, 'bulkGet').mockImplementation((async () => (ctrl.abort(), [])) as never);
      const r = await look([ATT], ctrl.signal, (d, t) => said.push(`${ctrl.signal.aborted ? 'late ' : ''}${d}/${t}`));
      spy.mockRestore();
      expect(r.cancelled).toBe(true);
      expect(said.filter((x) => x.startsWith('late'))).toEqual([]);
    }
  });

  it('with a full disk it stops at once and says that it was the disk', async () => {
    serve(arxivFor);
    vi.spyOn(db.papers, 'put').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    const dois = Array.from({ length: 20 }, (_, i) => `10.48550/arxiv.2401.${10000 + i}`);
    expect(await look(dois)).toEqual({ failed: 20, cancelled: false, notKept: true });
    expect(asked.length).toBeLessThanOrEqual(3);
  });

  it('an answer about another paper is not kept as this one’s', async () => {
    serve((url) => Response.json(url.includes('crossref') ? NATURE : ATTENTION));
    await look(['10.1234/other']);
    expect((await knownPapers(['10.1234/other'])).get('10.1234/other')?.authors).toEqual([]);
  });

  it('without a connection it gives up after a few, and remembers nothing', async () => {
    serve(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await look(Array.from({ length: 40 }, (_, i) => `10.1234/${i}`))).toEqual({ failed: 40, cancelled: false });
    expect(asked.length).toBeLessThanOrEqual(6);
    expect(await db.papers.count()).toBe(0);
  });

  it('a server error is not "not found"; "too many requests" is waited out', async () => {
    let n = 0;
    serve((url) => (url.includes('/500') ? new Response('', { status: 500 }) : n++ ? Response.json(NATURE) : new Response('', { status: 429, headers: { 'retry-after': '1' } })));
    expect(await look(['10.1234/500', NAT])).toEqual({ failed: 1, cancelled: false });
    expect((await knownPapers([NAT, '10.1234/500'])).size).toBe(1);
    const nat = asked.filter((a) => a.url.endsWith(NAT));
    expect(nat).toHaveLength(2);
    expect(nat[1]!.at - nat[0]!.at).toBeGreaterThanOrEqual(980);
  });

  it('an answer without end, or one that is not JSON, is no answer', async () => {
    let sent = 0;
    const flood = () => new Response(new ReadableStream({ pull: (c) => void (c.enqueue(new Uint8Array(1_000_000)), (sent += 1)) }));
    serve((url) => (url.includes('crossref') ? flood() : new Response('<html>')));
    expect(await look(['10.1234/x', ATT])).toEqual({ failed: 2, cancelled: false });
    expect(sent).toBeLessThan(20);
    expect(await db.papers.count()).toBe(0);
  });

  it('"Delete everything" ends it, and an answer on its way is not kept', async () => {
    serve(async (url) => {
      await new Promise((r) => setTimeout(r, 100));
      return arxivFor(url);
    });
    const done = look([ATT, '10.48550/arxiv.2']);
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
    announceWipe();
    expect(await done).toMatchObject({ cancelled: true });
    expect(await db.papers.count()).toBe(0);
  });
});
