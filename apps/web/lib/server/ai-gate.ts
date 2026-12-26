import { randomUUID } from "node:crypto";
import { REDIS_PREFIX, isRedisConfigured, multi } from "./redis";
import { BoundedMap, envInt, singleton } from "./state";

/**
 * The door to the AI provider. All users share one API key whose requests per
 * minute are the scarcest thing in the system, so every AI call takes a slot
 * here first.
 *
 *   - at most AI_MAX_CONCURRENCY calls at once and AI_MAX_RPM starts in any
 *     60 seconds (across all instances with Redis, per instance without);
 *   - a short queue: a request that cannot start within AI_QUEUE_MS is turned
 *     away at once, with a Retry-After computed from the actual backlog;
 *   - fairness: whoever had the fewest calls in the last minute goes next, and
 *     nobody runs more than two sorting batches at a time. A question or a
 *     translation gets a third slot, so sorting never holds up its own user;
 *   - a reserve: a licence that made a quarter of the minute's calls may not
 *     take from the last quarter, so nobody can use up the minute for everyone
 *     else. (Several busy licences together can fill the other three quarters.)
 *     Per instance without Redis, like the budget it protects;
 *   - a circuit breaker: five failures in a row close the door for 10 s (then
 *     20, 40, 60), after which a single call tests the provider. Once that test
 *     has hung for as long as the queue, callers are turned away at once;
 *   - when the provider answers 429, the door closes for as long as it asked.
 *
 * If Redis is configured but not answering, this instance's own limits apply.
 */

const MINUTE_MS = 60_000;
/** Of either kind. */
const PER_USER_RUNNING = 2;
/** Of both kinds together. */
const PER_USER_TOTAL = 3;
/** Of either kind. */
const PER_USER_QUEUED = 2;
const FAILURES_TO_OPEN = 5;
const OPEN_MS = 10_000;
const OPEN_MAX_MS = 60_000;
const HOLD_MAX_MS = 120_000;
/** While the provider is known to be down, say so at once instead of queueing, unless it is nearly time to try again. */
const CLOSED_PATIENCE_MS = 2_000;
const RETRY_AFTER_MAX_S = 900;
/** Longer than any call can live (routes cap at 120 s): frees the slot of a crashed instance. */
const LEASE_MS = 150_000;

export class AiBusyError extends Error {
  constructor(
    readonly retryAfterSeconds: number,
    /** "user": this licence already has too much in flight. "share": it used its share of this minute. "capacity": everyone has to wait. */
    readonly reason: "user" | "share" | "capacity",
  ) {
    super(
      reason === "user"
        ? "Several AI requests are already running for this license. Wait for one to finish."
        : reason === "share"
          ? `This license has made a lot of AI requests in the last minute. Try again in ${spoken(retryAfterSeconds)}.`
          : `twtdash AI is busy right now. Try again in ${spoken(retryAfterSeconds)}.`,
    );
    this.name = "AiBusyError";
  }
}

function spoken(seconds: number): string {
  if (seconds < 90) return `about ${seconds} seconds`;
  return `about ${Math.round(seconds / 60)} minutes`;
}

/** `batch`: sorting, which the extension does in the background. `interactive`: someone is waiting for the answer. */
export type AiKind = "batch" | "interactive";

export type AiOutcome =
  | { kind: "ok" }
  /** Unreachable, timed out or 5xx. */
  | { kind: "fail" }
  /** 429, with the provider's Retry-After when it sent one. */
  | { kind: "limited"; retryAfterMs?: number }
  /** Says nothing about the provider's health (the user left, our key is wrong). */
  | { kind: "neutral" };

export interface AiSlot {
  /** Give the slot back. Safe to call more than once; only the first counts. */
  done(outcome: AiOutcome): Promise<void>;
}

/**
 * The budget shared between instances. `null` = no answer, decide alone.
 * `id` is `callId(user)`. `share`: only this user has to wait, not everyone.
 */
export interface SharedBudget {
  acquire(id: string): Promise<{ ok: true } | { ok: false; waitMs: number; share?: boolean } | null>;
  release(id: string, used: boolean): Promise<void>;
  hold(ms: number): Promise<void>;
}

export interface AiGateOptions {
  maxConcurrent: number;
  /** 0 = no limit */
  rpm: number;
  queueMs: number;
  maxQueue: number;
  shared?: SharedBudget;
}

interface Start {
  t: number;
  user: string;
}

/**
 * Milliseconds until `user` may start another call without touching the
 * reserve. `starts`: the last minute's calls, oldest first.
 */
function shareWait(starts: readonly Start[], user: string, rpm: number, now: number): number {
  if (!rpm) return 0;
  const quarter = Math.ceil(rpm / 4);
  let mine = 0;
  for (const s of starts) if (s.user === user) mine++;
  let all = starts.length;
  let wait = 0;
  for (const s of starts) {
    if (mine < quarter || all < rpm - quarter) break;
    // Not yet: see how it looks once this one is a minute old.
    all--;
    if (s.user === user) mine--;
    wait = s.t + MINUTE_MS - now;
  }
  return Math.max(0, wait);
}

/** Names a call in the shared store, with enough of the licence's hash to count its share there. */
const callId = (user: string) => `${user.slice(0, 12)}:${randomUUID()}`;

interface Waiter {
  user: string;
  kind: AiKind;
  since: number;
  grant(slot: AiSlot): void;
  refuse(err: unknown): void;
}

export class AiGate {
  private waiting: Waiter[] = [];
  private running = new Map<string, Record<AiKind, number>>();
  private runningTotal = 0;
  private starts: Start[] = [];
  private turnedAway = new Map<string, number>();
  private closedUntil = 0;
  private sharedFullUntil = 0;
  /** Users whose share is used up according to the shared store, and until when. */
  private sharedShareUntil = new BoundedMap<string, number>(1_000);
  private failures = 0;
  private openMs = OPEN_MS;
  private limitedStreak = 0;
  private healthy = true;
  /** When the call that tests the provider began, or null. */
  private probeStartedAt: number | null = null;
  private avgMs = 4_000;
  private pumping = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly opts: AiGateOptions) {}

  /** Resolves with a slot, or rejects with `AiBusyError` (or the signal's reason) without ever waiting past the queue deadline. */
  async acquire(user: string, signal?: AbortSignal, kind: AiKind = "batch"): Promise<AiSlot> {
    signal?.throwIfAborted();
    const queued = this.waiting.filter((w) => w.user === user && w.kind === kind).length;
    if (queued >= PER_USER_QUEUED) throw new AiBusyError(Math.max(2, Math.ceil(this.avgMs / 1000)), "user");
    if (this.estimate(user) > this.opts.queueMs) throw this.sayNo(user);
    if (this.waiting.length >= this.opts.maxQueue) {
      // Full: a newcomer takes the place of whoever has used the most lately.
      const last = this.waiting.reduce((a, b) => (this.compare(a, b) > 0 ? a : b));
      if (this.recent(last.user) <= this.recent(user)) throw this.turnAway(user);
      last.refuse(this.turnAway(last.user));
    }

    return new Promise<AiSlot>((resolve, reject) => {
      const leave = () => {
        clearTimeout(deadline);
        signal?.removeEventListener("abort", onAbort);
        this.waiting = this.waiting.filter((w) => w !== waiter);
      };
      const waiter: Waiter = {
        user,
        kind,
        since: Date.now(),
        grant: (slot) => {
          leave();
          resolve(slot);
        },
        refuse: (err) => {
          leave();
          reject(err);
        },
      };
      const onAbort = () => waiter.refuse(signal!.reason);
      const deadline = setTimeout(() => waiter.refuse(this.sayNo(user)), this.opts.queueMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiting.push(waiter);
      void this.pump();
    });
  }

  /**
   * Would a stranger be turned away right now? Asked before spending a license
   * lookup on someone we could not serve anyway. Not recorded as backlog: the
   * caller is unverified, and made-up keys must not lengthen everyone's wait.
   */
  refusal(user: string, now = Date.now()): AiBusyError | null {
    if (this.estimate(user, now) <= this.opts.queueMs) return null;
    const ms = this.waitFor(this.waiting.length + this.turnedAway.size, now);
    // Spread the returns: this group is told a time without a place in line.
    return new AiBusyError(Math.min(RETRY_AFTER_MAX_S, Math.max(2, Math.ceil((ms / 1000) * (1 + Math.random() / 3)))), "capacity");
  }

  /* ------------------------------------------------------------ ordering */

  private recent(user: string): number {
    let n = 0;
    for (const s of this.starts) if (s.user === user) n++;
    return n;
  }

  /** Fewest recent calls first, then first come, first served. */
  private compare(a: Waiter, b: Waiter): number {
    return this.recent(a.user) - this.recent(b.user) || a.since - b.since;
  }

  private mayRun(w: Waiter, now = Date.now()): boolean {
    if (this.shareWait(w.user, now) > 0) return false;
    const mine = this.running.get(w.user);
    return !mine || (mine[w.kind] < PER_USER_RUNNING && mine.batch + mine.interactive < PER_USER_TOTAL);
  }

  private next(): Waiter | undefined {
    let best: Waiter | undefined;
    for (const w of this.waiting) {
      if (!this.mayRun(w)) continue;
      if (!best || this.compare(w, best) < 0) best = w;
    }
    return best;
  }

  /* ----------------------------------------------------------- estimates */

  private prune(now: number): void {
    while (this.starts.length > 0 && this.starts[0]!.t <= now - MINUTE_MS) this.starts.shift();
  }

  /** Milliseconds until the call with `ahead` others before it fits the per-minute budget. */
  private rpmWait(ahead: number, now: number): number {
    const { rpm } = this.opts;
    if (!rpm) return 0;
    const free = Math.max(0, rpm - this.starts.length);
    if (ahead < free) return 0;
    const k = ahead - free;
    const start = this.starts[k % rpm]?.t ?? now;
    return start + MINUTE_MS * (Math.floor(k / rpm) + 1) - now;
  }

  /** Milliseconds until this user's share of the minute allows another call. */
  private shareWait(user: string, now: number): number {
    return Math.max(shareWait(this.starts, user, this.opts.rpm, now), (this.sharedShareUntil.get(user) ?? 0) - now);
  }

  /** No call can start until the test call ends, and it has already taken longer than anyone may queue. */
  private probeStuck(now: number): boolean {
    return !this.healthy && this.probeStartedAt !== null && now - this.probeStartedAt >= this.opts.queueMs;
  }

  private waitFor(ahead: number, now: number): number {
    const over = this.runningTotal + ahead + 1 - this.opts.maxConcurrent;
    const slots = over > 0 ? (over / this.opts.maxConcurrent) * this.avgMs : 0;
    return Math.max(slots, this.rpmWait(ahead, now), this.closedUntil - now, this.sharedFullUntil - now, this.probeStuck(now) ? this.openMs : 0);
  }

  private estimate(user: string, now = Date.now()): number {
    this.prune(now);
    if (this.closedUntil - now > CLOSED_PATIENCE_MS || this.probeStuck(now)) return Infinity;
    const mine = this.recent(user);
    return Math.max(this.shareWait(user, now), this.waitFor(this.waiting.filter((w) => this.recent(w.user) <= mine).length, now));
  }

  /** Refuse with the true reason: this user's share, or (counted as backlog) a lack of room for anyone. */
  private sayNo(user: string, now = Date.now()): AiBusyError {
    this.prune(now);
    const share = this.shareWait(user, now);
    if (share > 0 && share >= this.waitFor(0, now)) return new AiBusyError(Math.max(2, Math.ceil(share / 1000)), "share");
    return this.turnAway(user, now);
  }

  /** Honest Retry-After: everyone queued or turned away in the last minute is presumably still ahead. */
  private turnAway(user: string, now = Date.now()): AiBusyError {
    this.prune(now);
    for (const [u, t] of this.turnedAway) {
      if (t > now - MINUTE_MS) break; // insertion order = age
      this.turnedAway.delete(u);
    }
    const known = this.turnedAway.has(user);
    const ahead = this.waiting.length + this.turnedAway.size - (known ? 1 : 0);
    this.turnedAway.delete(user);
    this.turnedAway.set(user, now);
    const seconds = Math.ceil(this.waitFor(ahead, now) / 1000);
    return new AiBusyError(Math.min(RETRY_AFTER_MAX_S, Math.max(2, seconds)), "capacity");
  }

  /* ---------------------------------------------------------------- pump */

  private wakeIn(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.pump();
    }, Math.max(10, ms));
    this.timer.unref?.();
  }

  /** Hand out slots until something is full. One at a time, so shared checks never race within an instance. */
  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      for (;;) {
        const now = Date.now();
        this.prune(now);
        if (this.waiting.length === 0) return;
        const closed = Math.max(this.closedUntil, this.sharedFullUntil);
        if (closed > now) {
          // Whoever would still be waiting at their deadline may as well hear it now.
          const hopeless = this.closedUntil - now > CLOSED_PATIENCE_MS;
          for (const w of [...this.waiting]) if (hopeless || w.since + this.opts.queueMs < closed) w.refuse(this.turnAway(w.user));
          return this.wakeIn(closed - now);
        }
        if (!this.healthy && this.probeStartedAt !== null) {
          // done() pumps again; until then, look once more when the test call has hung too long.
          if (!this.probeStuck(now)) return this.wakeIn(this.probeStartedAt + this.opts.queueMs - now);
          for (const w of [...this.waiting]) w.refuse(this.turnAway(w.user));
          return;
        }
        if (this.runningTotal >= this.opts.maxConcurrent) return; // done() pumps again
        const rpmWait = this.rpmWait(0, now);
        if (rpmWait > 0) return this.wakeIn(rpmWait);
        const waiter = this.next();
        if (!waiter) {
          // done() pumps again, but nothing else would wake those who wait for their share.
          const waits = this.waiting.map((w) => this.shareWait(w.user, now)).filter((ms) => ms > 0);
          if (waits.length > 0) this.wakeIn(Math.min(...waits));
          return;
        }

        const id = callId(waiter.user);
        const permit = this.opts.shared ? await this.opts.shared.acquire(id) : null;
        if (permit && !permit.ok) {
          const until = Date.now() + permit.waitMs;
          if (permit.share) this.sharedShareUntil.set(waiter.user, until);
          else this.sharedFullUntil = until;
          continue;
        }
        // May have left while we asked.
        if (!this.waiting.includes(waiter)) {
          if (permit) await this.opts.shared!.release(id, false);
          continue;
        }
        this.start(waiter, id, permit !== null);
      }
    } finally {
      this.pumping = false;
    }
  }

  private start(waiter: Waiter, id: string, isShared: boolean): void {
    const { user, kind } = waiter;
    const began = Date.now();
    const probe = !this.healthy;
    if (probe) this.probeStartedAt = began;
    this.starts.push({ t: began, user });
    const mine = this.running.get(user) ?? { batch: 0, interactive: 0 };
    mine[kind]++;
    this.running.set(user, mine);
    this.runningTotal++;
    this.turnedAway.delete(user);
    let finished = false;
    waiter.grant({
      done: async (outcome) => {
        if (finished) return;
        finished = true;
        this.runningTotal--;
        mine[kind]--;
        if (mine.batch + mine.interactive === 0) this.running.delete(user);
        const holdMs = this.learn(outcome, probe, Date.now() - began);
        void this.pump();
        if (!this.opts.shared) return;
        await Promise.all([isShared ? this.opts.shared.release(id, true) : undefined, holdMs > 0 ? this.opts.shared.hold(holdMs) : undefined]);
      },
    });
  }

  /** Update what we know about the provider. Returns how long other instances should hold off, too. */
  private learn(outcome: AiOutcome, probe: boolean, tookMs: number): number {
    const now = Date.now();
    if (probe) this.probeStartedAt = null;
    if (outcome.kind === "ok" || outcome.kind === "fail") this.avgMs += 0.2 * (tookMs - this.avgMs);
    switch (outcome.kind) {
      case "neutral":
        return 0;
      case "ok":
        this.failures = 0;
        this.limitedStreak = 0;
        this.openMs = OPEN_MS;
        this.healthy = true;
        return 0;
      case "limited": {
        this.failures = 0;
        this.healthy = true; // it answers, it just wants less
        // Calls already in flight report the same 429: only the first extends the streak.
        if (this.closedUntil > now && outcome.retryAfterMs === undefined) return 0;
        const ms = Math.min(HOLD_MAX_MS, outcome.retryAfterMs ?? Math.min(OPEN_MAX_MS, 5_000 * 2 ** this.limitedStreak++));
        this.closedUntil = Math.max(this.closedUntil, now + ms);
        return ms;
      }
      case "fail": {
        this.failures++;
        if (this.closedUntil > now && !probe) return 0;
        if (!probe && this.failures < FAILURES_TO_OPEN) return 0;
        const ms = this.openMs;
        this.openMs = Math.min(OPEN_MAX_MS, this.openMs * 2);
        this.closedUntil = now + ms;
        this.healthy = false;
        return ms;
      }
    }
  }

  /** For tests. */
  get stats() {
    return { running: this.runningTotal, queued: this.waiting.length, users: this.running.size };
  }
}

/* -------------------------------------------------------------------------- */
/* Budget shared through Redis                                                */
/* -------------------------------------------------------------------------- */

/**
 * Two sorted sets and a flag. Every attempt adds itself and reads the size in
 * the same MULTI, so of any number of simultaneous attempts only as many as
 * fit see a size within the limit; the rest take themselves out again. The
 * same answer lists whose calls they were, for the reserve.
 */
export function redisBudget(maxConcurrent: number, rpm: number): SharedBudget {
  const starts = `${REDIS_PREFIX}{ai}:starts`;
  const leases = `${REDIS_PREFIX}{ai}:leases`;
  const hold = `${REDIS_PREFIX}{ai}:hold`;
  return {
    async acquire(id) {
      const now = Date.now();
      const res = await multi([
        ["ZREMRANGEBYSCORE", starts, "-inf", now - MINUTE_MS],
        ["ZADD", starts, now, id],
        ["ZCARD", starts],
        // The whole minute (never much more than `rpm` entries), or just the oldest when there is no limit.
        ["ZRANGE", starts, 0, rpm > 0 ? -1 : 0, "WITHSCORES"],
        ["PEXPIRE", starts, MINUTE_MS * 2],
        ["ZREMRANGEBYSCORE", leases, "-inf", now],
        ["ZADD", leases, now + LEASE_MS, id],
        ["ZCARD", leases],
        ["PEXPIRE", leases, LEASE_MS],
        ["PTTL", hold],
      ]);
      if (!res) return null;
      const holdMs = Math.max(0, Number(res[9]));
      const overRpm = rpm > 0 && Number(res[2]) > rpm;
      const overSlots = Number(res[7]) > maxConcurrent;
      const flat = res[3] as string[];
      const others: Start[] = [];
      for (let i = 0; i < flat.length; i += 2) if (flat[i] !== id) others.push({ t: Number(flat[i + 1]), user: flat[i]!.split(":")[0]! });
      const shareMs = shareWait(others, id.split(":")[0]!, rpm, now);
      if (!holdMs && !overRpm && !overSlots && !shareMs) return { ok: true };
      await multi([
        ["ZREM", starts, id],
        ["ZREM", leases, id],
      ]);
      if (!holdMs && !overRpm && !overSlots) return { ok: false, share: true, waitMs: Math.max(shareMs, 250) };
      const oldest = Number(flat[1]);
      return { ok: false, waitMs: Math.max(holdMs, overRpm ? oldest + MINUTE_MS - now : 0, overSlots ? 1_000 : 0, 250) };
    },
    async release(id, used) {
      await multi(used ? [["ZREM", leases, id]] : [["ZREM", leases, id], ["ZREM", starts, id]]);
    },
    async hold(ms) {
      await multi([["SET", hold, 1, "PX", ms]]);
    },
  };
}

export function aiGate(): AiGate {
  return singleton("ai.gate", () => {
    const maxConcurrent = Math.max(1, envInt("AI_MAX_CONCURRENCY", 12));
    const rpm = envInt("AI_MAX_RPM", 40);
    return new AiGate({
      maxConcurrent,
      rpm,
      queueMs: Math.min(20_000, envInt("AI_QUEUE_MS", 10_000)),
      maxQueue: maxConcurrent * 4,
      shared: isRedisConfigured() ? redisBudget(maxConcurrent, rpm) : undefined,
    });
  });
}
