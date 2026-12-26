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
  it('say that private notes go along, only when there are any', () => {
    const some = Object.values(exportLabels([{ note: '' }, { note: 'mine' }]));
    expect(some.every((l) => /with your notes/.test(l))).toBe(true);
    expect(Object.values(exportLabels([{ note: ' ' }])).some((l) => /note/.test(l))).toBe(false);
  });
});
