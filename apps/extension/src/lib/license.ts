import { AiCallError, aiRetryHint, apiCallError, API_PATHS, DAY_MS, withRetry, type LicenseActivateRequest, type LicenseResponse, type LicenseStatus, type LicenseValidateRequest, type RetryHint } from '@twtdash/shared';
import { t } from '@/i18n/core';
import { API_BASE, fingerprint, readLocal, requestAiAccess, writeLocal } from './ai-config';
import type { LicenseInfo, Settings } from './storage';

function deviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'device';
  return `twtdash · ${browser} on ${os}`;
}

const STATUSES: readonly LicenseStatus[] = ['active', 'inactive', 'expired', 'disabled', 'invalid'];
/** The server itself waits up to ten seconds for the licence provider, twice when activating. */
const TIMEOUT_MS = 25_000;

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, 300) : undefined);

/** A real answer about a license, or null for anything else (an error body, a Wi-Fi login page, junk). */
export function parseLicenseResponse(json: unknown): LicenseResponse | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  const status = STATUSES.find((s) => s === o.status);
  if (typeof o.valid !== 'boolean' || !status) return null;
  return {
    valid: o.valid,
    status,
    instanceId: text(o.instanceId),
    plan: text(o.plan),
    customerName: text(o.customerName),
    customerEmail: text(o.customerEmail),
    expiresAt: typeof o.expiresAt === 'string' && !Number.isNaN(Date.parse(o.expiresAt)) ? o.expiresAt : null,
  };
}

/**
 * Ask the license endpoint. Resolves only with an explicit answer; an outage
 * of any kind (offline, 429, 5xx, unreadable reply) throws instead, so callers
 * keep the license they have.
 */
async function post(path: string, body: LicenseActivateRequest | LicenseValidateRequest, hint: (err: unknown) => RetryHint): Promise<LicenseResponse> {
  try {
    return await withRetry(
      async () => {
        let res: Response;
        try {
          res = await fetch(API_BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
        } catch {
          throw new AiCallError('Could not reach twtdash.', 'network');
        }
        if (!res.ok) throw await apiCallError(res);
        const answer = parseLicenseResponse(await res.json().catch(() => null));
        if (!answer) throw new AiCallError('Unexpected license response.', 'invalid_output');
        return answer;
      },
      { attempts: 3, baseMs: 1_000, capMs: 4_000, maxWaitMs: 8_000, hint },
    );
  } catch (err) {
    const e = err instanceof AiCallError ? err : null;
    if (e?.kind === 'network') throw new Error(t('settings.licenseOffline'));
    if (e?.status === 429 || e?.status === 503) throw new Error(t('ask.error.proBusy'));
    // Only a malformed key is turned down with a 400.
    if (e?.status === 400) throw new Error(t('settings.licenseInvalid'));
    throw new Error(t('settings.licenseServer'));
  }
}

function toInfo(key: string, r: LicenseResponse, prev?: LicenseInfo | null): LicenseInfo {
  return {
    key,
    instanceId: r.instanceId ?? prev?.instanceId,
    // `valid` is the verdict. A key can be "active" elsewhere while this browser's activation was removed.
    status: r.valid ? 'active' : r.status === 'active' ? 'inactive' : r.status,
    plan: r.plan ?? prev?.plan,
    email: r.customerEmail ?? prev?.email,
    name: r.customerName ?? prev?.name,
    expiresAt: r.expiresAt ?? null,
    validatedAt: Date.now(),
  };
}

const REMOVED_KEY = 'twtdash:license-removed';
interface Removed {
  /** Fingerprint only: the key itself is gone once it is removed. */
  key: number;
  instanceId: string;
}
const keyPrint = (key: string) => fingerprint(key.trim().toLowerCase());

/** Call when a license is removed from this browser, so that adding the same key again does not use up another of its devices. */
export function rememberActivation({ key, instanceId }: LicenseInfo): void {
  if (instanceId) writeLocal(REMOVED_KEY, { key: keyPrint(key), instanceId } satisfies Removed);
}

export async function activateLicense(key: string): Promise<LicenseInfo> {
  // First, while still inside the click: Firefox asks before a key or a post may be sent.
  if (!(await requestAiAccess('pro'))) throw new Error(t('settings.licenseConsent'));
  const body: LicenseActivateRequest = { licenseKey: key.trim(), instanceName: deviceName() };
  // Removed here before: its activation still counts as this device, so take that one up again. An outage throws, as below.
  const removed = readLocal<Removed>(REMOVED_KEY);
  if (removed.instanceId && removed.key === keyPrint(body.licenseKey)) {
    const again = await post(API_PATHS.licenseValidate, { licenseKey: body.licenseKey, instanceId: removed.instanceId }, aiRetryHint);
    if (again.valid) {
      writeLocal(RETRY_KEY, null);
      return { ...toInfo(body.licenseKey, again), instanceId: again.instanceId ?? removed.instanceId };
    }
    // Not forgotten here: an expired key that is renewed still has it. Removing the license again overwrites it.
  }
  // Each activation uses up one of the key's devices. After a lost connection or a 502 it may have gone
  // through, so only a request that was turned away at the door is sent again.
  const r = await post(API_PATHS.licenseActivate, body, (err) => (err instanceof AiCallError && (err.status === 429 || err.status === 503) ? aiRetryHint(err) : { retry: false }));
  // The server's own wording is English and technical; people get ours.
  if (!r.valid) {
    throw new Error(t(r.status === 'expired' ? 'settings.licenseExpired' : r.status === 'disabled' ? 'settings.licenseDisabled' : r.status === 'invalid' ? 'settings.licenseInvalid' : 'settings.licenseLimit'));
  }
  writeLocal(RETRY_KEY, null);
  return toInfo(body.licenseKey, r);
}

const RETRY_KEY = 'twtdash:license-retry';
interface CheckRetry {
  failures: number;
  at: number;
}

export async function validateLicense(info: LicenseInfo): Promise<LicenseInfo> {
  const body: LicenseValidateRequest = { licenseKey: info.key, instanceId: info.instanceId };
  try {
    const next = toInfo(info.key, await post(API_PATHS.licenseValidate, body, aiRetryHint), info);
    writeLocal(RETRY_KEY, null);
    return next;
  } catch (err) {
    // The license stays as it is; automatic checks come back later, less and less often during a long outage.
    const failures = Math.min((readLocal<CheckRetry>(RETRY_KEY).failures ?? 0) + 1, 6);
    const wait = Math.min(12 * 3_600_000, 15 * 60_000 * 2 ** (failures - 1));
    writeLocal(RETRY_KEY, { failures, at: Date.now() + wait * (0.5 + Math.random() / 2) } satisfies CheckRetry);
    throw err;
  }
}

export function hasPro(s: Settings): boolean {
  return s.license?.status === 'active';
}

const CHECK_SPREAD_MS = 6 * 3_600_000;

/**
 * Re-check the license about once a day: 24 to 30 hours after the last answer,
 * a fixed amount per license so checks spread out, and not while backing off
 * after a failed one. (The "Re-check" button always asks.)
 */
export function licenseNeedsCheck(info: LicenseInfo | null, now = Date.now()): boolean {
  if (!info) return false;
  const retryAt = readLocal<CheckRetry>(RETRY_KEY).at ?? 0;
  if (retryAt > now && retryAt < now + DAY_MS) return false;
  if (info.validatedAt > now + DAY_MS) return true; // the clock was set back
  const spread = (fingerprint(`${info.key}|${info.instanceId ?? ''}`) / 2 ** 32) * CHECK_SPREAD_MS;
  return now - info.validatedAt > DAY_MS + spread;
}
