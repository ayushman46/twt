import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { db } from '../db';
import { importJson } from '../export';
import { parseHash } from '@/hooks/route';
import { findSaved, MAX_SAVED, MAX_SAVED_NAME, mergeSaved, moveSaved, readSavedSearches, removeSaved, renameSaved, savedHash, savedSearchesItem, saveSearch, type SavedSearch } from '../saved-searches';
import { popUndo } from '../undo';
import { readLibraryAddress } from '../url-state';
import { wipeEverything } from '../wipe';

vi.mock('sonner', () => ({ toast: Object.assign(() => 1, { success: () => 1, error: () => 1, dismiss: () => 1 }) }));

const Q = 'agents -beginner "exact words" from:maya cat:ai after:2026-01';
const save = (name: string, q: string, more: Partial<SavedSearch> = {}) => saveSearch({ name, q, sort: 'saved', scope: { kind: 'all' }, ...more });
const list = () => savedSearchesItem.getValue();
const names = async () => (await list()).map((s) => s.name).join();

beforeEach(async () => {
  fakeBrowser.reset();
  await Promise.all([db.bookmarks.clear(), db.collections.clear()]);
});

describe('saved searches', () => {
  it('open with the same words, operators, view and order', async () => {
    await save('Agents', Q, { sort: 'likes', scope: { kind: 'collection', value: 'c/1 ü' } });
    const hash = savedHash((await list())[0]!);
    expect(readLibraryAddress(hash)).toEqual({ q: Q, sort: 'likes' });
    expect(parseHash(hash).scope).toEqual({ kind: 'collection', value: 'c/1 ü' });
    // The usual order is named too: without it the one in use would stay.
    await save('Plain', 'x');
    expect(readLibraryAddress(savedHash((await list())[1]!)).sort).toBe('saved');
  });

  it('are renamed, moved within their ends, removed, and put back where they were', async () => {
    for (const n of ['a', 'b', 'c']) await save(n, n);
    const [a, b, c] = await list();
    await renameSaved(b!.id, '  B  two ');
    await renameSaved(a!.id, '   ');
    await moveSaved(c!.id, -1);
    await moveSaved(a!.id, -1);
    expect(await names()).toBe('a,c,B two');
    const undo = await removeSaved(c!.id);
    expect(await names()).toBe('a,B two');
    expect(await undo()).toBe(1);
    expect(await names()).toBe('a,c,B two');
    expect(await undo()).toBe(0);
  });

  it('the same search is there once, and there is an end to them', async () => {
    await save('one', 'agents');
    await save('two', ' agents ');
    expect(await names()).toBe('two');
    await save('other view', 'agents', { scope: { kind: 'unread' } });
    expect(await names()).toBe('two,other view');
    expect(findSaved(await list(), 'agents ', { kind: 'unread' })?.name).toBe('other view');
    expect(findSaved(await list(), '', { kind: 'all' })).toBeUndefined();
    await savedSearchesItem.setValue(Array.from({ length: MAX_SAVED }, (_, i) => ({ id: `${i}`, name: `${i}`, q: `${i}`, sort: 'saved', scope: { kind: 'all' }, at: 0 })));
    expect(await save('too many', 'more')).toBe(false);
    expect(await list()).toHaveLength(MAX_SAVED);
  });

  it('no two have one name: the later one gets a number, when it is saved and when it is renamed', async () => {
    expect(await save('harlow', 'harlow')).toBe('harlow');
    expect(await save('Harlow', 'harlow', { scope: { kind: 'unread' } })).toBe('Harlow 2');
    expect(await save('harlow', 'harlow water')).toBe('harlow 3');
    // The same search again keeps its own name.
    expect(await save('harlow', 'harlow')).toBe('harlow');
    const [, second] = await list();
    expect(await renameSaved(second!.id, 'harlow')).toBe('harlow 2');
    expect(await names()).toBe('harlow,harlow 2,harlow 3');
    // Within the longest name there can be.
    const long = 'x'.repeat(MAX_SAVED_NAME);
    await save(long, 'a');
    expect(await save(long, 'b')).toBe(`${'x'.repeat(MAX_SAVED_NAME - 2)} 2`);
  });

  it('two saved at the same moment are both kept', async () => {
    await Promise.all([save('a', 'a'), save('b', 'b'), save('c', 'c')]);
    expect((await list()).length).toBe(3);
  });

  it('a damaged row is left out, and an unknown view or order becomes the usual one', () => {
    expect(readSavedSearches([null, 1, { id: 'x', name: '', q: 'a' }, { id: 'y', name: 'ok', q: 'a', sort: 'nope', scope: { kind: 'constructor', value: 'x' } }, { id: 'z', name: 'n', q: 'b', scope: { kind: 'tag' } }])).toMatchObject([
      { id: 'y', sort: 'saved', scope: { kind: 'all' } },
      { id: 'z', scope: { kind: 'all' } },
    ]);
    expect(readSavedSearches({})).toEqual([]);
  });

  it('come back with a backup, beside those that are here; undo takes them out; a shared selection brings none', async () => {
    await save('mine', 'agents');
    const theirs = { id: 'q1', name: 'theirs', q: Q, sort: 'likes', scope: { kind: 'collection', value: 'old' }, at: 5 };
    const col = { id: 'old', name: 'Reading', emoji: '', color: '#000', createdAt: 1, order: 0, xFolderId: '77' };
    await db.collections.add({ ...col, id: 'new' });
    const file = (more: object) => new File([JSON.stringify({ app: 'twtdash', version: 1, bookmarks: [], collections: [col], categories: [], ...more })], 'b.json');
    await importJson(file({ savedSearches: [theirs, { ...theirs, id: 'q2', name: 'same as mine', q: 'agents', scope: { kind: 'all' } }], scope: 'selection' }));
    expect(await names()).toBe('mine');
    await importJson(file({ savedSearches: [theirs, { ...theirs, id: 'q2', name: 'same as mine', q: 'agents', scope: { kind: 'all' } }] }));
    expect(await names()).toBe('mine,theirs');
    // The collection has another id here.
    expect((await list())[1]!.scope).toEqual({ kind: 'collection', value: 'new' });
    await popUndo()!.run();
    expect(await names()).toBe('mine');
  });

  it('merging keeps the order of both and stops at the end', () => {
    const s = (id: string): SavedSearch => ({ id, name: id, q: id, sort: 'saved', scope: { kind: 'all' }, at: 0 });
    expect(mergeSaved([s('a')], [s('b'), s('a'), s('c')]).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('go with "Delete everything"', async () => {
    await save('mine', 'agents');
    await wipeEverything();
    expect(await list()).toEqual([]);
  });
});
