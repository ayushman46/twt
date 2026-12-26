/**
 * `npm run preview:ui` — runs the dashboard and popup in a normal browser tab
 * with a fake extension API and optional sample data (?demo). Used for UI
 * work and store screenshots; not part of the extension build.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type ViteDevServer } from 'vite';
import { storeFlags, storeVite } from './scripts/store-flags.mjs';

/** WXT_STORE=1: what the build for the extension stores looks like. */
const store = storeVite(storeFlags());

/** The preview has its own public folder; the sample pictures come from the extension's. */
const demoPictures = {
  name: 'demo-pictures',
  configureServer(server: ViteDevServer) {
    server.middlewares.use('/demo', (req, res, next) => {
      const name = /^\/([\w-]+\.webp)$/.exec((req.url ?? '').split('?')[0]!)?.[1];
      if (!name || !existsSync(r(`./public/demo/${name}`))) return next();
      res.setHeader('content-type', 'image/webp');
      res.end(readFileSync(r(`./public/demo/${name}`)));
    });
  },
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: Uint8Array }) => unknown }) {
    for (const f of readdirSync(r('./public/demo'))) this.emitFile({ type: 'asset', fileName: `demo/${f}`, source: readFileSync(r(`./public/demo/${f}`)) });
  },
};

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: r('./preview'),
  // Parallel dev servers (one per contributor/agent) each need their own dep-optimizer cache.
  cacheDir: process.env.VITE_CACHE_DIR || r('./node_modules/.vite'),
  define: store.define,
  plugins: [react(), tailwindcss(), demoPictures, ...store.plugins],
  resolve: {
    alias: [
      { find: /^wxt\/browser$/, replacement: r('./preview/browser-shim.ts') },
      { find: /^@wxt-dev\/browser$/, replacement: r('./preview/browser-shim.ts') },
      { find: /^@\//, replacement: r('./src') + '/' },
    ],
  },
  server: { port: 5199, strictPort: true },
  build: { target: 'esnext' },
});
