/** Files as people have them: dates of two kinds, commas nobody quoted, empty columns, a title above the table. */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n/core';
import { buildList } from '../copy-list';
import { buildCsv, buildMarkdown } from '../export';
import { guessColumns, readPosts, readTable, type DayFirst } from '../import-table';
import { forAiPost } from './for-ai-reader';

const url = (n: number) => `https://x.com/a_b/status/199110000000000${1000 + n}`;
const day = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toLocaleDateString('sv'));
const read = (text: string, order?: DayFirst) => {
  const table = readTable(text);
  const columns = guessColumns(table);
  return { table, columns, ...readPosts(table, columns, new Set(), order) };
};
const names = ({ table, columns }: ReturnType<typeof read>) => Object.fromEntries(Object.entries(columns).map(([k, i]) => [k, table.header[i!]]));
const saved = (dates: string[], order?: DayFirst) => read(`url;saved at\n${dates.map((d, i) => `${url(i)};${d}`).join('\n')}`, order);

afterEach(() => vi.unstubAllGlobals());

describe('dates, in a browser in American English', () => {
  const american = () => vi.stubGlobal('navigator', { language: 'en-US' });
  it('with dots: the day is first, and nothing has to be asked', () => {
    american();
    const r = saved(['07.04.2026', '08.05.2026']);
    expect(r.posts.map((p) => day(p.saved))).toEqual(['2026-04-07', '2026-05-08']);
    expect(r.dates.saved).toMatchObject({ dayFirst: true, assumed: false });
  });
  it('with slashes: one value above 12 settles it for the column', () => {
    american();
    expect(saved(['07/04/2026', '25/04/2026']).posts.map((p) => day(p.saved))).toEqual(['2026-04-07', '2026-04-25']);
    expect(saved(['07/04/2026', '04/25/2026']).dates.saved).toMatchObject({ dayFirst: false, assumed: false });
  });
  it('with nothing to settle it: says what was assumed, and the person can turn it round', () => {
    american();
    const r = saved(['07/04/2026']);
    expect(day(r.posts[0]!.saved)).toBe('2026-07-04');
    expect(r.dates.saved).toMatchObject({ dayFirst: false, assumed: true, sample: '07/04/2026' });
    expect(day(r.dates.saved!.at)).toBe('2026-07-04');
    const other = saved(['07/04/2026'], { saved: true });
    expect(day(other.posts[0]!.saved)).toBe('2026-04-07');
    // Still offered, or it could not be turned back.
    expect(other.dates.saved).toMatchObject({ dayFirst: true, assumed: true });
    vi.stubGlobal('navigator', { language: 'en-GB' });
    expect(day(saved(['07/04/2026']).posts[0]!.saved)).toBe('2026-04-07');
  });
  it('that can be read in one way only, and a file with both kinds', () => {
    american();
    expect(saved(['2026-04-07', '05/05/2026']).dates.saved!.assumed).toBe(false);
    const both = saved(['25/04/2026', '04/26/2026', '07/04/2026']);
    expect(both.posts.map((p) => day(p.saved)).slice(0, 2)).toEqual(['2026-04-25', '2026-04-26']);
    expect(both.dates.saved!.assumed).toBe(true);
  });
  it('of posting: the posts themselves tell which order it is', () => {
    american();
    const at = new Date(2026, 3, 7, 12).getTime();
    const link = `https://x.com/a/status/${BigInt(at - 1288834974657) << 22n}`;
    expect(read(`url;posted on\n${link};07/04/2026`).dates.posted).toMatchObject({ dayFirst: true, assumed: false });
  });
});

describe('rows that do not line up', () => {
  it('a comma nobody quoted: the row is left out and named, never imported shifted', () => {
    const r = read(`url,text,note\n${url(1)},Coffee, tea and water,remember this\n${url(2)},"Fine, quoted",ok\n${url(3)},Plain,ok`);
    expect(r.posts.map((p) => [p.text, p.note])).toEqual([['Fine, quoted', 'ok'], ['Plain', 'ok']]);
    expect(r.broken).toEqual([2]);
    expect(r.skipped).toEqual([]);
  });
  it('also when most rows are like that, or all, or the link is last', () => {
    const r = read(`url,text,note\n${url(1)},a, b,c\n${url(2)},d, e,f\n${url(3)},g,h`);
    expect([r.posts.length, r.broken]).toEqual([1, [2, 3]]);
    const all = read(`url,text,note\n${url(1)},a, b,c\n${url(2)},d, e,f`);
    expect([all.posts.length, all.broken]).toEqual([0, [2, 3]]);
    expect(read(`note,text,url\nmine,a, b,${url(1)}\nmine,c,${url(2)}`).broken).toEqual([2]);
  });
  it('separators at the end of every row are no more cells', () => {
    const r = read(`url,text,note,\n${url(1)},a,b,\n${url(2)},c,d,`);
    expect([r.posts.length, r.broken.length]).toEqual([2, 0]);
    const bare = read(`url,text,note\n${url(1)},a,b,,\n${url(2)},c,d,,`);
    expect([bare.posts.length, bare.broken.length]).toEqual([2, 0]);
  });
  it('gives the lines of the file, whatever is in the cells', () => {
    const r = read(`sep=,\r\nurl,text\r\n${url(1)},"two\r\nlines"\r\n\r\n,no link\r\nhttps://t.co/a,short\r\n${url(2)},one, too many\r\n${url(3)},x`);
    expect([r.skipped, r.broken, r.posts.length]).toEqual([[6, 7], [8], 2]);
  });
});

describe('which column is what', () => {
  it('a column with something in it, before an empty one with a better name', () => {
    const r = read(`id,title,note,excerpt,url,folder,tags,created\n700,"Sam on X: ""Part 0""",for the talk,,${url(1)},Talk,,2026-05-01T10:00:00.000Z\n701,Another,,,${url(2)},Talk,,2026-05-02T10:00:00.000Z`);
    expect(names(r)).toMatchObject({ text: 'title', note: 'note', collection: 'folder' });
    expect(r.posts[0]!.text).toBe('Sam on X: "Part 0"');
  });
  it('a title above the table', () => {
    const r = read(`My saved posts - spring;;;;\n;;;;\nLink;Who;Text;When;Note\n${url(1)};Mireille;Bonne question;03.04.2026;for the chapter`);
    expect(r.table.header).toEqual(['Link', 'Who', 'Text', 'When', 'Note']);
    expect(r.posts[0]).toMatchObject({ text: 'Bonne question', note: 'for the chapter' });
    expect([r.skipped, r.broken]).toEqual([[], []]);
    expect(read(`Exported by Tool X,27 Dec 2026,\nurl,text,note\n${url(1)},a,b`).table.header).toEqual(['url', 'text', 'note']);
  });
  it('a title and no names: every row is a post, and the columns have none', () => {
    const r = read(`My saved posts;;\n${url(1)};A long enough text to be the words of a post;x\n${url(2)};And another one that is as long as that one was;y`);
    expect([r.table.unnamed, r.table.header, r.posts.length]).toEqual([true, ['', '', ''], 2]);
  });
  it('a first row that is no post is not taken for a title', () => {
    const r = read(`url,title\nhttps://a.example/1,hi\n${url(1)},ho`);
    expect([r.table.header, r.skipped, r.posts.length]).toEqual([['url', 'title'], [2], 1]);
  });
});

describe('addresses in what is given to others', () => {
  const full = 'https://www.epa.gov/sdwa/drinking-water-regulations';
  const link = (display: string) => [{ url: full, display, domain: 'epa.gov' }];
  it('are whole where they are known, though the words hold the form X shows', async () => {
    for (const [text, display] of [['Online. epa.gov/sdwa/drinking-water-', 'epa.gov/sdwa/drinking-water-'], ['Online. epa.gov/sdwa/drinking-wat…', 'epa.gov/sdwa/drinking-wat…']] as const) {
      const b = forAiPost('1', { text, links: link(display) });
      const { text: plain, html } = buildList([b]);
      expect(plain).toContain(`Online. ${full}\n`);
      expect(html).toContain(`Online. <a href="${full}">${full}</a>`);
      expect(await buildCsv([b])).toContain(`Online. ${full}`);
      expect(await buildMarkdown([b])).toContain(`Online. ${full}`);
    }
  });
  it('are added to a list when the words do not have them, and never twice', () => {
    expect(buildList([forAiPost('1', { text: 'Online.', links: link('epa.gov/x') })]).text.split(full)).toHaveLength(2);
    expect(buildList([forAiPost('1', { text: `Online. ${full}`, links: link('epa.gov/x') })]).text.split(full)).toHaveLength(2);
    expect(buildList([forAiPost('1', { text: 'notepa.gov/x and epa.gov/xy', links: link('epa.gov/x') })]).text).toContain('notepa.gov/x and epa.gov/xy');
  });
});

it('Insights does not blame X for a date that a file did not give', () => {
  for (const key of ['insights.undated', 'insights.undatedAll', 'insights.undatedOnly', 'wrapped.undatedAll'] as const) expect(t(key, { count: 3 }), key).not.toMatch(/\bX\b/);
});
