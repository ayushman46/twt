import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VERSION_URL } from '@twtdash/shared';
import { DEFAULT_SETTINGS, settingsItem } from '../storage';
import { CHECK_EVERY_MS, EMPTY_UPDATE_STATE, STARTUP_SPREAD_MS, availableUpdate, checkForUpdate, notesIn, updateCheckDue, compareVersions, isNewer, markUpdateNoticed, parseVersion, parseVersionInfo, updateStateItem } from '../update-check';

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

  it('shows release notes in the language they were written in, and none otherwise', () => {
    const info = parseVersionInfo({ version: '1.1.0', notes: 'Faster search', notesHi: ' तेज़ सर्च ' })!;
    expect(info.notesHi).toBe('तेज़ सर्च');
    expect([notesIn(info, 'en'), notesIn(info, 'hi'), notesIn(info, 'ta')]).toEqual(['Faster search', 'तेज़ सर्च', undefined]);
    expect(notesIn(parseVersionInfo({ version: '1.1.0', notes: 'Faster search' })!, 'hi')).toBeUndefined();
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
    // This install's day starts at NOW.
    await updateStateItem.setValue({ ...EMPTY_UPDATE_STATE, offset: (NOW % CHECK_EVERY_MS) / CHECK_EVERY_MS });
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

describe('a thousand installs', () => {
  const DAY = CHECK_EVERY_MS;
  const MIN = 60_000;
  const NINE = Date.UTC(2026, 11, 25, 9);
  const good = () => vi.fn(async () => new Response(JSON.stringify({ version: '1.0.1' })));

  beforeEach(() => updateStateItem.setValue(EMPTY_UPDATE_STATE));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('picks one random time of day per install and keeps it', async () => {
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.25);
    await checkForUpdate({ now: NINE, fetch: good() as unknown as typeof fetch });
    expect((await updateStateItem.getValue()).offset).toBe(0.25);
    await checkForUpdate({ now: NINE + 3 * DAY, fetch: good() as unknown as typeof fetch });
    expect((await updateStateItem.getValue()).offset).toBe(0.25);
  });

  it('dashboards left open become due evenly over the day', () => {
    const perHour = new Array<number>(24).fill(0);
    for (let i = 0; i < 1_000; i++) {
      const state = { ...EMPTY_UPDATE_STATE, checkedAt: NINE, offset: ((i * 0.6180339887) % 1) };
      let due = 0;
      for (let h = 0; h <= 24 && !due; h += 1) if (updateCheckDue(state, NINE + h * 60 * MIN)) due = h;
      perHour[due - 1]!++;
    }
    expect(Math.min(...perHour)).toBeGreaterThan(30);
    expect(Math.max(...perHour)).toBeLessThan(55);
  });

  it('waits a random moment after the dashboard opens, and starting twice asks once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NINE });
    vi.stubGlobal('location', { protocol: 'chrome-extension:' });
    vi.stubGlobal('navigator', { onLine: true });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const f = good();
    const both = Promise.all([checkForUpdate({ fetch: f as unknown as typeof fetch }), checkForUpdate({ fetch: f as unknown as typeof fetch })]);
    await vi.advanceTimersByTimeAsync(STARTUP_SPREAD_MS / 2 - 1);
    expect(f).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await both;
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('after the wait, sees that another tab already checked', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NINE });
    const f = good();
    const p = checkForUpdate({ fetch: f as unknown as typeof fetch, delayMs: 1_000 });
    await vi.advanceTimersByTimeAsync(500);
    await updateStateItem.setValue({ ...(await updateStateItem.getValue()), checkedAt: Date.now(), latest: { version: '2.0.0' } });
    await vi.advanceTimersByTimeAsync(500);
    expect((await p).latest?.version).toBe('2.0.0');
    expect(f).not.toHaveBeenCalled();
  });

  it('switched off during the wait, asks nothing; "Check now" still does', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NINE });
    const f = good();
    try {
      const p = checkForUpdate({ fetch: f as unknown as typeof fetch, delayMs: 1_000 });
      await vi.advanceTimersByTimeAsync(500);
      await settingsItem.setValue({ ...DEFAULT_SETTINGS, updateCheck: false });
      await vi.advanceTimersByTimeAsync(500);
      await p;
      expect(f).not.toHaveBeenCalled();
      await checkForUpdate({ fetch: f as unknown as typeof fetch, delayMs: 1_000, force: true });
      expect(f).toHaveBeenCalledTimes(1);
    } finally {
      await settingsItem.removeValue();
    }
  });

  it('backs off when the server is down, honours Retry-After, and "Check now" always asks', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const down = vi.fn(async () => new Response('', { status: 503 }));
    const at = async (now: number, f: unknown = down) => checkForUpdate({ now, fetch: f as typeof fetch });
    await at(NINE);
    await at(NINE + 59 * MIN);
    expect(down).toHaveBeenCalledTimes(1);
    await at(NINE + 60 * MIN);
    await at(NINE + 179 * MIN);
    expect(down).toHaveBeenCalledTimes(2);
    const told = vi.fn(async () => new Response('', { status: 503, headers: { 'retry-after': '36000' } }));
    await at(NINE + 180 * MIN, told);
    await at(NINE + 180 * MIN + 599 * MIN, told);
    expect(told).toHaveBeenCalledTimes(1);
    const f = good();
    const s = await checkForUpdate({ now: NINE + 181 * MIN, fetch: f as unknown as typeof fetch, force: true });
    expect(s).toMatchObject({ checkedAt: NINE + 181 * MIN, latest: { version: '1.0.1' } });
    expect(s).not.toHaveProperty('failures');
    expect(s).not.toHaveProperty('retryAt');
  });

  it('keeps a notice that was dismissed while the request was out', async () => {
    const f = vi.fn(async () => {
      await markUpdateNoticed('1.0.1');
      return new Response(JSON.stringify({ version: '1.0.1' }));
    });
    await checkForUpdate({ now: NINE, fetch: f as unknown as typeof fetch });
    expect(await updateStateItem.getValue()).toMatchObject({ noticed: '1.0.1', latest: { version: '1.0.1' } });
  });
});
