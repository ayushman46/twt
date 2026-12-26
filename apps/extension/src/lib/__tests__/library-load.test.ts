import 'fake-indexeddb/auto';
import type { ReactElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryFailed } from '@/components/ScreenErrorBoundary';
import { db } from '../db';
import { bookmarkStore } from '../library-store';
import type { Bookmark } from '../types';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reports a library that cannot be opened; "Try again" loads the page anew, as Dexie never opens it a second time', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const broken = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new Error('blocked');
  });
  const off = bookmarkStore.subscribe(() => undefined);
  await vi.waitFor(() => expect(bookmarkStore.get().failed).toBe(true));
  expect(bookmarkStore.get().version).toBe(0);
  broken.mockRestore();
  await expect(db.bookmarks.count()).rejects.toThrow();
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  const find = (el: ReactElement<{ children?: ReactElement; action?: ReactElement }>): ReactElement<{ onClick: () => void }> => (el.props.action ?? find(el.props.children as never)) as never;
  find(LibraryFailed()).props.onClick();
  expect(reload).toHaveBeenCalledOnce();
  off();
});

it('after a large import, only rows that are not on screen yet are read again', async () => {
  await db.open();
  const at = Date.now();
  const row = (id: string) => ({ id, text: id, author: { handle: 'a', name: 'A', avatar: '' }, sources: ['bookmark'], savedAt: 1, createdAt: 1, updatedAt: at, tags: [], collections: [], links: [], media: [], facets: [], note: '' }) as unknown as Bookmark;
  await db.bookmarks.bulkPut(['1', '2', '3'].map(row));
  const store = bookmarkStore as unknown as { recent(): Promise<Bookmark[]>; applyChanges(rows: Bookmark[]): void };
  const applied = vi.spyOn(store, 'applyChanges');
  const off = bookmarkStore.subscribe(() => undefined);
  await vi.waitFor(() => expect(applied).toHaveBeenCalled());
  expect(bookmarkStore.get()).toMatchObject({ failed: false, partial: false });
  expect(bookmarkStore.get().list).toHaveLength(3);
  expect(applied.mock.calls).toEqual([[[]]]);
  // Another tab changes one of them: the live query still notices, and brings only that one.
  await db.bookmarks.update('2', { note: 'new', updatedAt: at + 1 });
  await vi.waitFor(() => expect(bookmarkStore.get().list.find((b) => b.id === '2')?.note).toBe('new'));
  expect(applied.mock.calls.flat(2).map((b) => b.id)).toEqual(['2']);
  off();
});
