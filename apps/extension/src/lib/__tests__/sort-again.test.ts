import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { nothingMoved, setSortNeeded, sortNeeded } from '@/components/settings/sort-again';
import { ensureCategories } from '../db';
import { wipeEverything } from '../wipe';

beforeEach(async () => {
  fakeBrowser.reset();
  await ensureCategories();
});
afterEach(() => setSortNeeded(false));

describe('"Sort again"', () => {
  it('is asked for until the library is sorted or deleted, settings kept or not', async () => {
    expect(sortNeeded()).toBe(false);
    setSortNeeded(true);
    expect(sortNeeded()).toBe(true);
    setSortNeeded(false);
    expect(sortNeeded()).toBe(false);
    for (const includeSettings of [false, true]) {
      setSortNeeded(true);
      await wipeEverything({ includeSettings });
      expect(sortNeeded()).toBe(false);
    }
  });

  it('says which posts were left out when nothing moved', () => {
    const posts = [{ categorySource: 'ai' }, { categorySource: 'ai' }, { categorySource: 'rule' }, { categorySource: 'user' }] as const;
    expect(nothingMoved(posts, true)).toEqual({ text: 'No posts moved. 2 posts sorted by AI were left alone. Turn off “Keep AI decisions” to include them.', done: false });
    expect(nothingMoved(posts.slice(1), true).text).toContain('1 post sorted by AI was left alone.');
    expect(nothingMoved(posts, false).done).toBe(true);
    expect(nothingMoved(posts.slice(2), true).done).toBe(true);
  });
});
