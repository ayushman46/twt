import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenseInfo } from '../storage';
import { licenseAnswer, watchAutoAi } from '../shell-jobs';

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
