/** The message about a sync that found nothing on X: left out only while the screen says the same. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { tellsNoneFound, tellsSyncResult, watchSyncResults } from '@/components/SyncControl';
import { IDLE_SYNC, syncStateItem, type SyncState } from '../storage';
import type { Source } from '../types';

const { toast } = vi.hoisted(() => {
  const f = vi.fn();
  return { toast: Object.assign(f, { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) };
});
vi.mock('sonner', () => ({ toast, Toaster: () => null }));

fakeBrowser.reset();
watchSyncResults();

const settled = () => new Promise((r) => setTimeout(r, 30));
/** A run of `source` that read everything on X and found nothing. */
async function findNothing(source: Source) {
  const run: SyncState = { ...IDLE_SYNC, status: 'running', source, mode: 'full', runId: 'run_1', tabId: 1, startedAt: Date.now() };
  await syncStateItem.setValue(run);
  await settled();
  vi.clearAllMocks();
  await syncStateItem.setValue({ ...run, status: 'done', ended: true, finishedAt: Date.now() });
  await settled();
  return toast.mock.calls.map((c) => c[0] as string);
}

beforeEach(() => vi.clearAllMocks());

describe('a sync that found nothing', () => {
  it('says so when no screen does', async () => {
    expect(await findNothing('bookmark')).toEqual(['No bookmarks found on X']);
    expect(await findNothing('like')).toEqual(['No likes found on X']);
  });

  it('says so on Welcome too, when that shows something else: sample posts, or the first import', async () => {
    const off = tellsSyncResult();
    expect(await findNothing('bookmark')).toEqual(['No bookmarks found on X']);
    const offBookmarks = tellsNoneFound('bookmark');
    expect(await findNothing('like')).toEqual(['No likes found on X']);
    expect(await findNothing('bookmark')).toEqual([]);
    expect(toast.dismiss).toHaveBeenCalled();
    offBookmarks();
    off();
    expect(await findNothing('bookmark')).toEqual(['No bookmarks found on X']);
  });
});
