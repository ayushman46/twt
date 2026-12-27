/** Posts go to an AI service only after the count and the recipient were shown and the answer was yes. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUi } from '@/store/ui';

const said: string[] = [];
vi.mock('sonner', () => ({ toast: (label: string) => said.push(label) }));
const { askToSort, sendAsked } = await import('../send-to-ai');
const { exportLabels } = await import('@/components/run-export');

const posts = [{ id: '1' }, { id: '2', partial: true as const }, { id: '3' }];

beforeEach(() => {
  said.length = 0;
  useUi.setState({ sending: null, ai: { running: false, done: 0, total: 0, failed: 0 } });
});

describe('sorting posts with AI', () => {
  it('asks first, and counts only the posts that would go', () => {
    const send = vi.fn();
    sendAsked(send);
    askToSort(posts);
    expect(send).not.toHaveBeenCalled();
    expect(useUi.getState().sending).toEqual({ ids: ['1', '3'], force: true });
    sendAsked(send);
    expect(send).toHaveBeenCalledExactlyOnceWith(['1', '3'], true);
  });

  it('says so when none of the posts can go', () => {
    askToSort([{ id: '2', partial: true }]);
    expect(useUi.getState().sending).toBeNull();
    expect(said).toEqual([expect.stringMatching(/^Nothing was sent/)]);
  });

  it('while AI is sorting it says so, before the question and after it', () => {
    const send = vi.fn();
    askToSort(posts, false);
    useUi.getState().setAi({ running: true });
    sendAsked(send);
    expect(send).not.toHaveBeenCalled();
    useUi.getState().setSending(null);
    askToSort(posts);
    expect(useUi.getState().sending).toBeNull();
    expect(said).toEqual(Array(2).fill('AI is already sorting posts. Try again when it’s done.'));
  });
});

describe('export rows', () => {
  it('say whether private notes go along, only when there are any', () => {
    expect(Object.values(exportLabels(true, true)).every((l) => /with your notes/.test(l))).toBe(true);
    // Left out, a backup says so: it is the one file that has them otherwise.
    expect(exportLabels(true, false)).toMatchObject({ list: 'Copy as list', csv: 'Spreadsheet (.csv)', json: 'Backup without your notes (.json)' });
    for (const include of [true, false]) expect(Object.values(exportLabels(false, include)).some((l) => /note/.test(l))).toBe(false);
  });
});
