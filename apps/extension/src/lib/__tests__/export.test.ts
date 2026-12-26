/**
 * What people get when they export: a spreadsheet that reads well in Excel,
 * Markdown that pastes cleanly into Notion, an Obsidian vault that unzips,
 * and a backup that brings Recall progress and preferences back.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, defaultCategories } from '../db';
import { buildCsv, buildMarkdown, buildVault, CSV_COLUMNS, exportFileName, importJson, mergeRecallStats, obsidianTag, slugify } from '../export';
import { EMPTY_STATS, recallStatsItem } from '../recall';
import { DEFAULT_SETTINGS, getSettings, settingsItem } from '../storage';
import type { Bookmark, Collection } from '../types';
import { crc32, zipStore } from '../zip';

const DAY = 86_400_000;
const T0 = new Date(2026, 9, 16, 18, 39).getTime(); // local time: exports show local dates

function post(id: string, patch: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    url: `https://x.com/priya/status/${id}`,
    text: `Post ${id}`,
    lang: 'en',
    createdAt: T0 - 30 * DAY,
    author: { id: 'u1', handle: 'priya', name: 'Priya Sharma', avatar: '', verified: false },
    metrics: { likes: 1200, retweets: 34, replies: 5, quotes: 1, views: 90_000, bookmarks: 12 },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    isThread: false,
    sources: ['bookmark'],
    savedAt: T0,
    capturedAt: T0,
    updatedAt: T0,
    category: 'marketing',
    categorySource: 'rule',
    tags: [],
    collections: [],
    starred: 0,
    archived: 0,
    read: 0,
    note: '',
    facets: [],
    ...patch,
  } as Bookmark;
}

const COLLECTIONS: Collection[] = [
  { id: 'c1', name: 'Q4 campaigns', emoji: '', color: '', description: 'Diwali and wedding season', createdAt: T0, order: 0 },
  { id: 'c2', name: 'Reels ideas', emoji: '', color: '', createdAt: T0, order: 1 },
];

/** RFC 4180 reader: what a spreadsheet would see. */
function parseCsv(s: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && s[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/** Read a store-only zip back: names and text, checking sizes and CRC-32 against the central directory. */
function unzip(bytes: Uint8Array): Array<{ name: string; text: string }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder('utf-8', { fatal: true });
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const out: Array<{ name: string; text: string }> = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(p, true)).toBe(0x02014b50);
    expect(view.getUint16(p + 8, true) & 0x0800).toBe(0x0800); // UTF-8 names
    const crc = view.getUint32(p + 16, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    expect(crc32(data)).toBe(crc);
    out.push({ name, text: dec.decode(data) });
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return out;
}

const fileOf = (data: unknown) => new File([typeof data === 'string' ? data : JSON.stringify(data)], 'backup.json', { type: 'application/json' });

beforeEach(async () => {
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.recall.clear()]);
  await db.categories.bulkPut(defaultCategories());
  await db.collections.bulkPut(COLLECTIONS);
  await settingsItem.setValue(DEFAULT_SETTINGS);
  await recallStatsItem.setValue(EMPTY_STATS);
});

describe('file names', () => {
  it('names a scoped export after its collection, tag or view', () => {
    expect(slugify('Q4 campaigns — Diwali & wedding season')).toBe('q4-campaigns-diwali-wedding-season');
    expect(slugify('पढ़ना है')).not.toBe('');
    expect(slugify('  ///  ')).toBe('');
    expect(exportFileName('csv', { name: 'Q4 campaigns' }, false)).toMatch(/^twtdash-q4-campaigns-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(exportFileName('md', undefined, true)).toMatch(/^twtdash-all-bookmarks-\d{4}-\d{2}-\d{2}\.md$/);
    expect(exportFileName('csv', undefined, false)).toMatch(/^twtdash-bookmarks-/);
    expect(exportFileName('zip', { name: 'Reels ideas' }, false, 'obsidian-')).toMatch(/^twtdash-obsidian-reels-ideas-/);
  });
});

describe('spreadsheet (CSV)', () => {
  it('starts with the post, uses readable headers, local dates and Yes/No', async () => {
    const csv = await buildCsv([
      post('1', {
        text: 'Festive campaign ideas,\nwith "quotes"',
        tags: ['diwali', 'reels'],
        collections: ['c1', 'c2'],
        starred: 1,
        note: 'for the client deck',
        summary: 'Three campaign angles',
        links: [{ url: 'https://example.com/guide?utm_source=x&utm_medium=social', display: 'example.com/guide' }],
      } as Partial<Bookmark>),
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff); // BOM: Excel reads Hindi correctly
    const [header, row] = parseCsv(csv.slice(1)) as [string[], string[]];
    expect(header).toHaveLength(CSV_COLUMNS.length);
    expect(header[0]).toBe('Post');
    expect(header).toEqual(expect.arrayContaining(['Author', 'Link', 'Posted on', 'Saved on', 'Category', 'Tags', 'Collections', 'Note', 'Starred', 'Read']));
    // No internal column names or raw machine values.
    for (const h of header) expect(h).not.toMatch(/[_]|At$|^id$/);
    const cell = (name: string) => row[header.indexOf(name)];
    expect(cell('Post')).toBe('Festive campaign ideas,\nwith "quotes"');
    expect(cell('Handle')).toBe('priya');
    expect(cell('Saved on')).toBe('2026-10-16 18:39');
    expect(cell('Posted on')).toBe('2026-09-16 18:39');
    expect(cell('Category')).toBe('Marketing & Growth');
    expect(cell('Tags')).toBe('diwali, reels');
    expect(cell('Collections')).toBe('Q4 campaigns, Reels ideas');
    expect(cell('Starred')).toBe('Yes');
    expect(cell('Read')).toBe('No');
    expect(cell('Archived')).toBe('No');
    expect(cell('Likes')).toBe('1200');
    expect(cell('Links in post')).toBe('https://example.com/guide');
    expect(row.join('|')).not.toMatch(/\b17\d{11}\b/); // no epoch milliseconds
  });

  it('keeps spreadsheet formulas in post text inert', async () => {
    const csv = await buildCsv([post('2', { text: '=HYPERLINK("http://evil.example","click")', note: '+1 for this' })]);
    const [header, row] = parseCsv(csv.slice(1)) as [string[], string[]];
    expect(row[header.indexOf('Post')]!.startsWith("'=")).toBe(true);
    expect(row[header.indexOf('Note')]!.startsWith("'+")).toBe(true);
  });
});

describe('Markdown (Notion, notes apps)', () => {
  const list = () => [
    post('10', {
      text: '# Not a heading\n1. first\n- second\n---\n#hashtag stays\nA real line',
      media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/abc.jpg', alt: 'Diwali [poster]' }],
      links: [
        { url: 'https://example.com/a?utm_campaign=z', display: 'example.com/a' },
        { url: 'https://example.com/a', display: 'example.com/a' },
      ],
      tags: ['festive ideas'],
      collections: ['c1'],
      note: 'line one\nline two',
    } as Partial<Bookmark>),
    post('11', { category: 'gone-category', text: 'Orphan post', savedAt: T0 - DAY }),
  ];

  it('titles a collection export with its name and description', async () => {
    const md = await buildMarkdown(list(), { name: 'Q4 campaigns', description: 'Diwali and wedding season' }, T0);
    const lines = md.split('\n');
    expect(lines[0]).toBe('# Q4 campaigns');
    expect(lines[2]).toBe('Diwali and wedding season');
    expect(md).toContain('2 posts');
    expect(md).toMatch(/^## Marketing & Growth \(1\)$/m);
    expect(md).toMatch(/^## Other \(1\)$/m); // a post whose category is gone still exports
  });

  it('writes images, clean links, tags and notes, and keeps post text as text', async () => {
    const md = await buildMarkdown(list(), undefined, T0);
    expect(md.split('\n')[0]).toBe('# X bookmarks');
    expect(md).toContain('![Diwali poster](https://pbs.twimg.com/media/abc.jpg)');
    // A stray "#" or "---" must not become a heading or a divider; the author's lists stay lists.
    expect(md).toContain('> \\# Not a heading');
    expect(md).toContain('> 1. first  \n> - second  \n> \\---  \n> #hashtag stays');
    expect(md).toContain('[Open on X](https://x.com/priya/status/10)');
    expect(md).toContain('#festive-ideas');
    expect(md).toContain('Collections: Q4 campaigns');
    expect(md.match(/^- https:\/\/example\.com\/a$/gm)).toHaveLength(1); // tracking removed, duplicates merged
    expect(md).not.toContain('utm_');
    expect(md).toContain('**Note:** line one  \nline two');
    expect(md).not.toMatch(/undefined|\[object Object\]|NaN/);
  });
});

describe('all that a post says', () => {
  const article = { title: 'How to price a course', preview: 'Start with the outcome.' };
  const link = 'https://x.com/i/article/1';
  const csvPost = async (patch: Partial<Bookmark>) => parseCsv((await buildCsv([post('1', patch)])).slice(1))[1]![0];

  it('includes the title and preview of an article', async () => {
    const md = await buildMarkdown([post('1', { text: link, article })]);
    expect(md).toContain(`> ${link}\n>\n> **How to price a course**\n>\n> Start with the outcome.\n`);
    const bare = await buildMarkdown([post('1', { text: '', article })]);
    expect(bare).toContain('\n> How to price a course\n>\n> Start with the outcome.\n');
    expect(bare).not.toContain('(photo or video)');
    expect(await csvPost({ text: link, article })).toBe(`${link}\nHow to price a course\nStart with the outcome.`);
    for (const text of ['', link]) expect(unzip(await buildVault([post('1', { text, article })]))[1]!.name).toMatch(/@priya How to price a course\.md$/);
    expect(unzip(await buildVault([post('1', { text: '' })]))[1]!.name).toMatch(/@priya \(photo or video\.md$/);
  });

  it('includes poll choices, and the quoted post in a spreadsheet too', async () => {
    const poll = { options: [{ label: 'Tabs', votes: 3 }, { label: 'Spaces', votes: 4 }] };
    const quoted = { id: '2', url: 'https://x.com/a/status/2', text: 'Which one?', createdAt: T0, author: post('2').author, media: [] };
    expect(await buildMarkdown([post('1', { text: 'Vote', poll })])).toContain('> Vote\n>\n> - Tabs\n> - Spaces\n');
    const odd = { options: ['> 5 years', '# 1', '* none'].map((label) => ({ label, votes: 0 })) };
    expect(await buildMarkdown([post('1', { text: 'Vote', poll: odd })])).toContain('> - \\> 5 years\n> - \\# 1\n> - \\* none\n');
    expect(await csvPost({ text: 'Vote', poll, quoted })).toBe('Vote\n- Tabs\n- Spaces\nQuoting @priya: Which one?');
  });

  it('leaves links working: only the tracking goes', async () => {
    const pairs = [
      ['https://excalidraw.com/#json=AbC,key', 'https://excalidraw.com/#json=AbC,key'],
      ['https://docs.python.org/3/library/asyncio-task.html?utm_source=x#asyncio.gather', 'https://docs.python.org/3/library/asyncio-task.html#asyncio.gather'],
      ['https://www.example.com/a/?b=2&utm_source=x&a=1%202', 'https://www.example.com/a/?b=2&a=1%202'],
      ['https://www.youtube.com/results?search_query=cats&si=abc', 'https://www.youtube.com/results?search_query=cats'],
    ];
    const links = pairs.map(([url]) => ({ url: url!, display: '', domain: '' }));
    const [header, row] = parseCsv((await buildCsv([post('1', { links })])).slice(1)) as [string[], string[]];
    expect(row[header.indexOf('Links in post')]!.split('\n')).toEqual(pairs.map((p) => p[1]));
  });

  it('keeps code, tickers and symbols as they were typed', async () => {
    const text = 'edit __init__.py a*b*c\n* item\n$TSLA/$NVDA %%x%% ~~y~~ a==b==c 5% ~3 snake_case\n* * *\n***\n#read_later #पढ़ना_है https://a.example/_x_*y*';
    const md = await buildMarkdown([post('1', { text, tags: ['read_later'] })]);
    expect(md).toContain(
      ['> edit \\_\\_init\\_\\_.py a\\*b\\*c', '> * item', '> \\$TSLA/\\$NVDA \\%\\%x\\%\\% \\~\\~y\\~\\~ a\\=\\=b\\=\\=c 5% ~3 snake_case', '> \\* \\* \\*', '> \\*\\*\\*', '> #read_later #पढ़ना_है https://a.example/_x_*y*'].join('  \n'),
    );
    expect(md).toMatch(/ · #read_later\n/);
  });

  it('keeps line breaks, and adds nothing at the end of a paragraph', async () => {
    expect(await buildMarkdown([post('1', { text: 'one\ntwo\n\nthree' })])).toContain('> one  \n> two\n> \n> three\n');
  });
});

describe('Obsidian vault (.zip)', () => {
  it('holds one valid note per post plus an index, with front-matter Obsidian reads', async () => {
    const posts = [
      post('20', { text: 'Why: "naming" matters? <a/b>', tags: ['2026', 'growth tips', '#ui/ux'], collections: ['c1'], starred: 1 }),
      post('21', { text: 'Why: "naming" matters? <a/b>', savedAt: T0 - DAY }),
      post('22', { text: 'हिंदी में एक पोस्ट', tags: ['क्रिकेट'], savedAt: T0 - 2 * DAY }),
    ];
    const files = unzip(await buildVault(posts, { name: 'Q4 campaigns' }, T0));
    expect(files).toHaveLength(4);
    const names = files.map((f) => f.name);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(4); // no clashes on Windows or macOS
    expect(names[0]).toBe('twtdash Q4 campaigns/twtdash index.md');
    for (const n of names) {
      expect(n.startsWith('twtdash Q4 campaigns/')).toBe(true);
      expect(n.split('/').pop()).not.toMatch(/[\\:*?"<>|#^[\]]/); // legal on Windows and in Obsidian links
    }
    const note = files.find((f) => f.name.includes('/Posts/') && f.text.includes('status/20'))!;
    expect(note.text.startsWith('---\n')).toBe(true);
    const front = note.text.split('---\n')[1]!;
    expect(front).toContain('author: "Priya Sharma"');
    expect(front).toContain('url: "https://x.com/priya/status/20"');
    expect(front).toContain('saved: 2026-10-16');
    expect(front).toContain('category: "Marketing & Growth"');
    expect(front).toContain('tags: ["growth-tips", "ui/ux"]'); // "2026" alone is not a valid Obsidian tag
    expect(front).toContain('collections: ["Q4 campaigns"]');
    expect(front).toContain('starred: true');
    // Every link in the index points at a note that exists.
    const index = files[0]!.text;
    const linked = [...index.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);
    expect(linked).toHaveLength(3);
    for (const l of linked) expect(names).toContain(`twtdash Q4 campaigns/Posts/${l}.md`);
    expect(files.some((f) => f.text.includes('हिंदी में एक पोस्ट'))).toBe(true);
  });

  it('makes Obsidian-safe tags', () => {
    expect(obsidianTag('growth tips')).toBe('growth-tips');
    expect(obsidianTag('#AI/agents')).toBe('AI/agents');
    expect(obsidianTag('क्रिकेट')).toBe('क्रिकेट');
    expect(obsidianTag('2026')).toBeNull();
    expect(obsidianTag('!!!')).toBeNull();
  });

  it('writes archives any unzip tool accepts', () => {
    const zip = zipStore([
      { name: 'a/नोट.md', data: 'नमस्ते', mtime: T0 },
      { name: 'a/empty.md', data: '' },
    ]);
    expect(unzip(zip)).toEqual([
      { name: 'a/नोट.md', text: 'नमस्ते' },
      { name: 'a/empty.md', text: '' },
    ]);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('backup import', () => {
  const backup = (patch: Record<string, unknown> = {}) => ({ app: 'twtdash', version: 1, exportedAt: new Date(T0).toISOString(), bookmarks: [post('30'), post('31'), post('32')], collections: COLLECTIONS, categories: [], ...patch });

  it('reports new and updated posts separately', async () => {
    await db.bookmarks.bulkPut([post('30', { note: 'mine' }), post('31')]);
    const r = await importJson(fileOf(backup()));
    expect(r).toMatchObject({ bookmarks: 3, added: 1, updated: 2, collections: 2, recall: 0, settings: false });
    expect((await db.bookmarks.get('30'))!.note).toBe('mine');
    const again = await importJson(fileOf(backup()));
    expect(again).toMatchObject({ added: 0, updated: 3 });
    expect(await db.bookmarks.count()).toBe(3);
  });

  it('restores Recall progress and preferences, never secrets', async () => {
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, apiKey: 'local-key', provider: 'byok' } });
    const r = await importJson(
      fileOf(
        backup({
          recall: [
            { id: '30', due: T0 + DAY, interval: 3, ease: 2.5, reps: 2, lapses: 0, state: 'review', lastReviewedAt: T0, postponed: true },
            { id: 'not-in-library', due: T0, interval: 1, ease: 2.5, reps: 1, lapses: 0, state: 'review', lastReviewedAt: T0 },
          ],
          recallStats: { totalReviews: 12, longest: 4, activeDays: ['2026-10-15', '2026-10-16'], restDays: [], daily: { '2026-10-16': 5 } },
          settings: { theme: 'dark', density: 'compact', singleKeyShortcuts: false, currency: 'usd', language: 'hi', toasts: 'yes', ai: { model: 'not-a-model', apiKey: 'stolen', provider: 'pro', summaries: false }, license: { key: 'x', status: 'active' } },
        }),
      ),
    );
    expect(r).toMatchObject({ recall: 1, settings: true });
    expect((await db.recall.toArray()).map((c) => [c.id, c.postponed])).toEqual([['30', true]]);
    expect((await recallStatsItem.getValue()).totalReviews).toBe(12);
    const s = await getSettings();
    expect(s).toMatchObject({ theme: 'dark', density: 'compact', singleKeyShortcuts: false, currency: 'usd', language: 'hi', toasts: true, license: null });
    expect(s.ai).toMatchObject({ apiKey: 'local-key', provider: 'byok', summaries: false, model: DEFAULT_SETTINGS.ai.model });
  });

  it('merging Recall history twice changes nothing', () => {
    const a = { totalReviews: 5, longest: 2, activeDays: ['2026-10-14'], restDays: ['2026-10-15'], daily: { '2026-10-14': 5 } };
    const b = { totalReviews: 9, longest: 3, activeDays: ['2026-10-15'], restDays: [], daily: { '2026-10-14': 2, '2026-10-15': 4 } };
    const once = mergeRecallStats(a, b);
    expect(once).toEqual({ totalReviews: 9, longest: 3, activeDays: ['2026-10-14', '2026-10-15'], restDays: [], daily: { '2026-10-14': 5, '2026-10-15': 4 } });
    expect(mergeRecallStats(once, b)).toEqual(once);
  });

  it('explains a wrong file in plain words', async () => {
    await expect(importJson(fileOf('{"hello": 1}'))).rejects.toThrow(/not a twtdash backup/i);
    await expect(importJson(fileOf('not json'))).rejects.toThrow(/not a twtdash backup/i);
    await expect(importJson(fileOf(backup({ bookmarks: [{ id: 5 }] })))).rejects.toThrow(/could be read/i);
  });
});
