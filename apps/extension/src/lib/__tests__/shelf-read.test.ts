/** Read marks on links: marking, undo, backup and restore. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import { exportJson, importJson } from '../export';
import { undoLast } from '../library-ops';
import { markLinks, readKeys, readLinks, unmarkLinks } from '../shelf-read';

const T = Date.UTC(2026, 5, 1);
const blobs: Blob[] = [];
const file = (patch: object = {}) => ({ app: 'twtdash', version: 1, exportedAt: new Date(T).toISOString(), bookmarks: [], collections: [], categories: [], ...patch });
const restore = (data: unknown) => importJson(new File([JSON.stringify(data)], 'b.json', { type: 'application/json' }));
const backup = async (list?: never[]) => {
  await exportJson(list, { silent: true });
  return JSON.parse(await blobs.at(-1)!.text());
};
const read = async () => [...(await readKeys())].sort();

beforeEach(async () => {
  blobs.length = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => (blobs.push(b as Blob), 'blob:test'));
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal('document', { createElement: () => ({ click() {}, remove() {} }), body: { append() {} } });
  // Undo tells screen readers what it did, a frame later.
  vi.stubGlobal('requestAnimationFrame', () => 0);
  await db.linkMarks.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('marking', () => {
  it('writes only what changes, and undo takes back only that', async () => {
    await markLinks(['a'], 1);
    const done = await markLinks(['a', 'b', 'b', 'c'], 1);
    expect(done.map((m) => m.id)).toEqual(['b', 'c']);
    expect(await unmarkLinks(done)).toBe(2);
    expect(await read()).toEqual(['a']);
  });

  it('undo leaves a link alone that was marked again since', async () => {
    const done = await markLinks(['a', 'b'], 1);
    await markLinks(['a'], 0);
    await markLinks(['a'], 1);
    expect(await unmarkLinks(done)).toBe(1);
    expect(await read()).toEqual(['a']);
  });

  it('Undo works as for posts', async () => {
    const back = vi.fn();
    await readLinks(['a', 'b'], true, { onUndone: back });
    expect(await read()).toEqual(['a', 'b']);
    await undoLast();
    expect(await read()).toEqual([]);
    expect(back).toHaveBeenCalledWith(['a', 'b']);
  });

  it('a clock set back does not make a later mark older', async () => {
    await db.linkMarks.put({ id: 'a', read: 1, at: Date.now() + 1e9 });
    const before = (await db.linkMarks.get('a'))!.at;
    await markLinks(['a'], 0);
    expect((await db.linkMarks.get('a'))!.at).toBeGreaterThan(before);
  });
});

describe('backup and restore', () => {
  it('brings the marks back on an empty library', async () => {
    await markLinks(['arxiv:1706.03762', 'b'], 1);
    await markLinks(['b'], 0);
    const rows = await db.linkMarks.toArray();
    const data = await backup();
    await db.linkMarks.clear();
    await restore(JSON.parse(JSON.stringify(data)));
    expect(await db.linkMarks.toArray()).toEqual(rows);
    expect(await read()).toEqual(['arxiv:1706.03762']);
  });

  it('a backup of chosen posts says nothing about what was read', async () => {
    await markLinks(['a'], 1);
    expect(await backup([])).not.toHaveProperty('linkMarks');
  });

  it('the later mark wins, on either side', async () => {
    await db.linkMarks.bulkPut([
      { id: 'here-later', read: 0, at: T + 2 },
      { id: 'there-later', read: 1, at: T },
    ]);
    await restore(file({ linkMarks: [{ id: 'here-later', read: 1, at: T }, { id: 'there-later', read: 0, at: T + 2 }, { id: 'new', read: 1, at: T }] }));
    expect(await read()).toEqual(['new']);
  });

  it('undoing a restore takes back its marks', async () => {
    await db.linkMarks.put({ id: 'a', read: 0, at: T });
    const { undoId } = await restore(file({ linkMarks: [{ id: 'a', read: 1, at: T + 1 }, { id: 'b', read: 1, at: T }] }));
    expect(undoId).toBeDefined();
    expect(await read()).toEqual(['a', 'b']);
    await undoLast();
    expect(await db.linkMarks.toArray()).toEqual([{ id: 'a', read: 0, at: T }]);
  });

  it('a file from before 1.3.0 loads and leaves the marks as they are', async () => {
    await markLinks(['a'], 1);
    await restore(file());
    expect(await read()).toEqual(['a']);
  });

  it.each([[[{ id: 5, read: 1, at: T }]], [[{ id: 'x', read: 'yes', at: T }]], [[{ id: 'x', read: 1 }]], ['lots']])('damaged marks change nothing: %j', async (linkMarks) => {
    await markLinks(['a'], 1);
    await expect(restore(file({ linkMarks }))).rejects.toThrow();
    expect(await read()).toEqual(['a']);
  });

  it('a mark from the future counts as made now', async () => {
    await restore(file({ linkMarks: [{ id: 'a', read: 1, at: Date.now() + 1e12 }] }));
    expect((await db.linkMarks.get('a'))!.at).toBeLessThanOrEqual(Date.now());
  });
});
