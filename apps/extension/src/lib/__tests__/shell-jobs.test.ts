import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenseInfo } from '../storage';
import { AskError } from '../ai-errors';
import { aiBroke, licenseAnswer, watchAutoAi } from '../shell-jobs';

const lic = (key: string, over: Partial<LicenseInfo> = {}): LicenseInfo => ({ key, instanceId: 'i1', status: 'active', validatedAt: 1, ...over }) as LicenseInfo;

describe('licenseAnswer', () => {
  it('applies the answer to the license it was asked about', () => {
    const answer = lic('a', { status: 'expired' });
    expect(licenseAnswer(lic('a'), lic('a'), answer)).toEqual({ license: answer });
  });
  it('ignores the answer once the key was removed, replaced or activated again', () => {
    expect(licenseAnswer(null, lic('a'), lic('a'))).toEqual({});
    expect(licenseAnswer(lic('b'), lic('a'), lic('a'))).toEqual({});
    expect(licenseAnswer(lic('a', { instanceId: 'i2' }), lic('a'), lic('a'))).toEqual({});
  });
});

describe('aiBroke', () => {
  const rate = new AskError('ask.error.rate', undefined, 'rate', true);
  it('says how far it got, why, and how to go on', () => {
    expect(aiBroke(rate, 40, true)).toEqual({ title: 'AI sorting stopped. 40 posts are sorted and kept.', reason: rate.message, description: `${rate.message} To carry on, press “Sort now” in Settings → AI features.` });
    expect(aiBroke(rate, 0, true).title).toBe('AI couldn’t sort your posts');
  });
  it('does not send posts chosen by hand to "Sort now", which would sort others', () => {
    expect(aiBroke(rate, 1, false)).toMatchObject({ title: 'AI sorting stopped. 1 post is sorted and kept.', description: rate.message });
  });
  it('points to Settings when something must be put right first, and never shows raw error text', () => {
    const key = new AskError('ask.error.badKey', undefined, 'auth');
    expect(aiBroke(key, 3, true)).toMatchObject({ description: key.message, settings: '#/settings/ai' });
    expect(aiBroke(new Error('Failed to fetch chunk'), 0, true)).toMatchObject({ reason: 'Something went wrong. Try again.', description: 'Something went wrong. Try again.' });
  });
});

describe('watchAutoAi', () => {
  let win: EventTarget;
  const net = { onLine: true };
  let until: number | null;
  let stop: (() => void) | undefined;
  const run = vi.fn();
  const pending = vi.fn(async () => (until !== null && until > Date.now() ? 0 : 3));
  const start = () => (stop = watchAutoAi({ pending, pausedUntil: () => (until !== null && until > Date.now() ? until : null), run }));

  beforeEach(() => {
    vi.useFakeTimers();
    win = new EventTarget();
    net.onLine = true;
    until = null;
    run.mockClear();
    pending.mockClear();
    vi.stubGlobal('window', win);
    vi.stubGlobal('navigator', net);
  });
  afterEach(() => {
    stop?.();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('runs once things have settled', async () => {
    start();
    await vi.advanceTimersByTimeAsync(2_400);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('starts again by itself when the pause ends, without polling', async () => {
    until = Date.now() + 10 * 60_000;
    start();
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(pending).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(pending).toHaveBeenCalledTimes(2);
  });

  it('looks at a day-long pause about once an hour', async () => {
    until = Date.now() + 24 * 3_600_000;
    start();
    await vi.advanceTimersByTimeAsync(23 * 3_600_000);
    expect(pending.mock.calls.length).toBeLessThanOrEqual(24);
    expect(run).not.toHaveBeenCalled();
  });

  it('waits for the connection, then looks again', async () => {
    net.onLine = false;
    start();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(pending).not.toHaveBeenCalled();
    net.onLine = true;
    win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(2_600);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does nothing after cleanup', async () => {
    until = Date.now() + 60_000;
    start();
    await vi.advanceTimersByTimeAsync(3_000);
    stop!();
    win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(run).not.toHaveBeenCalled();
    expect(pending).toHaveBeenCalledTimes(1);
  });
});
