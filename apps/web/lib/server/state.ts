/**
 * Per-instance state that every API route in the same process must share.
 *
 * Next.js may bundle a module separately for each route, which would give
 * /api/ask and /api/categorize a private copy of any module-level `Map` — and
 * each its own "global" AI budget. Hanging the state on `globalThis` makes one
 * process have exactly one of each.
 */
const root = globalThis as unknown as { __twtdash?: Map<string, unknown> };

export function singleton<T>(name: string, create: () => T): T {
  const all = (root.__twtdash ??= new Map());
  if (!all.has(name)) all.set(name, create());
  return all.get(name) as T;
}

/** Non-negative integer from the environment, or `fallback` when unset or malformed. */
export function envInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  return Number(raw);
}

const TICK_MS = 50;

/**
 * A timeout that counts the time a dependency had, not the time this process
 * was too busy to look. Parsing a thousand requests at once blocks the event
 * loop for seconds; a plain timeout then fires first, discards answers that
 * have already arrived, and trips a breaker over a healthy service. A blocked
 * stretch counts as a tenth of a second here. `hardMs` is the limit in real time.
 * Call `end()` when done.
 */
export function fairTimeout(ms: number, hardMs: number): { signal: AbortSignal; end: () => void } {
  const controller = new AbortController();
  const began = Date.now();
  let last = began;
  let left = ms;
  const timer = setInterval(() => {
    const now = Date.now();
    left -= Math.min(now - last, 2 * TICK_MS);
    last = now;
    if (left > 0 && now - began < hardMs) return;
    clearInterval(timer);
    controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
  }, TICK_MS);
  return { signal: controller.signal, end: () => clearInterval(timer) };
}

/** Bounded map that forgets the least recently written entry first. */
export class BoundedMap<K, V> extends Map<K, V> {
  constructor(private readonly max: number) {
    super();
  }
  override set(key: K, value: V): this {
    super.delete(key);
    super.set(key, value);
    if (this.size > this.max) super.delete(this.keys().next().value as K);
    return this;
  }
}

/** True for http(s)://localhost, 127.0.0.1 and [::1]. */
export function isLoopbackUrl(url: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Stops calling a dependency that keeps failing: after `threshold` failures in
 * a row it stays open for `openMs`, then lets one caller through to test it.
 */
export class Breaker {
  private failures = 0;
  private openUntil = 0;
  private lastFailure = -Infinity;

  constructor(
    private readonly threshold: number,
    private readonly openMs: number,
  ) {}

  /** Milliseconds left before the next attempt is allowed; 0 = go ahead. */
  blockedFor(now = Date.now()): number {
    if (this.openUntil === 0) return 0;
    if (this.openUntil > now) return this.openUntil - now;
    // Half open: this caller is the probe, everyone else keeps waiting.
    this.openUntil = now + this.openMs;
    return 0;
  }

  success(): void {
    this.failures = 0;
    this.openUntil = 0;
  }

  /** Failures within a quarter of a second are one incident, however many calls were in flight. */
  failure(now = Date.now()): void {
    if (now - this.lastFailure < 250) return;
    this.lastFailure = now;
    if (++this.failures >= this.threshold) this.openUntil = now + this.openMs;
  }

  /** Open immediately (the dependency told us to go away). */
  trip(ms: number, now = Date.now()): void {
    this.failures = this.threshold;
    this.openUntil = now + ms;
  }
}
