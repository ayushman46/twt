#!/usr/bin/env node
/**
 * End-to-end test of the REAL built extension against a simulated x.com.
 *   node bench/x-sim/run.mjs [--skip-build] [--headful]
 *
 * Builds the Chrome MV3 extension, installs it into Chrome, maps x.com to the
 * local simulator (bench/x-sim/server.mjs) and checks the whole pipeline:
 * MAIN-world capture (fetch + XHR) → bridge → service worker → IndexedDB →
 * dashboard and popup. Writes bench/results/x-sim.json; exits 1 on failure.
 *
 * It follows a first-time user: Welcome → first import, interrupted (X tab
 * closed) → Resume import, paused while the X tab is hidden → finished. Then
 * quick sync, rate limits, live capture, un-bookmarking, being logged out, an
 * account without bookmarks, and sample posts that make way for the real ones.
 * At every step the dashboard and popup must say what is true: never
 * "Synced" or "up to date" for a run that stopped, failed or didn't finish.
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { RESULTS_DIR, SCRATCH } from '../e2e/lib/env.mjs';
import { Suite, printTable, summarize } from '../e2e/lib/harness.mjs';
import { startSim } from './server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = resolve(here, '../..');
// XSIM_EXT_DIR: test a copy of the build, so that another build can't replace it halfway (with --skip-build).
const EXT_DIR = process.env.XSIM_EXT_DIR || join(EXT_ROOT, '.output', 'chrome-mv3');
const PORT = Number(process.env.XSIM_PORT) || 8443;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);

if (!args.includes('--skip-build')) {
  console.log('[x-sim] building the extension…');
  execSync('npx wxt build', { cwd: EXT_ROOT, stdio: 'inherit' });
}

const sim = await startSim(PORT, join(SCRATCH, 'x-sim'));
const profile = mkdtempSync(join(tmpdir(), 'twtdash-xsim-'));
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: !args.includes('--headful'),
  pipe: true,
  enableExtensions: true,
  userDataDir: profile,
  args: [`--host-resolver-rules=MAP x.com 127.0.0.1:${PORT},MAP twitter.com 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-first-run', '--window-size=1280,900'],
});

const suite = new Suite('x-sim');
const errors = [];
const watch = (page, label) => {
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|pbs\.twimg\.com|ERR_CERT|net::ERR/.test(m.text())) errors.push(`${label} console: ${m.text().slice(0, 300)}`);
  });
};

/** Read a whole IndexedDB store from an extension page. */
const idb = (page, store) =>
  page.evaluate(
    (s) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('twtdash');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains(s)) return res([]);
          const q = db.transaction(s).objectStore(s).getAll();
          q.onsuccess = () => {
            res(q.result);
            db.close();
          };
          q.onerror = () => rej(q.error);
        };
      }),
    store,
  );
const storageGet = (page, key) => page.evaluate((k) => chrome.storage.local.get(k).then((o) => o[k]), key);
const sendMsg = (page, msg) => page.evaluate((m) => chrome.runtime.sendMessage(m), msg);
async function until(fn, { timeout = 60_000, every = 400, what = 'condition' } = {}) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    last = await fn();
    if (last) return last;
    await sleep(every);
  }
  throw new Error(`timed out waiting for ${what}`);
}
/** Wait until the sync run started after `since` has finished; returns the final state. */
const syncDone = (page, since, timeout = 180_000) =>
  until(
    async () => {
      const s = await storageGet(page, 'syncState');
      return s && (s.startedAt ?? 0) >= since && ['done', 'stopped', 'error'].includes(s.status) ? s : null;
    },
    { timeout, what: 'sync to finish' },
  );

/** Text of an extension page, and the sync status it shows (see SyncControl: data-sync-status / data-sync). */
const pageText = (page) => page.evaluate(() => document.body.innerText);
const syncUi = (page) =>
  page.evaluate(() => ({
    status: [...document.querySelectorAll('[data-sync-status]')].map((e) => `${e.getAttribute('data-sync-status')}: ${e.textContent.trim()}`),
    button: [...document.querySelectorAll('[data-sync]')].map((e) => `${e.getAttribute('data-sync')}: ${e.querySelector('button')?.textContent.trim()}`),
    notice: [...document.querySelectorAll('[data-sync-notice]')].map((e) => `${e.getAttribute('data-sync-notice')}: ${e.textContent.trim()}`),
    // Everything the page says about syncing: status lines, the Sync button, notices and toasts.
    claims: [...document.querySelectorAll('[data-sync-status], [data-sync], [data-sync-notice], [data-sonner-toast]')].map((e) => e.textContent.trim()).join(' | '),
    text: document.body.innerText,
  }));
/** A claim of success: "Synced 2m ago", "up to date", "All bookmarks synced". */
const CLAIMS_SUCCESS = /\bsynced\b(?! yet)|up to date/i;
const claimsSuccess = (text) => CLAIMS_SUCCESS.test(text.replace(/not synced yet/gi, ''));
/** Click the first visible button whose text matches, inside `scope`. */
async function clickButton(page, re, scope = 'body') {
  const ok = await page.evaluate(
    (src, sel) => {
      const rx = new RegExp(src, 'i');
      const b = [...document.querySelectorAll(`${sel} button`)].find((el) => rx.test(el.textContent ?? '') && el.getClientRects().length);
      b?.click();
      return !!b;
    },
    re.source,
    scope,
  );
  if (!ok) throw new Error(`no button matching ${re} in ${scope}`);
}
/** Open x.com tabs, without attaching to them. */
const xTabs = () => browser.targets().filter((t) => t.type() === 'page' && /^https:\/\/(x|twitter)\.com\//.test(t.url()));
/**
 * Text of the on-page twtdash card. It lives in a closed shadow root, which only
 * the DevTools protocol can read; used after a run has finished.
 */
async function overlayText(target) {
  const session = await target.createCDPSession();
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    let host = null;
    const find = (n) => {
      if (n.localName === 'twtdash-ui') host = n;
      for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) find(c);
    };
    find(root);
    if (!host) return null;
    const out = [];
    const walk = (n) => {
      if (n.localName === 'style') return;
      if (n.nodeType === 3 && n.nodeValue.trim()) out.push(n.nodeValue.trim());
      for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) walk(c);
    };
    walk(host);
    const at = (host.attributes ?? []).indexOf('data-sync');
    return { state: at < 0 ? null : host.attributes[at + 1], text: out.join(' | ') };
  } finally {
    await session.detach().catch(() => undefined);
  }
}

let extId = '';
let dash;
// Don't attach to the sync tabs the extension opens while they run: attaching a debugger
// session to an extension-created tab can stall it. Their errors are collected at the end.

try {
  await suite.check('the built extension installs and its service worker starts', async () => {
    extId = await browser.installExtension(EXT_DIR);
    const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith(`chrome-extension://${extId}/`), { timeout: 20_000 });
    const worker = await sw.worker();
    worker?.on('console', (m) => m.type() === 'error' && errors.push(`service worker: ${m.text().slice(0, 300)}`));
    return { data: { extId } };
  });

  await suite.check('a new install lands on the Welcome screen with an empty library', async () => {
    dash = await browser.newPage();
    watch(dash, 'dashboard');
    await dash.setViewport({ width: 1440, height: 900 });
    // Where the extension sends a new user (background: onInstalled).
    await dash.goto(`chrome-extension://${extId}/dashboard.html#/welcome`, { waitUntil: 'domcontentloaded' });
    await dash.waitForFunction(() => document.querySelector('#root')?.children.length > 0, { timeout: 20_000 });
    await until(async () => (await dash.$('main input[type="file"]')) && /Sync bookmarks/.test(await pageText(dash)), { what: 'welcome screen' });
    const rows = await idb(dash, 'bookmarks');
    if (rows.length) throw new Error(`library should start empty, has ${rows.length}`);
    const text = await pageText(dash);
    if (!/never asks for your X password/i.test(text)) throw new Error('Welcome does not say that twtdash never asks for the X password');
    if (!(await dash.$('main a[href$="/privacy#permissions"]'))) throw new Error('"Private by design" does not link to /privacy#permissions');
    if (claimsSuccess((await syncUi(dash)).claims)) throw new Error('a fresh install already claims to be synced');
  });

  await suite.check('the built pages are set in Geist at 16px, in English and Hindi', async () => {
    // Chrome styles the body of extension pages itself (Segoe UI, 75%): only the built extension shows whether ours wins.
    const popup = await browser.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    await popup.waitForSelector('#root main', { timeout: 20_000 });
    const font = (page) => page.evaluate(() => ({ family: getComputedStyle(document.body).fontFamily, size: getComputedStyle(document.body).fontSize, h1: getComputedStyle(document.querySelector('h1')).fontFamily }));
    const seen = {};
    try {
      for (const [label, page] of [['dashboard', dash], ['popup', popup]]) {
        for (const lang of ['en', 'hi']) {
          await page.evaluate((l) => (document.documentElement.lang = l), lang);
          const f = (seen[`${label}/${lang}`] = await font(page));
          for (const family of [f.family, f.h1]) if (!/^["']?Geist Variable/.test(family)) throw new Error(`${label} (${lang}) is set in ${family}`);
          if (f.size !== '16px') throw new Error(`${label} (${lang}) has a base size of ${f.size}`);
        }
        await page.evaluate(() => (document.documentElement.lang = 'en'));
      }
    } finally {
      await popup.close();
    }
    return { data: seen };
  });

  await suite.check('before the agreement nothing from X is kept: no posts, no account, no sync', async () => {
    if ((await storageGet(dash, 'captureConsentAt')) !== undefined) throw new Error('a new install already has an agreement stored');
    if (!(await dash.$('main [data-consent-text]'))) throw new Error('Welcome does not say what twtdash saves');
    // The bookmarks page, scrolled by hand, and a bookmark made there. Someone on that page also claims the agreement was given.
    const x = await browser.newPage();
    await x.goto('https://x.com/i/bookmarks', { waitUntil: 'load' });
    await sleep(2500);
    const loaded = sim.state.requests.length;
    if (!loaded) throw new Error('X loaded no posts: nothing was tried');
    await x.evaluate(() => {
      window.postMessage({ source: 'twtdash:bridge', consent: true }, location.origin);
    });
    await x.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await sleep(2500);
    // Nor does asking the background help.
    const asked = await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'quick' });
    if (asked?.ok || !asked?.needsConsent) throw new Error(`a sync was started: ${JSON.stringify(asked)}`);
    await x.close();
    const rows = await idb(dash, 'bookmarks');
    if (rows.length) throw new Error(`${rows.length} posts were stored`);
    const kept = await dash.evaluate(() => chrome.storage.local.get(null));
    if (kept.viewer) throw new Error('the X account was stored');
    if (kept.captureConsentAt) throw new Error('something on the page gave the agreement');
    if (['running', 'paused', 'done'].includes(kept.syncState?.status)) throw new Error(`sync state is ${kept.syncState.status}`);
    return { data: { requestsOnX: sim.state.requests.length, stored: Object.keys(kept) } };
  }, { timeout: 60_000 });

  let expected = sim.expected();
  let firstSync;
  let imported = 0;
  await suite.check('first import interrupted (X tab closed): shown as interrupted with "Resume import", never as synced', async () => {
    sim.state.delay = 1500; // slow X down so there is time to interrupt
    const since = Date.now();
    await clickButton(dash, /^\s*Sync bookmarks\s*$/, 'main');
    const running = await until(
      async () => {
        const st = await storageGet(dash, 'syncState');
        return st && st.status === 'running' && st.found >= 20 && st.found < expected.length ? st : null;
      },
      { what: 'the first posts to arrive', timeout: 60_000, every: 150 },
    );
    if (running.mode !== 'full') throw new Error(`the first sync must be a full import, was ${running.mode}`);
    // The user closes the X tab mid-import.
    await dash.evaluate((id) => chrome.tabs.remove(id), running.tabId);
    const st = await syncDone(dash, since, 30_000);
    sim.state.delay = 0;
    if (st.status !== 'stopped' || st.reason !== 'tabClosed') throw new Error(`expected stopped/tabClosed, got ${st.status}/${st.reason}`);
    const rows = await idb(dash, 'bookmarks');
    imported = rows.length;
    if (!imported || imported >= expected.length) throw new Error(`expected a partial import, stored ${imported} of ${expected.length}`);
    const last = await storageGet(dash, 'lastSync');
    if (last?.bookmark) throw new Error('an interrupted import was recorded as a successful sync (lastSync)');
    const backfill = await storageGet(dash, 'backfill');
    if (!backfill?.bookmark?.startedAt || backfill.bookmark.completedAt) throw new Error(`first import should be "started, not complete": ${JSON.stringify(backfill)}`);

    await dash.bringToFront();
    const ui = await until(async () => {
      const u = await syncUi(dash);
      return u.notice.some((n) => n.startsWith('interrupted')) ? u : null;
    }, { what: 'the dashboard to show the interruption', timeout: 10_000 });
    if (!/Bookmark import not finished — the X tab was closed/.test(ui.text)) throw new Error(`dashboard should say "Bookmark import not finished — the X tab was closed"; shows: ${ui.notice.join(' / ')}`);
    if (!/Resume import/.test(ui.text)) throw new Error('no "Resume import" button');
    if (claimsSuccess(ui.claims)) throw new Error(`dashboard claims success after an interrupted import: ${ui.claims}`);
    if (/sample data/i.test(await dash.evaluate(() => [...document.querySelectorAll('main button')].map((b) => b.textContent).join('|')))) throw new Error('"Explore sample data" is still offered although real posts exist');

    const popup = await browser.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    const pui = await until(async () => {
      const u = await syncUi(popup);
      return u.status.length && /Resume import/.test(u.text) ? u : null;
    }, { what: 'the popup to show the interruption', timeout: 10_000 });
    await popup.close();
    if (!pui.status[0].startsWith('interrupted')) throw new Error(`popup status: ${pui.status[0]}`);
    if (claimsSuccess(pui.text)) throw new Error('popup claims success after an interrupted import');
    return { data: { imported, of: expected.length, status: ui.notice[0] } };
  }, { timeout: 120_000 });

  await suite.check('Sync during an unfinished import is forced to a full import', async () => {
    // Ask for a quick sync, as the on-page Sync button and the popup do: it must not stop at the posts already here.
    const since = Date.now();
    const res = await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'quick' });
    if (!res?.ok || res.mode !== 'full') throw new Error(`a quick sync was accepted before the first import finished: ${JSON.stringify(res)}`);
    await until(async () => (await storageGet(dash, 'syncState'))?.status === 'running', { what: 'the run to start', timeout: 30_000, every: 150 });
    await sendMsg(dash, { type: 'sync/stop' });
    const st = await syncDone(dash, since, 30_000);
    if (st.status !== 'stopped' || st.reason !== 'userStopped') throw new Error(`expected stopped/userStopped, got ${st.status}/${st.reason}`);
    const ui = await syncUi(dash);
    if (claimsSuccess(ui.claims) || !/Resume import/.test(ui.text)) throw new Error(`after Stop the dashboard should still offer "Resume import": ${ui.notice.join(' / ')}`);
    return { data: { xTabs: xTabs().length } };
  }, { timeout: 90_000 });

  let syncTabId;
  await suite.check('Resume import: paused while the X tab is hidden, then finishes with every bookmark and leaves Welcome', async () => {
    // The run stopped in the check before may have had one more page on its way: what counts is what is here now.
    await sleep(1000);
    imported = (await idb(dash, 'bookmarks')).length;
    sim.state.delay = 1500;
    const since = Date.now();
    const before = sim.state.requests.length;
    const tabsBefore = xTabs().length;
    await dash.bringToFront();
    await clickButton(dash, /Resume import/, 'main');
    const running = await until(
      async () => {
        const st = await storageGet(dash, 'syncState');
        return st && (st.startedAt ?? 0) >= since && st.status === 'running' && st.found >= 20 ? st : null;
      },
      { what: 'the resumed import to run', timeout: 60_000, every: 150 },
    );
    syncTabId = running.tabId;
    if (running.mode !== 'full') throw new Error(`Resume import ran a ${running.mode} sync`);
    if (xTabs().length !== tabsBefore) throw new Error(`Resume opened another X tab (${tabsBefore} → ${xTabs().length}) instead of reusing the one twtdash had opened`);

    // The user switches back to the dashboard: X stops loading in a hidden tab.
    await dash.evaluate(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }));
    const paused = await until(async () => {
      const st = await storageGet(dash, 'syncState');
      return st.status === 'paused' ? st : null;
    }, { what: 'the run to be reported as paused', timeout: 20_000, every: 150 });
    await sleep(4000);
    const still = await storageGet(dash, 'syncState');
    if (still.status !== 'paused') throw new Error(`a hidden sync tab should stay paused, is ${still.status}`);
    if (still.found > paused.found + sim.PAGE) throw new Error(`the run kept scrolling while paused (${paused.found} → ${still.found})`);
    const ui = await syncUi(dash);
    if (!/Paused — keep the X tab in front/.test(ui.text)) throw new Error(`dashboard does not say the sync is paused: ${ui.notice.join(' / ')}`);
    if (claimsSuccess(ui.claims)) throw new Error(`dashboard claims success while the import is paused: ${ui.claims}`);
    const popup = await browser.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    const ptext = await until(async () => {
      const t = await pageText(popup);
      return /Show X tab/.test(t) ? t : null;
    }, { what: 'the popup', timeout: 10_000 });
    await popup.close();
    if (!/Paused — keep the X tab in front/.test(ptext) || claimsSuccess(ptext)) throw new Error(`popup does not show the paused state: ${ptext.slice(0, 160)}`);

    // "Go to X tab" brings it back and the import continues.
    await dash.bringToFront();
    await until(async () => (await storageGet(dash, 'syncState')).status === 'paused' && (await syncUi(dash)).text.includes('Go to X tab'), { what: 'the paused state', timeout: 20_000, every: 150 });
    await clickButton(dash, /Go to X tab/, 'main');
    await until(async () => (await storageGet(dash, 'syncState')).status === 'running', { what: 'the run to continue', timeout: 20_000, every: 150 });
    sim.state.delay = 0;
    firstSync = await syncDone(dash, since);
    if (firstSync.status !== 'done') throw new Error(`sync ended ${firstSync.status} (${firstSync.reason ?? 'no reason'})`);
    if (!firstSync.ended) throw new Error('the import finished without reaching the end of the timeline');
    const rows = await idb(dash, 'bookmarks');
    const ids = new Set(rows.map((b) => b.id));
    const missing = expected.filter((p) => !ids.has(p.id));
    if (missing.length) throw new Error(`${missing.length} bookmarks missing, e.g. ${missing.slice(0, 3).map((p) => p.id).join(', ')}`);
    if (rows.length !== expected.length) throw new Error(`stored ${rows.length}, expected ${expected.length} (tombstones must be skipped)`);
    // The run's own counters must match what was stored (guards the start-of-sync race).
    if (firstSync.found !== rows.length || firstSync.added !== rows.length - imported) throw new Error(`sync reported found ${firstSync.found} / added ${firstSync.added}, but stored ${rows.length} (${imported} were there before)`);
    const backfill = await storageGet(dash, 'backfill');
    const last = await storageGet(dash, 'lastSync');
    if (!backfill?.bookmark?.completedAt || !last?.bookmark) throw new Error('a finished import was not recorded as complete');

    // K-08: the Welcome screen gives way to the library, which now says "Synced".
    await dash.bringToFront();
    await dash.waitForFunction(() => location.hash === '#/home', { timeout: 15_000 }).catch(() => {
      throw new Error('still on the Welcome screen after the first successful sync');
    });
    const done = await until(async () => {
      const u = await syncUi(dash);
      return u.status.some((x) => x.startsWith('synced')) ? u : null;
    }, { what: 'the dashboard to say Synced', timeout: 15_000 });
    if (/interrupted|import not finished|Resume import/.test(done.text)) throw new Error('dashboard still talks about an interrupted import');
    const card = await overlayText(xTabs()[0]);
    if (card?.state !== 'done' || !/All bookmarks synced/.test(card.text) || !/Search your bookmarks/.test(card.text)) throw new Error(`the card on X should say "All bookmarks synced" and offer "Search your bookmarks": ${JSON.stringify(card)}`);
    if (/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(card.text)) throw new Error(`emoji in the on-page card: ${card.text}`);
    // Home, where that button leads, helps with a first search.
    // It comes once: with two dashboards open (this one and the one of the install), in whichever drew Home first.
    const helped = await until(async () => {
      for (const p of (await browser.pages()).filter((x) => x.url().includes('/dashboard.html'))) if (await p.$('[data-first-find]')) return p === dash ? 'this tab' : 'the tab of the install';
      return null;
    }, { what: 'Home to help with a first search after the first import', timeout: 10_000 });
    const pages = sim.state.requests.slice(before).filter((r) => r.includes('/Bookmarks')).length;
    return { data: { stored: rows.length, helped, pages, found: firstSync.found, added: firstSync.added, resumedFrom: imported, seconds: Math.round((Date.now() - since) / 1000) } };
  }, { timeout: 260_000 });

  await suite.check('"See N new bookmarks" opens the whole library with the search cleared', async () => {
    // Any open dashboard may answer the button, and the one opened by the installation can still be there.
    for (const p of await browser.pages()) if (p !== dash && p.url().includes('/dashboard.html')) await p.close();
    await dash.evaluate(() => (location.hash = '#/library/all?q=zzzznomatch'));
    await until(() => dash.evaluate(() => document.querySelectorAll('main [data-id]').length === 0 && [...document.querySelectorAll('main input')].some((i) => i.value === 'zzzznomatch')), { what: 'a search with no results', timeout: 15_000 });
    // What the button on X sends.
    await sendMsg(dash, { type: 'open/dashboard', hash: '#/library/all?q=&sort=saved' });
    await dash.waitForSelector('main [data-id]', { timeout: 15_000 });
    const q = await dash.evaluate(() => [...document.querySelectorAll('main input')].map((i) => i.value).join(''));
    if (q) throw new Error(`the old search is still applied: "${q}"`);
  });

  await suite.check('opening the same "new bookmarks" link again clears what was typed and sorted since', async () => {
    // The link asks for no search and the default order. The address shows the search in use, and leaves
    // an empty search and the default order out, so the library the link opened is at #/library/all.
    const link = '#/library/all?q=&sort=saved';
    const shown = '#/library/all';
    await dash.bringToFront();
    const at = await dash.evaluate(() => location.hash);
    if (at !== shown) throw new Error(`expected the library to be at ${shown}, it is at ${at}`);
    const state = () =>
      dash.evaluate(() => ({
        q: document.querySelector('main input[type="search"]')?.value ?? null,
        sort: document.querySelector('main button[aria-label^="Sort by"]')?.getAttribute('aria-label') ?? null,
        cards: document.querySelectorAll('main [data-id]').length,
        hash: location.hash,
      }));
    // The user picks another order, then types a filter.
    await dash.focus('main button[aria-label^="Sort by"]');
    await dash.keyboard.press('Enter');
    await dash.waitForSelector('[role="menuitemradio"]', { timeout: 5000 });
    await dash.evaluate(() => [...document.querySelectorAll('[role="menuitemradio"]')].find((e) => /Most liked/.test(e.textContent ?? ''))?.click());
    await until(async () => /Most liked/.test((await state()).sort ?? ''), { what: 'the sort to change to Most liked', timeout: 5000 });
    await dash.click('main input[type="search"]');
    await dash.keyboard.type('zzzznomatch saved:7d');
    await until(async () => (await state()).cards === 0, { what: 'the typed filter to hide every post', timeout: 15_000 });
    const before = await state();
    // What was typed and picked is in the address (so Back and reload keep it), on the same page.
    const typed = new URLSearchParams(before.hash.split('?')[1] ?? '');
    if (before.hash.split('?')[0] !== shown || typed.get('q') !== 'zzzznomatch saved:7d' || typed.get('sort') !== 'likes') throw new Error(`the address does not carry the typed search and order: ${before.hash}`);

    await sendMsg(dash, { type: 'open/dashboard', hash: link });
    const after = await until(async () => {
      const s = await state();
      return s.cards > 0 && s.q === '' ? s : null;
    }, { what: 'the library to show every post again', timeout: 15_000 });
    if (!/Recently saved/.test(after.sort ?? '')) throw new Error(`the order was not put back to "Recently saved": ${after.sort}`);
    if (after.hash !== shown) throw new Error(`the address still carries the old search: ${after.hash}`);
    // And once more with nothing in between: the same link on the page it already opened changes nothing.
    await sendMsg(dash, { type: 'open/dashboard', hash: link });
    await sleep(400);
    const again = await state();
    if (again.q !== '' || !/Recently saved/.test(again.sort ?? '') || again.cards === 0 || again.hash !== shown) throw new Error(`opening the link again changed the library: ${JSON.stringify(again)}`);
  });

  await suite.check('synced posts keep their content, media, quotes, cards and bookmark order', async () => {
    const rows = await idb(dash, 'bookmarks');
    const byId = new Map(rows.map((b) => [b.id, b]));
    const pick = (k) => expected.find((p) => p.kind === k && byId.has(p.id));
    const note = byId.get(pick(3).id);
    if (!note.text.includes('3/ Hire slowly')) throw new Error('long "note" post was truncated');
    const card = byId.get(pick(4).id);
    if (!card.card?.title?.includes('variable fonts')) throw new Error('link card title missing');
    const photo = byId.get(pick(5).id);
    if (!photo.media?.length || photo.media[0].type !== 'photo') throw new Error('photo media missing');
    const quote = byId.get(pick(6).id);
    if (!quote.quoted?.text?.includes('Rust')) throw new Error('quoted post missing');
    const wrapped = byId.get(pick(2).id);
    if (!wrapped.author?.handle) throw new Error('post inside a visibility wrapper lost its author');
    const legacyAuthor = byId.get(pick(0).id);
    const newAuthor = byId.get(pick(1).id);
    if (!legacyAuthor.author.name || !newAuthor.author.name) throw new Error('author names missing for one of the user schemas');
    // Bookmark order: savedAt must follow X's order (newest first).
    const order = expected.map((p) => byId.get(p.id).savedAt);
    for (let i = 1; i < order.length; i++) if (!(order[i - 1] >= order[i])) throw new Error(`bookmark order broken at position ${i}`);
  });

  await suite.check('posts are auto-sorted into the right categories (incl. Hindi and Hinglish)', async () => {
    const rows = await idb(dash, 'bookmarks');
    const byId = new Map(rows.map((b) => [b.id, b]));
    let right = 0;
    const wrong = [];
    for (const p of expected) {
      const got = byId.get(p.id)?.category;
      if (got === p.expect) right++;
      else wrong.push(`${p.expect}→${got}`);
    }
    const acc = right / expected.length;
    const hindi = expected.filter((p) => p.expect === 'sports').every((p) => byId.get(p.id)?.category === 'sports');
    const hinglish = expected.filter((p) => p.expect === 'finance').every((p) => byId.get(p.id)?.category === 'finance');
    if (!hindi) throw new Error('Hindi cricket posts were not sorted into Sports');
    if (!hinglish) throw new Error('Hinglish SIP posts were not sorted into Finance');
    if (acc < 0.9) throw new Error(`only ${(acc * 100).toFixed(0)}% sorted as expected; misses: ${[...new Set(wrong)].slice(0, 6).join(', ')}`);
    return { data: { accuracy: `${(acc * 100).toFixed(1)}%`, misses: [...new Set(wrong)].slice(0, 6) } };
  });

  await suite.check('the dashboard library shows the synced posts', async () => {
    // Hash-only change: a same-document navigation, so no load event to wait for.
    await dash.evaluate(() => (location.hash = '#/library/all'));
    await dash.waitForSelector('main [data-id]', { timeout: 20_000 });
    const shown = await until(
      () =>
        dash.evaluate(() => {
          const h1 = document.querySelector('main h1');
          const pill = h1?.parentElement?.textContent?.match(/\d[\d,]*/g);
          return pill ? Number(pill.at(-1).replace(/,/g, '')) : null;
        }),
      { what: 'library count' },
    );
    if (shown !== expected.length) throw new Error(`library shows ${shown}, expected ${expected.length}`);
  });

  await suite.check('quick sync adds only the new posts and stops early', async () => {
    sim.state.extra = 5;
    expected = sim.expected();
    const since = Date.now();
    const before = sim.state.requests.length;
    const tabsBefore = xTabs().length;
    await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'quick' });
    const s = await syncDone(dash, since);
    if (s.status !== 'done') throw new Error(`quick sync ended ${s.status} (${s.reason ?? 'no reason'})`);
    const rows = await idb(dash, 'bookmarks');
    if (rows.length !== expected.length) throw new Error(`stored ${rows.length}, expected ${expected.length}`);
    const pages = sim.state.requests.slice(before).filter((r) => r.includes('/Bookmarks')).length;
    const allPages = Math.ceil(expected.length / sim.PAGE) + 1;
    if (pages >= allPages) throw new Error(`quick sync read ${pages} pages — it should stop early (full = ${allPages})`);
    if (s.mode !== 'quick') throw new Error(`after a complete import a quick sync must stay quick, ran ${s.mode}`);
    // K-10: the X tab twtdash opened is reused, not joined by another one.
    if (s.tabId !== syncTabId || xTabs().length !== tabsBefore) throw new Error(`quick sync did not reuse the X tab (tab ${syncTabId} → ${s.tabId}, ${tabsBefore} → ${xTabs().length} X tabs)`);
    const ui = await until(async () => {
      const u = await syncUi(dash);
      return u.status.some((x) => x.startsWith('synced')) ? u : null;
    }, { what: 'the dashboard to say Synced', timeout: 15_000 });
    return { data: { added: s.added, pages, fullSyncPages: allPages, xTabs: xTabs().length, status: ui.status[0] } };
  }, { timeout: 200_000 });

  await suite.check('a rate-limited page is retried and the sync still completes', async () => {
    sim.state.ratelimit = 2;
    sim.state.rateLimited = false;
    const since = Date.now();
    await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'full' });
    const s = await syncDone(dash, since, 240_000);
    sim.state.ratelimit = -1;
    if (!sim.state.rateLimited) throw new Error('the simulator never served the 429 (test did not exercise the retry)');
    if (s.status !== 'done') throw new Error(`sync ended ${s.status} (${s.reason ?? 'no reason'})`);
    const rows = await idb(dash, 'bookmarks');
    if (rows.length !== expected.length) throw new Error(`stored ${rows.length}, expected ${expected.length}`);
    if (xTabs().length !== 1) throw new Error(`expected one X tab after three more syncs, found ${xTabs().length}`);
  }, { timeout: 260_000 });

  /** Every bookmark on X is in the library. Returns how many. */
  const allStored = async () => {
    const ids = new Set((await idb(dash, 'bookmarks')).map((b) => b.id));
    const gone = expected.filter((p) => !ids.has(p.id));
    if (gone.length) throw new Error(`${gone.length} of ${expected.length} bookmarks missing`);
    if (ids.size !== expected.length) throw new Error(`stored ${ids.size}, expected ${expected.length}`);
    return ids.size;
  };
  const quickSync = async () => {
    const since = Date.now();
    const before = sim.state.requests.length;
    const res = await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'quick' });
    if (res?.mode !== 'quick') throw new Error(`expected a quick sync: ${JSON.stringify(res)}`);
    const s = await syncDone(dash, since);
    return { ...s, pages: sim.state.requests.slice(before).filter((r) => r.includes('/Bookmarks')).length, seconds: Math.round((Date.now() - since) / 1000) };
  };

  await suite.check('a quick sync cut short leaves no gap: the next one gets the rest before it says "synced"', async () => {
    sim.state.extra = 105;
    sim.state.delay = 1200;
    expected = sim.expected();
    const lastBefore = await storageGet(dash, 'lastSync');
    const since = Date.now();
    await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'quick' });
    const running = await until(
      async () => {
        const st = await storageGet(dash, 'syncState');
        return (st.startedAt ?? 0) >= since && st.added >= 40 ? st : null;
      },
      { what: '40 new posts', every: 100 },
    );
    await dash.evaluate((id) => chrome.tabs.remove(id), running.tabId);
    const cut = await syncDone(dash, since, 30_000);
    sim.state.delay = 0;
    if (cut.status !== 'stopped') throw new Error(`expected stopped, got ${cut.status}`);
    const left = expected.length - (await idb(dash, 'bookmarks')).length;
    if (left < 20) throw new Error(`only ${left} posts left: nothing to prove`);
    if (claimsSuccess((await syncUi(dash)).claims)) throw new Error('claims success after an interrupted sync');
    if ((await storageGet(dash, 'lastSync')).bookmark !== lastBefore.bookmark) throw new Error('an interrupted sync moved the "last synced" time');
    const s = await quickSync();
    if (s.status !== 'done') throw new Error(`ended ${s.status} (${s.reason})`);
    return { data: { left, stored: await allStored(), pages: s.pages } };
  }, { timeout: 200_000 });

  await suite.check('scrolling the bookmarks page by hand first leaves no gap either', async () => {
    sim.state.extra = 185;
    expected = sim.expected();
    const had = (await idb(dash, 'bookmarks')).length;
    const page = await browser.newPage();
    await page.goto('https://x.com/i/bookmarks', { waitUntil: 'domcontentloaded' });
    await until(async () => {
      if ((await idb(dash, 'bookmarks')).length >= had + 40) return true;
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      return false;
    }, { what: 'two pages by hand', timeout: 30_000 });
    await page.close();
    const byHand = (await idb(dash, 'bookmarks')).length - had;
    if (byHand >= 80) throw new Error('scrolled past everything new: nothing to prove');
    const s = await quickSync();
    if (s.status !== 'done') throw new Error(`ended ${s.status} (${s.reason})`);
    return { data: { byHand, stored: await allStored(), pages: s.pages } };
  }, { timeout: 200_000 });

  await suite.check('X in Hindi limits requests: the sync waits as long as X asks, then finishes', async () => {
    Object.assign(sim.state, { extra: 265, ratelimit: 2, rateLimited: false, retryLabel: 'फिर से कोशिश करें', retryAfter: 8 });
    expected = sim.expected();
    const s = await quickSync();
    Object.assign(sim.state, { ratelimit: -1, retryLabel: 'Retry', retryAfter: 0 });
    if (!sim.state.rateLimited) throw new Error('the simulator never served the 429');
    if (s.status !== 'done') throw new Error(`ended ${s.status} (${s.reason})`);
    if (s.seconds < 8) throw new Error(`did not wait for X's limit (${s.seconds}s)`);
    return { data: { stored: await allStored(), seconds: s.seconds, pages: s.pages } };
  }, { timeout: 200_000 });

  await suite.check('a post removed from twtdash stays removed on sync, and comes back with Full resync', async () => {
    const id = expected[1].id;
    await sendMsg(dash, { type: 'capture/undo', source: 'bookmark', tweetId: id });
    const has = async () => (await idb(dash, 'bookmarks')).some((b) => b.id === id);
    if (await has()) throw new Error('the post was not removed');
    const s = await quickSync();
    if (s.status !== 'done' || s.added) throw new Error(`ended ${s.status}, added ${s.added}`);
    if (await has()) throw new Error('the removed post came back');
    // And it is said, in the history and on the card, that a post was left out.
    const run = (await idb(dash, 'syncRuns')).find((r) => r.id === s.runId);
    if (s.skipped !== 1 || run?.skipped !== 1) throw new Error(`1 post was left out; the sync says ${s.skipped}, its history ${run?.skipped}`);
    const card = await overlayText(xTabs()[0]);
    if (!/1 post you removed from twtdash was left out/.test(card?.text ?? '')) throw new Error(`the card does not say a post was left out: ${card?.text}`);
    const since = Date.now();
    await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'full' });
    const full = await syncDone(dash, since);
    if (full.status !== 'done' || !full.ended) throw new Error(`Full resync ended ${full.status} (${full.reason})`);
    return { data: { stored: await allStored(), quickPages: s.pages } };
  }, { timeout: 260_000 });

  const live = sim.homePosts()[0];
  let home;
  await suite.check('bookmarking a post on X saves it to twtdash instantly', async () => {
    home = await browser.newPage();
    watch(home, 'x.com/home');
    await home.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await home.waitForSelector('body[data-ready="1"]', { timeout: 20_000 });
    await sleep(500);
    await home.click(`article[data-id="${live.id}"] [data-testid="bookmark"]`);
    const saved = await until(async () => (await idb(dash, 'bookmarks')).find((b) => b.id === live.id), { timeout: 15_000, what: 'captured bookmark' });
    if (saved.partial) throw new Error('captured post is partial — the timeline data was not reused');
    // The confirmation toast lives in a closed shadow root (isolated from X's scripts), so it isn't checked here.
    return { data: { category: saved.category } };
  });

  await suite.check('removing the bookmark on X removes it from twtdash', async () => {
    await home.click(`article[data-id="${live.id}"] [data-testid="removeBookmark"]`);
    await until(async () => !(await idb(dash, 'bookmarks')).some((b) => b.id === live.id), { timeout: 15_000, what: 'removal' });
  });

  await suite.check('un-bookmarking on X keeps posts the user tagged, noted, starred or put in a collection', async () => {
    const posts = sim.homePosts();
    const curate = [
      { post: posts[0], patch: { tags: ['keep'] }, what: 'a tag' },
      { post: posts[1], patch: { note: 'read this again' }, what: 'a note' },
      { post: posts[2], patch: { starred: 1 }, what: 'a star' },
    ];
    for (const c of curate) {
      await home.click(`article[data-id="${c.post.id}"] [data-testid="bookmark"]`);
      await until(async () => (await idb(dash, 'bookmarks')).find((b) => b.id === c.post.id), { timeout: 15_000, what: 'captured bookmark' });
      // Organize it in twtdash (written the way the dashboard writes it).
      await dash.evaluate(
        (id, patch) =>
          new Promise((res, rej) => {
            const r = indexedDB.open('twtdash');
            r.onsuccess = () => {
              const tx = r.result.transaction('bookmarks', 'readwrite');
              const store = tx.objectStore('bookmarks');
              const g = store.get(id);
              g.onsuccess = () => store.put({ ...g.result, ...patch, updatedAt: Date.now() });
              tx.oncomplete = () => (r.result.close(), res());
              tx.onerror = () => rej(tx.error);
            };
          }),
        c.post.id,
        c.patch,
      );
    }
    for (const c of curate) await home.click(`article[data-id="${c.post.id}"] [data-testid="removeBookmark"]`);
    // Every removal has been handled once each kept post is marked "removed from X".
    const kept = await until(async () => {
      const rows = (await idb(dash, 'bookmarks')).filter((b) => curate.some((c) => c.post.id === b.id));
      return rows.length === curate.length && rows.every((b) => b.removedFromX) ? rows : rows.length < curate.length ? rows : null;
    }, { timeout: 15_000, what: 'the removals to be handled' });
    for (const c of curate) {
      const b = kept.find((x) => x.id === c.post.id);
      if (!b) throw new Error(`a post with ${c.what} was deleted when it was un-bookmarked on X`);
      if (b.sources.includes('bookmark')) throw new Error(`a post with ${c.what} still counts as bookmarked on X`);
    }
    const tagged = kept.find((b) => b.id === posts[0].id);
    if (!tagged.tags.includes('keep')) throw new Error('the tag was lost');
    // Bookmarked again on X: it is a normal bookmark again.
    await home.click(`article[data-id="${posts[0].id}"] [data-testid="bookmark"]`);
    await until(async () => {
      const b = (await idb(dash, 'bookmarks')).find((x) => x.id === posts[0].id);
      return b && b.sources.includes('bookmark') && !b.removedFromX && b.tags.includes('keep');
    }, { timeout: 15_000, what: 're-bookmark' });
    // Tidy up so the library matches X again for the checks below.
    await dash.evaluate(
      (ids) =>
        new Promise((res) => {
          const r = indexedDB.open('twtdash');
          r.onsuccess = () => {
            const tx = r.result.transaction('bookmarks', 'readwrite');
            for (const id of ids) tx.objectStore('bookmarks').delete(id);
            tx.oncomplete = () => (r.result.close(), res());
          };
        }),
      posts.map((p) => p.id),
    );
    await home.close();
    return { data: { kept: curate.map((c) => c.what) } };
  }, { timeout: 90_000 });

  await suite.check('logged out of X: every screen asks for the login, never says synced', async () => {
    const lastBefore = await storageGet(dash, 'lastSync');
    sim.state.loggedout = true;
    const since = Date.now();
    await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'quick' });
    const s = await syncDone(dash, since, 60_000);
    if (s.status !== 'error') throw new Error(`expected an error state, got ${s.status}`);
    if (s.reason !== 'loggedOut') throw new Error(`the reason should be "loggedOut", got "${s.reason}"`);
    if (s.message) throw new Error(`raw text stored in the sync state: "${s.message}"`);
    const rows = await idb(dash, 'bookmarks');
    if (rows.length !== expected.length) throw new Error('library changed during a failed sync');
    const lastAfter = await storageGet(dash, 'lastSync');
    if (lastAfter.bookmark !== lastBefore.bookmark) throw new Error('a failed sync moved the "last synced" time');
    if (xTabs().length !== 1) throw new Error(`expected the same single X tab, found ${xTabs().length}`);

    await dash.bringToFront();
    await dash.evaluate(() => (location.hash = '#/home'));
    const ui = await until(async () => {
      const u = await syncUi(dash);
      return u.status.length && u.status.every((x) => x.startsWith('failed')) ? u : null;
    }, { what: 'every sync status on the dashboard to show the failure', timeout: 15_000 });
    if (!ui.status.every((x) => /Log in to X first/.test(x))) throw new Error(`dashboard status: ${ui.status.join(' / ')}`);
    if (ui.status.some((x) => x.startsWith('synced')) || /Synced \d|Synced just|Synced [a-z]+ ago/i.test(ui.text)) throw new Error('dashboard still says "Synced" after a failed run');
    if (!ui.button.some((b) => /Log in to X/.test(b))) throw new Error(`no way to log in: ${ui.button.join(' / ')}`);

    const popup = await browser.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    const pui = await until(async () => {
      const u = await syncUi(popup);
      return u.notice.length && u.status.length ? u : null;
    }, { what: 'the popup to show the failure', timeout: 10_000 });
    await popup.close();
    if (!/Log in to X first/.test(pui.text) || !/The sync starts by itself/.test(pui.text)) throw new Error(`popup does not explain the failure: ${pui.notice.join(' / ')}`);
    if (pui.status.some((x) => x.startsWith('synced'))) throw new Error('popup still says "Synced" after a failed run');

    // K-12: the card on X says what to do.
    const card = await overlayText(xTabs()[0]);
    if (card?.state !== 'stopped' || !/Log in to X first/.test(card.text) || !/starts by itself/.test(card.text) || !/Stop/.test(card.text)) throw new Error(`the card on X should ask for the login and offer Stop: ${JSON.stringify(card)}`);
    return { data: { reason: s.reason, dashboard: ui.status[0], card: card.text } };
  }, { timeout: 120_000 });

  await suite.check('after logging in on the X tab the sync starts by itself, and the failure is gone', async () => {
    const since = Date.now();
    await dash.bringToFront();
    await clickButton(dash, /Log in to X/, '[data-sync="failed"]');
    await until(() => xTabs().some((t) => t.url().includes('/i/flow/login')), { what: 'the login page', timeout: 15_000 });
    sim.state.loggedout = false;
    const s = await syncDone(dash, since, 120_000);
    if (s.status !== 'done') throw new Error(`retry ended ${s.status} (${s.reason ?? 'no reason'})`);
    if (!s.resumed) throw new Error('the sync was not started by the login');
    if (xTabs().length !== 1) throw new Error(`the retry opened another X tab (${xTabs().length})`);
    await dash.bringToFront();
    const ui = await until(async () => {
      const u = await syncUi(dash);
      return u.status.some((x) => x.startsWith('synced')) ? u : null;
    }, { what: 'the dashboard to say Synced', timeout: 15_000 });
    if (/failed/i.test(ui.status.join(' '))) throw new Error('the old failure is still shown');
    const rows = await idb(dash, 'bookmarks');
    if (rows.length !== expected.length) throw new Error(`stored ${rows.length}, expected ${expected.length}`);
  }, { timeout: 150_000 });

  await suite.check('the toolbar popup shows the synced library', async () => {
    const popup = await browser.newPage();
    watch(popup, 'popup');
    await popup.setViewport({ width: 400, height: 640 });
    await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    const read = () => popup.evaluate(() => (document.body.innerText.match(/\d[\d,]*/g) ?? []).map((n) => Number(n.replace(/,/g, ''))));
    // Wait for the real count (an empty list would count as "ready").
    const nums = await until(async () => {
      const n = await read();
      return n.includes(expected.length) ? n : null;
    }, { what: `popup to show ${expected.length}`, every: 300, timeout: 15_000 }).catch(async () => read());
    if (!nums.includes(expected.length)) throw new Error(`popup does not show ${expected.length}; saw ${nums.slice(0, 8).join(', ')}`);
    await popup.close();
  });

  await suite.check('looking at one’s likes on X saves nothing; "Import likes" does, and keeps bookmark dates', async () => {
    const rows = async () => (await idb(dash, 'bookmarks')).filter((b) => b.sources.includes('like'));
    const both = sim.likes().slice(0, 3).map((p) => p.id);
    const dates = async () => (await idb(dash, 'bookmarks')).filter((b) => both.includes(b.id)).map((b) => `${b.id}:${b.savedAt}`).sort().join();
    const before = await dates();
    const page = await browser.newPage();
    const asked = sim.state.requests.length;
    await page.goto('https://x.com/simuser/likes', { waitUntil: 'domcontentloaded' });
    await until(() => sim.state.requests.slice(asked).some((r) => r.includes('/Likes')), { what: 'X to load the likes' });
    await sleep(1500);
    await page.close();
    if ((await rows()).length) throw new Error('likes were saved without being asked for');
    const since = Date.now();
    await sendMsg(dash, { type: 'sync/start', source: 'like', mode: 'full' });
    const s = await syncDone(dash, since);
    if (s.status !== 'done' || !s.ended) throw new Error(`ended ${s.status} (${s.reason})`);
    const n = (await rows()).length;
    if (n !== sim.likes().length) throw new Error(`stored ${n} likes, expected ${sim.likes().length}`);
    if ((await dates()) !== before) throw new Error('bookmarked posts moved to the date they were liked');
    return { data: { likes: n } };
  }, { timeout: 200_000 });

  await suite.check('an X bookmark folder becomes one collection with its posts', async () => {
    const page = await browser.newPage();
    await page.goto('https://x.com/i/bookmarks/77', { waitUntil: 'domcontentloaded' });
    const ids = sim.folder().map((p) => p.id);
    const cols = await until(async () => {
      const list = (await idb(dash, 'collections')).filter((c) => c.xFolderId === '77');
      const inIt = (await idb(dash, 'bookmarks')).filter((b) => ids.includes(b.id) && b.collections.includes(list[0]?.id));
      return inIt.length === ids.length && list[0].name === 'Recipes' ? list : null;
    }, { what: 'the folder', timeout: 20_000 });
    await page.close();
    if (cols.length !== 1) throw new Error(`${cols.length} collections for one folder`);
  });

  await suite.check('an un-bookmark or a bookmark that X refuses changes nothing in twtdash', async () => {
    const page = await browser.newPage();
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('body[data-ready="1"]', { timeout: 20_000 });
    await sleep(500);
    const [a, b] = sim.homePosts();
    const has = async (id) => (await idb(dash, 'bookmarks')).some((x) => x.id === id);
    await page.click(`article[data-id="${a.id}"] [data-testid="bookmark"]`);
    await until(() => has(a.id), { timeout: 15_000, what: 'captured bookmark' });
    sim.state.refuse = true;
    await page.click(`article[data-id="${a.id}"] [data-testid="removeBookmark"]`);
    await page.click(`article[data-id="${b.id}"] [data-testid="bookmark"]`);
    await sleep(1500);
    sim.state.refuse = false;
    const state = [await has(a.id), await has(b.id)];
    await page.close();
    if (!state[0]) throw new Error('a refused un-bookmark deleted the post');
    if (state[1]) throw new Error('a refused bookmark was saved');
  });

  await suite.check('messages forged by a script on x.com cannot store broken posts or foreign addresses', async () => {
    const page = await browser.newPage();
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('body[data-ready="1"]', { timeout: 20_000 });
    await sleep(500);
    const id = expected[0].id;
    const before = (await idb(dash, 'bookmarks')).find((x) => x.id === id);
    await page.evaluate((post) => {
      const send = (tweets) => window.postMessage({ source: 'twtdash:main', msg: { kind: 'timeline', source: 'bookmark', op: 'Bookmarks', entryCount: 3, tweets } }, location.origin);
      send([{ tweet: { ...post, id: '4242', author: { ...post.author, name: {} }, metrics: null } }]);
      send([{ tweet: { ...post, url: 'https://evil.test/p', author: { ...post.author, avatar: 'https://evil.test/beacon.png' } } }]);
    }, before);
    await sleep(1500);
    await page.close();
    const rows = await idb(dash, 'bookmarks');
    if (rows.some((x) => x.id === '4242')) throw new Error('a broken post was stored');
    if (JSON.stringify(rows).includes('evil.test')) throw new Error('an address of the forger was stored');
    if (rows.find((x) => x.id === id).url !== before.url) throw new Error('the link of a post changed');
  });

  /** Settings > Data > Delete, with the real buttons. */
  const deleteEverything = async () => {
    const page = await browser.newPage();
    await page.goto(`chrome-extension://${extId}/dashboard.html#/settings/data`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-setting="delete-all"] button', { timeout: 20_000 });
    return {
      open: () => page.evaluate(() => document.querySelector('[data-setting="delete-all"] button').click()).then(() => page.waitForSelector('[role="dialog"] [data-confirm]')),
      confirm: () => page.evaluate(() => document.querySelector('[role="dialog"] [data-confirm]').click()),
      close: () => page.close(),
    };
  };
  /** As the Sync button on Welcome does. */
  const agree = () => dash.evaluate(() => chrome.storage.local.set({ captureConsentAt: Date.now() }));
  const staysEmpty = async (ms) => {
    await until(async () => !(await idb(dash, 'bookmarks')).length, { what: 'the library to be empty', every: 50, timeout: 15_000 });
    await sleep(ms);
    const n = (await idb(dash, 'bookmarks')).length;
    if (n) throw new Error(`${n} posts came back after "Delete everything"`);
  };

  await suite.check('"Delete everything" during a sync: nothing comes back, however slow X answers', async () => {
    const tries = [];
    for (const delay of [600, 600, 600, 3000]) {
      sim.state.delay = delay;
      const del = await deleteEverything();
      await del.open();
      const since = Date.now();
      await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'full' });
      await until(async () => (await storageGet(dash, 'syncState'))?.startedAt >= since && (await storageGet(dash, 'syncState')).found >= 20, { what: 'the first page', every: 50 });
      // The next page is being loaded: its request went out just now.
      const asked = sim.state.requests.length;
      await until(() => sim.state.requests.length > asked, { what: 'the next request', every: 10, timeout: 20_000 });
      await del.confirm();
      await staysEmpty(delay + 3000);
      // The agreement went with the library: nothing is saved, and no sync starts, until it is given again.
      if (await storageGet(dash, 'captureConsentAt')) throw new Error('the agreement is still there after "Delete everything"');
      const refused = await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'full' });
      if (refused?.ok || !refused?.needsConsent) throw new Error(`a sync started without an agreement: ${JSON.stringify(refused)}`);
      await agree();
      await del.close();
      tries.push(delay);
    }
    return { data: { tries } };
  }, { timeout: 240_000 });

  await suite.check('nor from a bookmarks page that is open without a sync; and a new sync brings every post', async () => {
    sim.state.delay = 0;
    const since = Date.now();
    await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'full' });
    if ((await syncDone(dash, since)).status !== 'done') throw new Error('the sync after a delete did not finish');
    const stored = await allStored();
    sim.state.delay = 1500;
    const del = await deleteEverything();
    await del.open();
    const asked = sim.state.requests.length;
    const page = await browser.newPage();
    await page.goto('https://x.com/i/bookmarks', { waitUntil: 'domcontentloaded' });
    await until(() => sim.state.requests.slice(asked).some((r) => r.includes('/Bookmarks')), { what: 'the page to load', every: 20 });
    await del.confirm();
    await staysEmpty(4000);
    await agree();
    // Now it may be read again, but the answer from before the delete still may not be stored.
    await staysEmpty(1000);
    sim.state.delay = 0;
    await Promise.all([page.close(), del.close()]);
    return { data: { stored } };
  }, { timeout: 200_000 });

  /** What messages say that mention the login or a sync (others may still be there from before). */
  const syncMessages = (page) => page.$$eval('[data-sonner-toast]', (l) => l.map((e) => e.textContent).filter((x) => /log|sync|bookmarks|X/i.test(x)));
  const openPopup = async () => {
    const popup = await browser.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    return popup;
  };
  const goTo = async (hash) => {
    await dash.bringToFront();
    await dash.evaluate((h) => (location.hash = h), hash);
  };

  await suite.check('an X account without bookmarks: Welcome, the card and the popup say so and offer the likes', async () => {
    sim.state.empty = true;
    await goTo('#/welcome');
    await until(async () => /Sync bookmarks/.test(await pageText(dash)), { what: 'the welcome screen', timeout: 15_000 });
    const since = Date.now();
    await clickButton(dash, /^\s*Sync bookmarks\s*$/, 'main');
    const s = await syncDone(dash, since, 60_000);
    if (s.status !== 'done' || !s.ended || s.found) throw new Error(`ended ${s.status}, found ${s.found}`);
    await dash.bringToFront();
    const text = await until(async () => {
      const x = await pageText(dash);
      return /No bookmarks found on X/.test(x) ? x : null;
    }, { what: 'Welcome to say there are none', timeout: 10_000 });
    for (const re of [/Import likes/, /Open X/, /Check again/, /Explore sample data/]) if (!re.test(text)) throw new Error(`Welcome does not offer ${re}`);
    if (/What happens when you press it|up to date/.test(text)) throw new Error('Welcome still explains the first sync, or says "up to date"');
    await sleep(1200); // one that is on its way out
    const repeats = await syncMessages(dash);
    if (repeats.length) throw new Error(`a message repeats what Welcome says: ${repeats.join(' / ')}`);
    // Other X tabs may still show the card of an earlier sync.
    const cards = await Promise.all(xTabs().map((x) => overlayText(x).catch(() => null)));
    const card = cards.find((c) => /No bookmarks found on X/.test(c?.text ?? '')) ?? cards[0];
    if (card?.state !== 'done' || !/No bookmarks found on X/.test(card.text) || !/Import likes instead/.test(card.text) || /found \||up to date/.test(card.text)) throw new Error(`card: ${JSON.stringify(card)}`);
    const popup = await openPopup();
    const ptext = await until(async () => {
      const x = await pageText(popup);
      return /No bookmarks found on X/.test(x) ? x : null;
    }, { what: 'the popup to say there are none', timeout: 10_000 });
    await popup.close();
    if (!/Import likes/.test(ptext)) throw new Error('the popup does not offer the likes');
    return { data: { card: card.text } };
  }, { timeout: 120_000 });

  await suite.check('no likes on X either, before any bookmarks were read: a message says so, and the first import stays the button', async () => {
    await dash.evaluate(() => chrome.storage.local.remove(['backfill', 'lastSync', 'syncState']));
    await goTo('#/welcome');
    await until(async () => /Sync bookmarks/.test(await pageText(dash)), { what: 'the welcome screen', timeout: 15_000 });
    const since = Date.now();
    await sendMsg(dash, { type: 'sync/start', source: 'like', mode: 'full' });
    const s = await syncDone(dash, since, 60_000);
    if (s.status !== 'done' || !s.ended || s.found) throw new Error(`ended ${s.status} (${s.reason}), found ${s.found}`);
    await dash.bringToFront();
    await until(async () => (await syncMessages(dash)).some((x) => /No likes found on X/.test(x)), { what: 'the message about the likes', timeout: 8000 });
    if (!/Sync bookmarks/.test(await dash.$eval('main .btn-brand', (b) => b.innerText))) throw new Error('Welcome no longer offers the first import');
    const popup = await openPopup();
    await until(async () => /Sync bookmarks/.test(await pageText(popup)), { what: 'the popup to offer the first import', timeout: 10_000 });
    await popup.close();
  }, { timeout: 120_000 });

  sim.state.empty = false;

  /** The sample posts, and one of them starred by the user. */
  const samples = async () => (await idb(dash, 'bookmarks')).filter((b) => b.id.startsWith('demo-'));
  let starred;
  await suite.check('logged out before the first import: nothing starts after 16 minutes, after Stop, or for a login in another tab', async () => {
    // As on a new install: nothing was ever imported.
    await dash.evaluate(() => chrome.storage.local.remove(['backfill', 'lastSync', 'syncState']));
    await goTo('#/welcome');
    await clickButton(dash, /Explore sample data/, 'main');
    const list = await until(async () => ((await samples()).length > 60 ? samples() : null), { what: 'the sample posts', timeout: 15_000 });
    starred = list.find((b) => !b.starred && !b.note).id;
    await dash.evaluate(
      (id) =>
        new Promise((res) => {
          const r = indexedDB.open('twtdash');
          r.onsuccess = () => {
            const tx = r.result.transaction('bookmarks', 'readwrite');
            const g = tx.objectStore('bookmarks').get(id);
            g.onsuccess = () => tx.objectStore('bookmarks').put({ ...g.result, starred: 1, updatedAt: Date.now() });
            tx.oncomplete = () => (r.result.close(), res());
          };
        }),
      starred,
    );
    const loggedOutSync = async () => {
      sim.state.loggedout = true;
      const since = Date.now();
      await sendMsg(dash, { type: 'sync/start', source: 'bookmark', mode: 'full' });
      const s = await syncDone(dash, since, 60_000);
      if (s.reason !== 'loggedOut' || !s.awaitingLogin) throw new Error(`expected to wait for a login: ${JSON.stringify(s)}`);
      return s;
    };
    /** Log in in the tab of `s`, give it time, and see that nothing has started. */
    const nothingStarts = async (s, what) => {
      sim.state.loggedout = false;
      await dash.evaluate((id) => chrome.tabs.update(id, { url: 'https://x.com/home' }), s.tabId);
      await until(async () => ((await storageGet(dash, 'viewer'))?.seenAt ?? 0) > s.finishedAt, { what: 'the login to be seen', timeout: 20_000 });
      await sleep(1500);
      const now = await storageGet(dash, 'syncState');
      if (now.runId !== s.runId) throw new Error(`a sync started ${what}`);
    };
    let s = await loggedOutSync();
    await dash.evaluate((x) => chrome.storage.local.set({ syncState: x }), { ...s, finishedAt: s.finishedAt - 16 * 60_000 });
    await nothingStarts({ ...s }, 'although the login took 16 minutes');
    s = await loggedOutSync();
    await sendMsg(dash, { type: 'sync/stop' });
    await nothingStarts(s, 'after Stop');
    s = await loggedOutSync();
    sim.state.loggedout = false;
    const other = await browser.newPage();
    await other.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await goTo('#/welcome');
    await until(async () => /You’re logged in\. Ready to import\./.test(await pageText(dash)), { what: 'Welcome to say the login is there', timeout: 20_000 });
    if ((await storageGet(dash, 'syncState')).runId !== s.runId) throw new Error('a login in another tab started the sync');
    await other.close();
    if ((await samples()).length !== list.length) throw new Error('sample posts went away without any posts coming in');
    return { data: { samples: list.length } };
  }, { timeout: 200_000 });

  await suite.check('Welcome, "Log in to X", log in: the posts arrive with no other click, and the sample posts make way', async () => {
    sim.state.loggedout = true;
    await goTo('#/welcome');
    const pressed = Date.now();
    await clickButton(dash, /^\s*Sync bookmarks\s*$/, 'main');
    const waiting = await syncDone(dash, pressed, 60_000);
    if (waiting.reason !== 'loggedOut') throw new Error(`expected loggedOut, got ${waiting.reason}`);
    await dash.bringToFront();
    const text = await until(async () => {
      const x = await pageText(dash);
      return /Log in to X first/.test(x) ? x : null;
    }, { what: 'Welcome to ask for the login', timeout: 10_000 });
    if (!/Log in on the X tab\. The import starts by itself\./.test(text)) throw new Error('Welcome does not say that the import starts by itself');
    await sleep(1200);
    const over = await syncMessages(dash);
    if (over.length) throw new Error(`a message on top of Welcome: ${over.join(' / ')}`);
    const since = Date.now();
    await clickButton(dash, /^\s*Log in to X\s*$/, 'main');
    await until(() => xTabs().some((t) => t.url().includes('/i/flow/login')), { what: 'the login page', timeout: 15_000 });
    await sleep(1000);
    sim.state.loggedout = false; // the user logs in; X goes on without loading a page
    const s = await syncDone(dash, since, 120_000);
    if (s.status !== 'done' || !s.ended || !s.resumed) throw new Error(`ended ${s.status} (${s.reason})`);
    expected = sim.expected();
    const rows = await idb(dash, 'bookmarks');
    const left = rows.filter((b) => b.id.startsWith('demo-')).map((b) => b.id);
    if (left.join() !== starred) throw new Error(`only the starred sample post (${starred}) should stay: ${left.length} are left`);
    if (rows.length !== expected.length + 1) throw new Error(`stored ${rows.length}, expected ${expected.length} and one sample`);
    const again = await quickSync();
    if (again.status !== 'done' || (await samples()).length !== 1) throw new Error('sample posts came back with the next sync');
    return { data: { stored: rows.length, samplesLeft: left.length } };
  }, { timeout: 260_000 });

  await suite.check('no errors in the service worker, dashboard, popup or on x.com', async () => {
    // The sync tabs ran unattached; check what their overlay ended with instead.
    for (const target of xTabs()) {
      const card = await overlayText(target).catch(() => null);
      if (card?.state === 'error') errors.push(`sync overlay reported a problem: ${card.text.slice(0, 200)}`);
    }
    if (errors.length) throw new Error(errors.slice(0, 5).join(' || '));
  });
} finally {
  const report = { suite: 'x-sim', at: new Date().toISOString(), summary: summarize(suite.results), results: suite.results, errors };
  writeFileSync(join(RESULTS_DIR, 'x-sim.json'), JSON.stringify(report, null, 2));
  printTable(suite.results, 'Real extension × simulated x.com');
  await browser.close().catch(() => undefined);
  await sim.close();
  rmSync(profile, { recursive: true, force: true });
  process.exitCode = suite.results.some((r) => r.status === 'fail') ? 1 : 0;
}
