/** The popup's numbers: the same as the sidebar's, and it knows when they are sample posts. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cachedStats, countStats, POPUP_STATS_KEY } from '@/entrypoints/popup/stats';
import { db } from '../db';
import { loadDemoLibrary } from '../demo';

beforeEach(async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  await db.bookmarks.clear();
});

describe('popup numbers', () => {
  it('leave archived posts out of Unread and Starred, as the sidebar does', async () => {
    await loadDemoLibrary();
    const rows = await db.bookmarks.toArray();
    const unread = rows.find((b) => !b.read && !b.starred)!;
    const starred = rows.find((b) => b.starred && b.id !== unread.id)!;
    await db.bookmarks.bulkUpdate([unread, starred].map((b) => ({ key: b.id, changes: { archived: 1 as const } })));
    const stats = await countStats(null, () => {});
    const live = (await db.bookmarks.toArray()).filter((b) => !b.archived);
    expect(stats.library).toBe(rows.length - 2);
    expect(stats.unread).toBe(live.filter((b) => !b.read).length);
    expect(stats.starred).toBe(live.filter((b) => b.starred).length);
  });

  it('count sample posts apart, also from the cache', async () => {
    await loadDemoLibrary();
    const all = await countStats(null, () => {});
    expect(all.samples).toBe(all.total);
    expect(cachedStats()?.samples).toBe(all.total);
    const own = (await db.bookmarks.toArray())[0]!;
    await db.bookmarks.clear();
    await db.bookmarks.put({ ...own, id: '1234567890' });
    expect((await countStats(null, () => {})).samples).toBe(0);
    // Written by a version that did not count them.
    localStorage.setItem(POPUP_STATS_KEY, JSON.stringify({ total: 5, library: 5, unread: 1, starred: 1, top: [] }));
    expect(cachedStats()).toMatchObject({ total: 5, samples: 0 });
  });
});
