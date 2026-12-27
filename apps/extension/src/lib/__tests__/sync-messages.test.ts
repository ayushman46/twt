/** The message about a sync that found nothing on X: left out only while the screen says the same. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { agreeAndSync } from '@/components/ConsentNotice';
import { logInToX, tellsNoneFound, tellsSyncResult, watchSyncResults } from '@/components/SyncControl';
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

describe('the browser is asked for x.com', () => {
  /** What was done, in order: the question (refused) and the messages to the background. */
  function listen(focused = false) {
    const done: string[] = [];
    vi.stubGlobal('location', { hash: '', href: 'http://x/' });
    Object.assign(fakeBrowser, { permissions: { request: async () => (done.push('ask'), false), contains: async () => false } });
    Object.assign(fakeBrowser.runtime, { sendMessage: async (m: { type: string }) => (done.push(m.type), m.type === 'sync/focus' ? { ok: focused } : { ok: false, noAccess: true }) });
    return done;
  }

  it('once for "agree and import", also when the answer is no', async () => {
    const done = listen();
    await agreeAndSync();
    expect(done).toEqual(['ask', 'sync/start']);
  });

  it('first thing in the click on "Log in to X", as Firefox forgets it after any wait, and once', async () => {
    let done = listen();
    void logInToX('bookmark', 'full');
    expect(done).toEqual(['ask']);
    await settled();
    expect(done).toEqual(['ask', 'sync/focus', 'sync/start']);
    done = listen(true);
    await logInToX('bookmark', 'full');
    expect(done).toEqual(['ask', 'sync/focus']);
  });
});
