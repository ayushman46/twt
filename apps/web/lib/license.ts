import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { LicenseResponse, LicenseStatus } from "@twtdash/shared";
import { isRecord } from "./cors";
import { AiBusyError } from "./server/ai-gate";
import { inBackground } from "./server/background";
import { REDIS_PREFIX, isRedisConfigured, multi } from "./server/redis";
import { serverKey } from "./server/secret";
import { BoundedMap, Breaker, envInt, fairTimeout, isLoopbackUrl, singleton } from "./server/state";
import { take } from "./server/window";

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

/** This network has tried too many keys, or this key was checked too often. */
export class LicenseThrottledError extends Error {
  constructor(
    readonly retryAfterSeconds: number,
    message = "Too many license checks from this network. Try again in a few minutes.",
  ) {
    super(message);
    this.name = "LicenseThrottledError";
  }
}

const breaker = () => singleton("license.breaker", () => new Breaker(4, 10_000));

/**
 * LemonSqueezy documents 60 License API requests per minute. Staying just
 * below it ourselves beats being locked out for everybody.
 *
 * The budget is cut into separate slices, so that nobody can spend another's:
 *   - customer: licences that have proved themselves (see "Who is a customer");
 *   - activate: entering a key;
 *   - lookup:   keys we know nothing about, which is where made-up ones end up.
 *
 * What this guarantees: strangers cannot use up the calls kept for customers.
 * What it cannot: made-up keys from many networks at once can still fill the
 * activation slice, so a new buyer may have to try again a minute later. And
 * without Redis every server instance has a budget of its own, so several
 * together can pass LemonSqueezy's 60: configure Redis when selling Pro.
 */
type Slice = "customer" | "activate" | "lookup";
const SLICE_PERCENT: Record<Slice, number> = { customer: 40, activate: 40, lookup: 20 };

/** Of one key, whatever the device: activating takes two. */
const CALLS_PER_KEY_PER_MINUTE = 5;

/** Who is asking LemonSqueezy, and about which key. */
interface Caller {
  slice: Slice;
  /** `licenseFingerprint(key)` */
  key: string;
  /** On behalf of an AI request, where a full budget is just "busy". */
  ai?: boolean;
}

/** Counts one call, or throws. Resolves with a way to take it back. */
async function takeLemonSqueezyBudget({ slice, key, ai }: Caller): Promise<() => Promise<unknown>> {
  const rpm = envInt("LEMONSQUEEZY_MAX_RPM", 55);
  const budget = rpm > 0 ? await take(`lemonsqueezy:${slice}`, Math.max(1, Math.floor((rpm * SLICE_PERCENT[slice]) / 100)), MINUTE_MS) : null;
  if (budget && !budget.ok) {
    const seconds = Math.ceil(budget.retryAfterMs / 1000);
    // Spread over a minute, so that not everybody is back at once.
    if (ai) throw new AiBusyError(seconds + Math.floor(Math.random() * 60), "capacity");
    throw new LicenseServerError("The license server is busy. Try again in a minute.", seconds);
  }
  const mine = await take(`key:${key}`, CALLS_PER_KEY_PER_MINUTE, MINUTE_MS);
  if (mine.ok) return () => Promise.all([mine.undo(), budget?.undo()]);
  await budget?.undo();
  throw new LicenseThrottledError(Math.ceil(mine.retryAfterMs / 1000), "This license was checked too often. Try again in a minute.");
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
  caller: Caller,
): Promise<LemonSqueezyLicenseResponse> {
  // Budget first: the breaker's half-open probe must really reach the server.
  const giveBack = await takeLemonSqueezyBudget(caller);
  const blockedMs = breaker().blockedFor();
  if (blockedMs > 0) {
    await giveBack();
    throw new LicenseServerError(undefined, Math.ceil(blockedMs / 1000));
  }

  const timeout = fairTimeout(LEMONSQUEEZY_TIMEOUT_MS, LEMONSQUEEZY_HARD_TIMEOUT_MS);
  try {
    return await request(action, params, timeout.signal);
  } catch (err) {
    // No answer, no charge: in an outage customers must hear "outage", which keeps them going, and never "too often".
    // The breaker is what limits calls then.
    await giveBack();
    throw err;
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

function toLicenseResponse(ls: LemonSqueezyLicenseResponse, succeeded: boolean, licenseKey: string): LicenseResponse {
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
  if (ls.instance?.id) response.instanceId = valid ? signDevice(licenseKey, ls.instance.id) : ls.instance.id;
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

/** Stable, non-reversible identifier for a license key (for caches, rate limits, logs). Upper and lower case count as the same key. */
export function licenseFingerprint(licenseKey: string, instanceId = ""): string {
  return createHash("sha256").update(`${licenseKey.trim().toLowerCase()}\u0000${instanceId}`).digest("hex");
}

/* -------------------------------------------------------------------------- */
/* Who is a customer                                                          */
/* -------------------------------------------------------------------------- */

/*
 * The device id we hand out is LemonSqueezy's with our signature behind it:
 * "<id>~<signature>". The extension stores and returns it unread, so an
 * instance that has never seen this customer can still tell them from someone
 * making up keys, without asking anybody. It buys a place in the customers'
 * slice of the budget and exemption from the strikes of others on the same
 * network. It is no proof that the license is still paid for: that is always
 * asked. Ids without a (valid) signature keep working and get one with the
 * next check.
 */
const signature = (licenseKey: string, id: string) =>
  createHmac("sha256", serverKey("device id")).update(licenseFingerprint(licenseKey, id)).digest("base64url").slice(0, 22);

const signDevice = (licenseKey: string, id: string) => `${id}~${signature(licenseKey, id)}`;

/** LemonSqueezy's own id, and whether we signed it for this key. */
function readDevice(licenseKey: string, instanceId: string): { id: string; signed: boolean } {
  const parts = /^(.+)~([\w-]{22})$/.exec(instanceId);
  if (!parts) return { id: instanceId, signed: false };
  const [, id = "", given = ""] = parts;
  return { id, signed: timingSafeEqual(Buffer.from(given), Buffer.from(signature(licenseKey, id))) };
}

/* -------------------------------------------------------------------------- */
/* Brute-force protection                                                     */
/* -------------------------------------------------------------------------- */

const CHECKS_PER_MINUTE = 60;
/** Less than half the activation slice, so made-up keys from two networks cannot fill it. */
const ACTIVATIONS_PER_MINUTE = 10;
const STRIKES = 30;
const STRIKE_WINDOW_MS = 10 * MINUTE_MS;
const STRUCK_OUT_PER_MINUTE = 5;

/**
 * Per network: 60 license-endpoint calls a minute, 10 of them activations that
 * reach LemonSqueezy, and 30 answers of "not valid" in ten minutes. Repeats of
 * the same bad key count too: LemonSqueezy is asked each time. The limits are generous because thousands of mobile users can
 * share one address, and a network over the last one still gets five checks a
 * minute, for the innocent on it. A stranger on the same address can compete
 * for those five; customers (signed or cached) never need them.
 */
export async function throttleLicenseEndpoint(client: string): Promise<void> {
  const r = await take(`lic:${client}`, CHECKS_PER_MINUTE, MINUTE_MS);
  if (!r.ok) throw new LicenseThrottledError(Math.ceil(r.retryAfterMs / 1000));
}

/**
 * Ask about a key we don't know. The strike is counted before the answer, so
 * that parallel guesses cannot all slip past, and taken back unless the answer
 * is no.
 */
async function withStrike(client: string, ask: () => Promise<LicenseResponse>): Promise<LicenseResponse> {
  const strike = await take(`bad:${client}`, STRIKES, STRIKE_WINDOW_MS);
  if (!strike.ok) {
    const spare = await take(`spare:${client}`, STRUCK_OUT_PER_MINUTE, MINUTE_MS);
    if (!spare.ok) throw new LicenseThrottledError(Math.ceil(spare.retryAfterMs / 1000));
    return ask();
  }
  let keep = false;
  try {
    const license = await ask();
    keep = !license.valid;
    return license;
  } finally {
    if (!keep) await strike.undo();
  }
}

/* -------------------------------------------------------------------------- */
/* Cache                                                                      */
/* -------------------------------------------------------------------------- */

/*
 * A valid license is trusted for 10 minutes. For the rest of the hour it still
 * answers at once, while a fresh check runs behind the response: a revoked key
 * gets one more request. After an hour LemonSqueezy is asked first, and the old
 * answer stands, for up to 6 hours, only when it is out of order or the
 * customers' slice is full: neither may lock out people who paid. Asking too
 * often about one key is no excuse, or its owner could live on an old answer
 * by keeping us from asking. Refusals are kept for 30 seconds only, so renewing
 * a license works right away.
 *
 * The customer's name and email are passed on in the direct answer and never
 * kept, neither here nor in Redis, which shares valid results between instances.
 */
const FRESH_MS = 10 * MINUTE_MS;
const RECHECK_MS = MINUTE_MS;
const ASK_FIRST_MS = 60 * MINUTE_MS;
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

async function remember(fp: string, answer: LicenseResponse): Promise<void> {
  const now = Date.now();
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out on purpose
  const { customerName, customerEmail, ...license } = answer;
  // At most 60 answers a minute and 5,000 entries: cheap enough to look at all of them.
  for (const [k, e] of known()) if (e.checkedAt <= now - USABLE_MS) known().delete(k);
  for (const [k, e] of refused()) if (e.checkedAt <= now - REFUSED_MS) refused().delete(k);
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

/** A refusal of the last 30 seconds: of this device, or of the key itself. */
function recentRefusal(licenseKey: string, id: string): LicenseResponse | null {
  for (const fp of [licenseFingerprint(licenseKey, id), licenseFingerprint(licenseKey)]) {
    const no = refused().get(fp);
    if (no && no.checkedAt > Date.now() - REFUSED_MS) return no.license;
  }
  return null;
}

/** The last valid result, from memory or Redis. */
async function recall(fp: string): Promise<Known | null> {
  const now = Date.now();
  const mine = known().get(fp);
  if (isUsable(mine, now)) return mine;
  known().delete(fp);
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
function check(licenseKey: string, id: string, client: string, { customer, ai }: { customer: boolean; ai: boolean }): Promise<LicenseResponse> {
  const fp = licenseFingerprint(licenseKey, id);
  const pending = inFlight().get(fp);
  if (pending) return pending;
  const key = licenseFingerprint(licenseKey);
  const ask = async () => {
    const params: Record<string, string> = { license_key: licenseKey };
    if (id) params.instance_id = id;
    const ls = await callLemonSqueezy("validate", params, { slice: customer ? "customer" : "lookup", key, ai });
    const license = toLicenseResponse(ls, ls.valid === true, licenseKey);
    await remember(fp, license);
    // Expired, disabled or not ours: true on every device. "No such device" is not.
    if (id && ls.license_key && license.status !== "active" && license.status !== "inactive") await remember(key, license);
    return license;
  };
  const run = (customer ? ask() : withStrike(client, ask)).finally(() => inFlight().delete(fp));
  inFlight().set(fp, run);
  return run;
}

/** LemonSqueezy could not be asked: the last valid answer, if it may stand in, or the error. */
function insteadOf(err: unknown, last: Known | null): LicenseResponse {
  const ownDoing = err instanceof LicenseThrottledError;
  if (last && (!ownDoing || last.checkedAt > Date.now() - ASK_FIRST_MS)) return last.license;
  throw err;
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
  const no = recentRefusal(licenseKey, "");
  if (no) return no;
  const turn = await take(`act:${client}`, ACTIVATIONS_PER_MINUTE, MINUTE_MS);
  if (!turn.ok) throw new LicenseThrottledError(Math.ceil(turn.retryAfterMs / 1000));

  const key = licenseFingerprint(licenseKey);
  const caller: Caller = { slice: "activate", key };
  return withStrike(client, async () => {
    // Look at the key first: a foreign one must not burn an activation slot, and a dead one needs no second call.
    const before = await callLemonSqueezy("validate", { license_key: licenseKey }, caller);
    const state = toLicenseResponse(before, true, licenseKey);
    if (!state.valid) {
      await remember(key, state);
      return state;
    }
    // A key without a free device is not remembered: removing one must work at once.
    const ls = await callLemonSqueezy("activate", { license_key: licenseKey, instance_name: instanceName }, caller);
    const license = toLicenseResponse(ls, ls.activated === true, licenseKey);
    // Saves the check on this device's first AI request.
    if (license.valid && ls.instance?.id) await remember(licenseFingerprint(licenseKey, ls.instance.id), license);
    return license;
  });
}

/** Validate for the user (Settings, the daily check): at most a minute old, unless LemonSqueezy can't be asked. */
export async function validateLicense(licenseKey: string, instanceId: string, client: string): Promise<LicenseResponse> {
  if (isDevLicense(licenseKey)) return devLicense(instanceId);
  if (!hasProductRestrictions()) throw new LicenseNotConfiguredError();
  if (!looksLikeKey(licenseKey)) return notAKey();
  const { id, signed } = readDevice(licenseKey, instanceId);
  const no = recentRefusal(licenseKey, id);
  if (no) return no;
  const last = await recall(licenseFingerprint(licenseKey, id));
  if (last && last.checkedAt > Date.now() - RECHECK_MS) return last.license;
  try {
    return await check(licenseKey, id, client, { customer: signed || last !== null, ai: false });
  } catch (err) {
    return insteadOf(err, last);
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
  const { id, signed } = readDevice(licenseKey, instanceId);
  const no = recentRefusal(licenseKey, id);
  if (no) return no;
  const last = await recall(licenseFingerprint(licenseKey, id));
  if (!last) beforeLookup?.();
  const ask = () => check(licenseKey, id, client, { customer: signed || last !== null, ai: true });
  if (last && last.checkedAt > Date.now() - ASK_FIRST_MS) {
    if (last.checkedAt <= Date.now() - FRESH_MS) inBackground(ask);
    return last.license;
  }
  try {
    return await ask();
  } catch (err) {
    return insteadOf(err, last);
  }
}

/** True when license checks are locked to a store/product or a dev license is configured. */
export function isLicensingConfigured(): boolean {
  return hasProductRestrictions() || Boolean(process.env.TWTDASH_DEV_LICENSE);
}
