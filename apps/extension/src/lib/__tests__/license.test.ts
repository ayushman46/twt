import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_PATHS, DAY_MS } from '@twtdash/shared';
import { writeLocal } from '../ai-config';
import { activateLicense, hasPro, rememberActivation, licenseNeedsCheck, parseLicenseResponse, validateLicense } from '../license';
import { DEFAULT_SETTINGS, type LicenseInfo } from '../storage';

const NOW = Date.UTC(2026, 11, 25, 9);
const paid: LicenseInfo = { key: 'LIC-1', instanceId: 'inst-1', status: 'active', plan: 'Pro', email: 'a@example.com', validatedAt: NOW - 3 * DAY_MS };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

function stub(reply: () => Response | Promise<Response>) {
  const f = vi.fn(async (_url: string, _init: RequestInit) => reply());
  vi.stubGlobal('fetch', f);
  return f;
}
/** Settle a promise while fake time runs through its retries. */
async function settle<T>(p: Promise<T>): Promise<T | Error> {
  const caught = p.catch((e: Error) => e);
  await vi.runAllTimersAsync();
  return caught;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  writeLocal('twtdash:license-retry', null);
  writeLocal('twtdash:license-removed', null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('an outage never downgrades a paying user', () => {
  const outages: Array<[string, () => Response | Promise<Response>]> = [
    ['offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['502 with an error body', () => json({ error: { code: 'upstream_error', message: 'Could not reach the license server.' } }, 502)],
    ['503 busy', () => json({ error: { code: 'busy', message: 'busy', retryAfter: 1 } }, 503)],
    ['429', () => json({ error: { code: 'rate_limited', message: 'slow' } }, 429)],
    ['500 HTML', () => new Response('<html>', { status: 500 })],
    ['a login page with status 200', () => new Response('<html>Sign in to Wi-Fi</html>')],
    ['junk JSON with status 200', () => json({ ok: true })],
    ['an unknown status', () => json({ valid: false, status: 'maintenance' })],
    ['a 200 with an error body', () => json({ error: { code: 'upstream_error', message: 'x' } })],
    ['wrong types', () => json({ valid: 'false', status: 'expired' })],
  ];
  for (const [name, reply] of outages) {
    it(name, async () => {
      const f = stub(reply);
      const r = await settle(validateLicense(paid));
      // It throws, so the caller keeps the stored license; it never resolves to a weaker one.
      expect(r).toBeInstanceOf(Error);
      expect((r as Error).message).toMatch(/try again/i);
      expect(f.mock.calls.length).toBeLessThanOrEqual(3);
      expect(hasPro({ ...DEFAULT_SETTINGS, license: paid })).toBe(true);
    });
  }

  it('recovers within one check when the outage is short', async () => {
    let n = 0;
    const f = stub(() => (++n < 3 ? json({}, 503) : json({ valid: true, status: 'active' })));
    expect(await settle(validateLicense(paid))).toMatchObject({ status: 'active', email: 'a@example.com', instanceId: 'inst-1' });
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe('explicit answers', () => {
  it('invalid, expired, disabled and a removed activation end Pro', async () => {
    for (const [status, stored] of [['expired', 'expired'], ['disabled', 'disabled'], ['invalid', 'invalid'], ['inactive', 'inactive'], ['active', 'inactive']] as const) {
      stub(() => json({ valid: false, status }));
      expect(await settle(validateLicense(paid)), status).toMatchObject({ status: stored });
    }
  });
  it('a valid license stays Pro whatever its status word', async () => {
    stub(() => json({ valid: true, status: 'inactive' }));
    expect(await settle(validateLicense(paid))).toMatchObject({ status: 'active' });
  });
  it('drops fields of the wrong type', () => {
    expect(parseLicenseResponse({ valid: true, status: 'active', plan: { a: 1 }, customerName: ['x'], expiresAt: 'whenever', instanceId: 5 })).toEqual({
      valid: true, status: 'active', plan: undefined, customerName: undefined, customerEmail: undefined, instanceId: undefined, expiresAt: null,
    });
  });
});

describe('activation', () => {
  it('is never repeated when it may already have used up a device', async () => {
    for (const reply of [() => Promise.reject(new TypeError('Failed to fetch')), () => json({}, 502), () => json({}, 504)]) {
      const f = stub(reply);
      expect(await settle(activateLicense('LIC-1'))).toBeInstanceOf(Error);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });
  it('is repeated when the server turned it away at the door', async () => {
    let n = 0;
    const f = stub(() => (++n === 1 ? json({ error: { code: 'busy', message: 'b' } }, 503, { 'retry-after': '2' }) : json({ valid: true, status: 'active', instanceId: 'new' })));
    expect(await settle(activateLicense(' LIC-1 '))).toMatchObject({ key: 'LIC-1', instanceId: 'new', status: 'active' });
    expect(f.mock.calls[1]![0]).toContain(API_PATHS.licenseActivate);
  });
  it('explains what is wrong; a server failure is never called a bad key', async () => {
    const say = async (reply: () => Response) => {
      stub(reply);
      return ((await settle(activateLicense('K'))) as Error).message;
    };
    expect(await say(() => json({ valid: false, status: 'invalid', error: 'license_key not found.' }))).toMatch(/isn’t valid/);
    expect(await say(() => json({ valid: false, status: 'expired' }))).toMatch(/expired/);
    expect(await say(() => json({ valid: false, status: 'active', error: 'This license key has reached the activation limit.' }))).toMatch(/another browser/);
    expect(await say(() => json({ error: { code: 'upstream_error', message: 'x' } }, 502))).toMatch(/on our side/);
    expect(await say(() => json({}, 503))).toMatch(/busy/);
  });
});

describe('a key removed and added again on the same browser', () => {
  it('takes up its old activation instead of using another device', async () => {
    rememberActivation(paid);
    const f = stub(() => json({ valid: true, status: 'active', plan: 'Pro' }));
    expect(await settle(activateLicense(' lic-1 '))).toMatchObject({ key: 'lic-1', instanceId: 'inst-1', status: 'active' });
    expect(f.mock.calls.map((c) => c[0])).toEqual([expect.stringContaining(API_PATHS.licenseValidate)]);
    expect(JSON.parse(f.mock.calls[0]![1].body as string)).toEqual({ licenseKey: 'lic-1', instanceId: 'inst-1' });
  });
  it('activates anew when the old activation is gone, and for another key', async () => {
    rememberActivation(paid);
    const f = vi.fn(async (url: string) => json(url.includes(API_PATHS.licenseValidate) ? { valid: false, status: 'active' } : { valid: true, status: 'active', instanceId: 'new' }));
    vi.stubGlobal('fetch', f);
    expect(await settle(activateLicense('LIC-2'))).toMatchObject({ instanceId: 'new' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(await settle(activateLicense('LIC-1'))).toMatchObject({ instanceId: 'new' });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it('still has its old activation after the key had expired and was renewed', async () => {
    rememberActivation(paid);
    stub(() => json({ valid: false, status: 'expired' }));
    expect(await settle(activateLicense('LIC-1'))).toBeInstanceOf(Error);
    const f = stub(() => json({ valid: true, status: 'active' }));
    expect(await settle(activateLicense('LIC-1'))).toMatchObject({ instanceId: 'inst-1', status: 'active' });
    expect(f.mock.calls.map((c) => c[0])).toEqual([expect.stringContaining(API_PATHS.licenseValidate)]);
  });
  it('an outage never turns into a new activation', async () => {
    rememberActivation(paid);
    const f = stub(() => json({}, 502));
    expect(await settle(activateLicense('LIC-1'))).toBeInstanceOf(Error);
    expect(f.mock.calls.every((c) => c[0].includes(API_PATHS.licenseValidate))).toBe(true);
  });
});

describe('when to re-check', () => {
  it('spreads licenses over 24 to 30 hours after the last answer, the same for each license every time', () => {
    const hours = Array.from({ length: 1_000 }, (_, i) => {
      const info = { ...paid, key: `LIC-${i}`, validatedAt: NOW };
      expect(licenseNeedsCheck(info, NOW + DAY_MS)).toBe(false);
      expect(licenseNeedsCheck(info, NOW + DAY_MS + 6 * 3_600_000)).toBe(true);
      return [0, 1, 2, 3, 4, 5].find((h) => licenseNeedsCheck(info, NOW + DAY_MS + (h + 1) * 3_600_000))!;
    });
    for (let h = 0; h < 6; h++) expect(hours.filter((x) => x === h).length).toBeGreaterThan(110);
    expect(licenseNeedsCheck(null)).toBe(false);
  });

  it('backs off after failed checks, longer each time, and resets on success', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    stub(() => json({}, 502));
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      await settle(validateLicense(paid));
      const from = Date.now();
      expect(licenseNeedsCheck(paid)).toBe(false);
      let m = 0;
      while (!licenseNeedsCheck(paid, from + m * 60_000)) m++;
      waits.push(m);
      vi.setSystemTime(from + m * 60_000);
    }
    expect(waits).toEqual([15, 30, 60, 120]);
    stub(() => json({ valid: true, status: 'active' }));
    await settle(validateLicense(paid));
    expect(licenseNeedsCheck(paid)).toBe(true);
  });
});
