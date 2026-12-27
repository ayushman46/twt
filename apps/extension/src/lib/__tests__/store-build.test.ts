/** The builds for the extension stores: what WXT_STORE and WXT_STORE_AI take away, and the check of the finished zip. */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { storeProblems } from '../../../scripts/check-store.mjs';
import { storeFlags, storeVite, unusedMessages } from '../../../scripts/store-flags.mjs';
import { zipStore } from '../zip';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

type Kind = 'website' | 'website with Pro' | 'store' | 'store with AI';
/** A module as it is in one of the builds. */
async function inBuild<T>(kind: Kind, load: () => Promise<T>): Promise<T> {
  vi.resetModules();
  vi.stubEnv('WXT_STORE', kind.startsWith('website') ? '' : '1');
  vi.stubEnv('WXT_PRO', kind === 'website with Pro' ? '1' : '');
  vi.stubEnv('WXT_STORE_AI', kind === 'store with AI' ? '1' : '');
  return load();
}
const license = { key: 'k', instanceId: 'i', status: 'active' as const, plan: 'pro', validatedAt: 1 };

describe('what each build has', () => {
  it('reads the two switches the same way in the code and in the build', async () => {
    for (const [kind, env, want] of [
      ['website', {}, { ai: true, pro: false, updates: true }],
      ['website with Pro', { WXT_PRO: '1' }, { ai: true, pro: true, updates: true }],
      ['store', { WXT_STORE: '1', WXT_PRO: '1' }, { ai: false, pro: false, updates: false }],
      ['store with AI', { WXT_STORE: '1', WXT_STORE_AI: '1' }, { ai: true, pro: false, updates: false }],
    ] as const) {
      const b = await inBuild(kind, () => import('../build'));
      expect({ ai: b.HAS_AI, pro: b.HAS_PRO, updates: b.HAS_UPDATE_CHECK }, kind).toEqual(want);
      expect(storeFlags(env), kind).toEqual({ store: !want.updates, ai: want.ai, pro: want.pro });
    }
    // The second does nothing by itself.
    expect(storeFlags({ WXT_STORE_AI: '1' })).toEqual({ store: false, ai: true, pro: false });
  });

  it('keeps off what a build does not have, whatever was stored', async () => {
    const stored = { ai: { provider: 'pro', apiKey: 'x', model: 'm', summaries: true, autoRun: true }, license, updateCheck: true } as never;
    const free = (await inBuild('website', () => import('../storage'))).mergeSettings(stored);
    expect([free.ai.provider, free.license?.key]).toEqual(['off', 'k']);
    const web = (await inBuild('website with Pro', () => import('../storage'))).mergeSettings(stored);
    expect([web.ai.provider, web.license?.key, web.updateCheck]).toEqual(['pro', 'k', true]);
    for (const kind of ['store', 'store with AI'] as const) {
      const s = (await inBuild(kind, () => import('../storage'))).mergeSettings(stored);
      expect([s.ai.provider, s.license, s.updateCheck], kind).toEqual(['off', null, false]);
    }
    const own = { ai: { provider: 'byok', apiKey: 'x', model: 'm', summaries: true, autoRun: true } } as never;
    // Nor is a key left that no screen shows.
    expect((await inBuild('store', () => import('../storage'))).mergeSettings(own).ai).toMatchObject({ provider: 'off', apiKey: '' });
    expect((await inBuild('store with AI', () => import('../storage'))).mergeSettings(own).ai).toMatchObject({ provider: 'byok', apiKey: 'x' });
  });

  it('takes a key left by a build with AI out of storage when it is updated to one without', async () => {
    const saved = async () => ((await fakeBrowser.storage.local.get('settings')).settings as { ai: { apiKey: string }; theme: string });
    for (const [kind, key] of [['store', ''], ['store with AI', 'x'], ['website', 'x']] as const) {
      fakeBrowser.reset();
      await fakeBrowser.storage.local.set({ settings: { theme: 'dark', ai: { provider: 'byok', apiKey: 'x', model: 'm', summaries: true, autoRun: true } } });
      const { startBackground } = await inBuild(kind, () => import('./sync-sim'));
      await (await startBackground()).events.installed!({ reason: 'update' });
      expect([(await saved()).ai.apiKey, (await saved()).theme], kind).toEqual([key, 'dark']);
      vi.restoreAllMocks();
    }
  }, 60_000);

  it('never has AI ready, never asks for access, and refuses to send in a build without AI', async () => {
    const settings = { ai: { provider: 'byok', apiKey: 'x', model: 'm', summaries: true, autoRun: true }, license } as never;
    const config = await inBuild('store', () => import('../ai-config'));
    expect(config.aiReady(settings)).toBe(false);
    expect([config.aiPermissions('byok', false), config.aiPermissions('byok', true), config.aiPermissions('pro', true)]).toEqual([null, null, null]);
    const asked = vi.fn();
    vi.stubGlobal('fetch', asked);
    const ask = await import('../ask');
    await expect(ask.askAi({ question: 'q', context: [], settings } as never)).rejects.toThrow();
    await expect(ask.translateText('hello', 'hi', settings)).rejects.toThrow();
    expect(asked).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('lists only the settings a build has', async () => {
    const load = () => import('@/components/settings/search');
    const sections = async (k: Kind) => (await inBuild(k, load)).SECTION_IDS.join();
    expect(await sections('website')).toBe('general,categories,ai,sync,data,about');
    expect(await sections('website with Pro')).toBe('general,categories,ai,sync,data,plan,about');
    expect(await sections('store')).toBe('general,categories,sync,data,about');
    expect(await sections('store with AI')).toBe('general,categories,ai,sync,data,about');
    const store = await inBuild('store', load);
    for (const gone of ['ai-nvidia', 'ai-pro', 'plans', 'license', 'currency', 'update-check', 'keep-ai', 'gists']) expect(store.SETTINGS_INDEX.some((e) => e.id === gone), gone).toBe(false);
    // Nothing that search could find needs a message that is left out.
    const unused = new Set(unusedMessages({ pro: false, ai: false }));
    for (const e of store.SETTINGS_INDEX) expect([e.label, e.desc].filter((k) => k && unused.has(k)), e.id).toEqual([]);
    expect(store.searchSettings('nvidia')).toEqual([]);
    expect(store.searchSettings('license')).toEqual([]);
  });

  it('leaves the messages out of every language, and only those', () => {
    const [plugin] = storeVite(storeFlags({ WXT_STORE: '1' })).plugins;
    const run = (id: string, code: string) => (plugin as unknown as { transform(c: string, i: string): { code: string } | undefined }).transform(code, id)?.code;
    const code = "export const hi = {\n  'settings.checkUpdates': 'x',\n  'ask.tryPro': 'y',\n  'welcome.sync': 'z',\n};";
    expect(run('C:/x/src/i18n/locales/hi.ts', code)).toBe("export const hi = {\n\n\n  'welcome.sync': 'z',\n};");
    expect(run('/x/src/lib/ask.ts', code)).toBeUndefined();
    const byok = unusedMessages({ pro: false, ai: true });
    expect(byok).toContain('ask.tryPro');
    expect(byok).not.toContain('settings.aiByok');
    expect(unusedMessages({ pro: true, ai: true })).toEqual([]);
    expect(storeVite(storeFlags({})).plugins).toEqual([]);
  });
});

describe('the check of a finished zip', () => {
  const want = { version: '1.2.3', licenses: 'MIT', ai: false, browser: 'chrome' as const };
  const manifest = {
    manifest_version: 3,
    version: '1.2.3',
    default_locale: 'en',
    minimum_chrome_version: '116',
    incognito: 'not_allowed',
    permissions: ['storage', 'unlimitedStorage'],
    host_permissions: ['https://x.com/*', 'https://twitter.com/*'],
    content_security_policy: { extension_pages: "script-src 'self'; connect-src 'self' https://api.crossref.org https://api.datacite.org https://*.twimg.com; frame-src 'none'" },
    icons: { 128: 'icon/128.png' },
  };
  const messages = JSON.stringify({ extName: { message: 'twtdash' }, extDescription: { message: 'Bookmarks' } });
  const good: Record<string, string> = {
    'manifest.json': JSON.stringify(manifest),
    'background.js': "const words='ai, ml, nvidia, gpu*'",
    'icon/128.png': 'png',
    '_locales/en/messages.json': messages,
    '_locales/hi/messages.json': messages,
    'THIRD_PARTY_LICENSES.txt': 'MIT',
  };
  const zip = (files: Record<string, string | undefined>) => Buffer.from(zipStore(Object.entries(files).flatMap(([name, text]) => (text === undefined ? [] : [{ name, data: new TextEncoder().encode(text), modified: 0 }])) as never));
  const problems = (over: Record<string, string | undefined> = {}, w: Partial<typeof want> = {}) => storeProblems(zip({ ...good, ...over }), { ...want, ...w });
  const withManifest = (over: object) => ({ 'manifest.json': JSON.stringify({ ...manifest, ...over }) });

  it('finds nothing wrong with a good one', () => {
    expect(problems()).toEqual([]);
  });

  // Put together here, so that no file in the repository has something in it that looks like a key.
  const fake = 'A1b2C3d4E5f6G7h8I9j0'.repeat(2);
  it.each([
    ['the update check', 'fetch("https://a.test/api/version")', /update check/],
    ['the licence server', 'f("/api/license/activate")', /licence server/],
    ['the Pro server', 'f("/api/ask")', /Pro server/],
    ['an offer', 'x="Upgrade to Pro"', /offer/],
    ['the shop tag', 'x="?tag=demo-21"', /shop link/],
    ['NVIDIA’s address', 'f("https://integrate.api.nvidia.com/v1")', /NVIDIA’s address/],
    ['a model', 'x="nvidia/some-model"', /model/],
    ['AI in words', 'x="Needs NVIDIA"', /words about NVIDIA/],
    ['a message that is not there', 't("ask.tryPro")', /uses the message ask\.tryPro/],
    ['a key', `x="nvapi-${fake}"`, /looks like an NVIDIA key/],
    ['a Google key', `x="AIza${fake}"`, /looks like a Google key/],
    ['a local server', 'f("http://localhost:3000")', /localhost/],
  ])('refuses %s', (_name, code, why) => {
    const found = problems({ 'chunks/a.js': code });
    expect(found.join('\n')).toMatch(why);
    expect(found.join('\n')).not.toContain(fake);
  });

  it('refuses a wrong version, missing licences and a manifest that asks for more', () => {
    expect(problems({}, { version: '1.2.4' }).join()).toMatch(/version 1\.2\.3, not 1\.2\.4/);
    expect(problems({ 'THIRD_PARTY_LICENSES.txt': undefined }).join()).toMatch(/THIRD_PARTY_LICENSES/);
    expect(problems(withManifest({ permissions: ['storage', 'unlimitedStorage', 'tabs'] })).join()).toMatch(/permissions are/);
    expect(problems(withManifest({ optional_host_permissions: ['https://integrate.api.nvidia.com/*'] })).join()).toMatch(/optional_host_permissions/);
    expect(problems(withManifest({ content_security_policy: { extension_pages: "script-src 'self'; connect-src 'self' https://twtdash.vercel.app; " } })).join()).toMatch(/twtdash’s server/);
    const connect = (to: string) => problems(withManifest({ content_security_policy: { extension_pages: `script-src 'self'; connect-src ${to}; frame-src 'none'` } })).join();
    const ours = "'self' https://api.crossref.org https://api.datacite.org https://*.twimg.com";
    expect(connect(ours)).toBe('');
    for (const other of [`${ours} https://evil.test`, `${ours} https://integrate.api.nvidia.com`, ours.replace('api.datacite.org', '*.datacite.org'), "'self' *"]) expect(connect(other)).toMatch(/connect-src is/);
    expect(problems(withManifest({ incognito: 'spanning' })).join()).toMatch(/private windows/);
    expect(problems(withManifest({ minimum_chrome_version: undefined })).join()).toMatch(/minimum_chrome_version/);
    expect(problems({ '_locales/hi/messages.json': undefined }).join()).toMatch(/_locales\/hi/);
    expect(storeProblems(Buffer.from('no zip'), want).join()).toMatch(/can't be read/);
  });

  it('asks more of Firefox: an id, and only the data types of the build', () => {
    const gecko = { id: 'a@b', data_collection_permissions: { required: ['none'] } };
    const firefox = withManifest({ browser_specific_settings: { gecko } });
    expect(problems(firefox, { browser: 'firefox' as never })).toEqual([]);
    expect(problems({}, { browser: 'firefox' as never }).join()).toMatch(/no gecko id/);
    expect(problems(firefox, { browser: 'firefox' as never, ai: true }).join()).toMatch(/data types/);
  });
});
