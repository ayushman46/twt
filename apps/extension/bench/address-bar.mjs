#!/usr/bin/env node
/**
 * Search from the address bar ("tw"), in the REAL built extension:
 *   node bench/address-bar.mjs [--skip-build] [--posts=20000] [--old=dir of an older build]
 *
 * What is typed in the address bar cannot be automated, so the events are raised inside the background as Chrome raises
 * them, right after the background was stopped and started again. What a row says is checked by Chrome itself:
 * `omnibox.setDefaultSuggestion` refuses a description that is not proper XML. With --old, also: the permissions Chrome
 * would ask for, before and after.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { CHROME, arg } from './e2e/lib/env.mjs';
import { Suite, printTable } from './e2e/lib/harness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXT = process.env.XSIM_EXT_DIR || join(ROOT, '.output', 'chrome-mv3');
const N = Number(arg('posts', 20_000));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!arg('skip-build', false)) execSync('npx wxt build', { cwd: ROOT, stdio: 'inherit' });

const profile = mkdtempSync(join(tmpdir(), 'twtdash-bar-'));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, pipe: true, enableExtensions: true, userDataDir: profile, args: ['--no-first-run', '--host-resolver-rules=MAP * 127.0.0.1:9'] });
const suite = new Suite('address-bar');
const manifest = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8'));
try {
  const id = await browser.installExtension(EXT);
  const isWorker = (t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${id}/`);
  const page = await browser.newPage();
  await page.goto(`chrome-extension://${id}/dashboard.html#/home`, { waitUntil: 'load' });
  await sleep(1500);

  const NASTY = `<b>R&D</b> "it's" \u0007 ]]> &amp; <match>x</dim> \ud83d zebrafish 🚀`;
  await page.evaluate(
    async (n, nasty) => {
      const words = 'agents model prompt latency ship founders revenue design typography color layout react rust python database index cache growth audience launch pricing habits focus sleep protein market stocks paper physics climate career hiring remote book course guide tutorial'.split(' ');
      let s = 1337;
      const rand = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
      const rows = Array.from({ length: n }, (_, i) => {
        const at = Date.now() - i * 3_600_000;
        const author = { id: `${i % 600}`, handle: `author_${i % 600}`, name: i === 5 ? 'Eve <dim> & Co' : `Author ${i % 600}`, avatar: '', verified: false };
        const text = i === 5 ? nasty : Array.from({ length: 12 + Math.floor(rand() * 70) }, () => words[Math.floor(rand() * words.length)]).join(' ');
        return { id: String(1_800_000_000_000_000_000n - BigInt(i)), url: `https://x.com/author_${i % 600}/status/${1_800_000_000_000_000_000n - BigInt(i)}`, text, lang: 'en', createdAt: at, savedAt: at, updatedAt: at, author, media: [], links: [], mentions: [], hashtags: [], metrics: {}, sources: ['bookmark'], collections: [], tags: [], category: 'other', categorySource: 'rules', facets: [], starred: 0, read: 0, archived: 0, note: '' };
      });
      const db = await new Promise((res, rej) => Object.assign(indexedDB.open('twtdash'), { onsuccess: (e) => res(e.target.result), onerror: (e) => rej(e.target.error) }));
      for (let i = 0; i < rows.length; i += 2000) {
        const tx = db.transaction('bookmarks', 'readwrite');
        for (const r of rows.slice(i, i + 2000)) tx.objectStore('bookmarks').put(r);
        await new Promise((res, rej) => ((tx.oncomplete = res), (tx.onabort = () => rej(tx.error))));
      }
      db.close();
    },
    N,
    NASTY,
  );
  await page.goto(`chrome-extension://${id}/dashboard.html#/settings/general`, { waitUntil: 'load' });
  await sleep(1000);

  /** Stops the background and starts it again: a worker with nothing in memory. */
  const coldWorker = async () => {
    const old = browser.targets().find(isWorker);
    if (old) {
      const gone = new Promise((r) => browser.on('targetdestroyed', (t) => t === old && r()));
      // What Chrome does after 30 idle seconds.
      await (await old.worker()).close();
      await Promise.race([gone, sleep(5000)]);
      if (browser.targets().includes(old)) throw new Error('the background did not stop');
    }
    const t0 = Date.now();
    void page.evaluate(() => void chrome.runtime.sendMessage({ type: 'none' }).catch(() => undefined));
    const target = await browser.waitForTarget(isWorker, { timeout: 15_000 });
    const worker = await target.worker();
    // Chrome holds an event back until the script has run; one raised by hand would get lost.
    while (!(await worker.evaluate(() => chrome.omnibox?.onInputEntered.hasListeners()).catch(() => false))) await sleep(10);
    return { worker, startMs: Date.now() - t0 };
  };
  const ask = (worker, q, started = false) =>
    worker.evaluate(
      (text, first) =>
        new Promise((res, rej) => {
          const t0 = performance.now();
          setTimeout(() => rej(new Error('no suggestions in 20 s')), 20_000);
          if (first) chrome.omnibox.onInputStarted.dispatch();
          chrome.omnibox.onInputChanged.dispatch(text, (rows) => res({ ms: Math.round(performance.now() - t0), rows }));
        }),
      q,
      started,
    );

  await suite.check(`the first letters after a cold start find posts among ${N}`, async () => {
    const times = [];
    let start = 0;
    let next = 0;
    for (let i = 0; i < 3; i++) {
      const { worker, startMs } = await coldWorker();
      const cold = await ask(worker, 'zebrafish', true);
      if (cold.rows.length !== 1) throw new Error(`${cold.rows.length} rows`);
      const more = await ask(worker, 'typography rust');
      if (more.rows.length !== 5) throw new Error(`${more.rows.length} rows for a common search`);
      times.push(cold.ms);
      start = Math.max(start, startMs);
      next = Math.max(next, more.ms);
    }
    if (Math.max(...times) > 5000) throw new Error(`too slow: ${times} ms`);
    return { data: { coldMs: times, nextLetterMs: next, workerStartMs: start } };
  });

  await suite.check('Chrome accepts every row, and refuses the same words when they are not escaped', async () => {
    const { worker } = await coldWorker();
    const { rows } = await ask(worker, 'zebrafish', true);
    const refused = (description) =>
      worker.evaluate(async (d) => {
        try {
          await chrome.omnibox.setDefaultSuggestion({ description: d });
          return chrome.runtime.lastError?.message ?? '';
        } catch (e) {
          return String(e.message ?? e);
        }
      }, description);
    const why = await refused(rows[0].description);
    if (why) throw new Error(`refused: ${why}: ${rows[0].description}`);
    const control = await refused('<b>R&D <dim>');
    if (!control) throw new Error('Chrome took broken XML too, so this check proves nothing');
    return { data: { row: rows[0].description, control: control.slice(0, 120) } };
  });

  await suite.check('Enter opens the library with the search; on a row also the post, also after another cold start', async () => {
    await page.bringToFront();
    const enter = async (worker, content) => {
      await worker.evaluate((c) => chrome.omnibox.onInputEntered.dispatch(c, 'newForegroundTab'), content);
      const t = await browser.waitForTarget((x) => x.type() === 'page' && x.url().includes('#/library/all'), { timeout: 10_000 });
      const p = await t.page();
      await p.waitForSelector('main [data-id]', { timeout: 20_000 });
      await sleep(800);
      const got = await p.evaluate(() => ({ hash: location.hash, q: document.querySelector('main input[type="search"]')?.value, detail: document.querySelector('[data-detail]')?.innerText ?? '' }));
      await p.close();
      return got;
    };
    let { worker } = await coldWorker();
    const words = await enter(worker, 'typography rust');
    if (words.q !== 'typography rust' || words.detail) throw new Error(JSON.stringify(words));
    const { rows } = await ask(worker, 'zebrafish', true);
    const row = await enter(worker, rows[0].content);
    if (row.q !== 'zebrafish' || !row.detail.includes('zebrafish')) throw new Error(JSON.stringify(row));
    ({ worker } = await coldWorker());
    const later = await enter(worker, rows[0].content);
    if (!later.detail.includes('zebrafish')) throw new Error(JSON.stringify(later));
  });

  await suite.check('Enter uses the tab in front, or a tab behind it when the keys say so; operators and quotes arrive whole', async () => {
    const front = await browser.newPage();
    await front.goto('about:blank');
    await front.bringToFront();
    const { worker } = await coldWorker();
    const tabs = () => worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => ({ id: t.id, active: t.active })));
    const enter = (content, how) => worker.evaluate((c, h) => chrome.omnibox.onInputEntered.dispatch(c, h), content, how);
    const shows = (p, q) => p.waitForFunction((x) => document.querySelector('main input[type="search"]')?.value === x, { timeout: 15_000 }, q);
    const before = await tabs();
    const q = 'from:author_5 "zebrafish 🚀" & 100%';
    await enter(q, 'currentTab');
    await shows(front, q);
    // The dashboard is in this tab now: a second search changes it, in place.
    await enter('typography', 'currentTab');
    await shows(front, 'typography');
    const same = await tabs();
    if (same.length !== before.length) throw new Error(`${before.length} tabs before, ${same.length} after Enter`);
    await enter('rust', 'newBackgroundTab');
    await sleep(1500);
    const after = await tabs();
    const added = after.filter((t) => !same.some((s) => s.id === t.id));
    if (added.length !== 1 || added[0].active) throw new Error(`behind: ${JSON.stringify(added)}`);
    await worker.evaluate((t) => chrome.tabs.remove(t), added[0].id);
    await front.close();
  });

  await suite.check('the library does not stay in memory after the search', async () => {
    const { worker } = await coldWorker();
    const heap = async () => {
      const cdp = worker.client;
      await cdp.send('HeapProfiler.collectGarbage');
      return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1e5) / 10;
    };
    const before = await heap();
    await ask(worker, 'zebrafish', true);
    const during = await heap();
    await worker.evaluate(() => chrome.omnibox.onInputCancelled.dispatch());
    await sleep(300);
    const after = await heap();
    if (after > before + (during - before) / 4) throw new Error(`${before} → ${during} → ${after} MB`);
    return { data: { beforeMB: before, duringMB: during, afterMB: after } };
  });

  if (arg('old'))
    await suite.check('the update asks for nothing new', async () => {
      const dir = join(profile, 'asks');
      mkdirSync(dir);
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'asks', version: '1', permissions: ['management'], background: { service_worker: 'bg.js' } }));
      writeFileSync(join(dir, 'bg.js'), 'chrome.runtime.onInstalled.addListener(() => undefined);');
      writeFileSync(join(dir, 'p.html'), '');
      const other = await browser.installExtension(dir);
      const p = await browser.newPage();
      await p.goto(`chrome-extension://${other}/p.html`);
      const asks = (m) => p.evaluate((x) => chrome.management.getPermissionWarningsByManifest(JSON.stringify(x)), m);
      const old = JSON.parse(readFileSync(join(String(arg('old')), 'manifest.json'), 'utf8'));
      const [a, b, control] = [await asks(old), await asks(manifest), await asks({ ...manifest, permissions: [...manifest.permissions, 'tabs'] })];
      if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`before ${JSON.stringify(a)}, now ${JSON.stringify(b)}`);
      if (JSON.stringify(control) === JSON.stringify(b)) throw new Error('the check does not notice a new permission');
      if (manifest.omnibox?.keyword !== 'tw' || JSON.stringify({ ...old, version: '' }) === JSON.stringify({ ...manifest, version: '' })) throw new Error('not the builds to compare');
      return { data: { asks: b } };
    });
} finally {
  printTable(suite.results, 'Search from the address bar');
  for (const r of suite.results) if (r.data) console.log(r.name, JSON.stringify(r.data));
  await browser.close().catch(() => undefined);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exitCode = suite.results.some((r) => r.status === 'fail') ? 1 : 0;
}
