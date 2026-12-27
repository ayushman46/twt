/** Reading other tools' files: what a table is, which column is what, and nothing believed that the link contradicts. */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { buildCsv } from '../export';
import { dateReader, decode, guessColumns, ImportError, parseRows, postLinks, readPosts, readTable, type FoundPost } from '../import-table';
import { forAiPost } from './for-ai-reader';

/** A post of 16 Oct 2026, 12:00 UTC, and the ones after it. */
const AT = Date.UTC(2026, 9, 16, 12);
const id = (n = 0) => String((BigInt(AT + n * 1000 - 1288834974657) << 22n) + BigInt(n));
const url = (n = 0, who = 'priya') => `https://x.com/${who}/status/${id(n)}`;
const read = (text: string) => {
  const table = readTable(text);
  const columns = guessColumns(table);
  return { table, columns, ...readPosts(table, columns) };
};
const named = (text: string) => {
  const { table, columns } = read(text);
  return Object.fromEntries(Object.entries(columns).map(([k, i]) => [k, table.header[i!]]));
};
const one = (text: string): FoundPost => read(text).posts[0]!;
const bytes = (s: string, encoding: 'utf8' | 'utf16le' | 'latin1', mark: number[] = []) => new Uint8Array([...mark, ...Buffer.from(s, encoding)]).buffer;

describe('links', () => {
  it('knows posts on x.com and twitter.com in every spelling', () => {
    const forms = ['https://x.com/a/status/123', 'http://twitter.com/a/status/123?s=20&t=x', 'https://mobile.twitter.com/a/statuses/123', 'https://www.x.com/a/status/123/photo/1', 'x.com/a/status/123', 'https://twitter.com/#!/a/status/123', '(https://m.twitter.com/a/status/123)', 'HTTPS://X.COM/a/STATUS/123'];
    for (const f of forms) expect(postLinks(f), f).toEqual([{ id: '123', handle: 'a' }]);
    expect(postLinks('https://x.com/i/web/status/123 https://x.com/i/status/124')).toEqual([{ id: '123', handle: '' }, { id: '124', handle: '' }]);
  });
  it('and nothing that only looks like one', () => {
    for (const no of ['https://netflix.com/a/status/123', 'https://x.com.evil.example/a/status/123', 'https://evil.example/x.com/a/status/123', 'https://x.com/a', 'https://x.com/a/status/0', 'https://x.com/a/status/12345678901234567890', 'me@x.com/a/status/123', 'https://notx.com/a/status/12', `https://x.com/a/status/9${'0'.repeat(18)}`, 'https://x.com/a_name_that_is_too_long/status/123', '1789012345678901234']) expect(postLinks(no), no).toEqual([]);
  });
});

describe('encodings', () => {
  const text = 'url,note\nx,é नमस्ते 😀';
  it.each([
    ['UTF-8', bytes(text, 'utf8')],
    ['UTF-8 with a mark', bytes(text, 'utf8', [0xef, 0xbb, 0xbf])],
    ['UTF-16', bytes(text, 'utf16le', [0xff, 0xfe])],
    ['UTF-16 without a mark', bytes(text, 'utf16le')],
    ['UTF-16 big-endian', new Uint8Array(Buffer.from('\ufeff' + text, 'utf16le').swap16()).buffer],
  ])('%s', (_, data) => expect(decode(data as ArrayBuffer).replace(/^\ufeff/, '')).toBe(text));
  it('the old Windows one', () => expect(decode(bytes('Café', 'latin1') as ArrayBuffer)).toBe('Café'));
  it('says no to Excel files, and to nothing', () => {
    expect(() => decode(new Uint8Array([0x50, 0x4b, 3, 4]).buffer)).toThrow(ImportError);
    expect(() => readTable(' \n')).toThrow('empty');
    expect(() => readTable('a,b\n1,2')).toThrow('noLinks');
    expect(() => readTable(JSON.stringify({ app: 'twtdash', bookmarks: [{ url: url() }] }))).toThrow('backup');
  });
});

describe('rows', () => {
  it('quotes, doubled quotes, line breaks in cells, every kind of line end', () => {
    expect(parseRows('a,"b ""c"", d","e\nf"\r\n"","x" ,y\r1,2,3', ',')).toEqual([['a', 'b "c", d', 'e\nf'], ['', 'x', 'y'], ['1', '2', '3']]);
  });
  it('survives quotes nobody closed or doubled', () => {
    expect(parseRows('a,"b "c" d",e\n1,"open,2\n3,4,5', ',')).toEqual([['a', 'b "c" d', 'e'], ['1', '"open', '2'], ['3', '4', '5']]);
    const t0 = performance.now();
    parseRows('"a,b\n'.repeat(100_000), ',');
    parseRows(`${'""'.repeat(500_000)}"`, ',');
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('columns', () => {
  it.each([
    ['Tweet URL,Full Text,Author Name,Screen Name,Created At,Bookmark Folder,Tags,Notes', ',', { link: 'Tweet URL', text: 'Full Text', author: 'Author Name', handle: 'Screen Name', posted: 'Created At', collection: 'Bookmark Folder', tags: 'Tags', note: 'Notes' }],
    ['Highlight;Title;Author;URL;Note;Document Tags;Highlighted at', ';', { link: 'URL', text: 'Highlight', author: 'Author', saved: 'Highlighted at', tags: 'Document Tags', note: 'Note' }],
    ['tweet_text\tusername\tlist\tpermalink\tsaved_at', '\t', { link: 'permalink', text: 'tweet_text', handle: 'username', collection: 'list', saved: 'saved_at' }],
    ['id|link|content|category', '|', { link: 'link', text: 'content', collection: 'category' }],
  ])('%s', (head, sep, want) => {
    const cols = head.split(sep);
    const row = (n: number) => cols.map((c) => (/url|link/i.test(c) ? url(n) : /^created/i.test(c) ? '2026-10-16' : /at$/i.test(c) ? '2026-10-20' : `value ${n}`)).join(sep);
    expect(named([head, row(1), row(2), row(3)].join('\n'))).toEqual(want);
  });

  it('finds the links by what is in the column, whatever it is called, and leaves counts alone', () => {
    expect(named(`URL,Where,Comments,Quote\nhttps://a.example/1,${url()},12,3\nhttps://a.example/2,${url(1)},"1,204",0`)).toEqual({ link: 'Where' });
  });

  it('a "date" long after the post is when it was saved', () => {
    expect(named(`url,date\n${url()},2026-11-20\n${url(1)},2026-12-01`)).toEqual({ link: 'url', saved: 'date' });
    expect(named(`url,date\n${url()},2026-10-16\n${url(1)},2026-10-16`)).toEqual({ link: 'url', posted: 'date' });
  });

  it('without names: the first row is a post too', () => {
    const { table, columns, posts } = read(`${url()},@priya,Something long enough to be the words of a post\n${url(1)},@dan,Another one that is long enough to be the words`);
    expect(table.unnamed).toBe(true);
    expect(columns).toEqual({ link: 0, handle: 1, text: 2 });
    expect(posts).toHaveLength(2);
  });

  it('a plain list, prose, HTML or JSON gives its links', () => {
    expect(read(`${url()}\n${url(1)}\n${url()}`).posts.map((p) => p.id)).toEqual([id(), id(1)]);
    expect(read(`See ${url()}, then ${url(1)}; or\n- [this](${url(2)})`).posts).toHaveLength(3);
    expect(read(`<a href="${url()}">a, b</a><a href="${url(1)}">c, d</a>`).posts).toHaveLength(2);
    expect(read(JSON.stringify([{ url: url(), a: 1 }, { url: url(1), a: 2 }])).posts).toHaveLength(2);
    expect(read(url()).posts[0]).toMatchObject({ handle: 'priya', text: '', posted: AT });
  });
});

describe('posts', () => {
  it('takes everything a row has', () => {
    expect(one(`url,text,author,posted,saved at,folder,tags,note\n${url(0, 'i')},"Hi &amp; bye, all",Priya Sharma (@priya),2020-01-01,2026-10-18 09:30,"Food, drink","#AI, Read  Later;ai","my ""note"""`)).toEqual({
      id: id(), handle: 'priya', name: 'Priya Sharma', text: 'Hi & bye, all',
      // The id knows better than the file.
      posted: AT, saved: new Date(2026, 9, 18, 9, 30).getTime(), collections: ['Food, drink'], tags: ['ai', 'read later'], note: 'my "note"',
    });
  });

  it('a date before the post, in the future or of no sense is no date', () => {
    for (const d of ['2019-01-01', '2099-01-01', 'yesterday', '31.02.2026', '0']) expect(one(`url,saved at\n${url()},${d}`).saved, d).toBeUndefined();
  });

  it('several collections: only where the column says so, and never through a name that is here', () => {
    const cell = (head: string, known: string[] = []) => {
      const table = readTable(`url,${head}\n${url()},"Work, AI, Food, drink"`);
      return readPosts(table, guessColumns(table), new Set(known)).posts[0]!.collections;
    };
    expect(cell('folder')).toEqual(['Work, AI, Food, drink']);
    expect(cell('folders')).toEqual(['Work', 'AI', 'Food', 'drink']);
    expect(cell('folders', ['food, drink'])).toEqual(['Work', 'AI', 'Food, drink']);
    expect(one(`url,folders\n${url()},"[""Work, home"", ""AI""]"`).collections).toEqual(['Work, home', 'AI']);
  });

  it('the same post in several rows is one, with everything', () => {
    const { posts } = read(`url,folder,tags,note\n${url()},Work,a,one\n${url()}?s=20,Home,b,two\n${url()},Work,a,one`);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ collections: ['Work', 'Home'], tags: ['a', 'b'], note: 'one\n\ntwo' });
  });

  it('names the lines it leaves out: without a link, or with cells that do not line up', () => {
    const { posts, skipped, broken } = read(`text,url,note\nfine,${url()},mine\nno link,,x\n,,\nwith, comma,${url(1)},shifted\ntotal,2,`);
    expect({ skipped, broken, n: posts.length }).toEqual({ skipped: [3, 6], broken: [5], n: 1 });
  });

  it('reads dates in the order the column shows', () => {
    const day = (s: string, column = [s]) => {
      const at = dateReader(column)(s);
      return at === undefined ? undefined : new Date(at).toLocaleDateString('sv');
    };
    expect(day('03/04/2024', ['03/04/2024', '25/04/2024'])).toBe('2024-04-03');
    expect(day('03/04/2024', ['03/04/2024', '04/25/2024'])).toBe('2024-03-04');
    for (const s of ['2024-04-03', '2024/4/3 10:20', 'April 3, 2024', '3 Apr 2024', 'Apr 3rd, 2024 at 3:45 PM', '3:45 PM · Apr 3, 2024', 'Wed Apr 03 12:00:00 +0000 2024', '1712145600', '1712145600000', '45385']) expect(day(s), s).toBe('2024-04-03');
    expect(dateReader([])('2024-04-03T10:20:00+05:30')).toBe(Date.UTC(2024, 3, 3, 4, 50));
    expect(dateReader([])('2024-04-03 10:20:00 UTC')).toBe(Date.UTC(2024, 3, 3, 10, 20));
  });

  it('our own spreadsheet comes back as it was', async () => {
    const list = [
      forAiPost(id(), { url: url(), text: '=SUM(1) and;=2\n"quoted", yes', note: "-1 and 'x", tags: ['a b', '#c'.slice(1)], author: { id: '1', handle: 'priya', name: '@Priya', avatar: '', verified: false }, createdAt: AT, savedAt: AT + 86_400_000 }),
      forAiPost(id(1), { url: url(1), text: "'tis fine", createdAt: AT }),
    ];
    const { posts, columns, skipped } = read(await buildCsv(list));
    expect(Object.keys(columns).sort()).toEqual(['author', 'collection', 'handle', 'link', 'note', 'posted', 'saved', 'tags', 'text']);
    expect(skipped).toEqual([]);
    expect(posts[0]).toMatchObject({ text: list[0]!.text, note: list[0]!.note, tags: ['a b', 'c'], handle: 'priya' });
    expect(posts[0]!.saved).toBe(Math.floor((AT + 86_400_000) / 60_000) * 60_000);
    expect(posts[1]!.text).toBe("'tis fine");
  });

  it('20,000 rows in a moment, and hostile cells too', () => {
    const rows = Array.from({ length: 20_000 }, (_, i) => `${url(i)},"Words, ""and"" more ${i}\nsecond line",Folder ${i % 40},"a,b",2026-10-20,note ${i}`);
    const t0 = performance.now();
    const { posts, skipped } = read(`url,text,folder,tags,saved at,note\r\n${rows.join('\r\n')}`);
    const ms = performance.now() - t0;
    expect([posts.length, skipped]).toEqual([20_000, []]);
    expect(posts[19_999]).toMatchObject({ text: 'Words, "and" more 19999\nsecond line', collections: ['Folder 39'] });
    expect(ms).toBeLessThan(5000);
    const t1 = performance.now();
    for (const x of ['(', '@', '[', ',', ';', 'https://', 'x.com/', '#', ' ', '\t@']) read(`url,text,author,folders,tags,note,date\n${url()},"${x.repeat(50_000)}","${x.repeat(50_000)}","${x.repeat(50_000)}","${x.repeat(50_000)}","${x.repeat(50_000)}","${x.repeat(50_000)}"`);
    expect(performance.now() - t1).toBeLessThan(5000);
  });
});
