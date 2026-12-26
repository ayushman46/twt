/** One block per defect found in the December 2026 search review, so that none of them comes back. */
import { describe, expect, it } from 'vitest';
import { equivalentsOf, sameSound, soundOf } from '../crossscript';
import { applyOperators, isEmptyQuery, operatorCount, oneEditApart, parseDate, parseQuery, queryWarnings, resolveByName } from '../query';
import type { FilterContext } from '../query';
import { SearchIndex, tokenize } from '../scan-search';
import type { Bookmark, Collection } from '../types';
import { extraBookmark } from './eval/search-data';

let n = 0;
const bm = (id: string, text: string, extra: Partial<Bookmark> = {}): Bookmark => ({ ...extraBookmark({ id, text }, n++), author: { id: 'u', name: 'Maya', handle: 'zz_maya', avatar: '', verified: false }, ...extra });
const col = (id: string, name: string): Collection => ({ id, name, emoji: '', color: '', createdAt: 0, order: 0 });
const ctx: FilterContext = {
  categories: [{ id: 'ai', name: 'AI & ML' } as FilterContext['categories'][number], { id: 'design', name: 'Design & UI' } as FilterContext['categories'][number]],
  collections: [col('c2', 'Work ideas'), col('c1', 'Work')],
};
const run = (list: Bookmark[], q: string, c = ctx) => applyOperators(list, parseQuery(q), c).map((b) => b.id);
const find = (list: Bookmark[], q: string) => {
  const ix = new SearchIndex();
  ix.sync(list);
  return ix.search(q);
};
const ranked = (list: Bookmark[], q: string) => [...find(list, q)].sort((a, b) => b[1] - a[1]).map(([id]) => id);

describe('search-1: a minus turns every operator round', () => {
  const link = (domain: string) => [{ url: `https://${domain}/x`, display: `${domain}/x`, domain }];
  const list = [
    bm('hi', 'नमस्ते', { lang: 'hi', links: link('github.com'), collections: ['c1'], createdAt: new Date(2025, 5, 1).getTime(), savedAt: new Date(2025, 5, 1).getTime() }),
    bm('en', 'hello', { links: link('netflix.com'), metrics: { likes: 500, views: 9000, retweets: 0, replies: 0, quotes: 0, bookmarks: 0 } }),
    bm('no', 'nothing'),
  ];
  const all = ['hi', 'en', 'no'];
  it.each([
    ['-lang:hi', ['en', 'no']],
    ['-domain:github.com', ['en', 'no']],
    ['-in:Work', ['en', 'no']],
    ['-in:"Work"', ['en', 'no']],
    ['-in:nosuch', all],
    ['-in:Wor', all],
    ['-after:2025-01-01', ['en', 'no']],
    ['-before:2025-01-01', ['hi']],
    ['-saved:2025-01-01', ['en', 'no']],
    ['-min_likes:100', ['hi', 'no']],
    ['-min_views:1k', ['hi', 'no']],
  ])('%s', (q, want) => {
    expect(run(list, q)).toEqual(want);
    expect(operatorCount(parseQuery(q))).toBe(1);
  });
  it('is the exact opposite of the plain operator', () => {
    for (const op of ['lang:hi', 'domain:github.com', 'in:Work', 'after:2025-06-01', 'before:2025-06-01', 'saved:2025-06-01', 'min_likes:500', 'min_views:9000']) {
      expect([...run(list, op), ...run(list, `-${op}`)].sort(), op).toEqual([...all].sort());
    }
  });
  it('domain: reads from the start of a part of the name', () => {
    expect(run(list, 'domain:x.com')).toEqual([]);
    expect(run(list, '-domain:x.com')).toEqual(all);
    expect(run(list, 'domain:github')).toEqual(['hi']);
  });
});

describe('search-2: -word hides what searching for the word finds', () => {
  const list = [bm('said', 'She said the chai trained her'), bm('ai', 'AI agents'), bm('tag', 'to the moon', { tags: ['crypto'] }), bm('alt', 'pic', { media: [{ type: 'photo', url: '', width: 1, height: 1, alt: 'crypto chart' }] })];
  it('short words only at the start of a word; tags and image descriptions count', () => {
    expect(run(list, '-ai')).toEqual(['said', 'tag', 'alt']);
    expect(run(list, '-crypto')).toEqual(['said', 'ai']);
    expect(run(list, '-#crypto')).toEqual(['said', 'ai', 'alt']);
  });
  it('does not hide other spellings, the category, or everything with a dash in it', () => {
    const hindi = [bm('hi', 'क्रिकेट का मैच'), bm('cat', 'plain - text', { category: 'design' })];
    expect(run(hindi, '-cricket')).toEqual(['hi', 'cat']);
    expect(run(hindi, '-design')).toEqual(['hi', 'cat']);
    expect(run(hindi, '--')).toEqual(['hi', 'cat']);
  });
  it('x and -x split the library for any word as typed', () => {
    for (const w of ['ai', 'chai', 'crypto', 'moon', 'train']) {
      const found = [...find(list, w).keys()];
      expect([...found, ...run(list, `-${w}`)].sort(), w).toEqual(list.map((b) => b.id).sort());
    }
  });
});

describe('search-3: words that only share consonants are not the same word', () => {
  const same = (a: string, b: string) => soundOf(a).key === soundOf(b).key && sameSound(soundOf(a), soundOf(b));
  it.each([['ukraine', 'करना'], ['korean', 'करना'], ['quran', 'करना'], ['quran', 'करें'], ['corona', 'करना'], ['cloud', 'खिलाडी'], ['claude', 'खिलाडी'], ['python', 'पत्नी'], ['party', 'प्रति'], ['mother', 'मित्र'], ['karna', 'कारण'], ['stock', 'शतक'], ['mini', 'मैंने'], ['time', 'टीम'], ['more', 'मोरे']])('%s is not %s', (a, b) => {
    expect(same(a, b)).toBe(false);
  });
  it.each([['ukraine', 'यूक्रेन'], ['korean', 'कोरियन'], ['corona', 'कोरोना'], ['cloud', 'क्लाउड'], ['python', 'पाइथन'], ['party', 'पार्टी'], ['kerala', 'केरल'], ['sachin', 'सचिन'], ['mumbai', 'मुंबई'], ['karna', 'करना'], ['neend', 'नींद'], ['photo', 'फोटो'], ['video', 'वीडियो'], ['krishna', 'कृष्ण'], ['search', 'सर्च'], ['company', 'कंपनी'], ['doctor', 'डॉक्टर'], ['adrak', 'अदरक'], ['growth', 'ग्रोथ'], ['marketing', 'मार्केटिंग'], ['kitab', 'किताबों']])('%s is %s', (a, b) => {
    expect(same(a, b)).toBe(true);
  });
});

describe('search-4: the dictionary matches whole words', () => {
  const list = [bm('karna', 'Aaj kya karna hai, sab log karo'), bm('ktk', 'Karnataka election'), bm('new', 'A new way to ship'), bm('example', 'For example, use hooks'), bm('apple', 'Apple event')];
  it.each(['tax', 'ख़बर', 'khabar', 'परीक्षा', 'ऐप', 'news'])('%s finds none of them', (q) => {
    expect([...find(list, q).keys()]).toEqual([]);
  });
  it('still finds the words themselves and their plurals', () => {
    const right = [bm('news', 'Local news'), bm('exams', 'Two exams left'), bm('apps', 'My favourite apps'), bm('taxes', 'Taxes are due'), bm('khabren', 'आज की ख़बरें')];
    expect([...find(right, 'khabar').keys()]).toEqual(['news', 'khabren']);
    expect([...find(right, 'परीक्षा').keys()]).toEqual(['exams']);
    expect([...find(right, 'ऐप').keys()]).toEqual(['apps']);
    expect([...find(right, 'टैक्स').keys()]).toEqual(['taxes']);
    expect(equivalentsOf('kar')).toEqual([]);
  });
});

describe('search-5: a name is matched exactly before it is matched by its start', () => {
  const list = [bm('w', 'one', { collections: ['c1'] }), bm('i', 'two', { collections: ['c2'] })];
  it('reaches both collections', () => {
    expect(run(list, 'in:work')).toEqual(['w']);
    expect(run(list, 'in:"Work"')).toEqual(['w']);
    expect(run(list, 'in:"work i"')).toEqual(['i']);
    expect(run(list, 'in:c2')).toEqual(['i']);
    expect(run(list, 'in:Work in:nosuch')).toEqual([]);
  });
  it('resolveByName: id, then name, then the start of a name', () => {
    expect(resolveByName('WORK', ctx.collections)?.id).toBe('c1');
    expect(resolveByName('wo', ctx.collections)?.id).toBe('c2');
    expect(resolveByName(' ', ctx.collections)).toBeUndefined();
  });
});

describe('search-6: phrases read the text the way it looks', () => {
  const list = [bm('nl', 'system\ndesign  interview'), bm('alt', 'pic', { media: [{ type: 'photo', url: '', width: 1, height: 1, alt: 'golden retriever dog' }] }), bm('tag', 'x', { tags: ['deep work'] }), bm('split', 'about system', { note: 'design notes' }), bm('chai', 'masala chai')];
  it('across line breaks and double spaces, in every field, never across two fields', () => {
    expect(run(list, '"system design"')).toEqual(['nl']);
    expect(run(list, '"design interview"')).toEqual(['nl']);
    expect(run(list, '"golden retriever"')).toEqual(['alt']);
    expect(run(list, '"deep work"')).toEqual(['tag']);
    expect(run(list, '-"system design"')).toEqual(['alt', 'tag', 'split', 'chai']);
  });
  it('whole words', () => {
    expect(run(list, '"ai"')).toEqual([]);
    expect(run(list, '"golden retr"')).toEqual([]);
  });
  it('finds a full link address, which cards shorten', () => {
    const long = [bm('l', 'x', { links: [{ url: 'https://github.com/karpathy/nanoGPT', display: 'github.com/karp…', domain: 'github.com' }] })];
    expect(run(long, '"github.com/karpathy/nanogpt"')).toEqual(['l']);
    expect(run(long, '-github.com/karpathy')).toEqual([]);
  });
});

describe('search-7: OR joins its neighbours only', () => {
  const list = [bm('r', 'react tutorial'), bm('v', 'vue tutorial'), bm('p', 'python tutorial'), bm('b', 'react and vue tutorial'), bm('x', 'react alone')];
  it('every other word must still match', () => {
    expect([...find(list, 'tutorial react OR vue').keys()]).toEqual(['r', 'v', 'b']);
    expect([...find(list, 'react OR vue tutorial').keys()]).toEqual(['r', 'v', 'b']);
    expect([...find(list, 'react | vue').keys()]).toEqual(['r', 'v', 'b', 'x']);
    expect(find(list, 'react OR vue').partial).toBe(false);
    expect(ranked(list, 'react OR vue')[0]).toBe('b');
  });
  it('ignores an OR that joins nothing, and falls back to any word with a notice', () => {
    expect([...find(list, 'python OR').keys()]).toEqual(['p']);
    expect([...find(list, 'OR python').keys()]).toEqual(['p']);
    expect(find(list, 'alone python OR vue')).toMatchObject({ partial: true });
  });
});

describe('search-8: what was not understood is said, not guessed', () => {
  const list = [bm('a', 'one'), bm('b', 'two', { starred: 1 })];
  const all = ['a', 'b'];
  const warn = (q: string, c = ctx) => queryWarnings(parseQuery(q), c).map(({ reason, token, suggestion }) => [reason, token, suggestion]);
  it.each(['after:yesterday', 'after:2025-13-45', 'before:2025-02-30', 'min_likes:lots', 'has:vidoe', '-has:foo', '-is:strred', 'is:strred', '-after:soon'])('%s filters nothing', (q) => {
    expect(run(list, q)).toEqual(all);
    expect(isEmptyQuery(parseQuery(q))).toBe(true);
    expect(parseQuery(q).warnings).toHaveLength(1);
  });
  it('describes each one', () => {
    expect(warn('has:vidoe')).toEqual([['unknown-value', 'has:vidoe', 'has:video']]);
    expect(warn('-is:strred')).toEqual([['unknown-value', '-is:strred', '-is:starred']]);
    expect(warn('after:yesterday react')).toEqual([['bad-date', 'after:yesterday', undefined]]);
    expect(warn('min_likes:lots')).toEqual([['bad-number', 'min_likes:lots', undefined]]);
    expect(warn('form:dan')).toEqual([['unknown-operator', 'form:dan', 'from:dan']]);
    expect(warn('note:this')).toEqual([['unknown-operator', 'note:this', undefined]]);
    expect(warn('from: dan')).toEqual([['missing-value', 'from:', undefined]]);
    expect(warn('in:wrok')).toEqual([['unknown-name', 'in:wrok', 'in:Work']]);
    expect(warn('cat:desing -in:nosuch')).toEqual([['unknown-name', 'cat:desing', 'cat:"Design & UI"'], ['unknown-name', '-in:nosuch', undefined]]);
    expect(warn('has:vidoe OR after:soon')).toHaveLength(2);
  });
  it('says nothing about a query that is fine', () => {
    for (const q of ['react hooks', 'has:video -is:read in:Work cat:ai after:7d min_likes:1,000', 'https://example.com 10:30', '"a b" -c', 'has:link OR tag:x']) expect(warn(q), q).toEqual([]);
  });
  it('says where, and whether it may still be being typed', () => {
    expect(parseQuery('react after:20').warnings[0]).toMatchObject({ index: 6, key: 'after', value: '20', atEnd: true });
    expect(parseQuery('after:20 react').warnings[0]).toMatchObject({ index: 0, atEnd: false });
  });
  it('reads 1,000 and 1,00,000, and a bad value never undoes a good one', () => {
    expect(parseQuery('min_likes:1,000').minLikes).toBe(1000);
    expect(parseQuery('min_likes:1,00,000').minLikes).toBe(100_000);
    expect(parseQuery('min_likes:5 min_likes:x').minLikes).toBe(5);
  });
  it('leaves a side of an OR that was not understood out', () => {
    expect(run(list, 'has:vidoe OR is:starred')).toEqual(['b']);
    expect(run(list, 'has:vidoe OR has:foo')).toEqual(all);
  });
});

describe('search-9: emoji can be searched for', () => {
  const list = [bm('fire', '🔥 hot take'), bm('wow', 'wow🔥'), bm('flag', 'Go 🇮🇳'), bm('heart', 'love ❤️ this'), bm('none', 'hot soup')];
  it('alone, glued to a word, with a word', () => {
    expect([...find(list, '🔥').keys()]).toEqual(['fire', 'wow']);
    expect([...find(list, '🔥 hot').keys()]).toEqual(['fire']);
    expect([...find(list, '🇮🇳').keys()]).toEqual(['flag']);
    expect([...find(list, '❤').keys()]).toEqual(['heart']);
    expect(run(list, '-🔥')).toEqual(['flag', 'heart', 'none']);
    expect(tokenize('!!! …')).toEqual([]);
  });
});

describe('search-10: exclusions and phrases do not refold the library', () => {
  it('reads each post once', () => {
    let reads = 0;
    const list = Array.from({ length: 50 }, (_, i) => {
      const b = bm(`p${i}`, 'some text');
      return Object.defineProperty(b, 'text', { get: () => (reads++, 'some text'), enumerable: true });
    });
    for (const q of ['-crypto', '-crypto "some text"', '"some text"']) run(list, q);
    expect(reads).toBe(50);
  });
  it('trims punctuation in linear time', () => {
    const t0 = performance.now();
    tokenize(`a${'!'.repeat(200_000)}b`);
    expect(performance.now() - t0).toBeLessThan(2_000);
  });
});

describe('data-search-dates-utc: a date is a day where the user is', () => {
  it.each(['Asia/Kolkata', 'America/Los_Angeles', 'UTC'])('%s', (tz) => {
    const before = process.env.TZ;
    process.env.TZ = tz;
    try {
      const midnight = new Date(2026, 9, 16).getTime();
      expect(parseDate('2026-10-16')).toBe(midnight);
      const list = [bm('early', 'x', { savedAt: midnight + 60_000, createdAt: midnight + 60_000 }), bm('eve', 'x', { savedAt: midnight - 60_000, createdAt: midnight - 60_000 })];
      expect(run(list, 'saved:2026-10-16')).toEqual(['early']);
      expect(run(list, 'after:2026-10-16')).toEqual(['early']);
      expect(run(list, 'before:2026-10-16')).toEqual(['eve']);
      expect(parseDate('2026-10')).toBe(new Date(2026, 9, 1).getTime());
      expect(parseDate('2026')).toBe(new Date(2026, 0, 1).getTime());
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
  it('rejects days that do not exist and dates without a year', () => {
    for (const v of ['2026-02-31', '2026-13-01', '2026-00-10', '20', 'may 5', 'foo5', '0000-01-01', '03/04/2025', '3-4-2025', '1.4.2025']) expect(parseDate(v), v).toBeUndefined();
  });
});

describe('typing slips', () => {
  const list = [bm('typo', 'Typography rules'), bm('model', 'A new model'), bm('mode', 'dark mode'), bm('horse', 'A horse'), bm('react', 'react tutorial'), bm('tut', 'vue tutorial')];
  it('are only looked for when nothing matches, and are always reported', () => {
    const r = find(list, 'typograhy');
    expect([...r.keys()]).toEqual(['typo']);
    expect(r.corrections).toEqual([{ typed: 'typograhy', used: ['typography'] }]);
    expect(r.partial).toBe(false);
    expect(find(list, 'typography').corrections).toEqual([]);
    expect(find(list, 'mode').corrections).toEqual([]);
  });
  it('prefer the likelier slip, need five letters and the right first letter', () => {
    expect(find(list, 'modle').corrections).toEqual([{ typed: 'modle', used: ['model'] }]);
    expect(find(list, 'hrse').size).toBe(0);
    expect(find(list, 'worse').size).toBe(0);
    expect(find(list, 'typgrphy').size).toBe(0);
  });
  it('fix one word of several, and beat falling back to any word', () => {
    const r = find(list, 'recat tutorial');
    expect([...r.keys()]).toEqual(['react']);
    expect(r.corrections).toHaveLength(1);
  });
  it('do not stand in for one side of an OR with an operator', () => {
    const ix = new SearchIndex();
    ix.sync(list);
    expect(run(list, 'has:video OR typograhy', { ...ctx, matchText: (t) => ix.search(t) })).toEqual([]);
  });
  it('oneEditApart', () => {
    for (const [a, b] of [['react', 'recat'], ['react', 'reac'], ['react', 'reeact'], ['react', 'roact']] as const) expect(oneEditApart(a, b) && oneEditApart(b, a), `${a} ${b}`).toBe(true);
    for (const [a, b] of [['react', 'react'], ['react', 'racet'], ['react', 're'], ['react', 'recta']] as const) expect(oneEditApart(a, b), `${a} ${b}`).toBe(false);
  });
});

describe('order: as typed, then the other script, then inside a word, then the category', () => {
  it('holds whatever the field, for one word and for several', () => {
    const list = [
      bm('inside', 'xcricket', { author: { id: '1', name: 'Xcricket', handle: 'xcricket', avatar: '', verified: false }, tags: ['xcricket'], note: 'xcricket' }),
      bm('other', 'plain', { category: 'sports' }),
      bm('hindi', 'क्रिकेट', { author: { id: '1', name: 'क्रिकेट', handle: 'z', avatar: '', verified: false }, tags: ['क्रिकेट'], note: 'क्रिकेट', summary: 'क्रिकेट' }),
      bm('prefix', 'plain', { media: [{ type: 'photo', url: '', width: 1, height: 1, alt: 'cricketers' }] }),
      bm('whole', 'plain', { media: [{ type: 'photo', url: '', width: 1, height: 1, alt: 'cricket' }] }),
    ];
    const ix = new SearchIndex();
    ix.sync(list, { key: '1', of: (b) => (b.category === 'sports' ? 'Cricket' : '') });
    const order = (q: string) => [...ix.search(q)].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    expect(order('cricket')).toEqual(['whole', 'prefix', 'hindi', 'inside', 'other']);
  });
  it('a post with every word as typed beats one with a perfect match and a translation', () => {
    const list = [bm('mixed', 'neend', { author: { id: '1', name: 'Market', handle: 'market', avatar: '', verified: false }, tags: ['market'] }), bm('typed', 'markets and sleepers')];
    expect(ranked(list, 'market sleep')).toEqual(['typed', 'mixed']);
  });
});

describe('changing libraries', () => {
  it('sees edits, additions and removals next to unchanged posts', () => {
    const list = Array.from({ length: 700 }, (_, i) => bm(`p${i}`, `post w${i}x`));
    const ix = new SearchIndex();
    ix.sync(list);
    expect(ix.search('zebra').size).toBe(0);
    ix.sync(list.map((b, i) => (i === 300 ? { ...b, text: 'a zebra' } : b)));
    expect([...ix.search('zebra').keys()]).toEqual(['p300']);
    ix.sync(list.slice(1));
    expect([...ix.search('w699x').keys()]).toEqual(['p699']);
    expect(ix.search('w0x').size).toBe(0);
    ix.sync([]);
    expect(ix.search('post').size).toBe(0);
  });
});

describe('words that only hold a phrase together', () => {
  const list = [
    bm('upsc', 'UPSC की तैयारी सुबह दो घंटे'),
    bm('ki', 'Zindagi ki kitaab ka naya panna'),
    bm('sip', 'SIP ke 5 fayde'),
    bm('ipl', 'IPL final tonight'),
    bm('toss', 'Won the toss again'),
    bm('jobs', 'Jobs board for designers'),
    bm('blr', 'Hiring in Bengaluru'),
    bm('both', 'Remote jobs, or in Bengaluru'),
    bm('in', 'Investing in index funds is interesting'),
    bm('how', 'How to write tools'),
  ];
  const same = (a: string, b: string) => {
    const [x, y] = [find(list, a), find(list, b)];
    expect([...x.keys()].sort(), a).toEqual([...y.keys()].sort());
    expect(x.partial, a).toBe(y.partial);
    return x;
  };

  it.each([
    ['UPSC ki taiyari', 'upsc taiyari', ['upsc']],
    ['upsc ki', 'upsc', ['upsc']],
    ['यूपीएससी की तैयारी में', 'upsc taiyari', ['upsc']],
    ['sip ke fayde', 'sip fayde', ['sip']],
    ['jobs in bangalore', 'jobs bangalore', ['both']],
    ['what is a sip', 'sip', ['sip']],
  ])('"%s" is as good a match as "%s"', (a, b, want) => {
    const hits = same(a, b);
    expect([...hits.keys()]).toEqual(want);
    expect(hits.partial).toBe(false);
  });

  it('never matches on them when no post has every other word', () => {
    const hits = same('ipl ka toss', 'ipl toss');
    expect([...hits.keys()].sort()).toEqual(['ipl', 'toss']);
    expect(hits.partial).toBe(true);
    expect([...find(list, 'how to paint in bengaluru').keys()].sort()).toEqual(['blr', 'both']);
  });

  it('searches for them when there is nothing else, or when they are quoted', () => {
    expect(ranked(list, 'ki')[0]).toBe('ki');
    expect([...find(list, 'how to').keys()]).toEqual(['how']);
    expect(run(list, '"how to"')).toEqual(['how']);
    expect(run(list, '"the toss" in')).toEqual(['toss']);
    expect(parseQuery('"the toss" in').text).toBe('');
  });

  it('puts the phrase as typed first', () => {
    const two = [bm('far', 'Funds for beginners: which index?'), bm('near', 'More on index funds for beginners')];
    expect(ranked(two, 'index funds for beginners')).toEqual(['near', 'far']);
  });

  it('works on either side of OR', () => {
    expect([...find(list, 'the toss OR in ipl').keys()].sort()).toEqual(['ipl', 'toss']);
    expect([...find(list, 'toss OR in').keys()]).toEqual(['toss']);
  });

  it('highlights only the words that count', () => {
    expect(parseQuery('jobs in bangalore').highlight).toEqual(['jobs', 'bangalore']);
    expect(parseQuery('UPSC ki taiyari').highlight).toEqual(['UPSC', 'taiyari']);
    expect(parseQuery('नींद की आदत').highlight).toEqual(['नींद', 'आदत']);
    expect(parseQuery('"how to" sleep in').highlight).toEqual(['how to', 'sleep']);
    expect(parseQuery('how to').highlight).toEqual(['how', 'to']);
  });

  it('keeps words people look for in their own right', () => {
    const own = [bm('it', 'IT jobs in Pune'), bm('other', 'Design jobs')];
    expect([...find(own, 'IT jobs').keys()]).toEqual(['it']);
  });
});

describe('Hindi words in Latin letters, however they are spelt', () => {
  it.each([
    ['kitaben', 'kitab', 'किताब'],
    ['kitabein', 'kitaab', 'किताबें'],
    ['kitabon', 'kitab', 'किताब'],
    ['gaane', 'gaana', 'गाने'],
    ['gane', 'gaane', 'गाना'],
    ['nind', 'neend', 'नींद'],
    ['kahaniyan', 'kahani', 'कहानी'],
  ])('"%s" finds "%s" and "%s"', (q, latin, deva) => {
    const list = [bm('typed', `x ${q} x`), bm('latin', `x ${latin} x`), bm('deva', `x ${deva} x`), bm('no', 'x golden kitten x')];
    const got = ranked(list, q);
    expect(got[0]).toBe('typed');
    expect([...got].sort()).toEqual(['deva', 'latin', 'typed']);
    expect(find([list[0]!], latin).has('typed')).toBe(true);
  });

  it('gives those endings to no English word', () => {
    expect([...find([bm('gold', 'गोल्ड'), bm('dava', 'दवा')], 'golden')]).toEqual([]);
    expect(equivalentsOf('dave')).toEqual([]);
  });

  it('knows cities by both names', () => {
    for (const [a, b] of [['bangalore', 'bengaluru'], ['bombay', 'mumbai'], ['gurgaon', 'gurugram'], ['bangalore', 'बेंगलुरु'], ['मुंबई', 'bombay']] as const) {
      expect([...find([bm('x', `in ${a} now`)], b).keys()], `${b} → ${a}`).toEqual(['x']);
      expect([...find([bm('x', `in ${b} now`)], a).keys()], `${a} → ${b}`).toEqual(['x']);
    }
  });
});

describe('search-text: spellings that look the same, and numbers', () => {
  it.each(['\u2010', '\u2011', '\u2212'])('reads the hyphen %j as the one on the keyboard', (dash) => {
    const list = [bm('odd', `GPT${dash}4 is out`), bm('plain', 'gpt-4 here'), bm('none', 'gpt 4')];
    expect([...find(list, 'gpt-4').keys()]).toEqual(['odd', 'plain']);
    expect([...find(list, `gpt${dash}4`).keys()]).toEqual(['odd', 'plain']);
    expect(run(list, '"gpt-4"')).toEqual(['odd', 'plain']);
    expect(run(list, '-gpt-4')).toEqual(['none']);
  });
  it('keeps a number with thousands separators in one piece', () => {
    expect(tokenize('$10,000 1,00,000 1,000,000.')).toEqual(['$10,000', '1,00,000', '1,000,000']);
    expect(tokenize('a,b 10, 20 2024,2025 gpt4,claude')).toEqual(['a', 'b', '10', '20', '2024', '2025', 'gpt4', 'claude']);
    expect(tokenize('iphone 15,16')).toEqual(['iphone', '15', '16']);
    expect([...find([bm('both', 'iPhone 15 and 16 compared')], 'iphone 15,16').keys()]).toEqual(['both']);
    const list = [bm('steps', 'walk 10,000 steps'), bm('ten', '10 tips to make $50,000'), bm('hundred', 'top 100 books')];
    expect([...find(list, '10,000').keys()]).toEqual(['steps']);
    expect(run(list, '-10,000')).toEqual(['ten', 'hundred']);
  });
  it('-a,b hides what a,b finds', () => {
    const list = [bm('both', 'crypto and nft'), bm('one', 'crypto only'), bm('none', 'books')];
    expect([...find(list, 'crypto,nft').keys()]).toEqual(['both']);
    expect(run(list, '-crypto,nft')).toEqual(['one', 'none']);
  });
  it('a Hindi word keeps its first letter', () => {
    const list = [bm('news', 'आज की न्यूज़'), bm('law', 'न्याय मिला'), bm('fund', 'म्यूचुअल फंड'), bm('group', 'हमारी कम्युनिटी')];
    for (const [q, id] of [['न्यूज़', 'news'], ['न्याय', 'law'], ['म्यूचुअल', 'fund'], ['mutual', 'fund'], ['community', 'group']] as const) expect([...find(list, q).keys()], q).toEqual([id]);
    expect(tokenize('टाइम्स')).toEqual(['टाइम्स']);
  });
  it('a nasal written as a letter or as a dot is the same before a stop and before s', () => {
    for (const [a, b] of [['हिन्दी', 'हिंदी'], ['कम्प्यूटर', 'कंप्यूटर'], ['पञ्च', 'पंच'], ['घण्टा', 'घंटा'], ['साइन्स', 'साइंस']] as const) expect(tokenize(a), a).toEqual(tokenize(b));
  });
});
