import { createHmac, randomBytes } from "node:crypto";
import { singleton } from "./state";

/**
 * A server-only key for `purpose`, the same on every instance.
 *
 * Derived from TWTDASH_SERVER_SECRET when set, otherwise from the AI key that
 * every Pro server has anyway. Changing that secret is harmless: throttle
 * counters start over, and device ids lose their priority (lib/license.ts)
 * until the next license check signs them again. Without either secret the key
 * is random per process, so instances then no longer agree on it.
 *
 * Never derived from the Redis token: a leaked Redis must not reveal it.
 */
export function serverKey(purpose: string): Buffer {
  const secret = process.env.TWTDASH_SERVER_SECRET?.trim() || process.env.NVIDIA_API_KEY?.trim() || singleton("server.secret", () => randomBytes(32));
  return createHmac("sha256", secret).update(`twtdash ${purpose} v1`).digest();
}
