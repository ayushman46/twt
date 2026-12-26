#!/usr/bin/env node
/**
 * What an update does to a library that is already there, in real Chrome.
 *
 *   node bench/upgrade.mjs --from=<old build folder> --to=<new build folder> [--posts=20000]
 *
 * Installs the old build, fills its database with posts, notes, tags, collections, Recall cards, removed posts and settings, puts the new
 * build in the same folder, loads it again over the old one, and compares every record. Then the same
 * once more with the dashboard left open. Exit code 1 when anything is lost or changed.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const from = resolve(arg('from') ?? '');
const to = resolve(arg('to') ?? '.output/chrome-mv3');
const POSTS = Number(arg('posts') ?? 20_000);
for (const dir of [from, to]) if (!existsSync(join(dir, 'manifest.json'))) throw new Error(`no build in ${dir}`);
const version = (dir) => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).version;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs in a page of the extension: every row of every table, without opening a newer version of the database. */
const dump = () =>
  new Promise((done, fail) => {
    const q = indexedDB.open('twtdash');
    q.onerror = () => fail(q.error);
    q.onsuccess = async () => {
      const db = q.result;
      const out = {};
      for (const name of db.objectStoreNames)
        out[name] = await new Promise((r, no) => {
          const all = db.transaction(name).objectStore(name).getAll();
          all.onsuccess = () => r(all.result.map((x) => JSON.stringify(x)).sort());
          all.onerror = () => no(all.error);
        });
      const at = db.version;
      db.close();
      done({ at, tables: out });
    };
  });

/** Runs in a page of the extension: a library that has been used. Rows are copies of the sample posts the app itself wrote. */
const fill = async (n) => {
  const db = await new Promise((r, no) => {
    const q = indexedDB.open('twtdash');
    q.onsuccess = () => r(q.result);
    q.onerror = () => no(q.error);
  });
  const get = (name) =>
    new Promise((r) => {
      const q = db.transaction(name).objectStore(name).getAll();
      q.onsuccess = () => r(q.result);
    });
  const seeds = await get('bookmarks');
  if (!seeds.length) throw new Error('no sample posts to copy');
  const tx = db.transaction(['bookmarks', 'collections', 'recall', 'dismissed', 'syncRuns'], 'readwrite');
  const posts = tx.objectStore('bookmarks');
  for (const s of seeds) posts.delete(s.id);
  for (let i = 0; i < n; i++) {
    const seed = seeds[i % seeds.length];
    posts.put({ ...seed, id: String(4_000_000_000 + i), demo: undefined, savedAt: 1_790_000_000_000 - i * 60_000, note: i % 7 ? '' : `Note ${i}: “quoted”, हिंदी, 日本語`, tags: i % 5 ? [] : [`tag-${i % 40}`], starred: i % 11 ? 0 : 1, archived: i % 13 ? 0 : 1, collections: i % 17 ? [] : ['c-1'] });
  }
  tx.objectStore('collections').put({ id: 'c-1', name: 'Kept', createdAt: 1, updatedAt: 1 });
  for (let i = 0; i < 300; i++) tx.objectStore('recall').put({ id: String(4_000_000_000 + i * 3), due: 1_795_000_000_000 + i * 3_600_000, interval: 3, ease: 2.5, reps: 2, lapses: i % 2, state: 'review', lastReviewedAt: 1_794_000_000_000, lastRating: 'good' });
  for (let i = 0; i < 200; i++) tx.objectStore('dismissed').put({ id: String(5_000_000_000 + i), sources: ['bookmark'], at: 1_794_000_000_000 });
  tx.objectStore('syncRuns').put({ id: 'run-1', source: 'bookmark', mode: 'full', startedAt: 1_794_000_000_000, finishedAt: 1_794_000_100_000, found: n, added: n, status: 'done', ended: true });
  await new Promise((r, no) => {
    tx.oncomplete = r;
    tx.onerror = () => no(tx.error);
  });
  db.close();
};

let failed = 0;
for (const open of [false, true]) {
  const work = mkdtempSync(join(tmpdir(), 'twtdash-upgrade-'));
  const folder = join(work, 'extension');
  cpSync(from, folder, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, pipe: true, enableExtensions: true, userDataDir: join(work, 'profile'), args: ['--no-first-run'] });
  const label = open ? 'with the dashboard open' : 'with no page open';
  try {
    const id = await browser.installExtension(folder);
    const page = async (path) => {
      const p = await browser.newPage();
      p.errors = [];
      p.on('pageerror', (e) => p.errors.push(String(e)));
      await p.goto(`chrome-extension://${id}/${path}`);
      return p;
    };
    let app = await page('dashboard.html#/welcome');
    await app.waitForFunction(() => [...document.querySelectorAll('main button')].some((b) => /explore/i.test(b.textContent)), { timeout: 20_000 });
    await app.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /explore/i.test(b.textContent)).click());
    // The app opens a tab of its own when it is installed, and may show the samples there: wait for the rows instead.
    for (let i = 0; (await app.evaluate(dump)).tables.bookmarks?.length < 20; i++) {
      if (i > 40) throw new Error('the sample posts were not written');
      await sleep(500);
    }
    await sleep(1500);
    await app.evaluate(fill, POSTS);
    await app.evaluate(() => chrome.storage.local.get().then((s) => chrome.storage.local.set({ settings: { ...s.settings, theme: 'light', view: 'list' } })));
    const before = await app.evaluate(dump);
    const settings = await app.evaluate(() => chrome.storage.local.get('settings').then((s) => s.settings));
    const pages = (await browser.pages()).filter((p) => p.url().startsWith('chrome-extension:'));
    if (open) await app.goto(`chrome-extension://${id}/dashboard.html#/library/all`);
    else for (const p of pages) await p.goto('about:blank');

    // Chrome swaps the files and starts the extension again.
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    cpSync(to, folder, { recursive: true });
    const t0 = Date.now();
    // The same folder has the same id, so this is an update: the data stays.
    if ((await browser.installExtension(folder)) !== id) throw new Error('the new build got another id');
    await sleep(2500);
    app = await page('dashboard.html#/library/all');
    await app.waitForSelector('main [data-id]', { timeout: 60_000 });
    const seconds = (Date.now() - t0 - 2500) / 1000;
    await sleep(3000);
    const now = await app.evaluate(() => chrome.runtime.getManifest().version);
    if (now !== version(to)) throw new Error(`Chrome still runs ${now}`);
    const after = await app.evaluate(dump);
    const problems = app.errors.map((e) => `error on the page: ${e}`);
    for (const [name, rows] of Object.entries(before.tables)) {
      const has = new Set(after.tables[name] ?? []);
      const lost = rows.filter((r) => !has.has(r));
      if (lost.length) problems.push(`${name}: ${lost.length} of ${rows.length} rows are gone or changed, such as ${lost[0].slice(0, 160)}`);
    }
    const kept = await app.evaluate(() => chrome.storage.local.get('settings').then((s) => s.settings));
    for (const k of Object.keys(settings)) if (JSON.stringify(kept[k]) !== JSON.stringify(settings[k])) problems.push(`setting ${k}: ${JSON.stringify(settings[k])} became ${JSON.stringify(kept[k])}`);
    const counts = Object.entries(after.tables).map(([n, r]) => `${n} ${r.length}`).join(', ');
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${version(from)} → ${now}, ${label}: database ${before.at} → ${after.at}, first posts after ${seconds.toFixed(1)} s (${counts})`);
    for (const p of problems) console.log(`     ${p}`);
    failed += problems.length;
  } catch (e) {
    failed++;
    const shown = await Promise.all((await browser.pages()).map((p) => p.evaluate(() => `${location.href}: ${document.body?.innerText.replace(/\s+/g, ' ').slice(0, 300)}`).catch(() => p.url())));
    console.log(`FAIL ${label}: ${e.message}\n     ${shown.join('\n     ')}`);
  } finally {
    await browser.close();
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}
process.exit(failed ? 1 : 0);
