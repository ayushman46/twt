import { expect, it } from 'vitest';
import { analyzeQuestion, fullFirst, markWords, retrieveForQuestion } from '@/lib/ask';

it('unread questions, value words, whole and partial matches, marked words', () => {
const failed: string[] = [];
const ok = (c: unknown, m: string) => { if (!c) failed.push(m); };
const show = (w: Array<{ text: string; hit: boolean }>) => w.map((x) => (x.hit ? `[${x.text}]` : x.text)).join('');
for (const [q, want, terms] of [
  ['posts I haven’t read about rust', true, 'rust'], ["what haven't I read about rust", true, 'rust'], ['unread rust posts', true, 'rust'], ['rust posts I have not yet read', true, 'rust'],
  ['which posts have I never opened?', true, ''], ['not read', true, ''], ['cricket ke posts jo maine nahi padhe', true, 'cricket'], ['jo abhi tak nahi padha', true, ''], ['bina padhi investing posts', true, 'invest'],
  ['मैंने जो पोस्ट नहीं पढ़ी', true, ''], ['निवेश की बिना पढ़ी पोस्ट', true, 'निवेश'], ['क्रिकेट की पोस्ट जो अभी तक नहीं पढ़ीं', true, 'क्रिकेट'], ['अनपढ़ी पोस्ट', true, ''], ['निवेश की पोस्ट जो नहीं पढ़ी हैं', true, 'निवेश'],
  ['best books to read', false, null], ['how to read faster', false, null], ['नई पढ़ाई के तरीके', false, null], ['nahi milta kaam', false, null], ['not a good idea', false, null], ['वहन पढ़ाई', false, null], ['nai padhai ke tarike', false, null], ['bina padhai ke job', false, null], ['zarurat nahi padi', false, null], ['a door that will not open', false, null], ['jo maine padha nahi', true, ''], ['जो मैंने पढ़ा नहीं', true, ''], ['readme tips', false, null], ['why I did not read books', true, null], ['why do people not read books', false, null], ['things people never read', false, null], ['posts I never read', true, ''], ['books not read', true, 'book'], ['which posts did I not read', true, ''], ['open source not opened issues', true, null],
] as const) {
  const a = analyzeQuestion(q);
  if (a.unread !== want) failed.push(`unread: ${q}`);
  if (terms !== null && terms !== undefined) ok(a.terms.join(' ') === terms, `${q} -> terms "${a.terms.join(' ')}"`);
}
const NOW = Date.UTC(2026, 9, 24, 12);
const bm = (id: string, text: string, p: any = {}) => ({ id, url: `https://x.com/a/status/${id}`, text, lang: 'en', createdAt: NOW - Number(id) * 36e5, savedAt: NOW - Number(id) * 36e5, author: { id, name: `N${id}`, handle: `h${id}`, avatar: '', verified: false }, media: [], links: [], hashtags: [], mentions: [], metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 }, isReply: false, isNote: false, sources: ['bookmark'], category: 'other', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], capturedAt: NOW, updatedAt: NOW, ...p }) as any;
const L = [
  bm('1', 'Postgres index tuning, the short version'), bm('2', 'A useful thing about cooking dal'), bm('3', 'Postgres backups you can trust', { read: 1 }), bm('4', 'An index of good poems'),
  bm('5', 'Investing for beginners: start with an index fund', { read: 1, imported: 1 }), bm('6', 'क्रिकेट में स्पिन गेंदबाज़ी की पूरी कहानी'), bm('7', 'Cricket pitch notes', { read: 1 }), bm('8', 'Best tips for Rust lifetimes'),
];
const R = (q: string, o: any = {}) => retrieveForQuestion(q, L, { now: NOW, ...o });
const ids = (r: any) => r.ranked.map((x: any) => x.b.id).join();
let r = R('postgres index'); let f = fullFirst(r.ranked, r.analysis.terms.length);
ok(f.full === 1 && f.ranked[0]!.b.id === '1' && f.ranked.length === 4, 'full first: ' + ids(r) + ' ' + f.full);
r = R('useful postgres posts'); ok(r.analysis.terms.join() === 'postgr' && !ids(r).includes('2'), 'value word: ' + r.analysis.terms + ' ' + ids(r));
r = R('best'); ok(r.analysis.terms.join() === 'best' && ids(r) === '8', 'best alone ' + r.analysis.terms + ' ' + ids(r));
r = R('Sabse kaam ke tips kaun se save kiye maine?'); ok(r.analysis.words.join() === 'tips' && ids(r) === '8', 'kaam: ' + r.analysis.words + ids(r));
r = R('remote kaam'); ok(r.analysis.words.join() === 'remote,kaam', 'kaam alone');
r = R('What are the most useful tips I saved?'); ok(ids(r) === '8', 'tips ' + ids(r));
r = R('postgres I haven’t read'); ok(ids(r) === '1', 'unread topic ' + ids(r));
r = R('unread'); ok(!r.needsTopic && ids(r) === '1,2,4,5,6,8', 'unread only ' + ids(r) + r.needsTopic);
r = R('unread index', { unread: false }); ok(ids(r).split(',').sort().join() === '1,4,5', 'chip off ' + ids(r));
r = R('index', { unread: true }); ok(ids(r).split(',').sort().join() === '1,4,5', 'forced ' + ids(r));
r = R('posts from @h3 I haven’t read'); ok(ids(r) === '' , 'person unread: ' + ids(r) + JSON.stringify(r.people));
r = R('tell me more', { previous: { question: 'unread index', citedIds: [], contextIds: [], vagueOnly: true } }); ok(r.analysis.unread && ids(r).split(',').sort().join() === '1,4,5', 'follow-up ' + ids(r));
r = R('cricket'); const hi = r.ranked.find((x: any) => x.b.id === '6')!; ok(show(markWords(hi.b.text, hi.hits)).startsWith('[क्रिकेट]'), show(markWords(hi.b.text, hi.hits)));
r = R('invest'); ok(show(markWords(r.ranked[0]!.b.text, r.ranked[0]!.hits)).startsWith('[Investing]'), show(markWords(r.ranked[0]!.b.text, r.ranked[0]!.hits)));
const long = 'Some words that lead nowhere in particular and go on for a good while before anything useful is said about Postgres at last, with an end.';
ok(show(markWords(long, ['postgr'])) === '… anything useful is said about [Postgres] at last, with an end.', show(markWords(long, ['postgr'])));
ok(show(markWords('x '.repeat(60) + 'Rust', ['rust'])).startsWith('… '), 'dots');
ok(show(markWords('no hit here', [])) === 'no hit here' && !markWords('', ['a']).length, 'none');
const s = markWords(`${'अ'.repeat(120)}Rust`, []); ok(s.length === 1, 'nospace');
ok(show(markWords('one-very-long-token'.repeat(8) + ' Rust', ['rust'])) === '… [Rust]', show(markWords('one-very-long-token'.repeat(8) + ' Rust', ['rust'])));
const it2 = [bm('9', 'It is hard to say if it helps, but IT jobs are up')];
const jobs = retrieveForQuestion('IT jobs', it2, { now: NOW }).ranked[0]!;
ok(show(markWords(jobs.b.text, jobs.hits)) === 'It is hard to say if it helps, but [IT] [jobs] are up', show(markWords(jobs.b.text, jobs.hits)));
expect(failed).toEqual([]);
});
