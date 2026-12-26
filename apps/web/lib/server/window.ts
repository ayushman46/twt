import { randomUUID } from "node:crypto";
import { REDIS_PREFIX, isRedisConfigured, multi } from "./redis";
import { BoundedMap, singleton } from "./state";

/**
 * Small sliding-window counters (per-IP throttles, the LemonSqueezy budget).
 *
 * This instance's own count is checked first — it can only be lower than the
 * shared one — then Redis, when configured. If Redis does not answer, the
 * local count decides alone.
 */
const MAX_KEYS = 20_000;
const local = () => singleton("windows", () => new BoundedMap<string, number[]>(MAX_KEYS));

export type WindowResult =
  | {
      ok: true;
      /** Take the event back, as if it had never been counted. */
      undo(): Promise<void>;
    }
  | { ok: false; retryAfterMs: number };

function live(key: string, windowMs: number, now: number): number[] {
  return (local().get(key) ?? []).filter((t) => t > now - windowMs);
}

const refusal = (oldest: number, windowMs: number, now: number): WindowResult => ({ ok: false, retryAfterMs: Math.max(1_000, oldest + windowMs - now) });

/** Count one event, unless that would exceed `limit` per `windowMs`. Atomic. */
export async function take(key: string, limit: number, windowMs: number, now = Date.now()): Promise<WindowResult> {
  const hits = live(key, windowMs, now);
  // Written back even when full: a counter in use must not be the one the bounded map forgets.
  local().set(key, hits);
  if (hits.length >= limit) return refusal(hits[0]!, windowMs, now);
  hits.push(now);
  const undoLocal = () => {
    const own = local().get(key) ?? [];
    const at = own.indexOf(now);
    if (at >= 0) own.splice(at, 1);
  };
  if (!isRedisConfigured()) return { ok: true, undo: async () => undoLocal() };

  const k = `${REDIS_PREFIX}w:${key}`;
  const id = randomUUID();
  const res = await multi([
    ["ZREMRANGEBYSCORE", k, "-inf", now - windowMs],
    ["ZADD", k, now, id],
    ["ZCARD", k],
    ["ZRANGE", k, 0, 0, "WITHSCORES"],
    ["PEXPIRE", k, windowMs],
  ]);
  const undo = async () => {
    undoLocal();
    await multi([["ZREM", k, id]]);
  };
  if (!res || Number(res[2]) <= limit) return { ok: true, undo };
  await undo();
  return refusal(Number((res[3] as string[])[1]), windowMs, now);
}
