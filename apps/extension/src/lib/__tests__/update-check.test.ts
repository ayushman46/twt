import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VERSION_URL } from '@twtdash/shared';
import { CHECK_EVERY_MS, EMPTY_UPDATE_STATE, availableUpdate, checkForUpdate, compareVersions, isNewer, markUpdateNoticed, parseVersion, parseVersionInfo, updateStateItem } from '../update-check';

describe('version comparison', () => {
  it('parses plain dotted versions, with or without a leading v', () => {
    expect(parseVersion('1.0.1')).toEqual([1, 0, 1]);
    expect(parseVersion('v2.10')).toEqual([2, 10]);
    expect(parseVersion(' 3 ')).toEqual([3]);
    for (const bad of ['', '1..2', '1.0.0-beta', 'latest', '1.2.3.4.5', '-1', 'NaN', null, undefined, 7, {}]) expect(parseVersion(bad), String(bad)).toBeNull();
  });

  it('compares numerically, not as text', () => {
    expect(compareVersions('1.0.10', '1.0.9')).toBe(1);
    expect(compareVersions('1.2', '1.10')).toBe(-1);
    expect(compareVersions('2.0.0', '10.0.0')).toBe(-1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('v1.0.1', '1.0.1')).toBe(0);
    expect(compareVersions('1.0.0.1', '1.0.0')).toBe(1);
  });

  it('isNewer only for a valid, strictly higher version', () => {
    expect(isNewer('1.0.1', '1.0.0')).toBe(true);
    expect(isNewer('1.0.0', '1.0.0')).toBe(false);
    expect(isNewer('0.9.9', '1.0.0')).toBe(false);
    expect(isNewer('garbage', '1.0.0')).toBe(false);
    expect(isNewer('1.0.1', 'garbage')).toBe(true);
  });
});

describe('version endpoint reply', () => {
  it('keeps valid fields and drops unsafe or junk ones', () => {
    expect(
      parseVersionInfo({ version: 'v1.0.1', released: '2026-11-03T10:00:00Z', notes: '  Faster search  ', downloads: { chrome: 'https://twtdash.vercel.app/dl/chrome.zip', firefox: 'javascript:alert(1)' } }),
    ).toEqual({ version: '1.0.1', released: '2026-11-03', notes: 'Faster search', downloads: { chrome: 'https://twtdash.vercel.app/dl/chrome.zip' } });
    expect(parseVersionInfo({ version: '1.0.2', downloads: { chrome: 'http://insecure.example/x.zip' } })).toEqual({ version: '1.0.2' });
    for (const bad of [null, [], 'x', 1, {}, { version: 'soon' }, { version: 101 }]) expect(parseVersionInfo(bad)).toBeNull();
  });

  it('availableUpdate returns the latest only when newer than this build', () => {
    const state = { ...EMPTY_UPDATE_STATE, latest: { version: '1.0.1' } };
    expect(availableUpdate(state, '1.0.0')?.version).toBe('1.0.1');
    expect(availableUpdate(state, '1.0.1')).toBeNull();
    expect(availableUpdate(null, '1.0.0')).toBeNull();
  });
});

describe('checkForUpdate', () => {
  const NOW = Date.UTC(2026, 10, 3, 6, 30);
  const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

  beforeEach(async () => {
    await updateStateItem.setValue(EMPTY_UPDATE_STATE);
  });

  it('fetches the version URL and stores the result', async () => {
    const f = reply({ version: '1.0.1', released: '2026-11-03' });
    const s = await checkForUpdate({ now: NOW, fetch: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledOnce();
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe(VERSION_URL);
    expect(s).toMatchObject({ checkedAt: NOW, latest: { version: '1.0.1', released: '2026-11-03' } });
    expect(await updateStateItem.getValue()).toMatchObject({ latest: { version: '1.0.1' } });
  });

  it('checks at most once a day unless forced', async () => {
    const f = reply({ version: '1.0.1' });
    await checkForUpdate({ now: NOW, fetch: f as unknown as typeof fetch });
    await checkForUpdate({ now: NOW + CHECK_EVERY_MS - 1, fetch: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(1);
    await checkForUpdate({ now: NOW + CHECK_EVERY_MS + 1, fetch: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(2);
    await checkForUpdate({ now: NOW + CHECK_EVERY_MS + 2, fetch: f as unknown as typeof fetch, force: true });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('fails silently offline, on HTTP errors and on junk, keeping the last known version', async () => {
    await checkForUpdate({ now: NOW, fetch: reply({ version: '1.0.1' }) as unknown as typeof fetch });
    const failures = [
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
      reply({ error: 'nope' }, 500),
      vi.fn(async () => new Response('<html>not json</html>', { status: 200 })),
      reply({ version: 'tomorrow' }),
    ];
    let t = NOW;
    for (const f of failures) {
      t += CHECK_EVERY_MS + 1;
      const s = await checkForUpdate({ now: t, fetch: f as unknown as typeof fetch });
      expect(f).toHaveBeenCalledOnce();
      expect(s.latest?.version).toBe('1.0.1');
    }
  });

  it('remembers a dismissed notice per version', async () => {
    await checkForUpdate({ now: NOW, fetch: reply({ version: '1.0.1' }) as unknown as typeof fetch });
    await markUpdateNoticed('1.0.1');
    expect(await updateStateItem.getValue()).toMatchObject({ noticed: '1.0.1', latest: { version: '1.0.1' } });
  });
});
