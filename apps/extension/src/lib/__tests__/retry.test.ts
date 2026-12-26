import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abortableSleep, AiCallError, aiRetryHint, apiCallError, backoffDelay, DAY_MS, isRetryableStatus, parseRetryAfter, withRetry } from '@twtdash/shared';

/** Deterministic Math.random (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

describe('Retry-After', () => {
  const now = Date.UTC(2026, 11, 25, 9, 0, 0);
  it('reads seconds and HTTP dates, and ignores junk', () => {
    expect(parseRetryAfter('7', now)).toBe(7_000);
    expect(parseRetryAfter(12, now)).toBe(12_000);
    expect(parseRetryAfter(' 0 ', now)).toBe(0);
    expect(parseRetryAfter('Fri, 25 Dec 2026 09:02:00 GMT', now)).toBe(120_000);
    expect(parseRetryAfter('Fri, 25 Dec 2026 08:00:00 GMT', now)).toBe(0);
    for (const junk of [null, undefined, '', '-5', 'soon', '1e9', 'NaN']) expect(parseRetryAfter(junk, now), String(junk)).toBeUndefined();
  });
  it('is capped at a day, so a bad header cannot park a client for ever', () => {
    expect(parseRetryAfter('99999999999', now)).toBe(DAY_MS);
    expect(parseRetryAfter('Fri, 25 Dec 2099 09:02:00 GMT', now)).toBe(DAY_MS);
  });
});

describe('which failures are retried', () => {
  it('408, 429 and server failures only', () => {
    for (const s of [408, 429, 500, 502, 503, 504, 522]) expect(isRetryableStatus(s), String(s)).toBe(true);
    for (const s of [200, 301, 400, 401, 403, 404, 409, 413, 422, 451, 501, 505]) expect(isRetryableStatus(s), String(s)).toBe(false);
  });
  it('a misconfigured server is not asked again; unknown newer codes fall back to the status', () => {
    expect(aiRetryHint(new AiCallError('x', 'http', 500, undefined, 'unavailable')).retry).toBe(false);
    expect(aiRetryHint(new AiCallError('x', 'http', 503, '4', 'some_future_code'))).toEqual({ retry: true, afterMs: 4_000 });
    expect(aiRetryHint(new TypeError('bug')).retry).toBe(false);
  });
  it('an answer that was cut off or unreadable is told apart from an outage', async () => {
    for (const kind of ['refusal', 'truncated', 'invalid_output']) {
      const err = await apiCallError(new Response(JSON.stringify({ error: { code: kind, message: 'm' } }), { status: 502 }));
      expect(err).toMatchObject({ kind, status: 502, code: kind });
      expect(aiRetryHint(err).retry).toBe(false);
    }
    expect(await apiCallError(new Response('{"error":{"code":"upstream_error"}}', { status: 502 }))).toMatchObject({ kind: 'http' });
  });
  it('reads the wait from the header, or from the body when CORS hides the header', async () => {
    const body = JSON.stringify({ error: { code: 'busy', message: 'm', retryAfter: 9 } });
    expect(await apiCallError(new Response(body, { status: 503, headers: { 'retry-after': '3' } }))).toMatchObject({ status: 503, retryAfter: '3', code: 'busy' });
    expect(await apiCallError(new Response(body, { status: 503 }))).toMatchObject({ retryAfter: '9' });
    for (const junk of ['', '<html>', 'null', '[]', '{"error":null}', '{"error":{"code":{},"message":7,"retryAfter":"x"}}']) {
      expect(await apiCallError(new Response(junk, { status: 502 })), junk).toMatchObject({ kind: 'http', status: 502, code: undefined, retryAfter: undefined });
    }
  });
});

describe('backoff', () => {
  it('grows exponentially, is capped, and adds the jitter on top of Retry-After', () => {
    const o = { baseMs: 1_000, capMs: 8_000 };
    expect([1, 2, 3, 4, 5, 6].map((n) => backoffDelay(n, { ...o, random: () => 1 }))).toEqual([1_000, 2_000, 4_000, 8_000, 8_000, 8_000]);
    expect(backoffDelay(3, { ...o, random: () => 0 })).toBe(0);
    expect(backoffDelay(2, { ...o, retryAfterMs: 30_000, random: () => 0.5 })).toBe(31_000);
  });

  it('1,000 clients refused at the same instant do not come back together', () => {
    const random = seeded(1);
    for (const retryAfterMs of [undefined, 30_000]) {
      const perSecond = new Map<number, number>();
      for (let i = 0; i < 1_000; i++) {
        const s = Math.floor(backoffDelay(4, { baseMs: 4_000, capMs: 60_000, retryAfterMs, random }) / 1_000);
        perSecond.set(s, (perSecond.get(s) ?? 0) + 1);
      }
      expect(perSecond.size).toBe(32);
      expect(Math.max(...perSecond.values())).toBeLessThan(60);
    }
  });
});

describe('withRetry', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const busy = (after?: string) => new AiCallError('busy', 'http', 503, after);
  const opts = { attempts: 3, baseMs: 1_000, capMs: 8_000, maxWaitMs: 10_000, hint: aiRetryHint, random: () => 0.5 };

  it('waits as told, then succeeds', async () => {
    const fn = vi.fn().mockRejectedValueOnce(busy('5')).mockResolvedValue('ok');
    const p = withRetry(fn, opts);
    await vi.advanceTimersByTimeAsync(5_499);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toBe('ok');
  });

  it('stops after the last attempt, for a wait that is too long, and for errors that will not change', async () => {
    const always = vi.fn(async () => Promise.reject(busy()));
    const p = withRetry(always, opts).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await p).toMatchObject({ status: 503 });
    expect(always).toHaveBeenCalledTimes(3);
    for (const err of [busy('3600'), new AiCallError('no', 'http', 401), new AiCallError('no', 'http', 400)]) {
      const once = vi.fn(async () => Promise.reject(err));
      await expect(withRetry(once, opts)).rejects.toBe(err);
      expect(once).toHaveBeenCalledTimes(1);
    }
  });

  it('a cancel ends the wait at once and leaves no timer behind', async () => {
    const c = new AbortController();
    const fn = vi.fn(async () => Promise.reject(busy('9')));
    const p = withRetry(fn, { ...opts, signal: c.signal }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(10);
    c.abort();
    expect((await p).name).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
    expect(fn).toHaveBeenCalledTimes(1);
    await expect(abortableSleep(1_000, c.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
