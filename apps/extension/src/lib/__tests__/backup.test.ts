/**
 * Backups: what a file holds, and what a restore may and may not change.
 * The rule: a restore adds what is missing and never replaces newer work.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setArchived, setStarred } from '../actions';
import { db, defaultCategories, ensureCategories } from '../db';
import { buildCsv, buildMarkdown, buildVault, exportJson, importJson } from '../export';
import { ingestTweets, invalidateCategories } from '../ingest';
import { DEFAULT_RECALL_PREFS, EMPTY_STATS, recallPrefsItem, recallStatsItem } from '../recall';
import { SearchIndex } from '../scan-search';
import { storeNote } from '../store-note';
import { DEFAULT_SETTINGS, getSettings, settingsItem } from '../storage';
import type { Bookmark, Category, Collection, RecallCard } from '../types';
import { zipStore } from '../zip';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1, 10);

function post(id: string, patch: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    url: `https://x.com/priya/status/${id}`,
    text: `Post ${id}`,
    lang: 'en',
    createdAt: T0 - 30 * DAY,
    author: { id: 'u1', handle: 'priya', name: 'Priya Sharma', avatar: '', verified: false },
    metrics: { likes: 12, retweets: 3, replies: 5, quotes: 1, views: 90, bookmarks: 2 },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    savedAt: T0,
    capturedAt: T0,
    updatedAt: T0,
    category: 'ai',
    categorySource: 'rule',
    tags: [],
    collections: [],
    starred: 0,
    archived: 0,
    read: 0,
    note: '',
    facets: [],
    ...patch,
  };
}

const col = (id: string, name: string, patch: Partial<Collection> = {}): Collection => ({ id, name, emoji: '', color: '#123456', createdAt: T0, order: 0, ...patch });
const cat = (id: string, name: string, patch: Partial<Category> = {}): Category => ({ id, name, emoji: '', color: '#123456', description: '', keywords: '', builtin: false, enabled: true, order: 50, ...patch });
const file = (patch: Record<string, unknown> = {}) => ({ app: 'twtdash', version: 1, exportedAt: new Date(T0).toISOString(), bookmarks: [] as unknown[], collections: [] as unknown[], categories: [] as unknown[], ...patch });
const restore = (data: unknown) => importJson(new File([typeof data === 'string' ? data : JSON.stringify(data)], 'backup.json', { type: 'application/json' }));
const get = async (id: string) => (await db.bookmarks.get(id))!;

const blobs: Blob[] = [];
async function backupText(list?: Bookmark[]): Promise<string> {
  await exportJson(list, { silent: true });
  return blobs.at(-1)!.text();
}

async function snapshot() {
  return {
    bookmarks: await db.bookmarks.toArray(),
    collections: await db.collections.toArray(),
    categories: await db.categories.orderBy('order').toArray(),
    recall: await db.recall.toArray(),
    stats: await recallStatsItem.getValue(),
    prefs: await recallPrefsItem.getValue(),
    settings: await getSettings(),
  };
}

/** Same state as a new install: built-in categories seeded, everything else empty. */
async function freshInstall() {
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.recall.clear()]);
  await ensureCategories();
  invalidateCategories();
  await settingsItem.setValue(DEFAULT_SETTINGS);
  await recallStatsItem.setValue(EMPTY_STATS);
  await recallPrefsItem.setValue(DEFAULT_RECALL_PREFS);
}

beforeEach(async () => {
  blobs.length = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    blobs.push(b as Blob);
    return 'blob:test';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {} }), body: { append() {} } });
  await freshInstall();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('restoring over a library that has moved on', () => {
  it('keeps notes, newer flags, categories and collection names', async () => {
    const old = post('1', { note: 'old draft', starred: 1, read: 1, collections: ['c'], tags: ['june'] });
    await db.bookmarks.put(post('1', { note: 'NEW long note', starred: 0, archived: 1, category: 'design', categorySource: 'user', updatedAt: T0 + DAY, tags: ['october'], collections: ['c'] }));
    await db.collections.put(col('c', 'New name', { color: '#ff0000' }));
    // Neither note says when it was written, as in rows from before 1.5.3: both stay.
    await restore(file({ bookmarks: [old], collections: [col('c', 'Old name', { description: 'kept from the backup' })] }));
    expect(await get('1')).toMatchObject({ note: 'NEW long note\n\nold draft', starred: 0, read: 0, archived: 1, category: 'design', categorySource: 'user', tags: ['october', 'june'] });
    expect(await db.collections.get('c')).toMatchObject({ name: 'New name', color: '#ff0000', description: 'kept from the backup' });
  });

  it('keeps fresher post content from X, and only completes posts captured without full data', async () => {
    await db.bookmarks.bulkPut([
      post('1', { text: 'Edited on X', metrics: { ...post('1').metrics, likes: 999 }, updatedAt: T0 + DAY }),
      post('2', { text: 'Half a po', partial: true, capturedAt: T0 + DAY, updatedAt: T0 + DAY }),
    ]);
    await restore(file({ bookmarks: [post('1'), post('2', { text: 'Half a post is now whole', links: [{ url: 'https://example.com/a', display: 'example.com/a', domain: 'example.com' }] })] }));
    expect(await get('1')).toMatchObject({ text: 'Edited on X', metrics: { likes: 999 } });
    const whole = await get('2');
    expect(whole).toMatchObject({ text: 'Half a post is now whole', links: [{ domain: 'example.com' }] });
    expect(whole.partial).toBeFalsy();
  });

  it('brings everything back when X was synced before restoring', async () => {
    // Fresh rows: newer timestamps, but nothing in them is the user's work.
    await db.bookmarks.bulkPut([post('1', { capturedAt: T0 + 9 * DAY, updatedAt: T0 + 9 * DAY }), post('2', { capturedAt: T0 + 9 * DAY, updatedAt: T0 + 9 * DAY, starred: 1 })]);
    await restore(
      file({
        bookmarks: [
          post('1', { note: 'mine', starred: 1, read: 1, archived: 1, category: 'design', categorySource: 'user', summary: 'Gist', aiAt: T0 }),
          post('2', { note: 'also mine', read: 1, category: 'dev', categorySource: 'ai' }),
        ],
      }),
    );
    expect(await get('1')).toMatchObject({ note: 'mine', starred: 1, read: 1, archived: 1, category: 'design', categorySource: 'user', summary: 'Gist', aiAt: T0 });
    expect(await get('2')).toMatchObject({ note: 'also mine', starred: 1, read: 1, category: 'dev', categorySource: 'ai' });
  });

  it('keeps the newest AI summary', async () => {
    await db.bookmarks.bulkPut([post('1', { summary: 'newer', aiAt: T0 + DAY }), post('2', { summary: 'older', aiAt: T0 - DAY })]);
    await restore(file({ bookmarks: [post('1', { summary: 'backup', aiAt: T0 }), post('2', { summary: 'backup', aiAt: T0 })] }));
    expect(await get('1')).toMatchObject({ summary: 'newer', aiAt: T0 + DAY });
    expect(await get('2')).toMatchObject({ summary: 'backup', aiAt: T0 });
  });

  it('does not mark a post removed from X as saved there again', async () => {
    await db.bookmarks.put(post('1', { sources: [], removedFromX: T0 + DAY, starred: 1, updatedAt: T0 + DAY }));
    await restore(file({ bookmarks: [post('1')] }));
    expect(await get('1')).toMatchObject({ sources: [], removedFromX: T0 + DAY });
  });

  it('leaves preferences chosen on this device alone and fills in the rest', async () => {
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, theme: 'light' });
    await recallPrefsItem.setValue({ ...DEFAULT_RECALL_PREFS, categories: ['dev'] });
    const r = await restore(file({ settings: { theme: 'dark', density: 'compact' }, recallPrefs: { ...DEFAULT_RECALL_PREFS, categories: ['ai'] } }));
    expect(r.settings).toBe(true);
    expect(await getSettings()).toMatchObject({ theme: 'light', density: 'compact' });
    expect((await recallPrefsItem.getValue()).categories).toEqual(['dev']);
  });

  it('keeps both notes when neither is the older version of the other, once', async () => {
    await db.bookmarks.bulkPut([post('1', { note: 'new laptop', capturedAt: T0 + DAY, updatedAt: T0 + DAY }), post('2', { note: 'draft' }), post('3', { note: 'mine' })]);
    const data = file({ bookmarks: [post('1', { note: 'old laptop' }), post('2', { note: 'draft, finished', updatedAt: T0 + DAY }), post('3', { note: 'other', updatedAt: T0 + DAY })] });
    await restore(data);
    const notes = async () => (await db.bookmarks.toArray()).map((b) => b.note);
    expect(await notes()).toEqual(['new laptop\n\nold laptop', 'draft, finished', 'mine\n\nother']);
    const { updatedAt } = await get('1');
    await restore(data);
    expect(await notes()).toEqual(['new laptop\n\nold laptop', 'draft, finished', 'mine\n\nother']);
    expect((await get('1')).updatedAt).toBe(updatedAt);
  });

  const notesOf = async () => (await db.bookmarks.toArray()).map((b) => b.note);

  /** The same library on two devices; the other one then changes it, and its backup comes here. */
  const elsewhere = async (change: () => Promise<unknown>) => {
    const here = await db.bookmarks.toArray();
    await change();
    const text = await backupText();
    await db.bookmarks.clear();
    await db.bookmarks.bulkPut(here);
    return text;
  };

  it('a sync or a restore here does not hide what was starred and noted on another device', async () => {
    await restore(file({ bookmarks: [post('1'), post('2')] })); // stamps both rows
    const text = await elsewhere(async () => {
      await setStarred(['1', '2'], true);
      await storeNote('1', 'from the other device');
    });
    const { text: words, lang, url, createdAt, author, metrics, media, links, hashtags, mentions, isReply, isNote } = post('1');
    await ingestTweets([{ tweet: { id: '1', text: words, lang, url, createdAt, author, metrics: { ...metrics, likes: 99 }, media, links, hashtags, mentions, isReply, isNote } }], { source: 'bookmark' });
    await db.bookmarks.update('2', { updatedAt: Date.now() + 60_000 });
    await restore(text);
    expect(await get('1')).toMatchObject({ starred: 1, note: 'from the other device', metrics: { likes: 99 } });
    expect(await get('2')).toMatchObject({ starred: 1 });
  });

  it('two devices that restore each other end up with the marks and notes of both', async () => {
    await db.bookmarks.put(post('1'));
    const there = await elsewhere(async () => {
      await setStarred(['1'], true);
      await storeNote('1', 'theirs');
    });
    const other = JSON.parse(there).bookmarks as Bookmark[];
    await db.bookmarks.update('1', { note: 'mine', archived: 1, editedAt: other[0]!.editedAt! - 1 });
    await restore(there);
    const both = { starred: 1, archived: 1, note: 'mine\n\ntheirs' };
    expect(await get('1')).toMatchObject(both);
    const back = await backupText();
    await db.bookmarks.clear();
    await db.bookmarks.bulkPut(other);
    await restore(back);
    expect(await get('1')).toMatchObject(both);
  });

  it('a star elsewhere does not make an older note there the newer one', async () => {
    await db.bookmarks.put(post('1'));
    await storeNote('1', 'the day we met');
    const text = await elsewhere(() => setStarred(['1'], true));
    await storeNote('1', 'the day we met was a Friday, and it rained');
    const data = JSON.parse(text);
    // Starred there after the note was finished here.
    data.bookmarks[0].editedAt = data.bookmarks[0].updatedAt = Date.now() + 5000;
    const r = await restore(data);
    expect(r.joinedNotes).toBe(0);
    expect(await get('1')).toMatchObject({ note: 'the day we met was a Friday, and it rained', starred: 1 });
  });

  it('two different notes with a time: the later one stays when it is here; a later one from the file never takes away what is here', async () => {
    await db.bookmarks.bulkPut([post('1'), post('2')]);
    await storeNote('2', 'written here first');
    await new Promise((r) => setTimeout(r, 5));
    const text = await elsewhere(async () => {
      await storeNote('1', 'written there first');
      await storeNote('2', 'corrected there');
    });
    await new Promise((r) => setTimeout(r, 5));
    await storeNote('1', 'written here later');
    expect((await restore(text)).joinedNotes).toBe(1);
    expect(await notesOf()).toEqual(['written here later', 'written here first\n\ncorrected there']);
    await setStarred(['1', '2'], true);
    await restore(text);
    expect(await notesOf()).toEqual(['written here later', 'written here first\n\ncorrected there']);
  });

  it('two computers that change the same long note and restore each other: every paragraph stays once', async () => {
    let [here, there] = [post('1', { note: 'plan\n\nbudget 40k' }), post('1', { note: 'plan\n\nbudget 40k', capturedAt: T0 + 1 })];
    for (let i = 0; i < 6; i++) {
      here = { ...here, note: here.note.replace('plan', `plan h${i}`) };
      there = { ...there, note: there.note.replace('plan', `plan t${i}`) };
      await db.bookmarks.clear();
      await db.bookmarks.put(here);
      await restore(file({ bookmarks: [there] }));
      here = await get('1') as Bookmark;
      await db.bookmarks.clear();
      await db.bookmarks.put(there);
      await restore(file({ bookmarks: [here] }));
      there = await get('1') as Bookmark;
    }
    expect(here.note.split('budget 40k')).toHaveLength(2);
    expect(here.note.length).toBeLessThan(400);
  });

  it('a backup from before notes had a time does not undo what was emptied or rewritten here since', async () => {
    await db.bookmarks.bulkPut([post('1', { note: 'emptied later' }), post('2', { note: 'first words' }), post('3', { note: 'theirs' })]);
    const old = await backupText();
    await storeNote('1', '');
    await storeNote('2', 'rewritten');
    // Changed in the file after the note here: which one is newer is not known, so both stay.
    const data = JSON.parse(old);
    await storeNote('3', 'mine');
    data.bookmarks[2].updatedAt = Date.now() + 60_000;
    const r = await restore(data);
    expect(await notesOf()).toEqual(['', 'rewritten', 'mine\n\ntheirs']);
    expect(r.joinedNotes).toBe(1);
  });

  it('a second restore says nothing about collections that stayed as they were', async () => {
    const data = file({ bookmarks: [post('1', { collections: ['c1'] })], collections: [{ id: 'c1', name: 'Read again', icon: 'folder', color: '#123456', createdAt: T0, updatedAt: T0 }] } as never);
    expect((await restore(data)).collections).toBe(1);
    expect((await restore(data)).collections).toBe(0);
  });

  it('an empty note in a file says nothing about the note emptied here', async () => {
    await db.bookmarks.put(post('1'));
    await storeNote('1', 'a secret');
    const old = await backupText();
    await storeNote('1', '');
    await restore({ ...file({ bookmarks: [post('1', { capturedAt: T0 + DAY })] }), scope: 'selection' } as never);
    await restore(old);
    expect((await get('1')).note).toBe('');
  });

  it('without a time on both sides no words are lost: joined, said, and not a second time', async () => {
    await db.bookmarks.bulkPut([post('1', { note: 'mine', editedAt: T0 + DAY }), post('2', { note: 'long and longer', editedAt: T0 + DAY }), post('3')]);
    await storeNote('3', 'timed');
    // The third row was changed there after the note here: its note may be the newer one.
    const data = file({ bookmarks: [post('1', { note: 'theirs' }), post('2', { note: 'long' }), post('3', { note: 'other', updatedAt: Date.now() + 60_000 })] });
    expect((await restore(data)).joinedNotes).toBe(2);
    expect(await notesOf()).toEqual(['mine\n\ntheirs', 'long and longer', 'timed\n\nother']);
    expect((await restore(data)).joinedNotes).toBe(0);
    // The other computer, where the same two were joined the other way round.
    expect((await restore(file({ bookmarks: [post('1', { note: 'theirs\n\nmine' })] }))).joinedNotes).toBe(0);
    expect(await notesOf()).toEqual(['mine\n\ntheirs', 'long and longer', 'timed\n\nother']);
  });

  it('an old backup does not bring back a note deleted or shortened here since', async () => {
    await db.bookmarks.bulkPut([post('1'), post('2')]);
    await storeNote('1', 'a secret');
    await storeNote('2', 'one. two. three.');
    const old = await backupText();
    await new Promise((r) => setTimeout(r, 5));
    await storeNote('1', '');
    await storeNote('2', 'one.');
    await restore(old);
    expect(await notesOf()).toEqual(['', 'one.']);
  });

  it('a note changed by an older version, which leaves the old time there, is not taken for the older one', async () => {
    await db.bookmarks.put(post('1'));
    await storeNote('1', 'start');
    const there = JSON.parse(await backupText());
    await new Promise((r) => setTimeout(r, 5));
    await storeNote('1', 'written here');
    there.bookmarks[0].note = 'written in 1.5.2';
    there.bookmarks[0].updatedAt = there.bookmarks[0].editedAt = Date.now() + 1000;
    expect((await restore(there)).joinedNotes).toBe(1);
    expect(await notesOf()).toEqual(['written here\n\nwritten in 1.5.2']);
  });

  it('what was changed here last still stands, also over a backup synced after it', async () => {
    await db.bookmarks.put(post('1'));
    const text = await elsewhere(() => setStarred(['1'], true));
    const data = JSON.parse(text);
    data.bookmarks[0].updatedAt += DAY;
    await setStarred(['1'], true);
    await db.bookmarks.update('1', { editedAt: data.bookmarks[0].editedAt + 1, starred: 0 });
    await restore(data);
    expect((await get('1')).starred).toBe(0);
  });

  it('does not bring back "Not useful" for a post taken out of the archive since', async () => {
    const cards = ['1', '2', '3'].map((id): RecallCard => ({ id, due: T0, interval: 0, ease: 2.5, reps: 1, lapses: 0, state: 'done', lastRating: id === '2' ? 'mastered' : 'notUseful', lastReviewedAt: T0 }));
    await db.bookmarks.bulkPut([post('1', { archived: 1 }), post('2', { archived: 1 })]);
    await db.recall.bulkPut(cards.slice(0, 2));
    const old = file({ bookmarks: ['1', '2', '3'].map((id) => post(id, { archived: 1 })), recall: cards });
    await setArchived(['1', '2'], false);
    await db.recall.clear();
    await restore(old);
    expect((await get('1')).archived).toBe(0);
    expect((await db.recall.toArray()).map((c) => c.id)).toEqual(['2', '3']);
  });

  it('writes nothing for posts the backup does not change', async () => {
    await db.bookmarks.put(post('1', { updatedAt: T0 + DAY }));
    expect(await restore(file({ bookmarks: [post('1')] }))).toMatchObject({ added: 0, updated: 1 });
    expect((await get('1')).updatedAt).toBe(T0 + DAY);
  });
});

describe('X bookmark folders', () => {
  it('uses the folder already here instead of adding a second copy', async () => {
    await db.collections.put(col('col_new', 'Work', { xFolderId: '777' }));
    await db.bookmarks.put(post('1', { collections: ['col_new'] }));
    await restore(file({ bookmarks: [post('1', { collections: ['col_old'] }), post('2', { collections: ['col_old', 'mine'] })], collections: [col('col_old', 'Work', { xFolderId: '777' }), col('mine', 'Mine')] }));
    expect((await db.collections.toArray()).map((c) => c.id)).toEqual(['col_new', 'mine']);
    expect((await get('1')).collections).toEqual(['col_new']);
    expect((await get('2')).collections).toEqual(['col_new', 'mine']);
  });

  it('heals a backup that already holds the folder twice', async () => {
    await restore(file({ bookmarks: [post('1', { collections: ['a', 'b'] }), post('2', { collections: ['b'] })], collections: [col('a', 'Work', { xFolderId: '7' }), col('b', 'Work', { xFolderId: '7' })] }));
    expect((await db.collections.toArray()).map((c) => c.id)).toEqual(['a']);
    expect((await get('1')).collections).toEqual(['a']);
    expect((await get('2')).collections).toEqual(['a']);
  });
});

describe('Recall options', () => {
  const prefs = async (theirs: Record<string, unknown>) => {
    await restore(file({ recallPrefs: theirs }));
    return recallPrefsItem.getValue();
  };

  it('"Hide the post until I ask" turned off comes along; a backup from before it, or of a mind to hide, changes nothing', async () => {
    expect((await prefs({ cardsPerDay: 5, categories: [] })).hideFirst).toBe(true);
    expect((await prefs({ ...DEFAULT_RECALL_PREFS, hideFirst: false })).hideFirst).toBe(false);
    expect((await prefs({ ...DEFAULT_RECALL_PREFS, hideFirst: true })).hideFirst).toBe(false);
  });

  it('"everything" comes along where nothing was chosen, and never over categories picked here', async () => {
    expect((await prefs({ cardsPerDay: 5, categories: [] })).everything).toBe(false);
    expect((await prefs({ ...DEFAULT_RECALL_PREFS, everything: true })).everything).toBe(true);
    await recallPrefsItem.setValue({ ...DEFAULT_RECALL_PREFS, categories: ['dev'], everything: false });
    expect(await prefs({ ...DEFAULT_RECALL_PREFS, everything: true })).toMatchObject({ categories: ['dev'], everything: false });
  });
});

describe('categories', () => {
  const edited = () => defaultCategories().map((c) => (c.id === 'ai' ? { ...c, name: 'LLMs', keywords: 'sarvam, krutrim' } : c.id === 'crypto' ? { ...c, enabled: false } : c));

  it('restores edited built-in categories and their order on a new device', async () => {
    const list = edited();
    [list[0]!.order, list[3]!.order] = [list[3]!.order, list[0]!.order];
    await restore(file({ categories: list }));
    const rows = await db.categories.orderBy('order').toArray();
    expect(rows).toEqual([...list].sort((a, b) => a.order - b.order));
    expect((await db.categories.get('ai'))!.name).toBe('LLMs');
  });

  it('keeps what was edited here, built-in or custom', async () => {
    await db.categories.update('ai', { name: 'My AI' });
    await db.categories.update('crypto', { keywords: 'btc' });
    await db.categories.put(cat('cat_1', 'Cricket (mine)', { keywords: 'ipl' }));
    await restore(file({ categories: [...edited(), cat('cat_1', 'Cricket', { keywords: 'old', description: 'filled in' })] }));
    expect(await db.categories.get('ai')).toMatchObject({ name: 'My AI', keywords: 'sarvam, krutrim' });
    expect(await db.categories.get('crypto')).toMatchObject({ keywords: 'btc', enabled: true });
    expect(await db.categories.get('cat_1')).toMatchObject({ name: 'Cricket (mine)', keywords: 'ipl', description: 'filled in' });
  });

  it('keeps a local order, adds new categories before "Other" and is stable when repeated', async () => {
    await db.categories.update('ai', { order: 1 });
    await db.categories.update('dev', { order: 0 });
    const data = file({ categories: [...defaultCategories(), cat('cat_x', 'Extra', { order: 3 })] });
    await restore(data);
    const ids = async () => (await db.categories.orderBy('order').toArray()).map((c) => c.id);
    const first = await ids();
    expect(first.slice(0, 2)).toEqual(['dev', 'ai']);
    expect(first.slice(-2)).toEqual(['cat_x', 'other']);
    const orders = (await db.categories.toArray()).map((c) => c.order);
    expect(new Set(orders).size).toBe(orders.length);
    await restore(data);
    expect(await ids()).toEqual(first);
  });

  it('puts a category that shipped after the backup where it belongs', async () => {
    const list = edited().filter((c) => c.id !== 'sports').reverse().map((c, i) => ({ ...c, order: i }));
    await restore(file({ categories: list }));
    const ids = (await db.categories.orderBy('order').toArray()).map((c) => c.id);
    expect(ids).toHaveLength(defaultCategories().length);
    expect(ids).toContain('sports');
    expect(ids.at(-1)).toBe('other');
  });
});

describe('files that cannot be trusted', () => {
  it('repairs damaged media, links and embeds so search and every export keep working', async () => {
    await restore(
      file({
        bookmarks: [
          {
            ...post('1', { text: 'findme' }),
            media: [null, { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', width: 'wide' }, { type: 'photo' }, { type: 'photo', url: 'javascript:alert(1)' }],
            links: [null, { url: 'https://example.com/a' }, { url: 'javascript:alert(1)', display: 'x', domain: 'x' }],
            quoted: {},
            card: { url: 'javascript:alert(1)', title: 'x' },
            poll: { options: null },
            article: { title: 3 },
            hashtags: null,
            mentions: [null, 'a'],
            summary: 5,
          },
        ],
      }),
    );
    const b = await get('1');
    expect(b.media).toEqual([{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }]);
    expect(b.links).toEqual([{ url: 'https://example.com/a', display: 'https://example.com/a', domain: 'example.com' }]);
    expect(b).toMatchObject({ hashtags: [], mentions: ['a'] });
    for (const k of ['quoted', 'card', 'poll', 'article', 'summary']) expect(b).not.toHaveProperty(k);
    await buildCsv([b]);
    await buildMarkdown([b]);
    await buildVault([b]);
    const index = new SearchIndex();
    index.sync([b]);
    expect(index.search('findme').size).toBe(1);
  });

  const card = { id: '1', due: T0, interval: 3, ease: 2.5, reps: 1, lapses: 0, state: 'review' };
  const DAMAGED: Array<[string, Record<string, unknown>]> = [
    ['a post with broken tags', { bookmarks: [post('1'), { ...post('2'), tags: 5 }] }],
    ['a post without an author', { bookmarks: [post('1'), { ...post('2'), author: null }] }],
    ['a post linking to a script', { bookmarks: [post('1'), post('2', { url: 'javascript:alert(1)' })] }],
    ['a broken collection', { bookmarks: [post('1')], collections: [{ id: 5 }] }],
    ['a broken category', { bookmarks: [post('1')], categories: [{ id: 'bad', name: 3 }] }],
    ['a broken Recall card', { bookmarks: [post('1')], recall: [card, { id: '1', due: 'soon' }] }],
    ['collections that are not a list', { bookmarks: [post('1')], collections: 'lots' }],
  ];
  for (const [name, patch] of DAMAGED) {
    it(`changes nothing for a file with ${name}`, async () => {
      await db.bookmarks.put(post('9', { note: 'local' }));
      const before = await snapshot();
      const err = await restore(file({ settings: { theme: 'dark' }, recallStats: { totalReviews: 9 }, ...patch })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/could not be read.*nothing was changed/i);
      expect(await snapshot()).toEqual(before);
    });
  }

  it('changes nothing when the library cannot be written', async () => {
    const before = await snapshot();
    vi.spyOn(db.recall, 'bulkPut').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const err = await restore(file({ bookmarks: [post('1')], collections: [col('c', 'C')], recall: [card], settings: { theme: 'dark' }, recallStats: { totalReviews: 9 } })).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/couldn’t save it, so your library was not changed/);
    expect(await snapshot()).toEqual(before);
  });

  it('accepts files from the first release: no Recall, settings or newer fields', async () => {
    const { facets: _f, capturedAt: _c, hashtags: _h, mentions: _m, isNote: _n, ...bare } = post('1', { note: 'from 2025' });
    const r = await restore({ app: 'twtdash', version: 1, exportedAt: 'x', bookmarks: [{ ...bare, metrics: { ...bare.metrics, views: null } }], collections: [], categories: [] });
    expect(r).toMatchObject({ added: 1, recall: 0, settings: false });
    expect(await get('1')).toMatchObject({ note: 'from 2025', hashtags: [], mentions: [], metrics: { likes: 12, views: 0 } });
    expect(Array.isArray((await get('1')).facets)).toBe(true);
  });
});

describe('a backup of a selection', () => {
  it('holds only the collections and custom categories those posts use', async () => {
    await db.collections.bulkPut([col('s', 'Shared'), col('j', 'Job hunt')]);
    await db.categories.bulkPut([cat('cat_c', 'ClientX', { keywords: 'acme' }), cat('cat_u', 'Used')]);
    await db.categories.update('ai', { keywords: 'private keyword' });
    const text = await backupText([post('1', { collections: ['s'], category: 'cat_u' }), post('2')]);
    const data = JSON.parse(text);
    expect(data.collections.map((c: Collection) => c.name)).toEqual(['Shared']);
    expect(data.categories.map((c: Category) => c.name)).toEqual(['Used']);
    expect(text).not.toMatch(/Job hunt|acme|private keyword/);
  });
});

describe('large libraries', () => {
  it('writes ZIP64 records when there are too many files for a plain zip', () => {
    const small = zipStore([{ name: 'a.md', data: 'a' }]);
    expect(new DataView(small.buffer).getUint32(small.length - 42, true)).not.toBe(0x07064b50);
    const n = 65_600;
    const zip = zipStore(Array.from({ length: n }, (_, i) => ({ name: `${i}.md`, data: 'x', mtime: T0 })));
    const v = new DataView(zip.buffer);
    const end = zip.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 8, true)).toBe(0xffff);
    expect(v.getUint16(end + 10, true)).toBe(0xffff);
    const locator = end - 20;
    expect(v.getUint32(locator, true)).toBe(0x07064b50);
    const at = Number(v.getBigUint64(locator + 8, true));
    expect(at).toBe(locator - 56);
    expect(v.getUint32(at, true)).toBe(0x06064b50);
    expect(Number(v.getBigUint64(at + 24, true))).toBe(n);
    expect(Number(v.getBigUint64(at + 32, true))).toBe(n);
    // The directory it points at really holds every file.
    let p = Number(v.getBigUint64(at + 48, true));
    let seen = 0;
    for (; p < at && v.getUint32(p, true) === 0x02014b50; seen++) {
      p += 46 + v.getUint16(p + 28, true);
    }
    expect(seen).toBe(n);
    expect(p).toBe(at);
  }, 60_000);

  it('writes Markdown in time that grows with the library, not its square', async () => {
    const list = Array.from({ length: 32_000 }, (_, i) => post(String(i)));
    // Compared with itself, best of three, so a busy machine slows both sides alike.
    const best = async (posts: Bookmark[]) => {
      let ms = Infinity;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        await buildMarkdown(posts);
        ms = Math.min(ms, performance.now() - t0);
      }
      return ms;
    };
    const small = await best(list.slice(0, 8_000));
    const ratio = (await best(list)) / small;
    // Four times the posts: about 4 when linear, about 16 when quadratic.
    expect(ratio).toBeLessThan(9);
  }, 60_000);
});

/* ------------------------------------------------------------------ */
/* Round trip                                                          */
/* ------------------------------------------------------------------ */

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = ['हिंदी में नोट', 'क्षत्रिय श्री', 'தமிழ் குறிப்பு', 'கிரிக்கெட்', '👩🏽‍💻🇮🇳', '😀', '\n', '\r\n', '\t', '"', "'", '“”', '\\', '\\n', ',', ';', '=SUM(A1:A9)', '+91', '-2+3', '@cmd', '=HYPERLINK("http://x","y")', '<b>&amp;', '```', '---', '[[x]]', '\u0000', '\u2028', '\ufeff', '\ud83d', ' ', 'plain'];

function randomLibrary(seed: number) {
  const r = rng(seed);
  const int = (n: number) => Math.floor(r() * n);
  const text = (max: number) => Array.from({ length: int(max + 1) }, () => PIECES[int(PIECES.length)]!).join('');
  const maybe = <T,>(v: () => T) => (r() < 0.5 ? v() : undefined);
  const flag = () => (r() < 0.5 ? 1 : 0) as 0 | 1;
  const collections = Array.from({ length: 5 }, (_, i) => col(`col_${i}`, text(3) || 'name', { order: i, description: maybe(() => text(4)), icon: maybe(() => 'rocket'), xFolderId: i < 2 ? `f${i}` : undefined }));
  const customs = Array.from({ length: 3 }, (_, i) => cat(`cat_${i}`, text(3) || 'name', { keywords: text(3), description: text(3), enabled: r() < 0.5 }));
  const builtins = defaultCategories().map((c) => ({ ...c, name: r() < 0.3 ? text(3) || c.name : c.name, keywords: r() < 0.3 ? text(3) : '', enabled: c.id === 'other' || r() < 0.8 }));
  const other = builtins.pop()!;
  const categories: Category[] = [...builtins, ...customs].sort(() => r() - 0.5).concat(other).map((c, i) => ({ ...c, order: i }));
  const author = () => ({ id: String(int(99)), handle: `user_${int(9)}`, name: text(3), avatar: '', verified: r() < 0.5, followers: maybe(() => int(1e6)) });
  const media = () => Array.from({ length: int(4) }, () => ({ type: (['photo', 'video', 'gif'] as const)[int(3)]!, url: `https://pbs.twimg.com/media/${int(1e6)}.jpg`, width: maybe(() => 1200), alt: maybe(() => text(3)) }));
  const bookmarks = Array.from({ length: 25 }, (_, i) =>
    post(String(1_876_543_210_987_654_300n + BigInt(i)), {
      text: text(12),
      author: author(),
      media: media(),
      links: Array.from({ length: int(3) }, () => ({ url: `https://example.com/${int(99)}`, display: text(2), domain: 'example.com' })),
      hashtags: Array.from({ length: int(3) }, () => text(1)),
      quoted: maybe(() => ({ id: '5', url: 'https://x.com/a/status/5', text: text(5), createdAt: T0, author: author(), media: media() })),
      card: maybe(() => ({ url: 'https://example.com', title: text(3) })),
      poll: maybe(() => ({ options: [{ label: text(2), votes: int(99) }] })),
      article: maybe(() => ({ title: text(3) })),
      savedAt: T0 - int(1e9),
      capturedAt: T0 - int(1e6),
      category: categories[int(categories.length)]!.id,
      categorySource: (['rule', 'author', 'ai', 'user'] as const)[int(4)]!,
      sources: r() < 0.2 ? [] : r() < 0.5 ? ['bookmark'] : ['like', 'bookmark'],
      removedFromX: maybe(() => T0),
      tags: [...new Set(Array.from({ length: int(4) }, () => text(2)))],
      collections: collections.filter(() => r() < 0.3).map((c) => c.id),
      note: text(8),
      summary: maybe(() => text(4)),
      aiAt: maybe(() => T0),
      partial: maybe(() => true),
      starred: flag(),
      read: flag(),
      archived: flag(),
    }),
  );
  const recall: RecallCard[] = bookmarks.filter(() => r() < 0.4).map((b) => ({ id: b.id, due: r() < 0.2 ? 8.64e15 : T0 + int(1e9), interval: int(100), ease: 2.5, reps: int(5), lapses: int(3), state: (['new', 'learning', 'review', 'done'] as const)[int(4)]!, lastReviewedAt: maybe(() => T0) }));
  return { bookmarks, collections, categories, recall };
}

describe('round trip', () => {
  /** `undefined` fields count as absent, as in JSON; `updatedAt` is stamped by the restore so open screens refresh. */
  const plain = (s: Awaited<ReturnType<typeof snapshot>>) => JSON.parse(JSON.stringify({ ...s, bookmarks: s.bookmarks.map(({ updatedAt: _u, ...b }) => b) }));

  for (let seed = 1; seed <= 25; seed++) {
    it(`reproduces a random library on a fresh install, and repeating it changes nothing (${seed})`, async () => {
      const lib = randomLibrary(seed);
      await db.bookmarks.bulkPut(lib.bookmarks);
      await db.collections.bulkPut(lib.collections);
      await db.categories.bulkPut(lib.categories);
      await db.recall.bulkPut(lib.recall);
      await settingsItem.setValue({ ...DEFAULT_SETTINGS, theme: 'dark', language: 'hi', showMetrics: false, ai: { ...DEFAULT_SETTINGS.ai, summaries: false } });
      await recallStatsItem.setValue({ totalReviews: 7, longest: 2, activeDays: ['2026-05-30', '2026-05-31'], restDays: ['2026-05-29'], daily: { '2026-05-31': 4 } });
      await recallPrefsItem.setValue({ ...DEFAULT_RECALL_PREFS, categories: ['ai', 'cat_0'] });
      const before = await snapshot();
      const json = await backupText();

      await freshInstall();
      const r = await restore(json);
      expect(r).toMatchObject({ bookmarks: 25, added: 25, updated: 0, collections: 5, recall: lib.recall.length, settings: true });
      const once = await snapshot();
      expect(plain(once)).toEqual(plain(before));
      await restore(json);
      expect(await snapshot()).toEqual(once);
    });
  }
});

describe('tags the AI added', () => {
  it('keep that mark through a restore, unless either side holds the tag as the user’s own', async () => {
    await db.bookmarks.add(post('9', { tags: ['a', 'mine'], aiTags: ['a'] }));
    await restore(file({ bookmarks: [post('9', { tags: ['a', 'b', 'c'], aiTags: ['a', 'b'] })] }));
    const b = await get('9');
    expect([...b.tags].sort()).toEqual(['a', 'b', 'c', 'mine']);
    expect([...(b.aiTags ?? [])].sort()).toEqual(['a', 'b']);
  });

  it('a malformed mark is dropped instead of breaking the post', async () => {
    await restore(file({ bookmarks: [{ ...post('10', { tags: ['a'] }), aiTags: 7 }] }));
    expect(await get('10')).not.toHaveProperty('aiTags');
  });
});
