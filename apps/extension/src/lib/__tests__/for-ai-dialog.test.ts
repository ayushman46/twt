/** What the dialog "File for an AI app" and "Copy for an AI app" do; the clipboard and the download are stand-ins. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@/i18n/en';
import { closeForAi, copyForAi, openForAi, retryForAi, saveForAi, setForAiOwn, useForAi } from '@/store/for-ai';
import { db, defaultCategories } from '../db';
import { bytesOf, COPY_LIMIT } from '../for-ai';
import { forAiPost, readForAi } from './for-ai-reader';

const { download, writeClipboard, toast } = vi.hoisted(() => ({
  download: vi.fn<(name: string, text: string, type: string) => void>(),
  writeClipboard: vi.fn<(text: string) => Promise<boolean>>(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('../export', async (original) => ({ ...(await original<typeof import('../export')>()), download, writeClipboard }));
vi.mock('sonner', () => ({ toast }));

const OWN = { note: 'Private thought', tags: ['private-tag'], collections: ['c1'] };
const some = (n: number, patch = {}) => Array.from({ length: n }, (_, i) => forAiPost(String(i + 1), { savedAt: 1_790_000_000_000 - i, ...patch }));
const state = () => useForAi.getState();

beforeEach(async () => {
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear()]);
  await db.categories.bulkPut(defaultCategories());
  await db.collections.put({ id: 'c1', name: 'Private list', emoji: '', color: '', createdAt: 0, order: 0 });
  writeClipboard.mockResolvedValue(true);
});
afterEach(() => {
  closeForAi();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('the dialog', () => {
  it('opens with the choice off, however it was left', async () => {
    await openForAi(some(2, OWN));
    expect(state()).toMatchObject({ open: true, own: false, phase: 'ready', total: 2 });
    expect(state().file!.text).not.toMatch(/private/i);
    await setForAiOwn(true);
    expect(state().file!.text).toMatch(/- my tags: private-tag\n- my collections: Private list\n- my note: Private thought/);
    closeForAi();
    expect(state()).toMatchObject({ open: false, own: false, file: null });
    await openForAi(some(2, OWN));
    expect(state().own).toBe(false);
    expect(state().file!.text).not.toMatch(/private/i);
  });

  it('saves the file it showed, once, and closes', async () => {
    await openForAi(some(3));
    const { text, included } = state().file!;
    expect(included).toBe(3);
    saveForAi();
    saveForAi();
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(expect.stringMatching(/^twtdash-for-ai-\d{4}-\d\d-\d\d\.txt$/), text, 'text/plain;charset=utf-8');
    expect(state().open).toBe(false);
    expect(toast.success).toHaveBeenCalledWith(en['forAi.saved']);
  });

  it('saves nothing before the file is ready, and never one made for the other choice', async () => {
    const first = openForAi(some(5000, OWN));
    saveForAi();
    const second = setForAiOwn(true);
    const third = setForAiOwn(false);
    saveForAi();
    expect(download).not.toHaveBeenCalled();
    await Promise.all([first, second, third]);
    expect(state()).toMatchObject({ phase: 'ready', own: false });
    expect(state().file!.text).not.toMatch(/private/i);
  }, 30_000);

  it('stops a large file when it is closed', async () => {
    const list = some(10_000);
    let done = 0;
    const off = useForAi.subscribe((s) => {
      done = Math.max(done, s.done);
      if (s.done) closeForAi();
    });
    await openForAi(list);
    off();
    if (done) expect(done).toBeLessThan(10_000);
    closeForAi();
    expect(state()).toMatchObject({ open: false, file: null });

    const making = openForAi(list);
    closeForAi();
    await making;
    expect(state()).toMatchObject({ open: false, file: null });
  }, 30_000);

  it('takes the whole library when no posts are given', async () => {
    await db.bookmarks.bulkPut(some(7));
    await openForAi();
    expect(state().file).toMatchObject({ included: 7, total: 7 });
  });

  it('takes the whole library though an old version stored a broken post', async () => {
    await db.bookmarks.bulkPut([...some(2), { id: '9', text: 5, savedAt: 1, archived: 0, tags: [], collections: [], note: '' } as never]);
    await openForAi();
    expect(state()).toMatchObject({ phase: 'ready', file: { included: 3 } });
  });

  it('counts the archived posts that are in the file', async () => {
    await openForAi([...some(2), forAiPost('8', { archived: 1 }), forAiPost('9', { archived: 1 })]);
    expect(state().file).toMatchObject({ included: 4, archived: 2 });
  });

  it('has nothing to save when there are no posts', async () => {
    await openForAi();
    saveForAi();
    expect(download).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ open: true, phase: 'ready' });
  });

  it('says when it did not work, and can try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db.categories, 'toArray').mockRejectedValueOnce(new Error('disk'));
    await openForAi(some(2));
    expect(state()).toMatchObject({ open: true, phase: 'failed', file: null });
    await retryForAi();
    expect(state()).toMatchObject({ phase: 'ready' });
    download.mockImplementationOnce(() => {
      throw new Error('disk');
    });
    saveForAi();
    expect(state()).toMatchObject({ open: true, phase: 'failed' });
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('copy', () => {
  it('never has notes, tags or collection names, even while the dialog includes them', async () => {
    const list = some(2, OWN);
    await openForAi(list);
    await setForAiOwn(true);
    await copyForAi(list);
    const text = writeClipboard.mock.calls[0]![0];
    expect(text).not.toMatch(/private/i);
    expect(text.endsWith('\nEnd of the saved posts.\n\nMy question: ')).toBe(true);
    expect(readForAi(text.replace(/\nMy question: $/, ''))).toHaveLength(2);
    expect(toast.success).toHaveBeenCalledWith('Copied 2 posts', expect.objectContaining({ description: en['forAi.copiedHint'] }));
  });

  it('takes the newest that fit from 10,000 posts, and says so', async () => {
    await copyForAi(some(10_000));
    const text = writeClipboard.mock.calls[0]![0];
    expect(bytesOf(text)).toBeLessThanOrEqual(COPY_LIMIT);
    expect(bytesOf(text)).toBeGreaterThan(COPY_LIMIT * 0.95);
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Copied the newest \d+ of 10,000 posts$/), expect.objectContaining({ description: expect.stringContaining(en['forAi.copiedPartHint']) }));
  });

  it('says so when the clipboard is refused', async () => {
    writeClipboard.mockResolvedValue(false);
    await copyForAi(some(1));
    expect(toast.error).toHaveBeenCalledWith(en['export.copyFailed']);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

it('never calls the file safe, in either language', async () => {
  const hi = (await import('@/i18n/locales/hi')).default as Record<string, string>;
  for (const [key, text] of Object.entries(en)) if (key.startsWith('forAi.')) expect(`${text} ${hi[key]}`, key).not.toMatch(/\bsafe|secure|सुरक्षित/i);
});
