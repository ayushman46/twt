import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Bookmark, RecallCard } from '@/lib/types';
import { FIRST_VISITS, columnStarts, featuredOrder, hasWords, leadParts, listWords, plainText, readMemory, recallSeen, runnersUp, writeMemory } from '../featured';
import { savedTimeKnown } from '../saved-time';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 25, 10).getTime();

const bm = (id: string, daysAgo: number, patch: Partial<Bookmark> = {}) =>
  ({ id, text: `Post ${id} with a few words in it`, createdAt: NOW - (daysAgo + 1) * DAY, savedAt: NOW - daysAgo * DAY, capturedAt: NOW - daysAgo * DAY, archived: 0, read: 1, starred: 0, note: '', ...patch }) as Bookmark;

const order = (bookmarks: Bookmark[], o: { day?: string; hidden?: string[]; skip?: string } = {}) =>
  featuredOrder({ bookmarks, day: o.day ?? '2026-12-25', now: NOW, hidden: new Set(o.hidden), skip: o.skip }).map((b) => b.id);

describe('featuredOrder', () => {
  const old = Array.from({ length: 30 }, (_, i) => bm(`o${i}`, 20 + i));

  it('offers posts from at least two weeks back, the same all day and different tomorrow', () => {
    const today = order([...old, bm('new', 2)]);
    expect(today).toHaveLength(30);
    expect(today).not.toContain('new');
    expect(order([...old].reverse())).toEqual(today);
    expect(order(old, { day: '2026-12-26' })).not.toEqual(today);
  });

  it('dismissing the first one brings up the second', () => {
    const [first, second] = order(old);
    expect(order(old, { hidden: [first!] })[0]).toBe(second);
    expect(order(old, { skip: first })[0]).toBe(second);
  });

  it('keeps its order when a post is read, starred or noted', () => {
    const today = order(old);
    const touched = old.map((b) => (b.id === today[0] ? { ...b, read: 0 as const, starred: 1 as const, note: 'x' } : b));
    expect(order(touched)).toEqual(today);
  });

  it('uses everything in a young library, and leaves out what has no words or is archived', () => {
    expect(order([bm('a', 1), bm('b', 3)]).sort()).toEqual(['a', 'b']);
    expect(order([bm('a', 40, { archived: 1 }), bm('b', 40, { text: 'https://t.co/abc' })])).toEqual([]);
  });
});

describe('featuredOrder beside Recall', () => {
  const old = Array.from({ length: 12 }, (_, i) => bm(`o${i}`, 20 + i));
  const card = (id: string, patch: Partial<RecallCard> = {}) => ({ id, due: NOW, interval: 3, ease: 2.2, reps: 1, lapses: 0, state: 'learning', ...patch }) as RecallCard;
  const beside = (bookmarks: Bookmark[], cards: RecallCard[], plan: string[], hidden: string[] = []) =>
    featuredOrder({ bookmarks, day: '2026-12-25', now: NOW, hidden: new Set(hidden), recall: recallSeen(cards, plan, NOW) }).map((b) => b.id);

  it('leaves out what you were done with, today’s session, and the last seven days', () => {
    const cards = [card('o0', { state: 'done', lastReviewedAt: NOW - 90 * DAY }), card('o1', { lastReviewedAt: NOW - 6 * DAY }), card('o2', { lastReviewedAt: NOW - 8 * DAY }), card('o3')];
    const got = beside(old, cards, ['o4', 'o5']);
    expect(got).toEqual(order(old).filter((id) => !['o0', 'o1', 'o4', 'o5'].includes(id)));
    expect(got).toContain('o2');
  });

  it('with too few left, adds this week’s, then the session, then what you were done with, always at the end', () => {
    const few = old.slice(0, 5);
    const done = card('o0', { state: 'done', lastReviewedAt: NOW - DAY });
    const week = card('o1', { lastReviewedAt: NOW - DAY });
    // o3 and o4 are free: this week's one makes three.
    expect(beside(few, [done, week], ['o2'])).toEqual([...order([old[3]!, old[4]!]), 'o1']);
    // Hiding one of them brings in the session; hiding two more, the rest.
    expect(beside(few, [done, week], ['o2'], ['o3'])).toEqual(['o4', 'o1', 'o2']);
    expect(beside(few, [done, week], ['o2'], ['o3', 'o4'])).toEqual(['o1', 'o2', 'o0']);
    expect(beside(few, [done], few.map((b) => b.id))).toHaveLength(4);
  });

  it('newer saves come before anything from Recall when few old ones are free', () => {
    const few = [...old.slice(0, 3), bm('n0', 2), bm('n1', 3)];
    const got = beside(few, [], ['o0', 'o1']);
    expect(got[0]).toBe('o2');
    expect(got.slice(1).sort()).toEqual(['n0', 'n1']);
  });

  it('dismissing the first one still brings up the second', () => {
    const [first, second] = beside(old, [card('o1', { lastReviewedAt: NOW - DAY })], ['o2']);
    expect(beside(old, [card('o1', { lastReviewedAt: NOW - DAY })], ['o2'], [first!])[0]).toBe(second);
  });
});

describe('runnersUp', () => {
  const four = ['a', 'b', 'c', 'd'].map((id) => bm(id, 30));
  const next = (turn: number, exclude: string[] = [], from = four) => runnersUp(from, turn, new Set(exclude)).map((b) => b.id);

  it('takes the next two and wraps round', () => {
    expect(next(0)).toEqual(['b', 'c']);
    expect(next(3)).toEqual(['a', 'b']);
    expect(next(7)).toEqual(['a', 'b']);
  });

  it('skips what is among the newest saves', () => {
    expect(next(0, ['b'])).toEqual(['c', 'd']);
    expect(next(2, ['d', 'b'])).toEqual(['a']);
  });

  it('never repeats a post of a tiny library, or the lead', () => {
    expect(next(0, [], [])).toEqual([]);
    expect(next(0, [], four.slice(0, 1))).toEqual([]);
    expect(next(1, [], four.slice(0, 2))).toEqual(['a']);
  });
});

describe('leadParts', () => {
  const photo = { type: 'photo', url: 'https://img.example/1.jpg' } as Bookmark['media'][number];
  const poll = { options: [{ label: 'Yes', votes: 1 }] };
  const quoted = { id: 'q', url: 'https://x.com/a/status/1', text: 'Quoted', createdAt: 0, author: { name: 'A', handle: 'a' }, media: [] } as unknown as Bookmark['quoted'];
  const card = { url: 'https://example.com/a', title: 'A field report', domain: 'example.com' };
  const lead = (text: string, patch: Partial<Bookmark> = {}) => leadParts(bm('x', 30, { text, media: [], lang: 'en', ...patch }));
  const words = (s: string) => s.replace(/https?:\/\/\S+/g, ' ').split(/\s+/).filter(Boolean);

  const LONG = 'We looked at the numbers for every plan we have sold since the start and none of them said what we had expected.';
  const cases: [name: string, text: string, headline: string, patch?: Partial<Bookmark>][] = [
    ['short text', 'Your first 10 posts are for the algorithm. Your next 100 are for the audience.', 'Your first 10 posts are for the algorithm. Your next 100 are for the audience.'],
    ['a first line', `What we learned\n\n${LONG}`, 'What we learned'],
    ['a first sentence', `Fix the waterfall before you reach for memo. ${LONG}`, 'Fix the waterfall before you reach for memo.'],
    ['a colon before a list', `RAG checklist that fixed our retrieval issues:\n\n1. Chunk by meaning, not tokens\n2. Store titles with chunks\n3. Re-rank the top 50`, 'RAG checklist that fixed our retrieval issues:'],
    ['a danda', 'यूपीएससी प्रीलिम्स की तैयारी का सरल रूटीन है। सुबह दो घंटे NCERT, दोपहर में करंट अफेयर्स के नोट्स और रविवार को साप्ताहिक रिवीज़न। मॉक टेस्ट का रिव्यू सबसे ज़रूरी है।', 'यूपीएससी प्रीलिम्स की तैयारी का सरल रूटीन है।', { lang: 'hi' }],
    ['a decimal', `Conversion went from 3.5 to 4.8 percent. ${LONG}`, 'Conversion went from 3.5 to 4.8 percent.'],
    ['an abbreviation', `I spent the morning with Dr. Rao and the U.S. team. ${LONG}`, 'I spent the morning with Dr. Rao and the U.S. team.'],
    ['a list on one line', `My rules for a calm week 1. Write first 2. Ship on Friday. ${LONG}`, 'My rules for a calm week 1. Write first 2. Ship on Friday.'],
    ['a lowercase word after the full stop', `We use small tools, e.g. scripts, for most of it. ${LONG}`, 'We use small tools, e.g. scripts, for most of it.'],
    ['an emoji', `This is the whole trick, honestly! 🚀 ${LONG}`, 'This is the whole trick, honestly!'],
    ['one sentence of 119 characters', 'New Figma plugin drop: generates an accessible color palette from one brand color, with contrast scores for every pair.', 'New Figma plugin drop: generates an accessible color palette from one brand color, with contrast scores for every pair.', { media: [photo] }],
    ['no opening at all', 'a word '.repeat(40).trim(), 'a word '.repeat(40).trim()],
    ['a poll question', 'Where do you keep your emergency fund?', 'Where do you keep your emergency fund?', { poll }],
    ['a long poll question', `Where do you keep it? ${LONG}`, `Where do you keep it? ${LONG}`, { poll }],
    ['a short text with a quote', 'This one aged well.', 'This one aged well.', { quoted }],
    ['a long text with a quote', `Fix the waterfall first. ${LONG}`, `Fix the waterfall first. ${LONG}`, { quoted }],
  ];

  it.each(cases)('%s: picks the headline and loses no word', (_, text, headline, patch) => {
    const p = lead(text, patch);
    // A first line shorter than 16 characters brings the next one with it.
    if (headline.length >= 16) expect(p.headline).toBe(headline);
    expect(words(`${p.headline} ${p.body}`)).toEqual(words(text));
  });

  it('sets the type by what there is to show', () => {
    expect(lead('A short thought.')).toMatchObject({ size: 'l', solo: true });
    expect(lead(`Fix the waterfall before you reach for memo. ${LONG}`)).toMatchObject({ size: 'l', lines: 2 });
    expect(lead(`Fix the waterfall before you reach for memo. ${LONG}`, { lang: 'hi' }).lines).toBe(1);
    expect(lead(`Fix the waterfall before you reach for memo. ${LONG}`, { media: [photo] })).toMatchObject({ size: 'm', lines: 2, solo: false });
    expect(lead('This one aged well.', { quoted })).toMatchObject({ size: 'm', attachment: 'quote', solo: false });
    expect(lead('This one aged well.', { card: { ...card, image: 'https://img.example/c.png' } })).toMatchObject({ size: 'm', attachment: 'link' });
    expect(lead('Yes or no?', { poll, card })).toMatchObject({ size: 'm', attachment: 'poll' });
  });

  it('sets a long post as a headline that is cut, not as smaller text', () => {
    for (const n of [25, 60, 200]) expect(lead('a word '.repeat(n).trim())).toMatchObject({ body: '', size: 'm', headLines: 4 });
    expect(lead('a word '.repeat(60).trim(), { quoted })).toMatchObject({ body: '', size: 'm', headLines: 3 });
  });

  it('takes the title of what a post without words links to', () => {
    expect(lead('https://t.co/abc', { card })).toMatchObject({ headline: 'A field report', body: '', borrowed: true });
  });

  it('keeps an address nothing else leads to, after the words', () => {
    const text = 'Two notes (https://example.com/a) worth keeping https://example.com/b.';
    expect(lead(text)).toMatchObject({ headline: 'Two notes worth keeping', body: 'https://example.com/a\nhttps://example.com/b', size: 'l' });
    expect(lead(text, { card })).toMatchObject({ headline: 'Two notes worth keeping', body: '' });
  });
});

describe('columnStarts', () => {
  it('splits a list where the columns come out most even', () => {
    expect(columnStarts(Array(12).fill(100), 3)).toEqual([4, 8]);
    expect(columnStarts([300, 100, 100, 100, 100, 100, 100], 3)).toEqual([1, 4]);
    expect(columnStarts([100, 100, 300], 2)).toEqual([2]);
    expect(columnStarts([100], 2)).toEqual([]);
  });
});

describe('plainText', () => {
  it('drops links and falls back to the title of what is linked', () => {
    expect(plainText({ text: 'Read\n\nthis https://t.co/abc now' })).toBe('Read this now');
    expect(plainText({ text: 'https://t.co/abc', card: { url: '', title: 'A talk' } })).toBe('A talk');
  });

  it('hasWords agrees with it', () => {
    const card = { url: '', title: 'A talk' };
    const cases = [
      [{ text: '' }, false],
      [{ text: ' \n ' }, false],
      [{ text: 'https://t.co/abc\nhttp://x.com/b ' }, false],
      [{ text: 'https://t.co/abc read' }, true],
      [{ text: '(https://t.co/abc)' }, true],
      [{ text: 'https://t.co/abc', card }, true],
      [{ text: '', article: { title: 'An essay' } }, true],
    ] as const;
    for (const [b, want] of cases) {
      expect(hasWords(b as Bookmark), JSON.stringify(b)).toBe(want);
      expect(!!plainText(b as Bookmark), JSON.stringify(b)).toBe(want);
    }
  });
});

describe('listWords', () => {
  const quoted = { text: 'What was quoted https://t.co/q' } as Bookmark['quoted'];

  it('shows the quoted words only when the post has none, without claiming their language', () => {
    expect(listWords(bm('a', 1, { text: 'This.', lang: 'en', quoted }))).toEqual({ text: 'This.', lang: 'en' });
    expect(listWords(bm('b', 1, { text: 'https://t.co/q', lang: 'hi', quoted }))).toEqual({ text: 'What was quoted' });
    expect(listWords(bm('c', 1, { text: '', lang: 'en' })).text).toBe('');
  });
});

describe('savedTimeKnown', () => {
  it('tells an import placeholder from a real time', () => {
    const base = { createdAt: NOW - 90 * DAY, sortIndex: undefined };
    expect(savedTimeKnown({ ...base, savedAt: NOW - 5, capturedAt: NOW })).toBe(false);
    expect(savedTimeKnown({ ...base, savedAt: NOW, capturedAt: NOW })).toBe(true);
    expect(savedTimeKnown({ ...base, savedAt: NOW - 40 * DAY, capturedAt: NOW })).toBe(true);
    const flake = String((BigInt(NOW - 3600_000) - 1288834974657n) << 22n);
    expect(savedTimeKnown({ ...base, sortIndex: flake, savedAt: NOW - 3600_000, capturedAt: NOW })).toBe(true);
  });
});

describe('memory', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps dismissed posts for good and the shuffle for the day, and survives bad data', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    writeMemory({ hidden: ['a'], day: '2026-12-25', turn: 3, visits: 2, searched: true });
    expect(readMemory('2026-12-25')).toEqual({ hidden: ['a'], day: '2026-12-25', turn: 3, visits: 2, searched: true });
    expect(readMemory('2026-12-26')).toEqual({ hidden: ['a'], day: '2026-12-26', turn: 0, visits: 2, searched: true });
    // From before visits were counted.
    localStorage.setItem('twtdash:home', JSON.stringify({ hidden: ['a'], day: '2026-12-25', turn: 3 }));
    expect(readMemory('2026-12-26').visits).toBe(FIRST_VISITS);
    data.set('twtdash:home', '{"hidden":5');
    expect(readMemory('2026-12-26')).toEqual({ hidden: [], day: '2026-12-26', turn: 0, visits: 0 });
  });
});
