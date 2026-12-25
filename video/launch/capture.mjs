#!/usr/bin/env node
/**
 * Captures the real dashboard (preview build with the demo library) as the
 * "footage" for the launch video. Run again whenever the UI changes.
 *   node video/launch/capture.mjs [--skip-build]
 * Writes PNGs to video/launch/assets.
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../apps/extension/bench/e2e/lib/browser.mjs';
import { PREVIEW_DIST } from '../../apps/extension/bench/e2e/lib/env.mjs';
import { buildPreview, serveStatic } from '../../apps/extension/bench/e2e/lib/server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.LAUNCH_ASSETS || join(here, 'assets');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

buildPreview({ skip: process.argv.includes('--skip-build') });
const server = await serveStatic(PREVIEW_DIST, Number(process.env.CAPTURE_PORT) || 5440);
const { browser, close } = await launch('launch-video');

/** [file, theme, hash, viewport height, setup] at 1920 wide. Tall shots scroll as footage. */
const SHOTS = [
  ['home-dark', 'dark', '#/home', 1080],
  ['home-light', 'light', '#/home', 1080],
  ['library-dark', 'dark', '#/library/all', 1080],
  ['library-light', 'light', '#/library/all', 1080],
  ['library-tall-dark', 'dark', '#/library/all', 4320],
  ['library-tall-light', 'light', '#/library/all', 4320],
  ['insights-dark', 'dark', '#/insights', 1080],
  ['insights-tall-dark', 'dark', '#/insights', 2600],
  ['recall-dark', 'dark', '#/recall', 1080, 'recall'],
  ['shelf-dark', 'dark', '#/shelf', 1080],
  ['shelf-tall-light', 'light', '#/shelf', 3000],
  ['ask-dark', 'dark', '#/ask', 1080],
  ['wrapped-dark', 'dark', '#/wrapped', 1080],
  ['category-dark', 'dark', '#/library/category/ai', 1080],
  ['sports-light', 'light', '#/library/category/sports', 1080],
  ['detail-dark', 'dark', '#/library/all', 1080, 'detail'],
  ['palette-dark', 'dark', '#/home', 1080, 'palette'],
  ['search-dark', 'dark', '#/library/all', 1080, 'search'],
  ['hindi-home-light', 'light', '#/home', 1080, 'hindi'],
  ['hindi-library-dark', 'dark', '#/library/all', 1080, 'hindi'],
];

try {
  for (const [name, theme, hash, height, setup] of SHOTS) {
    const page = await browser.newPage();
    // Held shots are captured at 2x so the camera can push in; tall scrolling shots stay at 1x.
    await page.setViewport({ width: 1920, height, deviceScaleFactor: height > 1080 ? 1 : 2 });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
    if (setup === 'hindi') {
      await page.evaluateOnNewDocument(() => {
        const KEY = '__twtdash_preview_storage';
        const cur = JSON.parse(localStorage.getItem(KEY) ?? '{}');
        localStorage.setItem(KEY, JSON.stringify({ ...cur, settings: { ...(cur.settings ?? {}), language: 'hi' } }));
      });
    } else {
      await page.evaluateOnNewDocument(() => {
        const KEY = '__twtdash_preview_storage';
        const cur = JSON.parse(localStorage.getItem(KEY) ?? '{}');
        if (cur.settings?.language) localStorage.setItem(KEY, JSON.stringify({ ...cur, settings: { ...cur.settings, language: 'en' } }));
      });
    }
    await page.goto(`${server.url}?demo&theme=${theme}${hash}`, { waitUntil: 'networkidle2', timeout: 120_000 });
    await page.waitForSelector('main', { timeout: 60_000 });
    await sleep(1800);
    // The sample-data banner is not part of the product story.
    await page.evaluate(() => document.querySelector('[data-demo-banner]')?.remove());
    try {
      if (setup === 'detail') {
        await page.evaluate(() => document.querySelector('main [data-id]')?.click());
        await sleep(700);
      } else if (setup === 'palette') {
        await page.keyboard.down('Control');
        await page.keyboard.press('k');
        await page.keyboard.up('Control');
        await sleep(300);
        await page.keyboard.type('design', { delay: 20 });
        await sleep(500);
      } else if (setup === 'search') {
        await page.keyboard.press('/');
        await page.keyboard.type('padhai', { delay: 20 });
        await sleep(900);
      } else if (setup === 'recall') {
        await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /start/i.test(b.textContent ?? ''))?.click());
        await sleep(900);
      }
    } catch (err) {
      console.warn(`[capture] ${name}: setup "${setup}" failed: ${err.message}`);
    }
    // Tall footage: only the sheet, and only as far as there are posts, so a scrolling camera never runs into blank space.
    const clip = height > 1080 ? await page.evaluate(() => {
      const posts = [...document.querySelectorAll('main [data-id]')].map((e) => e.getBoundingClientRect());
      if (!posts.length) return null;
      const column = new Map();
      for (const r of posts) column.set(Math.round(r.left), Math.max(column.get(Math.round(r.left)) ?? 0, r.bottom));
      const left = Math.min(...posts.map((r) => r.left)) - 16, right = Math.max(...posts.map((r) => r.right)) + 16;
      return { x: left, y: 0, width: right - left, height: Math.min(innerHeight - 24, ...column.values()) };
    }) : null;
    await page.screenshot({ path: join(OUT, `${name}.png`), ...(clip ? { clip } : {}) });
    console.log(`[capture] ${name}`);
    await page.close();
  }
} finally {
  await close();
  await server.close();
}
