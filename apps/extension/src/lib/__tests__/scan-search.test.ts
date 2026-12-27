import { describe, expect, it } from 'vitest';
import { SearchIndex, tokenize } from '../scan-search';
import type { Bookmark } from '../types';

function bm(id: string, text: string, extra: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    url: '',
    text,
    lang: 'en',
    createdAt: 0,
    author: { id: '1', name: 'Maya Chen', handle: 'mayabuilds', avatar: '', verified: false },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    savedAt: 0,
    capturedAt: 0,
    updatedAt: 1,
    category: 'other',
    categorySource: 'rule',
    tags: [],
    collections: [],
    starred: 0,
    archived: 0,
    read: 0,
    note: '',
    facets: [],
    ...extra,
  };
}

describe('scan search', () => {
  const idx = new SearchIndex();
  idx.sync([
    bm('a', 'Design systems are a product, not a project'),
    bm('b', 'The redesign shipped today'),
    bm('c', 'Typography rules for interfaces', { tags: ['design'] }),
    bm('d', 'Unrelated post about sleep', { note: 'great design notes' }),
    bm('e', 'Cooking pasta', { author: { id: '2', name: 'Design Daily', handle: 'designdaily', avatar: '', verified: false } }),
  ]);

  it('finds whole words, prefixes, substrings, tags, notes and authors', () => {
    const r = idx.search('design');
    expect([...r.keys()].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('ranks author and whole-word matches above in-word matches', () => {
    const r = idx.search('design');
    expect(r.get('e')!).toBeGreaterThan(r.get('b')!);
    expect(r.get('a')!).toBeGreaterThan(r.get('b')!);
  });

  it('requires every term (AND) and falls back to OR', () => {
    expect([...idx.search('design product').keys()]).toEqual(['a']);
    expect(idx.search('pasta typography').size).toBe(2);
  });

  it('picks up edits via updatedAt', () => {
    const list = [bm('x', 'first version')];
    const i2 = new SearchIndex();
    i2.sync(list);
    expect(i2.search('version').size).toBe(1);
    i2.sync([bm('x', 'renamed entirely', { updatedAt: 2 })]);
    expect(i2.search('version').size).toBe(0);
    expect(i2.search('renamed').size).toBe(1);
  });

  it('tokenizes punctuation away but keeps handles and hashtags', () => {
    expect(tokenize('  "Design", #react @maya!  ')).toEqual(['design', '#react', '@maya']);
  });
});

describe('ranking and query words', () => {
  const chef = { id: '9', name: 'Chai Kitchen', handle: 'demo_chai_kitchen', avatar: '', verified: false };
  const posts = [
    bm('chai', 'Masala chai break, trained my palate', { author: chef }),
    bm('onchain', 'Stablecoin rails are moving onchain'),
    bm('ai1', 'Open weights AI models are catching up'),
    bm('ai2', 'Notes on AI agents and RAG pipelines'),
    bm('aid', 'First aid kits for hikers'),
    bm('llm', 'Fine-tuning tips', { tags: ['llm'] }),
    bm('rag', 'RAG done right'),
    bm('both', 'LLM plus RAG: a field guide'),
  ];
  const idx = new SearchIndex();
  idx.sync(posts);
  const ids = (q: string) => [...idx.search(q).keys()];
  const ranked = (q: string) => [...idx.search(q).entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);

  it('matches short words only at a word start ("ai" is not "chai" or "onchain")', () => {
    expect(ids('ai').sort()).toEqual(['ai1', 'ai2', 'aid']);
    // Whole words rank above prefixes.
    expect(ranked('ai').slice(0, 2).sort()).toEqual(['ai1', 'ai2']);
    expect(ranked('ai')[2]).toBe('aid');
  });

  it('lets longer words match inside words', () => {
    expect(ids('chain').sort()).toEqual(['onchain']);
  });

  it('finds tags written with or without #', () => {
    expect(ids('#llm')).toEqual(['llm']);
    expect(ids('llm').sort()).toEqual(['both', 'llm']);
  });

  it('treats "and" / "or" as joiners, and OR as match-any', () => {
    expect(ids('llm and rag')).toEqual(['both']);
    expect(ids('llm or rag')).toEqual(['both']);
    expect(ids('llm OR rag').sort()).toEqual(['ai2', 'both', 'llm', 'rag']);
    expect(idx.search('llm OR rag').partial).toBe(false);
    expect(ids('and')).toEqual(['ai2']);
  });

  it('finds the same word written in the other script, below exact matches', () => {
    const cross = new SearchIndex();
    cross.sync([
      bm('hi', 'विराट कोहली का 50वां वनडे शतक, क्रिकेट का जश्न'),
      bm('en', 'Cricket season is back'),
      bm('hing', 'Kohli ki century dekhi?'),
      bm('sip', 'SIP kitne ka shuru karein'),
      bm('mkt', 'मार्केटिंग के 5 नियम'),
    ]);
    const ranked = (q: string) => [...cross.search(q).entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    expect(ranked('cricket')).toEqual(['en', 'hi']);
    expect(ranked('क्रिकेट')).toEqual(['hi', 'en']);
    expect(ranked('kohli').sort()).toEqual(['hi', 'hing']);
    expect(ranked('विराट')).toEqual(['hi']);
    expect(ranked('virat')).toEqual(['hi']);
    expect(ranked('एसआईपी')).toEqual(['sip']);
    // Loanwords match by consonant skeleton even without a dictionary entry.
    expect(ranked('marketing')).toEqual(['mkt']);
  });

  it('flags results that only match some of the words', () => {
    const r = idx.search('hikers weights');
    expect([...r.keys()].sort()).toEqual(['ai1', 'aid']);
    expect(r.partial).toBe(true);
    expect(idx.search('weights').partial).toBe(false);
  });

  it('a question is about its subject: who says it, and that they do, is not looked for', () => {
    const asked = new SearchIndex();
    asked.sync([bm('lead', 'I ran the plant at Harlow. The 2019 lead results were thrown out and resampled.'), bm('say', 'People say sourdough is hard. Write it down.')]);
    for (const q of ['What did people say about lead results thrown out and resampled?', 'which posts mention harlow?', 'who wrote about lead results', 'did anyone talk about resampled lead', 'what does the plant say about lead', 'logon ne harlow ke baare mein kya kaha', 'लोगों ने harlow के बारे में क्या कहा']) {
      const hits = asked.search(q);
      expect([q, [...hits.keys()], hits.partial]).toEqual([q, ['lead'], false]);
    }
    // As a subject they are looked for.
    expect([...asked.search('people say').keys()]).toEqual(['say']);
    expect(asked.search('how to write lead results').partial).toBe(true);
  });
});
