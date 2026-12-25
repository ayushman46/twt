import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { LicenseResponse, LicenseStatus } from "@twtdash/shared";
import { isRecord } from "./cors";
import { AiBusyError } from "./server/ai-gate";
import { inBackground } from "./server/background";
import { REDIS_PREFIX, isRedisConfigured, multi } from "./server/redis";
import { BoundedMap, Breaker, envInt, fairTimeout, isLoopbackUrl, singleton } from "./server/state";
import { peek, take } from "./server/window";

/**
 * twtdash Pro licensing via the LemonSqueezy License API.
 *
 * The License API is public (no LemonSqueezy API key needed); requests are
 * form-encoded and identified only by the license key itself. Docs:
 * https://docs.lemonsqueezy.com/api/license-api
 *
 * Never log license keys — use `licenseFingerprint()` when an identifier is
 * needed.
 */

const LEMONSQUEEZY_LICENSE_API = "https://api.lemonsqueezy.com/v1/licenses";
const LEMONSQUEEZY_TIMEOUT_MS = 8_000;
/** Activating makes two calls and the route may run for 30 s. */
const LEMONSQUEEZY_HARD_TIMEOUT_MS = 14_000;
const MINUTE_MS = 60_000;

/**
 * Tests point this at a mock on the same machine. Only loopback addresses are
 * accepted, and never on Vercel: whoever answers here decides who has Pro.
 */
function licenseApi(): string {
  const override = process.env.LEMONSQUEEZY_API_BASE?.trim().replace(/\/+$/, "");
  return override && !process.env.VERCEL && isLoopbackUrl(override) ? override : LEMONSQUEEZY_LICENSE_API;
}

/** The license server could not be reached or answered unexpectedly. */
export class LicenseServerError extends Error {
  constructor(
    message = "Could not reach the license server. Try again in a moment.",
    readonly retryAfterSeconds = 10,
  ) {
    super(message);
    this.name = "LicenseServerError";
  }
}

/** No store or product is set, so we could not tell our own licenses from anybody else's. */
export class LicenseNotConfiguredError extends Error {
  constructor() {
    super("twtdash Pro is not available on this server yet.");
    this.name = "LicenseNotConfiguredError";
  }
}

/** This network has tried too many keys. */
export class LicenseThrottledError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("Too many license checks from this network. Try again in a few minutes.");
    this.name = "LicenseThrottledError";
  }
}

const breaker = () => singleton("license.breaker", () => new Breaker(4, 10_000));

/**
 * LemonSqueezy documents 60 License API requests per minute. Staying just
 * below it ourselves beats being locked out for everybody. Shared between
 * instances when Redis is configured.
 *
 * AI requests may use 70% of it, checks of an existing license 85%, and only
 * activations all of it: neither a rush on the AI nor a flood of made-up keys
 * may push out someone who has just paid.
 */
type Purpose = "ai" | "check" | "activate";
const BUDGET_SHARE: Record<Purpose, number> = { ai: 0.7, check: 0.85, activate: 1 };

async function takeLemonSqueezyBudget(purpose: Purpose): Promise<void> {
  const limit = Math.ceil(envInt("LEMONSQUEEZY_MAX_RPM", 55) * BUDGET_SHARE[purpose]);
  const budget = limit > 0 ? await take("lemonsqueezy", limit, MINUTE_MS) : ({ ok: true } as const);
  if (budget.ok) return;
  const seconds = Math.ceil(budget.retryAfterMs / 1000);
  // To someone using the AI this is just "busy". Spread over a minute, so that not everybody is back at once.
  if (purpose === "ai") throw new AiBusyError(seconds + Math.floor(Math.random() * 60), "capacity");
  throw new LicenseServerError("The license server is busy. Try again in a minute.", seconds);
}

interface LemonSqueezyLicenseResponse {
  activated?: boolean;
  valid?: boolean;
  error?: string | null;
  license_key?: {
    status?: string;
    expires_at?: string | null;
  } | null;
  instance?: { id?: string } | null;
  meta?: {
    store_id?: number | string;
    product_id?: number | string;
    product_name?: string;
    variant_name?: string;
    customer_name?: string;
    customer_email?: string;
  } | null;
}

async function callLemonSqueezy(
  action: "activate" | "validate",
  params: Record<string, string>,
  purpose: Purpose,
): Promise<LemonSqueezyLicenseResponse> {
  // Budget first: the breaker's half-open probe must really reach the server.
  await takeLemonSqueezyBudget(purpose);
  const blockedMs = breaker().blockedFor();
  if (blockedMs > 0) throw new LicenseServerError(undefined, Math.ceil(blockedMs / 1000));

  const timeout = fairTimeout(LEMONSQUEEZY_TIMEOUT_MS, LEMONSQUEEZY_HARD_TIMEOUT_MS);
  try {
    return await request(action, params, timeout.signal);
  } finally {
    timeout.end();
  }
}

async function request(action: "activate" | "validate", params: Record<string, string>, signal: AbortSignal): Promise<LemonSqueezyLicenseResponse> {
  let res: Response;
  try {
    res = await fetch(`${licenseApi()}/${action}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(params).toString(),
      signal,
      cache: "no-store",
    });
  } catch {
    breaker().failure();
    throw new LicenseServerError();
  }

  // 4xx responses (unknown key, instance not found, activation limit reached…)
  // still carry a JSON body with `error`, so only 429/5xx (and a
  // firewall's 403) are treated as outages.
  if (res.status === 429 || res.status === 403 || res.status >= 500) {
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 429) breaker().trip(Math.min(60, Number(res.headers.get("retry-after")) || 20) * 1000);
    else breaker().failure();
    throw new LicenseServerError(
      res.status === 429
        ? "The license server is busy. Try again in a minute."
        : "The license server is unavailable. Try again in a moment.",
      res.status === 429 ? 60 : 10,
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    breaker().failure();
    throw new LicenseServerError("The license server returned an unexpected response.");
  }
  if (!isRecord(data)) {
    throw new LicenseServerError("The license server returned an unexpected response.");
  }
  breaker().success();
  return data as LemonSqueezyLicenseResponse;
}

function normalizeStatus(status: string | undefined): LicenseStatus {
  switch (status) {
    case "active":
    case "inactive":
    case "expired":
    case "disabled":
      return status;
    default:
      return "invalid";
  }
}

function parseIdList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function hasProductRestrictions(): boolean {
  return Boolean(process.env.LEMONSQUEEZY_STORE_ID?.trim()) || parseIdList(process.env.LEMONSQUEEZY_PRODUCT_IDS).length > 0;
}

/** Returns an error message when the key belongs to another store/product. */
function productMismatch(meta: LemonSqueezyLicenseResponse["meta"]): string | null {
  const storeId = process.env.LEMONSQUEEZY_STORE_ID?.trim();
  if (storeId && String(meta?.store_id ?? "") !== storeId) {
    return "This license key is not a twtdash license.";
  }
  const productIds = parseIdList(process.env.LEMONSQUEEZY_PRODUCT_IDS);
  if (productIds.length > 0 && !productIds.includes(String(meta?.product_id ?? ""))) {
    return "This license key is not for twtdash Pro.";
  }
  return null;
}

function planName(meta: LemonSqueezyLicenseResponse["meta"]): string {
  const variant = meta?.variant_name?.trim();
  if (variant && variant.toLowerCase() !== "default") return variant;
  return meta?.product_name?.trim() || "Pro";
}

function defaultError(status: LicenseStatus): string {
  switch (status) {
    case "expired":
      return "This license has expired.";
    case "disabled":
      return "This license has been disabled.";
    default:
      return "This license key is not valid.";
  }
}

function toLicenseResponse(ls: LemonSqueezyLicenseResponse, succeeded: boolean): LicenseResponse {
  if (!ls.license_key) {
    return { valid: false, status: "invalid", error: ls.error || "License key not found." };
  }
  const mismatch = productMismatch(ls.meta);
  if (mismatch) {
    return { valid: false, status: "invalid", error: mismatch };
  }

  const status = normalizeStatus(ls.license_key.status);
  const valid = succeeded && (status === "active" || status === "inactive");

  const response: LicenseResponse = {
    valid,
    status,
    plan: planName(ls.meta),
    expiresAt: ls.license_key.expires_at ?? null,
  };
  if (ls.instance?.id) response.instanceId = ls.instance.id;
  if (ls.meta?.customer_name) response.customerName = ls.meta.customer_name;
  if (ls.meta?.customer_email) response.customerEmail = ls.meta.customer_email;
  if (!valid) response.error = ls.error || defaultError(status);
  return response;
}

/* -------------------------------------------------------------------------- */
/* Dev escape hatch                                                           */
/* -------------------------------------------------------------------------- */

let warnedAboutDevLicense = false;

/** Constant-time comparison against `TWTDASH_DEV_LICENSE`. */
export function isDevLicense(licenseKey: string): boolean {
  const dev = process.env.TWTDASH_DEV_LICENSE;
  if (!dev) return false;
  if (!warnedAboutDevLicense && process.env.NODE_ENV === "production") {
    warnedAboutDevLicense = true;
    console.warn("[license] TWTDASH_DEV_LICENSE is set: anyone with that key gets Pro. Unset it for real deployments.");
  }
  const a = createHash("sha256").update(licenseKey).digest();
  const b = createHash("sha256").update(dev).digest();
  return timingSafeEqual(a, b);
}

function devLicense(instanceId?: string): LicenseResponse {
  return {
    valid: true,
    status: "active",
    plan: "Pro (dev)",
    instanceId: instanceId || `dev-${randomUUID()}`,
    expiresAt: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Brute-force protection                                                     */
/* -------------------------------------------------------------------------- */

const CHECKS_PER_MINUTE = 60;
const STRIKES = 30;
const STRIKE_WINDOW_MS = 10 * MINUTE_MS;

/**
 * Per network: 60 license-endpoint calls a minute, and 30 *failed* keys in ten
 * minutes. Failures are what a brute force looks like; the total is generous
 * because thousands of mobile users can share one address. Known-good keys are
 * answered from cache before either limit is looked at on the AI routes.
 */
export async function throttleLicenseEndpoint(client: string): Promise<void> {
  const r = await take(`lic:${client}`, CHECKS_PER_MINUTE, MINUTE_MS);
  if (!r.ok) throw new LicenseThrottledError(Math.ceil(r.retryAfterMs / 1000));
}

async function assertFewStrikes(client: string): Promise<void> {
  const r = await peek(`bad:${client}`, STRIKES, STRIKE_WINDOW_MS);
  if (!r.ok) throw new LicenseThrottledError(Math.ceil(r.retryAfterMs / 1000));
}

async function strike(client: string): Promise<void> {
  await take(`bad:${client}`, STRIKES, STRIKE_WINDOW_MS);
}

/* -------------------------------------------------------------------------- */
/* Cache                                                                      */
/* -------------------------------------------------------------------------- */

/** Stable, non-reversible identifier for a license key (for caches, rate limits, logs). */
export function licenseFingerprint(licenseKey: string, instanceId = ""): string {
  return createHash("sha256").update(`${licenseKey}\u0000${instanceId}`).digest("hex");
}

/*
 * A valid license is trusted for 10 minutes. For 6 hours after that it still
 * answers at once, while a fresh check runs behind the response: a revoked key
 * gets one more request, and a LemonSqueezy outage of a few hours (or its 60
 * requests per minute) never locks out people who paid. Refusals are kept for
 * 30 seconds only, so renewing a license works right away.
 *
 * With Redis configured, valid results are shared between instances without
 * the customer's name or email.
 */
const FRESH_MS = 10 * MINUTE_MS;
const RECHECK_MS = MINUTE_MS;
const USABLE_MS = 6 * 60 * MINUTE_MS;
const REFUSED_MS = 30_000;

interface Known {
  license: LicenseResponse;
  checkedAt: number;
}

const known = () => singleton("license.known", () => new BoundedMap<string, Known>(5_000));
const refused = () => singleton("license.refused", () => new BoundedMap<string, Known>(5_000));
const inFlight = () => singleton("license.inflight", () => new Map<string, Promise<LicenseResponse>>());
const redisKey = (fp: string) => `${REDIS_PREFIX}lic:${fp}`;

const isUsable = (k: Known | undefined, now: number): k is Known =>
  k !== undefined && k.checkedAt > now - USABLE_MS && !(k.license.expiresAt && Date.parse(k.license.expiresAt) <= now);

async function remember(fp: string, license: LicenseResponse): Promise<void> {
  const now = Date.now();
  if (license.valid) {
    refused().delete(fp);
    known().set(fp, { license, checkedAt: now });
    const { status, plan, expiresAt } = license;
    if (isRedisConfigured()) await multi([["SET", redisKey(fp), JSON.stringify({ status, plan, expiresAt, at: now }), "PX", USABLE_MS]]);
  } else {
    refused().set(fp, { license, checkedAt: now });
    const wasValid = known().delete(fp);
    if (wasValid && isRedisConfigured()) await multi([["DEL", redisKey(fp)]]);
  }
}

/** The last valid result, from memory or Redis. */
async function recall(fp: string): Promise<Known | null> {
  const now = Date.now();
  const mine = known().get(fp);
  if (isUsable(mine, now)) return mine;
  if (!isRedisConfigured()) return null;
  const raw = (await multi([["GET", redisKey(fp)]]))?.[0];
  if (typeof raw !== "string") return null;
  try {
    const { at, ...rest } = JSON.parse(raw) as { at: number; status: LicenseStatus; plan?: string; expiresAt?: string | null };
    const shared: Known = { license: { valid: true, ...rest }, checkedAt: at };
    if (!isUsable(shared, now)) return null;
    known().set(fp, shared);
    return shared;
  } catch {
    return null;
  }
}

/** Ask LemonSqueezy. Identical questions already on their way share one answer. */
function check(licenseKey: string, instanceId: string, client: string, purpose: Purpose): Promise<LicenseResponse> {
  const fp = licenseFingerprint(licenseKey, instanceId);
  const pending = inFlight().get(fp);
  if (pending) return pending;
  const run = (async () => {
    await assertFewStrikes(client);
    const params: Record<string, string> = { license_key: licenseKey };
    if (instanceId) params.instance_id = instanceId;
    const ls = await callLemonSqueezy("validate", params, purpose);
    const license = toLicenseResponse(ls, ls.valid === true);
    await remember(fp, license);
    if (license.status === "invalid") await strike(client);
    return license;
  })().finally(() => inFlight().delete(fp));
  inFlight().set(fp, run);
  return run;
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

/** LemonSqueezy keys are UUIDs; their docs don't promise it, so this only screens out what is obviously not a key. */
const looksLikeKey = (key: string) => /^[\w-]{16,100}$/.test(key);
const notAKey = (): LicenseResponse => ({ valid: false, status: "invalid", error: "License key not found." });

/** Activate a license key for one device ("instance"). */
export async function activateLicense(licenseKey: string, instanceName: string, client: string): Promise<LicenseResponse> {
  if (isDevLicense(licenseKey)) return devLicense();
  if (!hasProductRestrictions()) throw new LicenseNotConfiguredError();
  if (!looksLikeKey(licenseKey)) return notAKey();
  await assertFewStrikes(client);

  // Check store/product first so a foreign key never burns an activation slot.
  const pre = await callLemonSqueezy("validate", { license_key: licenseKey }, "activate");
  const refusal = pre.license_key ? productMismatch(pre.meta) : pre.error || "License key not found.";
  if (refusal) {
    await strike(client);
    return { valid: false, status: "invalid", error: refusal };
  }

  const ls = await callLemonSqueezy("activate", { license_key: licenseKey, instance_name: instanceName }, "activate");
  const license = toLicenseResponse(ls, ls.activated === true);
  if (license.status === "invalid") await strike(client);
  // Saves the check on this device's first AI request.
  if (license.valid && license.instanceId) await remember(licenseFingerprint(licenseKey, license.instanceId), license);
  return license;
}

/** Validate for the user (Settings, the daily check): at most a minute old, unless LemonSqueezy can't be asked. */
export async function validateLicense(licenseKey: string, instanceId: string, client: string): Promise<LicenseResponse> {
  if (isDevLicense(licenseKey)) return devLicense(instanceId);
  if (!hasProductRestrictions()) throw new LicenseNotConfiguredError();
  if (!looksLikeKey(licenseKey)) return notAKey();
  const fp = licenseFingerprint(licenseKey, instanceId);
  const no = refused().get(fp);
  if (no && no.checkedAt > Date.now() - REFUSED_MS) return no.license;
  const mine = known().get(fp);
  if (isUsable(mine, Date.now()) && mine.checkedAt > Date.now() - RECHECK_MS) return mine.license;
  try {
    return await check(licenseKey, instanceId, client, "check");
  } catch (err) {
    const last = await recall(fp);
    if (last) return last.license;
    throw err;
  }
}

/**
 * Validate for an AI request: cached, refreshed behind the response.
 * `beforeLookup` may throw to save a LemonSqueezy call for an unknown license.
 */
export async function validateLicenseCached(licenseKey: string, instanceId: string, client: string, beforeLookup?: () => void): Promise<LicenseResponse> {
  if (isDevLicense(licenseKey)) return devLicense(instanceId);
  if (!hasProductRestrictions()) throw new LicenseNotConfiguredError();
  if (!looksLikeKey(licenseKey)) return notAKey();
  const fp = licenseFingerprint(licenseKey, instanceId);
  const no = refused().get(fp);
  if (no && no.checkedAt > Date.now() - REFUSED_MS) return no.license;
  const last = await recall(fp);
  if (!last) {
    beforeLookup?.();
    return check(licenseKey, instanceId, client, "ai");
  }
  if (last.checkedAt <= Date.now() - FRESH_MS) inBackground(() => check(licenseKey, instanceId, client, "ai"));
  return last.license;
}

/** True when license checks are locked to a store/product or a dev license is configured. */
export function isLicensingConfigured(): boolean {
  return hasProductRestrictions() || Boolean(process.env.TWTDASH_DEV_LICENSE);
}
