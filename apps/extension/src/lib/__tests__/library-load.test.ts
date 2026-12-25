import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { db } from '../db';
import { bookmarkStore } from '../library-store';

afterEach(() => vi.restoreAllMocks());

it('reports a library that cannot be read, and loads it on retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const broken = vi.spyOn(db.bookmarks, 'orderBy').mockImplementation(() => {
    throw new Error('blocked');
  });
  const off = bookmarkStore.subscribe(() => undefined);
  await vi.waitFor(() => expect(bookmarkStore.get().failed).toBe(true));
  expect(bookmarkStore.get().version).toBe(0);
  broken.mockRestore();
  bookmarkStore.retry();
  await vi.waitFor(() => expect(bookmarkStore.get().version).toBeGreaterThan(0));
  expect(bookmarkStore.get()).toMatchObject({ failed: false, partial: false });
  off();
});
