/**
 * Polite retries. With many people online at once, clients that retry at the
 * same moment keep a struggling server down, so every wait is random ("full
 * jitter"), grows exponentially, honours `Retry-After` and is capped.
 */

export const DAY_MS = 24 * 3_600_000;

/** Worth another try: a timeout, "slow down", or a server-side failure. No other 4xx ever changes by asking again. */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status < 600 && status !== 501 && status !== 505);
}

/** `Retry-After` in milliseconds: delay-seconds or an HTTP date. Undefined when absent or junk; at most a day. */
export function parseRetryAfter(value: string | number | null | undefined, now = Date.now()): number | undefined {
  const v = String(value ?? '').trim();
  let ms: number;
  if (/^\d+(\.\d+)?$/.test(v)) ms = Number(v) * 1000;
  // Date.parse accepts oddities such as "-5"; a real HTTP date starts with a weekday.
  else if (/^[a-z]{3,9},? /i.test(v)) ms = Date.parse(v) - now;
  else return undefined;
  return Number.isNaN(ms) ? undefined : Math.min(Math.max(0, ms), DAY_MS);
}

export interface BackoffOptions {
  baseMs: number;
  capMs: number;
  /** What the server asked for. Jitter is added on top, so clients told the same number still spread out. */
  retryAfterMs?: number;
  random?: () => number;
}

/** Wait before retry number `attempt` (1 = the first retry). */
export function backoffDelay(attempt: number, { baseMs, capMs, retryAfterMs = 0, random = Math.random }: BackoffOptions): number {
  return Math.round(retryAfterMs + random() * Math.min(capMs, baseMs * 2 ** (attempt - 1)));
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

/** Resolves after `ms`; rejects at once when `signal` aborts. */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortReason(signal));
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Whether a failure may be retried, and how long the server asked us to wait. */
export interface RetryHint {
  retry: boolean;
  afterMs?: number;
}

export interface RetryOptions {
  /** Total tries, including the first. */
  attempts: number;
  baseMs: number;
  capMs: number;
  /** Give up instead of waiting when the server asks for longer than this. */
  maxWaitMs: number;
  hint: (err: unknown) => RetryHint;
  signal?: AbortSignal;
  random?: () => number;
}

/** Run `fn`, retrying failures that `hint` allows. The last error is rethrown unchanged. */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const { retry, afterMs = 0 } = opts.hint(err);
      if (!retry || attempt >= opts.attempts || afterMs > opts.maxWaitMs || opts.signal?.aborted) throw err;
      await abortableSleep(backoffDelay(attempt, { ...opts, retryAfterMs: afterMs }), opts.signal);
    }
  }
}
