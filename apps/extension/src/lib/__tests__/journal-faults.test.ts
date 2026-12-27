/** While a large change waits in the journal: damage in it, a disk that takes nothing more, and other changes to the same posts. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('sonner', () => {
  const show = () => 1;
  return { toast: Object.assign(show, { success: show, error: show, loading: show, dismiss: () => undefined }) };
});
vi.stubGlobal('location', { hash: '#/home' });
vi.stubGlobal('document', { activeElement: {}, body: {}, querySelector: () => null });
vi.stubGlobal('CSS', { escape: (s: string) => s });

import type { ChangeSpec } from '../actions';
import type { Bookmark } from '../types';

const ids = ['p0', 'p1', 'p2'];
const row = (id: string, over: Partial<Bookmark> = {}) =>
  ({ id, url: `https://x.com/a/status/${id}`, text: id, author: { id: '1', handle: 'a', name: 'A', avatar: '', verified: false }, sources: ['bookmark'], savedAt: 1, createdAt: 1, updatedAt: 1000, category: 'dev', categorySource: 'rule', tags: [], collections: [], links: [], media: [], metrics: {}, hashtags: [], mentions: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...over }) as unknown as Bookmark;
const star: ChangeSpec = { kind: 'flag', field: 'starred', on: true };

const pages: Array<{ db: { close(): void }; store: { subs: Array<{ unsubscribe(): void }> } }> = [];
/** A page that has just been opened: every module anew, the database as it is. */
async function page() {
  vi.resetModules();
  const [{ db }, journal, { bookmarkStore }, bulk, actions, ingest, ops, undo] = await Promise.all([import('../db'), import('../journal'), import('../library-store'), import('../bulk-write'), import('../actions'), import('../ingest'), import('../library-ops'), import('../undo')]);
  pages.push({ db, store: bookmarkStore as never });
  return { db, journal, store: bookmarkStore, startChange: bulk.startChange, actions, ingest, ops, undo };
}
type Page = Awaited<ReturnType<typeof page>>;
/** Nothing can be written to a post, as on a full disk. */
const full = (p: Page) => vi.spyOn(p.db.bookmarks, 'bulkPut').mockImplementation((() => Promise.reject(new Error('QuotaExceededError'))) as never);
const opened = (p: Page) => new Promise<void>((done) => p.store.subscribe(() => !p.store.get().partial && done()));
const later = (p: Page, spec: ChangeSpec, list = ids) => p.db.journal.add({ op: 'op_1', spec, ids: list });

let p: Page;
beforeEach(async () => {
  p = await page();
  await Promise.all([p.db.bookmarks.clear(), p.db.journal.clear(), p.db.collections.clear(), p.db.recall.clear(), p.db.categories.clear(), p.db.dismissed.clear()]);
  await p.db.bookmarks.bulkPut(ids.map((id) => row(id)));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  // This page must not try again during the next test.
  await p.journal.drain();
  for (const { db, store } of pages.splice(0)) {
    for (const sub of store.subs) sub.unsubscribe();
    db.close();
  }
});

it('damaged parts stop neither the library, nor other changes, nor the parts after them', async () => {
  await p.db.journal.bulkAdd([{ op: 'a' }, { op: 'b', spec: { kind: 'tagsBack' }, ids }, { op: 'c', spec: { kind: 'tagsBack', list: [] }, ids }, { op: 'd', spec: star, ids: null }, { op: 'e', spec: star, ids: ['p0'] }] as never);
  await opened(p);
  expect(p.store.get()).toMatchObject({ failed: false, partial: false });
  expect((await p.startChange(['p1'], star)()).error).toBeUndefined();
  await p.journal.settled();
  expect(await p.db.journal.count()).toBe(0);
  expect((await p.db.bookmarks.bulkGet(ids)).map((b) => b!.starred)).toEqual([1, 1, 0]);
});

it('a backup made while a change cannot be finished has the whole change', async () => {
  await later(p, star);
  full(p);
  const blobs: Blob[] = [];
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: (b: Blob) => (blobs.push(b), 'blob:x'), revokeObjectURL: () => undefined }));
  vi.stubGlobal('document', { activeElement: {}, body: { append: () => undefined, appendChild: () => undefined }, querySelector: () => null, createElement: () => ({ click: () => undefined, remove: () => undefined }) });
  await (await import('../export')).exportJson();
  expect(JSON.parse(await blobs[0]!.text()).bookmarks.map((b: Bookmark) => b.starred)).toEqual([1, 1, 1]);
}, 20_000);

it('a post taken off X stays when a star is on its way to it, and goes when the star is being taken off', async () => {
  await p.db.bookmarks.update('p1', { starred: 1 });
  await later(p, star, ['p0']);
  await later(p, { ...star, on: false } as ChangeSpec, ['p1']);
  expect(await p.ingest.removeSource('p0', 'bookmark', true)).toBe('kept');
  expect(await p.ingest.removeSource('p1', 'bookmark', true)).toBe('removed');
});

it('Undo of a new category waits for the posts that are on their way into it', async () => {
  const cat = await p.ops.newCategory({ name: 'New', emoji: '', color: '#000', keywords: '' });
  const entry = p.undo.peekUndo()!;
  await later(p, { kind: 'category', category: cat.id });
  expect(await entry.run()).toBe(0);
  await p.journal.settled();
  expect(await p.db.categories.get(cat.id)).toBeTruthy();
});

it('Undo of a renamed tag goes back to its page, also while its posts are on their way', async () => {
  await p.db.bookmarks.update('p0', { tags: ['old'] });
  const { scopeHash } = await import('@/hooks/route');
  location.hash = scopeHash({ kind: 'tag', value: 'old' });
  await p.ops.renameTagEverywhere('old', 'new');
  expect(location.hash).toBe(scopeHash({ kind: 'tag', value: 'new' }));
  await later(p, star);
  full(p);
  expect(await p.undo.peekUndo()!.run()).toBe(1);
  expect(location.hash).toBe(scopeHash({ kind: 'tag', value: 'old' }));
});

it('opened, then marked unread, while another change is on its way: unread, as asked last', async () => {
  await later(p, star);
  const opening = p.actions.markOpened(['p0']);
  await new Promise((r) => setTimeout(r));
  await Promise.all([opening, p.startChange(['p0'], { kind: 'flag', field: 'read', on: false })()]);
  await p.journal.settled();
  expect((await p.db.bookmarks.get('p0'))!).toMatchObject({ read: 0, starred: 1 });
});

it('another open page shows a change at once and whole, before a post of it is stored, and is not drawn again while it is', async () => {
  const other = await page();
  await opened(other);
  const holds = [full(p), full(other)];
  const seen: number[] = [];
  other.store.subscribe(() => seen.push(other.store.get().list.filter((b) => b.starred).length));
  const { done, op } = await p.startChange(ids, star, { size: 1 })();
  await vi.waitFor(() => expect(seen).toEqual([3]));
  holds.forEach((h) => h.mockRestore());
  await Promise.all([p.journal.drain(), other.journal.drain()]);
  await new Promise((r) => setTimeout(r, 200));
  // Once more at most: when it is over, the page takes the posts as they are stored.
  expect(seen.length).toBeLessThanOrEqual(2);
  await p.startChange(done, { kind: 'flag', field: 'starred', on: false, undo: true }, { size: 1, instead: op })();
  await vi.waitFor(() => expect(seen.at(-1)).toBe(0));
  await other.journal.drain();
  expect((other.store as unknown as { open: unknown[] }).open).toHaveLength(0);
}, 20_000);

it('a page whose own try failed, while the background finished: the next change shows', async () => {
  await opened(p);
  const list = Array.from({ length: 3 }, (_, i) => `p${i}`);
  const put = full(p);
  expect((await p.startChange(list, star, { size: 1 })()).done).toHaveLength(3);
  await p.journal.settled();
  expect(await p.db.journal.count()).toBe(3);
  put.mockRestore();
  await (await page()).journal.settled();
  expect((await p.startChange(['p0'], { ...star, on: false } as ChangeSpec)()).done).toHaveLength(1);
  expect(p.store.get().list.find((b) => b.id === 'p0')!.starred).toBe(0);
}, 20_000);
