import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

/** Where shipped builds send license checks and Pro AI requests (BRAND.website). */
const PRODUCTION_API = 'https://twtdash.vercel.app';

/**
 * What the extension's own pages may load. Pictures and videos come from X only, also those of posts that a shared
 * backup brought in (lib/format isXMedia). Any new host the dashboard talks to has to be added here.
 */
const contentSecurityPolicy = (apiBase = PRODUCTION_API) =>
  [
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
    `connect-src 'self' ${new URL(apiBase).origin} https://integrate.api.nvidia.com https://*.twimg.com`,
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  // MV3 everywhere (Firefox supports MAIN-world content scripts in MV3 from 128).
  manifestVersion: 3,
  // Firefox review needs buildable sources, including the shared package.
  zip: {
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
    // A leftover .env must not point a release at a test server. This can't be a plain check at the top of
    // the file: WXT reads .env after it has loaded this config. `wxt dev` may use any server.
    'config:resolved': (wxt) => {
      const base = process.env.WXT_API_BASE?.trim().replace(/\/$/, '');
      if (wxt.config.mode === 'production' && base && base !== PRODUCTION_API) {
        throw new Error(`WXT_API_BASE is ${base}. A production build must use ${PRODUCTION_API}: remove WXT_API_BASE from apps/extension/.env.`);
      }
    },
  },
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: ({ browser, command }) => ({
    name: 'twtdash — X Bookmarks Organizer',
    short_name: 'twtdash',
    description:
      'Sync, auto-categorize and beautifully browse your X (Twitter) bookmarks. Local-first, instant search, collections, tags and insights.',
    permissions: ['storage', 'unlimitedStorage'],
    host_permissions: ['https://x.com/*', 'https://twitter.com/*'],
    optional_host_permissions: ['https://integrate.api.nvidia.com/*'],
    // `wxt dev` needs its own server and sets its own policy.
    ...(command === 'build' ? { content_security_policy: { extension_pages: contentSecurityPolicy(process.env.WXT_API_BASE?.trim() || undefined) } } : {}),
    action: {
      default_title: 'twtdash',
    },
    commands: {
      'open-dashboard': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Open the twtdash dashboard',
      },
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'twtdash@twtdash.app',
              // The first version that asks people itself before the data below is sent (see aiPermissions in src/lib/ai-config.ts).
              strict_min_version: '140.0',
              // Nothing leaves the browser unless the user opts into AI features.
              data_collection_permissions: { required: ['none'], optional: ['websiteContent', 'authenticationInfo'] },
            },
          },
        }
      : {}),
  }),
});
