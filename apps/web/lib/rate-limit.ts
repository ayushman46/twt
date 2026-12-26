import { randomUUID } from "node:crypto";
import { REDIS_PREFIX, isRedisConfigured, multi } from "./server/redis";
import { BoundedMap, singleton } from "./server/state";

/**
 * Sliding-window limits per license key for the hosted AI:
 *   - 30 requests per rolling minute
 *   - 3,000 posts per rolling 24 hours (to a ten-minute grain)
 *
 * Reserve, then refund: `reserveQuota` checks and counts in one atomic step
 * before the AI is called, so parallel requests from one key can't all pass
 * the same check. When we fail to deliver, `refund()` returns the posts; a
 * caller who disconnects after the AI was asked gets nothing back. The request
 * itself stays counted: that is what bounds a retry storm.
 *
 * Usage lives in this instance's memory. With Redis configured
 * (lib/server/redis.ts) it is also counted there, for all instances together;
 * if Redis stops answering, the in-memory count decides alone, so a key can at
 * worst use its allowance once per running instance — never without limit.
 */
export const REQUESTS_PER_MINUTE = 30;
export const POSTS_PER_DAY = 3_000;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const BUCKET_MS = 10 * MINUTE_MS;
const MAX_TRACKED_KEYS = 10_000;

interface Usage {
  /** Timestamps of accepted requests in the last minute. */
  requests: number[];
  /** Posts per ten-minute bucket: at most 145 entries, however busy the key is. */
  posts: Map<number, number>;
}

const store = () => singleton("quota", () => new BoundedMap<string, Usage>(MAX_TRACKED_KEYS));

export type QuotaResult =
  | { ok: true; remainingRequests: number; remainingPosts: number; refund(): Promise<void> }
  | { ok: false; message: string; retryAfterSeconds: number };

type Refusal = Extract<QuotaResult, { ok: false }>;

const bucketOf = (now: number) => Math.floor(now / BUCKET_MS);
/** When everything counted in this bucket is certainly older than 24 hours. */
const bucketExpiry = (bucket: number) => (bucket + 1) * BUCKET_MS + DAY_MS;
const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

function sum(posts: Map<number, number>): number {
  let total = 0;
  for (const n of posts.values()) total += n;
  return total;
}

function tooManyRequests(oldest: number, now: number): Refusal {
  return {
    ok: false,
    message: `Too many requests — the limit is ${REQUESTS_PER_MINUTE} per minute.`,
    retryAfterSeconds: seconds(oldest + MINUTE_MS - now),
  };
}

/** `posts` excludes the request being refused. */
function tooManyPosts(posts: Map<number, number>, postCount: number, now: number): Refusal {
  const used = sum(posts);
  // Find when enough of the window expires to fit this request.
  let freed = 0;
  let retryAt = now + DAY_MS;
  for (const [bucket, n] of [...posts].sort((a, b) => a[0] - b[0])) {
    freed += n;
    if (freed >= used + postCount - POSTS_PER_DAY) {
      retryAt = bucketExpiry(bucket);
      break;
    }
  }
  const remaining = Math.max(0, POSTS_PER_DAY - used);
  return {
    ok: false,
    message: `Daily AI limit reached — ${POSTS_PER_DAY.toLocaleString("en-US")} posts per 24 hours (${remaining.toLocaleString("en-US")} left).`,
    retryAfterSeconds: seconds(retryAt - now),
  };
}

function reserveLocal(key: string, postCount: number, now: number): QuotaResult {
  const entry: Usage = store().get(key) ?? { requests: [], posts: new Map() };
  entry.requests = entry.requests.filter((t) => t > now - MINUTE_MS);
  for (const bucket of entry.posts.keys()) if (bucketExpiry(bucket) <= now) entry.posts.delete(bucket);
  store().set(key, entry);

  if (entry.requests.length >= REQUESTS_PER_MINUTE) return tooManyRequests(entry.requests[0]!, now);
  const used = sum(entry.posts);
  if (used + postCount > POSTS_PER_DAY) return tooManyPosts(entry.posts, postCount, now);

  const bucket = bucketOf(now);
  entry.requests.push(now);
  entry.posts.set(bucket, (entry.posts.get(bucket) ?? 0) + postCount);
  return {
    ok: true,
    remainingRequests: REQUESTS_PER_MINUTE - entry.requests.length,
    remainingPosts: POSTS_PER_DAY - used - postCount,
    refund: async () => {
      const left = (entry.posts.get(bucket) ?? 0) - postCount;
      if (left > 0) entry.posts.set(bucket, left);
      else entry.posts.delete(bucket);
    },
  };
}

/** Check both windows for `key` and count this request against them, atomically. */
export async function reserveQuota(key: string, postCount: number, now = Date.now()): Promise<QuotaResult> {
  // This instance has seen a part of all usage: if that is too much already, no need to ask.
  const local = reserveLocal(key, postCount, now);
  if (!local.ok || !isRedisConfigured()) return local;

  const requests = `${REDIS_PREFIX}{${key}}:req`;
  const posts = `${REDIS_PREFIX}{${key}}:posts`;
  const bucket = bucketOf(now);
  const id = randomUUID();
  // Count first, look second, take it back if it was too much. MULTI runs the
  // block as one step, so two requests can never both see the last free place.
  const res = await multi([
    ["ZREMRANGEBYSCORE", requests, "-inf", now - MINUTE_MS],
    ["ZADD", requests, now, id],
    ["ZCARD", requests],
    ["ZRANGE", requests, 0, 0, "WITHSCORES"],
    ["PEXPIRE", requests, MINUTE_MS],
    ["HINCRBY", posts, bucket, postCount],
    ["HGETALL", posts],
    ["PEXPIRE", posts, DAY_MS + BUCKET_MS],
  ]);
  if (!res) return local;

  const flat = res[6] as string[];
  const all = new Map<number, number>();
  const old: number[] = [];
  for (let i = 0; i < flat.length; i += 2) {
    const b = Number(flat[i]);
    if (bucketExpiry(b) <= now) old.push(b);
    else all.set(b, Number(flat[i + 1]));
  }
  if (old.length > 0) await multi([["HDEL", posts, ...old]]);

  const giveBack = async () => {
    await Promise.all([local.refund(), multi([["HINCRBY", posts, bucket, -postCount]])]);
  };
  const used = sum(all);
  const count = Number(res[2]);
  let refusal: Refusal | null = null;
  if (count > REQUESTS_PER_MINUTE) refusal = tooManyRequests(Number((res[3] as string[])[1]), now);
  else if (used > POSTS_PER_DAY) {
    all.set(bucket, (all.get(bucket) ?? 0) - postCount);
    refusal = tooManyPosts(all, postCount, now);
  }
  if (refusal) {
    await Promise.all([giveBack(), multi([["ZREM", requests, id]])]);
    return refusal;
  }
  return { ok: true, remainingRequests: REQUESTS_PER_MINUTE - count, remainingPosts: POSTS_PER_DAY - used, refund: giveBack };
}
