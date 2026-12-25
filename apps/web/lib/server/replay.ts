import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ClientGoneError } from "./ai-call";
import { REDIS_PREFIX, isRedisConfigured, multi } from "./redis";
import { BoundedMap, singleton } from "./state";

/**
 * "Same request again" for expensive calls. A retry, or a browser reopened
 * mid-batch, sends the same `requestId`: it gets the stored result, or joins
 * the run still in flight, and nothing is charged or sent to the AI twice.
 *
 * Results contain categories and gists of posts, so they are kept for ten
 * minutes at most, and in Redis only encrypted with a key derived from the
 * caller's license key, which we don't store: the store alone reveals nothing.
 *
 * Joining works within one server instance. If a retry lands on another
 * instance while the first run is still going, the batch runs twice.
 */
const TTL_MS = 10 * 60_000;
const MAX_RESULTS = 500;
/** A 50-post answer is about 20 KB. */
const MAX_BYTES = 100_000;

interface Run<T> {
  promise: Promise<T>;
  controller: AbortController;
  listeners: number;
}

const results = () => singleton("replay.results", () => new BoundedMap<string, { json: string; expires: number }>(MAX_RESULTS));
const runs = () => singleton("replay.runs", () => new Map<string, Run<unknown>>());

const digest = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest();

function seal(text: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

function unseal(sealed: string, key: Buffer): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12)).setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Forget expired results now: "ten minutes" must hold even when nobody asks again. */
function sweep(now: number): void {
  for (const [id, r] of results()) {
    if (r.expires > now) break; // insertion order = age
    results().delete(id);
  }
}

function keep(id: string, json: string): void {
  results().set(id, { json, expires: Date.now() + TTL_MS });
  setTimeout(() => sweep(Date.now()), TTL_MS + 100).unref?.();
}

export interface RunOnceOptions {
  licenseKey: string;
  requestId: string;
  /** What was asked. The same id with other contents is a different request. */
  payload: unknown;
  /** Aborts when this caller disconnects; the run stops only when nobody is left. */
  client: AbortSignal;
}

/** Only successful results are kept: after a failure the next attempt runs again. */
export async function runOnce<T>({ licenseKey, requestId, payload, client }: RunOnceOptions, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const contents = JSON.stringify(payload);
  const id = digest("replay", licenseKey, requestId, contents).toString("hex");
  sweep(Date.now());
  const hit = results().get(id);
  if (hit) return JSON.parse(hit.json) as T;

  let current = runs().get(id) as Run<T> | undefined;
  if (!current || current.controller.signal.aborted) {
    const controller = new AbortController();
    const started: Run<T> = {
      controller,
      listeners: 0,
      promise: (async () => {
        const secret = digest("replay-secret", licenseKey, requestId);
        const redisKey = `${REDIS_PREFIX}replay:${id}`;
        if (isRedisConfigured()) {
          const sealed = (await multi([["GET", redisKey]]))?.[0];
          const json = typeof sealed === "string" ? unseal(sealed, secret) : null;
          if (json) return JSON.parse(json) as T; // not kept here too: its ten minutes started elsewhere
        }
        const result = await run(controller.signal);
        const json = JSON.stringify(result);
        if (json.length <= MAX_BYTES) {
          keep(id, json);
          if (isRedisConfigured()) await multi([["SET", redisKey, seal(json, secret), "PX", TTL_MS]]);
        }
        return result;
      })().finally(() => {
        if (runs().get(id) === started) runs().delete(id);
      }),
    };
    started.promise.catch(() => undefined); // every caller may have left
    runs().set(id, started);
    current = started;
  }

  const joined = current;
  joined.listeners++;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      joined.promise,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new ClientGoneError());
        if (client.aborted) onAbort();
        else client.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    client.removeEventListener("abort", onAbort!);
    if (--joined.listeners === 0) joined.controller.abort();
  }
}
