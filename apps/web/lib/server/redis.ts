import { Breaker, fairTimeout, isLoopbackUrl, singleton } from "./state";

/**
 * Optional shared store: any Redis with an Upstash-compatible REST API, over
 * plain `fetch`. Active only when both variables are set (either pair):
 *
 *   UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN   (Upstash console)
 *   KV_REST_API_URL        + KV_REST_API_TOKEN          (Vercel Marketplace)
 *
 * Without them every caller uses its in-memory path, exactly as before.
 *
 * `multi()` runs commands as one atomic MULTI/EXEC. It never throws: `null`
 * means "no answer" (not configured, slow, down, over quota) and each caller
 * documents what it does then. Nobody waits long for a sick Redis: 1.5 s per
 * call, and after failing twice in a row it is skipped for 15 seconds. Calls
 * made at the same moment travel as one request, so a rush of users doesn't
 * turn into a rush of connections.
 *
 * What happens when Redis does not answer:
 *   per-licence limits, per-IP throttles → enforced from this instance's memory
 *   AI and LemonSqueezy budgets          → enforced from this instance's memory
 *   licence cache                        → ask LemonSqueezy, the authority
 * So nothing is ever unlimited (not fail-open) and an outage of a cache never
 * takes the product down (not fail-closed): limits merely become per instance.
 *
 * Stored: hashes, counters, timestamps, license status, and for ten minutes
 * encrypted categorization results (lib/server/replay.ts). Never license keys,
 * names, emails, IP addresses, questions or posts.
 */
export type RedisCommand = Array<string | number>;

/** Roomy on purpose: under a rush, this process itself can take a second to get round to reading the answer. */
const TIMEOUT_MS = 1_500;
const HARD_TIMEOUT_MS = 5_000;
const MAX_BATCH = 64;
export const REDIS_PREFIX = "twt:v1:";

const breaker = () => singleton("redis.breaker", () => new Breaker(2, 15_000));

function config(): { url: string; token: string } | null {
  const pairs = [
    [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
    [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
  ];
  for (const [rawUrl, rawToken] of pairs) {
    const url = rawUrl?.trim().replace(/\/+$/, "");
    const token = rawToken?.trim();
    // The token must not travel in clear text, except to a local fake.
    if (url && token && (url.startsWith("https://") || isLoopbackUrl(url))) return { url, token };
  }
  return null;
}

export function isRedisConfigured(): boolean {
  return config() !== null;
}

interface Pending {
  commands: RedisCommand[];
  resolve(results: unknown[] | null): void;
}
const pending = () => singleton("redis.pending", () => ({ list: [] as Pending[] }));

export async function multi(commands: RedisCommand[]): Promise<unknown[] | null> {
  if (!config() || breaker().blockedFor() > 0) return null;
  return new Promise((resolve) => {
    const queue = pending();
    queue.list.push({ commands, resolve });
    if (queue.list.length === 1) setImmediate(flush);
  });
}

/** One MULTI/EXEC around several callers' blocks: each block is still atomic. */
function flush(): void {
  const all = pending().list.splice(0);
  for (let i = 0; i < all.length; i += MAX_BATCH) void send(all.slice(i, i + MAX_BATCH));
}

async function send(batch: Pending[]): Promise<void> {
  const cfg = config();
  const commands = batch.flatMap((p) => p.commands);
  let results: Array<{ result?: unknown; error?: string }>;
  const timeout = fairTimeout(TIMEOUT_MS, HARD_TIMEOUT_MS);
  try {
    if (!cfg) throw new Error("not configured");
    const res = await fetch(`${cfg.url}/multi-exec`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
      body: JSON.stringify(commands),
      signal: timeout.signal,
      cache: "no-store",
    });
    const data: unknown = await res.json();
    if (!res.ok || !Array.isArray(data) || data.length !== commands.length) throw new Error(`HTTP ${res.status}`);
    results = data;
    breaker().success();
  } catch (err) {
    breaker().failure();
    // Status or error name only: messages can echo commands.
    const why = err instanceof Error ? (/^HTTP \d+$/.test(err.message) ? err.message : err.name) : "unknown";
    console.error("[redis] unavailable, using this instance's memory", { why });
    for (const p of batch) p.resolve(null);
    return;
  } finally {
    timeout.end();
  }
  let at = 0;
  for (const p of batch) {
    const mine = results.slice(at, (at += p.commands.length));
    const failed = mine.some((item) => item?.error);
    if (failed) console.error("[redis] a command was refused, using this instance's memory");
    p.resolve(failed ? null : mine.map((item) => item?.result));
  }
}
