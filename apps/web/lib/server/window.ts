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

export type WindowResult = { ok: true } | { ok: false; retryAfterMs: number };

function live(key: string, windowMs: number, now: number): number[] {
  return (local().get(key) ?? []).filter((t) => t > now - windowMs);
}

const refusal = (oldest: number, windowMs: number, now: number): WindowResult => ({ ok: false, retryAfterMs: Math.max(1_000, oldest + windowMs - now) });

/** Count one event, unless that would exceed `limit` per `windowMs`. Atomic. */
export async function take(key: string, limit: number, windowMs: number, now = Date.now()): Promise<WindowResult> {
  const hits = live(key, windowMs, now);
  if (hits.length >= limit) return refusal(hits[0]!, windowMs, now);
  hits.push(now);
  local().set(key, hits);
  if (!isRedisConfigured()) return { ok: true };

  const k = `${REDIS_PREFIX}w:${key}`;
  const id = randomUUID();
  const res = await multi([
    ["ZREMRANGEBYSCORE", k, "-inf", now - windowMs],
    ["ZADD", k, now, id],
    ["ZCARD", k],
    ["ZRANGE", k, 0, 0, "WITHSCORES"],
    ["PEXPIRE", k, windowMs],
  ]);
  if (!res || Number(res[2]) <= limit) return { ok: true };
  await multi([["ZREM", k, id]]);
  const own = local().get(key);
  own?.splice(own.indexOf(now), 1);
  return refusal(Number((res[3] as string[])[1]), windowMs, now);
}

/** Would `take` refuse? Counts nothing. */
export async function peek(key: string, limit: number, windowMs: number, now = Date.now()): Promise<WindowResult> {
  const hits = live(key, windowMs, now);
  if (hits.length >= limit) return refusal(hits[0]!, windowMs, now);
  if (!isRedisConfigured()) return { ok: true };
  const res = await multi([["ZRANGEBYSCORE", `${REDIS_PREFIX}w:${key}`, now - windowMs, "+inf", "WITHSCORES"]]);
  const flat = (res?.[0] ?? []) as string[];
  return flat.length / 2 >= limit ? refusal(Number(flat[1]), windowMs, now) : { ok: true };
}
