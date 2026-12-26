/* global describe, it, expect, beforeEach, afterEach, vi */
import { createHash } from "node:crypto";
import { fakeLemonSqueezy, fakeNvidia, fakeRedis, peakPerMinute } from "../fakes/servers.mjs";
import { AiBusyError, AiGate, redisBudget } from "@/lib/server/ai-gate";
import { outcomeOf, parseRetryAfterMs } from "@/lib/server/ai-call";
import { clientToken, networkOf } from "@/lib/server/client-ip";
import { Breaker, BoundedMap, fairTimeout } from "@/lib/server/state";
import { take } from "@/lib/server/window";
import { POSTS_PER_DAY, REQUESTS_PER_MINUTE, reserveQuota } from "@/lib/rate-limit";
import { LicenseNotConfiguredError, LicenseServerError, LicenseThrottledError, activateLicense, throttleLicenseEndpoint, validateLicense, validateLicenseCached } from "@/lib/license";
import { validateCategorizeRequest } from "@/lib/validate";
import { AiCallError, CATEGORIZE_LIMITS } from "@twtdash/shared";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A second server instance: same Redis, empty memory. */
const newInstance = () => delete globalThis.__twtdash;
const open = [];
const using = async (server) => (open.push(server), await server);

beforeEach(() => {
  newInstance();
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("LEMONSQUEEZY_STORE_ID", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await Promise.all(open.splice(0).map(async (s) => (await s).close()));
});

async function withRedis(opts) {
  const redis = await using(fakeRedis(opts));
  vi.stubEnv("UPSTASH_REDIS_REST_URL", redis.url);
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
  return redis;
}

describe.each(["memory", "redis"])("quota (%s)", (mode) => {
  beforeEach(async () => {
    if (mode === "redis") await withRedis();
  });

  it("parallel requests cannot exceed the daily posts", async () => {
    await Promise.all(Array.from({ length: 29 }, () => reserveQuota("k", 100)));
    const rest = await Promise.all(Array.from({ length: 1 }, () => reserveQuota("k", 101)));
    expect(rest.every((r) => !r.ok)).toBe(true);
    expect(rest[0].message).toMatch(/Daily AI limit reached — 3,000 posts per 24 hours \(100 left\)/);
    expect(rest[0].retryAfterSeconds).toBeGreaterThan(86_000);
  });

  it("allows exactly the per-minute number out of a parallel burst", async () => {
    const all = await Promise.all(Array.from({ length: 200 }, () => reserveQuota("k", 1)));
    expect(all.filter((r) => r.ok)).toHaveLength(REQUESTS_PER_MINUTE);
    const no = all.find((r) => !r.ok);
    expect(no.message).toMatch(/30 per minute/);
    expect(no.retryAfterSeconds).toBeGreaterThan(50);
    expect(no.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("a refund returns the posts, once a day passes everything is back", async () => {
    const t = Date.now();
    const a = await reserveQuota("k", POSTS_PER_DAY, t);
    expect(a.ok).toBe(true);
    expect((await reserveQuota("k", 1, t)).ok).toBe(false);
    await a.refund();
    expect((await reserveQuota("k", POSTS_PER_DAY, t)).ok).toBe(true);
    expect((await reserveQuota("k", 1, t + 23 * 3_600_000)).ok).toBe(false);
    expect((await reserveQuota("k", POSTS_PER_DAY, t + 24.2 * 3_600_000)).ok).toBe(true);
  });

  it("keeps keys apart", async () => {
    await reserveQuota("a", POSTS_PER_DAY);
    expect((await reserveQuota("b", POSTS_PER_DAY)).ok).toBe(true);
  });
});

describe("shared store", () => {
  it("limits hold across instances", async () => {
    await withRedis();
    let ok = 0;
    for (let i = 0; i < 4; i++) {
      newInstance();
      ok += (await Promise.all(Array.from({ length: 20 }, () => reserveQuota("k", 1)))).filter((r) => r.ok).length;
    }
    expect(ok).toBe(REQUESTS_PER_MINUTE);
  });

  it.each(["error", "hang"])("falls back to memory when Redis is in trouble (%s), quickly and still limited", async (mode) => {
    const redis = await withRedis({ mode });
    const t = Date.now();
    let ok = 0;
    for (let i = 0; i < 50; i++) if ((await reserveQuota("k", 1)).ok) ok++;
    expect(ok).toBe(REQUESTS_PER_MINUTE);
    expect(Date.now() - t).toBeLessThan(3_500); // two timeouts, then the breaker
    if (mode === "hang") expect(redis.stats.requests).toBe(2);
  });

  it("refuses to send its token over plain http to another host", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "http://redis.example.test");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "x");
    const spy = vi.spyOn(globalThis, "fetch");
    expect((await reserveQuota("k", 1)).ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("a rush of callers shares requests, and one refused command only affects its own caller", async () => {
    const redis = await withRedis();
    const { multi } = await import("@/lib/server/redis");
    const r = await Promise.all([...Array.from({ length: 100 }, (_, i) => multi([["SET", `k${i}`, i, "PX", 1000], ["GET", `k${i}`]])), multi([["NOPE", "x"]])]);
    expect(r.slice(0, 100).every((x, i) => x[1] === String(i))).toBe(true);
    expect(r[100]).toBeNull();
    expect(redis.stats.requests).toBe(2);
  });

  it("windows: a refused event does not count, and one can be taken back everywhere", async () => {
    await withRedis();
    for (let i = 0; i < 3; i++) expect((await take("w", 3, 60_000)).ok).toBe(true);
    newInstance();
    const no = await take("w", 3, 60_000);
    expect(no.ok).toBe(false);
    expect(no.retryAfterMs).toBeGreaterThan(50_000);
    const fourth = await take("w", 4, 60_000); // the refused one did not count
    expect(fourth.ok).toBe(true);
    await fourth.undo();
    newInstance();
    expect((await take("w", 4, 60_000)).ok).toBe(true);
  });
});

const gate = (opts = {}) => new AiGate({ maxConcurrent: 4, rpm: 0, queueMs: 300, maxQueue: 8, ...opts });
const ok = { kind: "ok" };

describe("AI gate", () => {
  it("never runs more than the limit and drains the queue", async () => {
    const g = gate({ queueMs: 5_000, maxQueue: 100 });
    g.avgMs = 10;
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 40 }, async (_, i) => {
        const slot = await g.acquire(`u${i}`);
        peak = Math.max(peak, ++active);
        await sleep(10);
        active--;
        await slot.done(ok);
        await slot.done(ok); // twice is harmless
      }),
    );
    expect(peak).toBe(4);
    expect(g.stats).toEqual({ running: 0, queued: 0, users: 0 });
  });

  it("turns away at once what cannot start in time, with a growing honest Retry-After", async () => {
    const g = gate({ rpm: 10, maxConcurrent: 50 });
    for (let i = 0; i < 10; i++) await (await g.acquire(`u${i}`)).done(ok);
    const t = Date.now();
    const waits = [];
    for (let i = 0; i < 30; i++) await g.acquire(`v${i}`).catch((e) => waits.push(e.retryAfterSeconds));
    expect(Date.now() - t).toBeLessThan(100);
    expect(waits[0]).toBe(60);
    expect(waits[9]).toBe(60);
    expect(waits[10]).toBe(120); // ten per minute: the eleventh has to wait two
    expect(waits[29]).toBe(180);
  });

  it("someone who used little goes before someone who used a lot", async () => {
    const g = gate({ maxConcurrent: 1, queueMs: 5_000 });
    for (let i = 0; i < 5; i++) await (await g.acquire("heavy")).done(ok);
    const first = await g.acquire("heavy");
    const order = [];
    const q = ["heavy", "heavy", "light"].map((u) => g.acquire(u).then((s) => (order.push(u), s.done(ok))));
    await first.done(ok);
    await Promise.all(q);
    expect(order).toEqual(["light", "heavy", "heavy"]);
  });

  it("one user runs two and queues two at most; others are not held up", async () => {
    const g = gate({ queueMs: 2_000 });
    const a = [await g.acquire("a"), await g.acquire("a")];
    const queued = [g.acquire("a"), g.acquire("a")];
    await expect(g.acquire("a")).rejects.toMatchObject({ reason: "user" });
    await (await g.acquire("b")).done(ok);
    expect(g.stats.running).toBe(2);
    for (const s of a) await s.done(ok);
    for (const s of await Promise.all(queued)) await s.done(ok);
  });

  it("a question gets through while the user's own two sorting batches run", async () => {
    const g = gate();
    const sorting = [await g.acquire("a"), await g.acquire("a")];
    const third = g.acquire("a").catch((e) => e); // a third batch does wait
    const question = await g.acquire("a", undefined, "interactive");
    expect(g.stats).toMatchObject({ running: 3, queued: 1, users: 1 });
    await expect(g.acquire("a", undefined, "interactive")).rejects.toBeInstanceOf(AiBusyError); // three in all
    await question.done(ok);
    expect(await third).toBeInstanceOf(AiBusyError);
    for (const s of sorting) await s.done(ok);
    expect(g.stats).toEqual({ running: 0, queued: 0, users: 0 });
  });

  it("once the test call hangs, everyone hears so at once, with a realistic wait", async () => {
    vi.useFakeTimers();
    const g = gate({ queueMs: 10_000 });
    for (let i = 0; i < 5; i++) await (await g.acquire(`u${i}`)).done({ kind: "fail" });
    await vi.advanceTimersByTimeAsync(10_001);
    const probe = await g.acquire("x");
    await vi.advanceTimersByTimeAsync(9_000);
    let refused;
    g.acquire("y").catch((e) => (refused = e)); // still hopeful: a healthy test call takes seconds
    await vi.advanceTimersByTimeAsync(500);
    expect(refused).toBeUndefined();
    await vi.advanceTimersByTimeAsync(600);
    expect(refused).toMatchObject({ retryAfterSeconds: 20, reason: "capacity" });
    await expect(g.acquire("z")).rejects.toMatchObject({ retryAfterSeconds: 20 });
    expect(g.refusal("w").retryAfterSeconds).toBeGreaterThanOrEqual(20);
    await probe.done(ok); // slow, but it worked
    await (await g.acquire("z")).done(ok);
  });

  it("a full queue makes room for a newcomer by dropping the heaviest user", async () => {
    const g = gate({ maxConcurrent: 1, maxQueue: 2, queueMs: 5_000 });
    g.avgMs = 100;
    const running = await g.acquire("heavy");
    const mine = [g.acquire("heavy"), g.acquire("heavy")];
    const dropped = expect(mine[1]).rejects.toBeInstanceOf(AiBusyError);
    const light = g.acquire("light");
    await dropped;
    await running.done(ok);
    await (await light).done(ok);
    await (await mine[0]).done(ok);
  });

  it("a disconnect leaves the queue and frees nothing twice", async () => {
    const g = gate({ maxConcurrent: 1, queueMs: 5_000 });
    const s = await g.acquire("a");
    const c = new AbortController();
    const waiting = g.acquire("b", c.signal);
    c.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    expect(g.stats).toEqual({ running: 1, queued: 0, users: 1 });
    await s.done({ kind: "neutral" });
    expect(g.stats.running).toBe(0);
  });

  it("waits no longer than the deadline", async () => {
    const g = gate({ maxConcurrent: 1 });
    g.avgMs = 10; // believes calls are quick
    await g.acquire("a");
    const t = Date.now();
    await expect(g.acquire("b")).rejects.toBeInstanceOf(AiBusyError);
    expect(Date.now() - t).toBeGreaterThanOrEqual(290);
    expect(Date.now() - t).toBeLessThan(600);
  });

  it("opens after five failures, lets one probe through, closes again when it works", async () => {
    vi.useFakeTimers();
    const g = gate();
    for (let i = 0; i < 5; i++) await (await g.acquire(`u${i}`)).done({ kind: "fail" });
    await expect(g.acquire("x")).rejects.toMatchObject({ retryAfterSeconds: 10 });
    await vi.advanceTimersByTimeAsync(10_001);
    const probe = await g.acquire("x");
    const second = g.acquire("y");
    expect(g.stats).toMatchObject({ running: 1, queued: 1 });
    await probe.done(ok);
    await (await second).done(ok);
    // A failing probe closes the door for longer.
    for (let i = 0; i < 5; i++) await (await g.acquire(`w${i}`)).done({ kind: "fail" });
    await vi.advanceTimersByTimeAsync(10_001);
    await (await g.acquire("x")).done({ kind: "fail" });
    await expect(g.acquire("z")).rejects.toMatchObject({ retryAfterSeconds: 20 });
  });

  it("says no at once while the breaker is open, even if the queue would outlast it", async () => {
    vi.useFakeTimers();
    const g = gate({ queueMs: 20_000 });
    const slow = await g.acquire("slow");
    for (let i = 0; i < 5; i++) await (await g.acquire(`u${i}`)).done({ kind: "fail" });
    await expect(g.acquire("x")).rejects.toMatchObject({ retryAfterSeconds: 10 });
    await vi.advanceTimersByTimeAsync(9_000);
    const early = g.acquire("x"); // nearly over: worth waiting for
    await vi.advanceTimersByTimeAsync(1_100);
    await (await early).done(ok);
    await slow.done(ok);
  });

  it("stays shut for as long as the provider's 429 asked", async () => {
    vi.useFakeTimers();
    const g = gate();
    await (await g.acquire("a")).done({ kind: "limited", retryAfterMs: 25_000 });
    await expect(g.acquire("b")).rejects.toMatchObject({ retryAfterSeconds: 25 });
    await vi.advanceTimersByTimeAsync(25_001);
    await (await g.acquire("b")).done(ok);
  });

  it("instances share one budget through Redis; a crashed one's slots expire", async () => {
    const redis = await withRedis();
    const make = () => gate({ maxConcurrent: 3, rpm: 0, queueMs: 200, shared: redisBudget(3, 0) });
    const gates = [make(), make(), make()];
    const results = await Promise.allSettled(gates.flatMap((g, i) => [g.acquire(`a${i}`), g.acquire(`b${i}`), g.acquire(`c${i}`)]));
    const slots = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    expect(slots).toHaveLength(3);
    await Promise.all(slots.map((s) => s.done(ok)));
    expect(redis.data.get("twt:v1:{ai}:leases").v.size).toBe(0);
  });

  it("shares requests per minute and a provider's 429 through Redis", async () => {
    await withRedis();
    const make = () => gate({ maxConcurrent: 50, rpm: 6, queueMs: 200, shared: redisBudget(50, 6) });
    const [a, b] = [make(), make()];
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).acquire(`u${i}`)));
    const slots = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    expect(slots).toHaveLength(6);
    await slots[0].done({ kind: "limited", retryAfterMs: 90_000 });
    const c = make();
    await expect(c.acquire("new")).rejects.toMatchObject({ reason: "capacity" });
    expect(c.sharedFullUntil - Date.now()).toBeGreaterThan(80_000);
  });

  it("keeps its own limits when Redis is down", async () => {
    await withRedis({ mode: "error" });
    const g = gate({ rpm: 3, shared: redisBudget(4, 3) });
    const r = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => g.acquire(`u${i}`)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(3);
  });

  it("one heavy licence leaves a quarter of the minute to the others, and goes on when its share is back", async () => {
    vi.useFakeTimers();
    const g = gate({ rpm: 40, maxConcurrent: 50, queueMs: 10_000 });
    for (let i = 0; i < 30; i++) {
      await (await g.acquire("heavy")).done(ok);
      await vi.advanceTimersByTimeAsync(100);
    }
    await expect(g.acquire("heavy")).rejects.toMatchObject({ reason: "share", retryAfterSeconds: 57 });
    for (let i = 0; i < 10; i++) await (await g.acquire(`light${i}`)).done(ok);
    await expect(g.acquire("one too many")).rejects.toMatchObject({ reason: "capacity" });
    await vi.advanceTimersByTimeAsync(48_500);
    const resumed = g.acquire("heavy"); // waits in the queue; nobody else is there to wake it
    await vi.advanceTimersByTimeAsync(9_600);
    await (await resumed).done(ok);
  });

  it("a queued licence waiting for its share does not hold up the others", async () => {
    vi.useFakeTimers();
    const g = gate({ rpm: 8, maxConcurrent: 50, queueMs: 10_000 });
    for (let i = 0; i < 6; i++) await (await g.acquire("heavy")).done(ok);
    await vi.advanceTimersByTimeAsync(52_000);
    let heavy = false;
    const waiting = g.acquire("heavy").then((s) => ((heavy = true), s.done(ok)));
    await (await g.acquire("light")).done(ok);
    expect(heavy).toBe(false);
    await vi.advanceTimersByTimeAsync(8_100);
    await waiting;
  });

  it("the reserve holds across instances through Redis, and no limit means no reserve", async () => {
    await withRedis();
    const make = () => gate({ maxConcurrent: 50, rpm: 8, queueMs: 200, shared: redisBudget(50, 8) });
    for (let i = 0; i < 6; i++) await (await make().acquire("heavy")).done(ok);
    const g = make();
    const heavy = g.acquire("heavy").catch((e) => e);
    await (await g.acquire("light")).done(ok);
    expect(await heavy).toMatchObject({ reason: "share" });
    const free = gate({ maxConcurrent: 50, shared: redisBudget(50, 0) });
    for (let i = 0; i < 20; i++) await (await free.acquire("heavy")).done(ok);
  });

  it("reads the provider's health from errors", () => {
    expect(outcomeOf(new AiCallError("", "http", 429, "7"))).toEqual({ kind: "limited", retryAfterMs: 7_000 });
    expect(outcomeOf(new AiCallError("", "http", 503))).toEqual({ kind: "fail" });
    expect(outcomeOf(new AiCallError("", "network"))).toEqual({ kind: "fail" });
    expect(outcomeOf(new AiCallError("", "http", 401))).toEqual({ kind: "neutral" });
    expect(outcomeOf(new AiCallError("", "refusal"))).toEqual({ kind: "ok" });
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfterMs("Thu, 01 Jan 2026 00:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfterMs("0")).toBe(1_000);
    expect(parseRetryAfterMs("soon")).toBeUndefined();
  });
});

describe("licenses", () => {
  // Any AI key will do: device ids are signed with a key derived from it.
  beforeEach(() => vi.stubEnv("NVIDIA_API_KEY", "nvapi-test"));

  async function withLemon(opts) {
    const ls = await using(fakeLemonSqueezy({ latencyMs: 20, ...opts }));
    vi.stubEnv("LEMONSQUEEZY_API_BASE", ls.url);
    return ls;
  }

  it("identical checks share one call, then the cache answers", async () => {
    const ls = await withLemon();
    const all = await Promise.all(Array.from({ length: 50 }, () => validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip")));
    expect(all.every((l) => l.valid)).toBe(true);
    await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    expect(ls.stats.total).toBe(1);
  });

  it("remembers a refusal briefly, so a renewed key works soon", async () => {
    const ls = await withLemon();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    expect((await validateLicenseCached("NOPE-0000-0000-0000", "i", "ip")).valid).toBe(false);
    await validateLicenseCached("NOPE-0000-0000-0000", "i", "ip");
    expect(ls.stats.total).toBe(1);
    clock.mockReturnValue(now + 31_000);
    await validateLicenseCached("NOPE-0000-0000-0000", "i", "ip");
    expect(ls.stats.total).toBe(2);
  });

  it("a paying user survives a LemonSqueezy outage; an unknown key does not get in", async () => {
    const ls = await withLemon();
    await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    ls.state.mode = "down";
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 5 * 3_600_000);
    expect((await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip")).valid).toBe(true);
    expect((await validateLicense("LOAD-0000-0000-0000-1", "i", "ip")).valid).toBe(true);
    await expect(validateLicenseCached("LOAD-0000-0000-0000-2", "i", "ip")).rejects.toBeInstanceOf(LicenseServerError);
    clock.mockReturnValue(now + 7 * 3_600_000);
    await expect(validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip")).rejects.toBeInstanceOf(LicenseServerError);
  });

  it("an outage never turns into a refusal, however often a paying user asks", async () => {
    const ls = await withLemon({ latencyMs: 0 });
    const { instanceId } = await activateLicense("LOAD-0000-0000-0000-1", "pc", "ip");
    ls.state.mode = "down";
    const start = Date.now() + 3 * 3_600_000;
    const clock = vi.spyOn(Date, "now");
    for (let i = 0; i < 60; i++) {
      clock.mockReturnValue(start + i * 1_000);
      expect((await validateLicenseCached("LOAD-0000-0000-0000-1", instanceId, "ip")).valid).toBe(true);
    }
    expect(ls.stats.total).toBeLessThan(15); // the breaker spares LemonSqueezy
  });

  it("a stale entry answers at once and is refreshed behind the response", async () => {
    const ls = await withLemon();
    await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
    await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    await sleep(100);
    expect(ls.stats.total).toBe(2);
    await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    expect(ls.stats.total).toBe(2);
  });

  it("instances share valid results through Redis, without personal data", async () => {
    const redis = await withRedis();
    const ls = await withLemon();
    const own = await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    expect(own.customerEmail).toBe("person@example.test");
    newInstance();
    expect((await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip")).valid).toBe(true);
    expect(ls.stats.total).toBe(1);
    const stored = JSON.stringify([...redis.data].map(([k, e]) => [k, e.v instanceof Map ? [...e.v] : e.v]));
    expect(stored).not.toMatch(/LOAD-1|person@|Test Person/);
  });

  it("stops a brute force from one network but not a known-good key there", async () => {
    const ls = await withLemon({ rpm: 0 });
    vi.stubEnv("LEMONSQUEEZY_MAX_RPM", "0");
    await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    for (let i = 0; i < 30; i++) await validateLicense(`BAD-0000-0000-0000-${i}`, "", "ip");
    // Five a minute remain for the innocent on this network.
    for (let i = 0; i < 4; i++) await validateLicense(`BAD-0000-0000-0000-more${i}`, "", "ip");
    expect((await validateLicense("LOAD-0000-0000-0000-3", "", "ip")).valid).toBe(true);
    await expect(validateLicense("BAD-0000-0000-0000-x", "", "ip")).rejects.toBeInstanceOf(LicenseThrottledError);
    await expect(validateLicenseCached("BAD-0000-0000-0000-y", "", "ip")).rejects.toBeInstanceOf(LicenseThrottledError);
    await expect(activateLicense("BAD-0000-0000-0000-z", "pc", "ip")).rejects.toBeInstanceOf(LicenseThrottledError);
    expect(ls.stats.total).toBe(36);
    expect((await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip")).valid).toBe(true);
    expect((await validateLicense("LOAD-0000-0000-0000-2", "", "other-ip")).valid).toBe(true);
  });

  it("throttles the endpoints per network and keeps under LemonSqueezy's own limit", async () => {
    const ls = await withLemon();
    const mine = await activateLicense("LOAD-0000-0000-0000-settings", "pc", "home");
    newInstance();
    for (let i = 0; i < 60; i++) await throttleLicenseEndpoint("ip");
    await expect(throttleLicenseEndpoint("ip")).rejects.toBeInstanceOf(LicenseThrottledError);
    await throttleLicenseEndpoint("ip2");
    const r = await Promise.allSettled(Array.from({ length: 200 }, (_, i) => validateLicenseCached(`LOAD-0000-0000-0000-${i}`, "i", `ip${i}`)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(11); // unknown keys get 20% of 55
    expect((await validateLicense("LOAD-0000-0000-0000-settings", mine.instanceId, "ip")).valid).toBe(true); // the rest is not theirs
    expect(ls.stats.limited).toBe(0);
    expect(r.at(-1).reason.retryAfterSeconds).toBeGreaterThan(50);
  });

  it("refuses every license when no store is set, without asking anybody", async () => {
    const ls = await withLemon();
    await validateLicenseCached("LOAD-0000-0000-0000-1", "i", "ip");
    vi.stubEnv("LEMONSQUEEZY_STORE_ID", "");
    for (const p of [validateLicenseCached, validateLicense, activateLicense]) await expect(p("LOAD-0000-0000-0000-1", "i", "ip")).rejects.toBeInstanceOf(LicenseNotConfiguredError);
    vi.stubEnv("TWTDASH_DEV_LICENSE", "dev-key"); // a dev license opens the door for itself only
    expect((await validateLicense("dev-key", "", "ip")).valid).toBe(true);
    await expect(validateLicense("LOAD-0000-0000-0000-1", "", "ip")).rejects.toBeInstanceOf(LicenseNotConfiguredError);
    expect(ls.stats.total).toBe(1);
  });

  it("another store's or product's key, an expired one, and something that is no key", async () => {
    const ls = await withLemon();
    expect(await validateLicense("LOAD-0000-0000-0000-foreign", "", "ip")).toMatchObject({ valid: false, status: "invalid" });
    expect(await activateLicense("LOAD-0000-0000-0000-foreign", "pc", "ip")).toMatchObject({ valid: false });
    expect(ls.stats.activate).toBe(0);
    vi.stubEnv("LEMONSQUEEZY_PRODUCT_IDS", "2,3");
    expect(await validateLicense("LOAD-0000-0000-0000-1", "", "ip")).toMatchObject({ valid: false, error: "This license key is not for twtdash Pro." });
    vi.stubEnv("LEMONSQUEEZY_PRODUCT_IDS", "");
    expect(await validateLicense("LOAD-0000-0000-0000-expired", "", "ip")).toMatchObject({ valid: false, status: "expired" });
    const asked = ls.stats.total;
    for (const junk of ["x", "a b c d e f g h i j k l", "'; drop table licenses; --"]) expect((await validateLicense(junk, "", "ip")).valid).toBe(false);
    expect(ls.stats.total).toBe(asked);
  });

  /** A paid customer whose license this server instance has never seen. */
  async function coldCustomer(key = "LOAD-0000-0000-0000-paid") {
    const { instanceId } = await activateLicense(key, "pc", "home");
    newInstance();
    return (client = "home") => validateLicenseCached(key, instanceId, client);
  }

  it.each([
    ["one expired key again and again", 40, () => ["LOAD-0000-0000-0000-expired", "ip"]],
    ["made-up keys from two networks", 60, (i) => [`BAD-0000-0000-0000-${i}`, `ip${i % 2}`]],
  ])("activating %s leaves room for buyers and customers", async (_, n, args) => {
    const ls = await withLemon();
    const customer = await coldCustomer();
    const before = ls.stats.total;
    await Promise.allSettled(Array.from({ length: n }, (_, i) => activateLicense(args(i)[0], "pc", args(i)[1])));
    expect(ls.stats.total - before).toBeLessThanOrEqual(20);
    expect((await activateLicense("LOAD-0000-0000-0000-7", "pc", "buyer")).valid).toBe(true);
    expect((await customer()).valid).toBe(true);
  });

  it("made-up keys from everywhere, on every route, cannot spend what is kept for customers", async () => {
    await withLemon();
    const customer = await coldCustomer();
    await Promise.allSettled(Array.from({ length: 300 }, (_, i) => [activateLicense, validateLicense, validateLicenseCached][i % 3](`BAD-0000-0000-0000-${i}`, "x~aaaaaaaaaaaaaaaaaaaaaa", `ip${i}`)));
    await expect(validateLicense("BAD-0000-0000-0000-x", "", "new")).rejects.toBeInstanceOf(LicenseServerError);
    expect((await customer()).valid).toBe(true);
  });

  it("one key gets five calls a minute, whatever the device id or the case", async () => {
    const ls = await withLemon();
    const r = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => validateLicense(i % 2 ? "LOAD-0000-0000-0000-abcd" : "LOAD-0000-0000-0000-ABCD", `made-up-${i}`, "ip")));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(5);
    expect(ls.stats.total).toBe(5);
    expect((await validateLicense("LOAD-0000-0000-0000-other", "", "ip")).valid).toBe(true);
  });

  it("parallel guesses cannot slip past the strikes; valid keys cost none", async () => {
    const ls = await withLemon({ rpm: 0 });
    vi.stubEnv("LEMONSQUEEZY_MAX_RPM", "0");
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    for (let i = 0; i < 40; i++) expect((await validateLicense(`LOAD-0000-0000-0000-${i}`, "", "ip")).valid).toBe(true);
    for (let i = 0; i < 10; i++) {
      clock.mockReturnValue(now + i * 31_000);
      expect((await validateLicense("LOAD-0000-0000-0000-expired", "", "ip")).status).toBe("expired");
    }
    const before = ls.stats.total;
    await Promise.allSettled(Array.from({ length: 60 }, (_, i) => validateLicense(`BAD-0000-0000-0000-${i}`, "", "ip")));
    expect(ls.stats.total - before).toBe(20 + 5); // ten strikes were the expired key's
  });

  it("one network repeating the same few made-up keys cannot keep the unknown-key budget full", async () => {
    const ls = await withLemon();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now");
    for (let min = 0; min < 9; min++) {
      clock.mockReturnValue(now + min * 60_000);
      await Promise.allSettled(Array.from({ length: 60 }, (_, i) => validateLicense(`BAD-0000-0000-0000-${i % 6}`, `made-up-${min}-${i}`, "ip")));
    }
    const before = ls.stats.total;
    expect((await validateLicense("LOAD-0000-0000-0000-1", "older-install", "home")).valid).toBe(true);
    expect(ls.stats.total).toBe(before + 1);
  });

  it("a paying user is served for six hours when other customers fill the budget", async () => {
    const ls = await withLemon({ rpm: 0, latencyMs: 0 });
    vi.stubEnv("LEMONSQUEEZY_MAX_RPM", "0");
    const customers = await Promise.all(Array.from({ length: 60 }, async (_, i) => [`LOAD-0000-0000-0000-${i}`, (await activateLicense(`LOAD-0000-0000-0000-${i}`, "pc", `ip${i}`)).instanceId]));
    vi.stubEnv("LEMONSQUEEZY_MAX_RPM", "55");
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 3 * 3_600_000);
    const asked = ls.stats.total;
    for (const check of [validateLicenseCached, validateLicense]) {
      const r = await Promise.allSettled(customers.map(([key, id], i) => check(key, id, `ip${i}`)));
      expect(r.filter((x) => x.value?.valid)).toHaveLength(60);
    }
    expect(ls.stats.total - asked).toBe(22);
    clock.mockReturnValue(now + 7 * 3_600_000);
    const late = await Promise.allSettled(customers.map(([key, id], i) => validateLicenseCached(key, id, `ip${i}`)));
    expect(late.some((x) => x.status === "rejected")).toBe(true);
  });

  it("LemonSqueezy failing costs nobody a strike", async () => {
    const ls = await withLemon({ mode: "down" });
    vi.stubEnv("LEMONSQUEEZY_MAX_RPM", "0");
    await Promise.allSettled(Array.from({ length: 30 }, (_, i) => validateLicense(`LOAD-0000-0000-0000-${i}`, "", "ip")));
    expect(globalThis.__twtdash.get("windows").get("bad:ip")).toEqual([]);
    expect(ls.stats.total).toBe(30);
  });

  it("strikes by a neighbour on the same address do not stop a customer, even on a new server instance", async () => {
    await withLemon({ rpm: 0 });
    vi.stubEnv("LEMONSQUEEZY_MAX_RPM", "0");
    const customer = await coldCustomer();
    await Promise.allSettled(Array.from({ length: 60 }, (_, i) => validateLicense(`BAD-0000-0000-0000-${i}`, "", "ip")));
    expect((await customer("ip")).valid).toBe(true);
  });

  it("a revoked key gets one more request, whatever its owner does to prevent the check", async () => {
    const ls = await withLemon({ rpm: 0 });
    const key = "LOAD-0000-0000-0000-refund";
    const { instanceId } = await activateLicense(key, "pc", "ip");
    ls.state.revoked = key;
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const served = [];
    for (let min = 11; min < 180; min += 9) {
      clock.mockReturnValue(start + min * 60_000);
      await Promise.allSettled(Array.from({ length: 40 }, (_, i) => validateLicense(`BAD-0000-0000-${min}-${i}`, "", "ip")));
      const asked = ls.stats.total;
      if (!(await validateLicenseCached(key, instanceId, "ip").catch(() => ({}))).valid) continue;
      served.push(min);
      // The check behind that answer has to happen, and gets the time to be read on a busy computer.
      await vi.waitFor(() => expect(ls.stats.total).toBeGreaterThan(asked), { timeout: 3_000, interval: 5 });
      await sleep(300);
    }
    expect(served).toEqual([11]);
  });

  it("an old answer stands in for an hour when its owner asks too often, for six in an outage", async () => {
    const ls = await withLemon();
    const key = "LOAD-0000-0000-0000-1";
    const { instanceId } = await activateLicense(key, "pc", "ip");
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 50 * 60_000);
    const useUp = () => Promise.allSettled(Array.from({ length: 5 }, (_, i) => validateLicense(key, `junk${i}`, "ip")));
    await useUp();
    expect((await validateLicense(key, instanceId, "ip")).valid).toBe(true);
    clock.mockReturnValue(now + 70 * 60_000);
    await useUp();
    await expect(validateLicenseCached(key, instanceId, "ip")).rejects.toBeInstanceOf(LicenseThrottledError);
    clock.mockReturnValue(now + 80 * 60_000);
    ls.state.mode = "down";
    expect((await validateLicenseCached(key, instanceId, "ip")).valid).toBe(true);
  });

  it("device ids: signed, sent to LemonSqueezy as its own, and unsigned ones of older installs still work", async () => {
    await withLemon();
    const key = "LOAD-0000-0000-0000-1";
    const { instanceId } = await activateLicense(key, "pc", "ip");
    expect(instanceId).toMatch(/^inst-1~[\w-]{22}$/);
    expect((await validateLicense(key, "inst-1", "ip")).instanceId).toBe(instanceId); // same device, now signed
    newInstance();
    const sent = vi.spyOn(globalThis, "fetch");
    expect((await validateLicense(key, instanceId, "ip")).instanceId).toBe(instanceId);
    expect(new URLSearchParams(sent.mock.calls[0][1].body).get("instance_id")).toBe("inst-1");
    vi.stubEnv("NVIDIA_API_KEY", "nvapi-rotated");
    newInstance();
    expect((await validateLicense(key, instanceId, "ip")).valid).toBe(true);
  });

  it("keeps nobody's name or email, and drops old entries", async () => {
    await withLemon();
    const memory = () => JSON.stringify([...globalThis.__twtdash].map(([k, v]) => [k, v instanceof Map ? [...v] : v]));
    const a = await activateLicense("LOAD-0000-0000-0000-1", "pc", "ip");
    expect(a).toMatchObject({ customerName: "Test Person", customerEmail: "person@example.test" });
    await validateLicense("LOAD-0000-0000-0000-expired", "", "ip");
    expect(memory()).not.toMatch(/person@|Test Person|LOAD-/);
    const again = await validateLicenseCached("LOAD-0000-0000-0000-1", a.instanceId, "ip");
    expect(again.valid).toBe(true);
    expect(again).not.toHaveProperty("customerEmail");
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 7 * 3_600_000);
    await validateLicense("LOAD-0000-0000-0000-2", "", "ip");
    expect(globalThis.__twtdash.get("license.known").size).toBe(1);
    expect(globalThis.__twtdash.get("license.refused").size).toBe(0);
  });

  it("a flood of made-up keys from everywhere leaves room to activate", async () => {
    await withLemon({ rpm: 60 });
    await Promise.allSettled(Array.from({ length: 300 }, (_, i) => validateLicense(`BAD-0000-0000-0000-${i}`, "", `ip${i}`)));
    expect((await activateLicense("LOAD-0000-0000-0000-7", "pc", "buyer")).valid).toBe(true);
  });

  it("activation saves the next check, and the test override is ignored on Vercel and for remote hosts", async () => {
    const ls = await withLemon();
    const a = await activateLicense("LOAD-0000-0000-0000-9", "pc", "ip");
    expect((await validateLicenseCached("LOAD-0000-0000-0000-9", a.instanceId, "ip")).valid).toBe(true);
    expect(ls.stats).toMatchObject({ validate: 1, activate: 1 });
    const urls = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u) => (urls.push(String(u)), Response.json({ license_key: null })));
    vi.stubEnv("VERCEL", "1");
    await validateLicense("A".repeat(36), "", "ip");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("LEMONSQUEEZY_API_BASE", "https://evil.example.test");
    await validateLicense("B".repeat(36), "", "ip");
    expect(urls).toEqual(Array(2).fill("https://api.lemonsqueezy.com/v1/licenses/validate"));
  });
});

describe("categorize body", () => {
  const tweet = { id: "1", author: "a", text: "t" };
  const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `C${i}`, description: "" }));

  it("cuts what older extensions send too long, instead of refusing the batch", () => {
    const r = validateCategorizeRequest({
      categories: [...many(44), { id: "other", name: "O".repeat(200), description: "k, ".repeat(400) }],
      tweets: [{ ...tweet, author: "a".repeat(500), text: `${"t".repeat(29_999)}😀`, links: Array(30).fill("l".repeat(3_000)), quoted: "q".repeat(20_000), cardTitle: "c".repeat(900) }],
    });
    expect(r.ok).toBe(true);
    const { categories, tweets } = r.value;
    expect(categories).toHaveLength(CATEGORIZE_LIMITS.categories);
    expect(categories.at(-1)).toMatchObject({ id: "other" });
    expect(categories.at(-1).description).toHaveLength(500);
    expect(tweets[0].text).toHaveLength(29_999); // never half an emoji
    expect(tweets[0].links).toHaveLength(20);
    expect(tweets[0].quoted).toHaveLength(10_000);
  });

  it.each([
    [{ categories: [], tweets: [tweet] }],
    [{ categories: many(1), tweets: [] }],
    [{ categories: many(1), tweets: Array.from({ length: 51 }, (_, i) => ({ ...tweet, id: String(i) })) }],
    [{ categories: many(501), tweets: [tweet] }],
    [{ categories: [{ id: "a", name: 5 }], tweets: [tweet] }],
    [{ categories: many(1), tweets: [{ ...tweet, links: [1] }] }],
    [{ categories: many(1), tweets: [tweet, tweet] }],
  ])("still refuses what is wrong rather than long", (body) => expect(validateCategorizeRequest(body).ok).toBe(false));
});

describe("fairTimeout", () => {
  it("does not blame the other side for time this process was blocked", async () => {
    const t = fairTimeout(300, 5_000);
    const until = Date.now() + 700;
    while (Date.now() < until); // a burst of work
    await new Promise((r) => setTimeout(r, 20));
    expect(t.signal.aborted).toBe(false);
    await vi.waitFor(() => expect(t.signal.aborted).toBe(true), 3_000);
    expect(t.signal.reason.name).toBe("TimeoutError");
  });

  it("gives up at the hard limit, and never after end()", async () => {
    const hard = fairTimeout(60_000, 100);
    const ended = fairTimeout(60, 100);
    ended.end();
    await vi.waitFor(() => expect(hard.signal.aborted).toBe(true), 3_000);
    expect(ended.signal.aborted).toBe(false);
  });
});

describe("small parts", () => {
  it("breaker lets a single probe through", () => {
    const b = new Breaker(2, 1_000);
    b.failure(0);
    b.failure(1); // the same incident
    expect(b.blockedFor(2)).toBe(0);
    b.failure(300);
    expect(b.blockedFor(301)).toBe(999);
    expect(b.blockedFor(1_301)).toBe(0);
    expect(b.blockedFor(1_302)).toBeGreaterThan(0);
    b.success();
    expect(b.blockedFor(1_303)).toBe(0);
  });

  it("bounded map drops the least recently written", () => {
    const m = new BoundedMap(2);
    m.set("a", 1).set("b", 1).set("a", 2).set("c", 1);
    expect([...m.keys()]).toEqual(["a", "c"]);
  });

  it("groups addresses by network and never exposes them", () => {
    expect(networkOf("::ffff:10.0.0.1")).toBe("10.0.0.1");
    expect(networkOf("2401:4900:1c2a:0005:a:b:c:d")).toBe("2401:4900:1c2a:5");
    expect(networkOf("2401:4900::1")).toBe("2401:4900:0:0");
    const req = (h) => new Request("http://x", { headers: h });
    expect(clientToken(req({ "x-forwarded-for": "1.2.3.4, 9.9.9.9" }))).toBe(clientToken(req({ "x-vercel-forwarded-for": "1.2.3.4", "x-forwarded-for": "6.6.6.6" })));
    const token = clientToken(req({ "x-forwarded-for": "1.2.3.4" }));
    expect(token).not.toContain("1.2.3");
    // A plain hash could be undone by trying every address.
    expect(token).not.toBe(createHash("sha256").update("ip:1.2.3.4").digest("hex").slice(0, 24));
    vi.stubEnv("NVIDIA_API_KEY", "nvapi-a");
    const keyed = clientToken(req({ "x-forwarded-for": "1.2.3.4" }));
    newInstance();
    expect(clientToken(req({ "x-forwarded-for": "1.2.3.4" }))).toBe(keyed); // instances agree
    vi.stubEnv("NVIDIA_API_KEY", "nvapi-b");
    expect(clientToken(req({ "x-forwarded-for": "1.2.3.4" }))).not.toBe(keyed);
  });

  it("peakPerMinute", () => expect(peakPerMinute([0, 1, 2, 60_001, 60_002])).toBe(3));
});

describe("routes", () => {
  const post = (body, { key = "LOAD-0000-0000-0000-1", signal } = {}) =>
    new Request("http://localhost/api", {
      method: "POST",
      signal,
      headers: { authorization: `Bearer ${key}`, "x-twtdash-instance": "i", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const ask = { question: "SECRET-QUESTION?", posts: [{ id: "1", author: "a", text: "SECRET-POST" }] };
  let nvidia;
  beforeEach(async () => {
    nvidia = await using(fakeNvidia({ latencyMs: 200, rpm: 0 }));
    const ls = await using(fakeLemonSqueezy({ latencyMs: 1 }));
    vi.stubEnv("AI_BASE_URL", nvidia.url);
    vi.stubEnv("NVIDIA_API_KEY", "nvapi-SECRET");
    vi.stubEnv("LEMONSQUEEZY_API_BASE", ls.url);
  });

  it("ask streams, and pressing stop frees the slot and the provider", async () => {
    const { POST } = await import("@/app/api/ask/route");
    const { aiGate } = await import("@/lib/server/ai-gate");
    const full = await POST(post({ ...ask, stream: true }));
    expect(await full.text()).toMatch(/\[DONE\]/);
    expect(aiGate().stats.running).toBe(0);
    nvidia.state.latencyMs = 2_000;
    const res = await POST(post({ ...ask, stream: true }));
    const reader = res.body.getReader();
    await reader.read();
    expect(aiGate().stats.running).toBe(1);
    await reader.cancel();
    await sleep(50);
    expect(aiGate().stats.running).toBe(0);
    expect(nvidia.stats.active).toBe(0);
  });

  it("a question and a translation are answered while two batches are being sorted", async () => {
    const categorize = (await import("@/app/api/categorize/route")).POST;
    const { POST } = await import("@/app/api/ask/route");
    const { aiGate } = await import("@/lib/server/ai-gate");
    nvidia.state.latencyMs = 3_000;
    const sorting = ["1", "2"].map((id) => categorize(post({ categories: [{ id: "other", name: "Other" }], tweets: [{ id, author: "a", text: "x" }] })));
    while (nvidia.stats.active < 2) await sleep(10);
    nvidia.state.latencyMs = 20;
    const t = Date.now();
    expect((await POST(post(ask))).status).toBe(200);
    expect((await POST(post({ mode: "translate", text: "hello", target: "hi" }))).status).toBe(200);
    expect(Date.now() - t).toBeLessThan(1_500);
    expect(aiGate().stats.running).toBe(2);
    await Promise.all(sorting);
  });

  it("a client that disconnects frees the slot (categorize)", async () => {
    const { POST } = await import("@/app/api/categorize/route");
    const { aiGate } = await import("@/lib/server/ai-gate");
    nvidia.state.latencyMs = 5_000;
    const c = new AbortController();
    const body = { categories: [{ id: "other", name: "Other" }], tweets: [{ id: "1", author: "a", text: "SECRET-POST" }] };
    const res = POST(post(body, { signal: c.signal }));
    await sleep(100);
    expect(aiGate().stats.running).toBe(1);
    c.abort();
    expect((await res).status).toBe(499);
    await sleep(50);
    expect(aiGate().stats.running).toBe(0);
    expect(nvidia.stats.active).toBe(0);
  });

  describe.each(["memory", "redis"])("requestId (%s)", (mode) => {
    let POST;
    let batch;
    const spent = () => [...globalThis.__twtdash.get("quota").values()].map((u) => [...u.posts.values()].reduce((a, b) => a + b, 0));
    beforeEach(async () => {
      if (mode === "redis") await withRedis();
      ({ POST } = await import("@/app/api/categorize/route"));
      batch = { requestId: "abcdef0123456789", categories: [{ id: "other", name: "Other" }], tweets: [{ id: "1", author: "a", text: "SECRET-POST" }] };
    });

    it("a repeat gets the same answer without a second call or charge", async () => {
      const a = await (await POST(post(batch))).json();
      const b = await POST(post(batch));
      expect(b.status).toBe(200);
      expect(await b.json()).toEqual(a);
      expect(a.results).toHaveLength(1);
      expect(nvidia.stats.total).toBe(1);
      expect(spent()).toEqual([1]);
    });

    it("concurrent repeats share one run", async () => {
      const all = await Promise.all(Array.from({ length: 10 }, () => POST(post(batch)).then((r) => r.json())));
      expect(new Set(all.map((x) => JSON.stringify(x))).size).toBe(1);
      expect(nvidia.stats.total).toBe(1);
      expect(spent()).toEqual([1]);
    });

    it("the first caller leaving does not stop the others; everyone leaving stops the run", async () => {
      const c = new AbortController();
      const first = POST(post(batch, { signal: c.signal }));
      await sleep(80);
      const second = POST(post(batch));
      await sleep(20);
      c.abort();
      expect((await first).status).toBe(499);
      expect((await second).status).toBe(200);
      expect(nvidia.stats.total).toBe(1);
      nvidia.state.latencyMs = 5_000;
      const d = new AbortController();
      const alone = POST(post({ ...batch, requestId: "another-one" }, { signal: d.signal }));
      await vi.waitFor(() => expect(nvidia.stats.active).toBe(1), { timeout: 3_000, interval: 5 }); // the AI is at work
      d.abort();
      await alone;
      await sleep(50);
      expect(nvidia.stats.active).toBe(0);
      expect(spent()).toEqual([2]); // the AI had started: leaving is not free
    });

    it("after a failure the repeat runs again, charged once", async () => {
      nvidia.state.mode = "error";
      expect((await POST(post(batch))).status).toBe(502);
      nvidia.state.mode = "ok";
      expect((await POST(post(batch))).status).toBe(200);
      expect(nvidia.stats.total).toBe(2);
      expect(spent()).toEqual([1]);
    });

    it("another license, or other contents under the same id, runs on its own", async () => {
      await POST(post(batch));
      await POST(post(batch, { key: "LOAD-0000-0000-0000-2" }));
      await POST(post({ ...batch, summaries: true }));
      expect(nvidia.stats.total).toBe(3);
      expect(spent()).toEqual([1, 2]);
    });

    it("forgets after ten minutes", async () => {
      await POST(post(batch));
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000 + 1);
      await POST(post(batch));
      expect(nvidia.stats.total).toBe(2);
    });

    it.each([["short"], ["has spaces in it"], ["x".repeat(129)], [12345678], ["../../etc/passwd"]])("rejects requestId %j", async (requestId) => {
      expect((await POST(post({ ...batch, requestId }))).status).toBe(400);
    });
  });

  it("leaving gives the quota back only when the AI was never asked", async () => {
    const categorize = (await import("@/app/api/categorize/route")).POST;
    const ask_ = (await import("@/app/api/ask/route")).POST;
    const { aiGate } = await import("@/lib/server/ai-gate");
    const spent = () => [...(globalThis.__twtdash?.get("quota")?.values() ?? [])].reduce((sum, u) => sum + [...u.posts.values()].reduce((a, b) => a + b, 0), 0);
    const batch = { categories: [{ id: "other", name: "Other" }], tweets: [{ id: "1", author: "a", text: "x" }] };
    const requests = [(signal) => categorize(post(batch, { signal })), (signal) => ask_(post(ask, { signal })), (signal) => ask_(post({ ...ask, stream: true }, { signal }))];
    const leave = async (send) => {
      const c = new AbortController();
      const res = send(c.signal);
      await sleep(80);
      c.abort();
      expect((await res).status).toBe(499);
    };
    nvidia.state.latencyMs = 5_000;
    for (const send of requests) {
      const before = spent();
      await leave(send);
      expect(spent()).toBeGreaterThan(before);
    }
    const before = spent();
    const asked = nvidia.stats.total;
    aiGate().closedUntil = Date.now() + 1_500; // short enough to queue for
    for (const send of requests) await leave(send);
    expect(nvidia.stats.total).toBe(asked);
    expect(spent()).toBe(before);
  });

  it("one licence firing and leaving cannot use up the minute for the others", async () => {
    const categorize = (await import("@/app/api/categorize/route")).POST;
    const { POST } = await import("@/app/api/ask/route");
    const hello = { mode: "translate", text: "hello", target: "hi" };
    nvidia.state.latencyMs = 2_000;
    for (let i = 0; i < 30; i++) {
      await Promise.all(
        [0, 1].map(async (n) => {
          const c = new AbortController();
          const res = n ? POST(post(hello, { signal: c.signal })) : categorize(post({ categories: [{ id: "other", name: "Other" }], tweets: [{ id: "1", author: "a", text: "x" }] }, { signal: c.signal }));
          await sleep(15);
          c.abort();
          await res;
        }),
      );
    }
    nvidia.state.latencyMs = 5;
    const no = await POST(post(hello));
    expect(no.status).toBe(429);
    expect(Number(no.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await POST(post(hello, { key: "LOAD-0000-0000-0000-2" }))).status).toBe(200);
  });

  it("upper and lower case of one key share one allowance", async () => {
    const { POST } = await import("@/app/api/ask/route");
    vi.stubEnv("AI_MAX_RPM", "0");
    nvidia.state.latencyMs = 1;
    const say = (key) => POST(post({ mode: "translate", text: "hello", target: "hi" }, { key }));
    for (let i = 0; i < 30; i++) expect((await say("LOAD-0000-0000-0000-abcd")).status).toBe(200);
    expect((await say("LOAD-0000-0000-0000-ABCD")).status).toBe(429);
  });

  it("requestId works across instances through Redis, stored encrypted", async () => {
    const redis = await withRedis();
    const { POST } = await import("@/app/api/categorize/route");
    const batch = { requestId: "abcdef0123456789", categories: [{ id: "other", name: "Other" }], tweets: [{ id: "424242", author: "a", text: "x" }] };
    const a = await (await POST(post(batch))).json();
    const [, entry] = [...redis.data].find(([k]) => k.includes("replay:"));
    expect(Buffer.from(entry.v, "base64").toString("latin1")).not.toMatch(/424242|results|other/);
    expect(entry.exp - Date.now()).toBeLessThanOrEqual(600_000);
    newInstance();
    expect(await (await POST(post(batch))).json()).toEqual(a);
    expect(nvidia.stats.total).toBe(1);
  });

  it("a stranger is not looked up while the AI is full, a known user is", async () => {
    const { POST } = await import("@/app/api/ask/route");
    const { aiGate } = await import("@/lib/server/ai-gate");
    await POST(post(ask));
    aiGate().closedUntil = Date.now() + 60_000;
    const fetched = vi.spyOn(globalThis, "fetch");
    const res = await POST(post(ask, { key: "LOAD-0000-0000-0000-new" }));
    expect(res.status).toBe(503);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(59);
    expect(fetched).not.toHaveBeenCalled();
    expect(aiGate().turnedAway.size).toBe(0);
    expect((await POST(post(ask))).status).toBe(503);
    expect(aiGate().turnedAway.size).toBe(1);
  });

  it("says when the AI's answer to a batch was cut off or unreadable, so the extension can split it", async () => {
    const { POST } = await import("@/app/api/categorize/route");
    const batch = { categories: [{ id: "other", name: "Other" }], tweets: [{ id: "1", author: "a", text: "x" }] };
    for (const [mode, code] of [["truncated", "truncated"], ["garbled", "invalid_output"]]) {
      nvidia.state.mode = mode;
      const res = await POST(post(batch));
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({ error: { code } });
    }
  });

  it.each([400, 413, 422])("a request the provider turns down (%i) is not reported as an outage", async (status) => {
    const categorize = (await import("@/app/api/categorize/route")).POST;
    const { POST } = await import("@/app/api/ask/route");
    Object.assign(nvidia.state, { mode: "rejected", status });
    const batch = { categories: [{ id: "other", name: "Other" }], tweets: [{ id: "1", author: "a", text: "x" }] };
    for (const res of [await categorize(post(batch)), await POST(post(ask)), await POST(post({ ...ask, stream: true }))]) {
      expect(res.status).toBe(422);
      expect(res.headers.get("retry-after")).toBeNull();
      expect(await res.json()).toMatchObject({ error: { code: "bad_request" } });
    }
  });

  it("NVIDIA's 400 for a model that is down stays a temporary error", async () => {
    const categorize = (await import("@/app/api/categorize/route")).POST;
    const { POST } = await import("@/app/api/ask/route");
    Object.assign(nvidia.state, { mode: "rejected", status: 400, detail: "Function id 'x': DEGRADED function cannot be invoked" });
    const batch = { categories: [{ id: "other", name: "Other" }], tweets: [{ id: "1", author: "a", text: "x" }] };
    for (const res of [await categorize(post(batch)), await POST(post(ask))]) {
      expect(res.status).toBe(502);
      expect(res.headers.get("retry-after")).toBe("5");
      expect(await res.json()).toMatchObject({ error: { code: "upstream_error" } });
    }
  });

  it("an answer the provider stops sending half-way ends with an error, not as finished", async () => {
    const { POST } = await import("@/app/api/ask/route");
    const { aiGate } = await import("@/lib/server/ai-gate");
    nvidia.state.mode = "cut";
    const text = await (await POST(post({ ...ask, stream: true }))).text();
    expect(text).toContain("three posts");
    expect(text).toMatch(/event: error\ndata: .*"upstream_error"/);
    expect(text).not.toMatch(/\[DONE\]|"finish_reason":"/);
    expect(aiGate().stats.running).toBe(0);
  });

  it("answers 503 busy with Retry-After in header and body, refunds, and logs nothing private", async () => {
    const { POST } = await import("@/app/api/ask/route");
    const log = [console.error, vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    nvidia.state.mode = "limited";
    const res = await POST(post(ask));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("20");
    expect(await res.json()).toMatchObject({ error: { code: "busy", retryAfter: 20 } });
    const again = await POST(post(ask));
    expect(again.status).toBe(503);
    expect(nvidia.stats.total).toBe(1);
    const quota = globalThis.__twtdash.get("quota");
    expect([...quota.values()].map((u) => u.posts.size)).toEqual([0]);
    expect(JSON.stringify(log.flatMap((l) => l.mock.calls))).not.toMatch(/SECRET|LOAD-1/);
  });
});
