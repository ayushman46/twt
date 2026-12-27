import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { storeFlags, storeVite } from './scripts/store-flags.mjs';

/** A build for the extension stores (WXT_STORE=1, see scripts/store-flags.mjs; `npm run zip:store` makes and checks both). */
const flags = storeFlags();
/** Its own folder and file names: it never takes the place of the build for the website. */
const storeName = flags.ai ? 'store-ai' : 'store';

/** Where shipped builds send license checks and Pro AI requests (BRAND.website). */
const PRODUCTION_API = 'https://twtdash.vercel.app';

/**
 * What the extension's own pages may load. Pictures and videos come from X only, also those of posts that a shared
 * backup brought in (lib/format isXMedia). Any new host the dashboard talks to has to be added here.
 */
const contentSecurityPolicy = (apiBase = PRODUCTION_API) => {
  // Crossref and DataCite: "Look up authors" on the Shelf (lib/paper-lookup.ts). Both answer any origin, so no host permission.
  const hosts = [!flags.store ? new URL(apiBase).origin : '', flags.ai ? 'https://integrate.api.nvidia.com' : '', 'https://api.crossref.org', 'https://api.datacite.org', 'https://*.twimg.com'].filter(Boolean);
  return [
    "default-src 'self'",
    "script-src 'self'",
    "object-src 'none'",
    // Toasts, charts and Wrapped set inline styles.
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    // blob: is the preview of the share card.
    "img-src 'self' data: blob: https://*.twimg.com",
    "media-src 'self' blob: https://*.twimg.com",
    // twimg: the share card draws avatars.
    `connect-src 'self' ${hosts.join(' ')}`,
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
};

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  // MV3 everywhere (Firefox supports MAIN-world content scripts in MV3 from 128).
  manifestVersion: 3,
  ...(flags.store ? { outDirTemplate: `${storeName}-{{browser}}-mv{{manifestVersion}}` } : {}),
  // Firefox review needs buildable sources, including the shared package.
  zip: {
    ...(flags.store ? { artifactTemplate: `twtdash-${storeName}-{{packageVersion}}-{{browser}}.zip`, sourcesTemplate: `twtdash-${storeName}-{{packageVersion}}-sources.zip` } : {}),
    sourcesRoot: fileURLToPath(new URL('../..', import.meta.url)),
    includeSources: ['apps/extension/**', 'packages/shared/**', 'package.json', 'README.md', 'LICENSE'],
    // Local build output, benchmark browser profiles and results are not part of the source.
    excludeSources: [
      '**/node_modules/**', '**/.output/**', '**/.wxt/**', '**/preview/dist/**', '**/bench/.profile/**', '**/bench/results/**',
      // Never hand a signing key, a packed build or a network recording to a store reviewer.
      '**/*.{pem,key,p12,pfx,crx,har}',
    ],
  },
  hooks: {
    // Without AI in the build, the store's own line does not mention it either.
    'build:publicAssets': (_wxt, files) => {
      if (flags.ai) return;
      for (const [i, f] of files.entries()) {
        if (!('absoluteSrc' in f) || !/_locales[\\/]\w+[\\/]messages\.json$/.test(f.relativeDest)) continue;
        const messages = JSON.parse(readFileSync(f.absoluteSrc, 'utf8')) as Record<string, { message: string }>;
        messages.extDescription!.message = messages.extDescription!.message.replace(/ AI [^.।]+[.।]$/, '');
        files[i] = { relativeDest: f.relativeDest, contents: JSON.stringify(messages, null, 2) };
      }
    },
    // A leftover .env must not point a release at a test server. This can't be a plain check at the top of
    // the file: WXT reads .env after it has loaded this config. `wxt dev` may use any server.
    'config:resolved': (wxt) => {
      const base = process.env.WXT_API_BASE?.trim().replace(/\/$/, '');
      if (wxt.config.mode === 'production' && base && base !== PRODUCTION_API) {
        throw new Error(`WXT_API_BASE is ${base}. A production build must use ${PRODUCTION_API}: remove WXT_API_BASE from apps/extension/.env.`);
      }
      const now = storeFlags();
      if (now.store !== flags.store || now.ai !== flags.ai || now.pro !== flags.pro) throw new Error('WXT_STORE and WXT_STORE_AI have to be set in the environment, not in a .env file: that is read too late to give the build its own name.');
    },
  },
  modules: ['@wxt-dev/module-react'],
  vite: () => {
    const store = storeVite(flags);
    return { define: store.define, plugins: [tailwindcss(), ...store.plugins] };
  },
  manifest: ({ browser, command }) => ({
    name: '__MSG_extName__',
    default_locale: 'en',
    short_name: 'twtdash',
    description: '__MSG_extDescription__',
    // What is bookmarked in a private window must not end up in the permanent library.
    incognito: 'not_allowed',
    // AbortSignal.any (lib/ai-config.ts) needs Chrome 116. Firefox has its own field for the oldest version, below.
    ...(browser === 'firefox' ? {} : { minimum_chrome_version: '116' }),
    permissions: ['storage', 'unlimitedStorage'],
    host_permissions: ['https://x.com/*', 'https://twitter.com/*'],
    ...(flags.ai ? { optional_host_permissions: ['https://integrate.api.nvidia.com/*'] } : {}),
    // `wxt dev` needs its own server and sets its own policy.
    ...(command === 'build' ? { content_security_policy: { extension_pages: contentSecurityPolicy(process.env.WXT_API_BASE?.trim() || undefined) } } : {}),
    action: {
      default_title: 'twtdash',
    },
    // "tw", a space and some words in the address bar (src/lib/address-bar.ts). Asks for no permission.
    omnibox: { keyword: 'tw' },
    commands: {
      'open-dashboard': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: '__MSG_openDashboard__',
      },
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'twtdash@twtdash.app',
              // The first version that asks people itself before the data below is sent (see aiPermissions in src/lib/ai-config.ts).
              strict_min_version: '140.0',
              // Nothing is sent on its own. AI asks for these when it is turned on; "Look up authors" sends the DOIs of papers, and says so beside its button.
              data_collection_permissions: { required: ['none'], ...(flags.ai ? { optional: ['websiteContent', 'personalCommunications', 'authenticationInfo'] } : {}) },
            },
          },
        }
      : {}),
  }),
});
