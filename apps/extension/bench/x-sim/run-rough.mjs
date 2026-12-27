#!/usr/bin/env node
/**
 * The real built extension against an X that misbehaves (`state.rough` in ./server.mjs). After every check: nothing saved is
 * lost, nothing unfinished counts as complete, X is not asked again and again, and the next sync gets the rest.
 *   node bench/x-sim/run-rough.mjs [--skip-build] [--headful] [--large] [--only=<part of a check's name>]
 * --large adds a list of 12,000. Writes bench/results/x-sim-rough.json; exits 1 on failure.
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { RESULTS_DIR, SCRATCH } from '../e2e/lib/env.mjs';
import { Suite, printTable, summarize } from '../e2e/lib/harness.mjs';
import { SPECIAL, startSim } from './server.mjs';

const EXT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXT_DIR = process.env.XSIM_EXT_DIR || join(EXT_ROOT, '.output', 'chrome-mv3');
const PORT = Number(process.env.XSIM_PORT) || 8445;
const args = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!args.includes('--skip-build')) execSync('npx wxt build', { cwd: EXT_ROOT, stdio: 'inherit' });

const sim = await startSim(PORT, join(SCRATCH, 'certs'));
const START = structuredClone({ ...sim.state, requests: [] });
const x = (rough = {}, patch = {}) => Object.assign(sim.state, structuredClone(START), { rough }, patch);

const profile = mkdtempSync(join(tmpdir(), 'twtdash-xsim-rough-'));
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: !args.includes('--headful'),
  pipe: true,
  enableExtensions: true,
  userDataDir: profile,
  // Nothing leaves this machine: every host is the stand-in, or nobody.
  args: [`--host-resolver-rules=${['x.com', 'api.x.com', 'twitter.com'].map((h) => `MAP ${h} 127.0.0.1:${PORT}`).join(',')},MAP * ~NOTFOUND`, '--ignore-certificate-errors', '--no-first-run', '--window-size=1280,900'],
});
const suite = new Suite('x-sim-rough');
const only = args.find((a) => a.startsWith('--only='))?.slice(7);
const check = (name, fn, opts) => (!only || name.includes(only) || /^install|^no errors/.test(name) ? suite.check(name, fn, opts) : undefined);
const errors = [];
let extId = '';
let dash;

const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};
async function until(fn, what, timeout = 60_000, every = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(every);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const rows = (store) =>
  dash.evaluate(
    (s) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('twtdash');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const q = r.result.transaction(s).objectStore(s).getAll();
          q.onsuccess = () => (res(q.result), r.result.close());
          q.onerror = () => rej(q.error);
        };
      }),
    store,
  );
const stored = (key) => dash.evaluate((k) => chrome.storage.local.get(k).then((o) => o[k]), key);
const say = (m) => dash.evaluate((msg) => chrome.runtime.sendMessage(msg), m);
const told = (s) => `${s.status}/${s.reason ?? ''} found ${s.found} added ${s.added} unread ${s.unread ?? 0}`;
const isDone = (s) => assert(s.status === 'done' && s.ended, `the sync ended ${told(s)}`);
const ended = (s, status, reason) => assert(s.status === status && s.reason === reason, `expected ${status}/${reason}, the sync ended ${told(s)}`);
const notComplete = async () => assert(!(await stored('lastSync'))?.bookmark && !(await stored('backfill'))?.bookmark?.completedAt, 'counted as complete');
async function hasAll(posts = sim.expected()) {
  const ids = new Set((await rows('bookmarks')).map((b) => b.id));
  const gone = posts.filter((p) => !ids.has(p.id));
  assert(!gone.length && ids.size === posts.length, `${gone.length} of ${posts.length} missing, ${ids.size} stored`);
  return ids.size;
}
async function openDash(hash = '#/home') {
  dash = await browser.newPage();
  dash.on('pageerror', (e) => errors.push(`dashboard: ${e.message}`));
  await dash.setViewport({ width: 1440, height: 900 });
  await dash.goto(`chrome-extension://${extId}/dashboard.html${hash}`, { waitUntil: 'domcontentloaded' });
}
async function fresh() {
  // One X tab at a time: the checks do things to it.
  for (const p of await browser.pages()) if (/^https:\/\/x\.com/.test(p.url())) await p.close();
  await dash.evaluate(async () => {
    await new Promise((res, rej) => {
      const r = indexedDB.open('twtdash');
      r.onsuccess = () => {
        const names = ['bookmarks', 'dismissed', 'syncRuns', 'collections'];
        const tx = r.result.transaction(names, 'readwrite');
        for (const n of names) tx.objectStore(n).clear();
        tx.oncomplete = () => (r.result.close(), res());
        tx.onerror = () => rej(tx.error);
      };
    });
    await chrome.storage.local.remove(['backfill', 'lastSync', 'syncState', 'frontier']);
    await chrome.storage.local.set({ captureConsentAt: 1 });
  });
}
const xTab = () => until(async () => (await browser.pages()).find((p) => /^https:\/\/x\.com/.test(p.url())), 'the X tab', 20_000);
/** Start one; `end()` waits for its end. */
async function start(mode = 'full') {
  const since = Date.now();
  const res = await say({ type: 'sync/start', source: 'bookmark', mode });
  assert(res?.ok, `the sync did not start: ${JSON.stringify(res)}`);
  return {
    end: async (timeout = 170_000) => {
      const s = await until(async () => {
        const st = await stored('syncState');
        return (st?.startedAt ?? 0) >= since && ['done', 'stopped', 'error'].includes(st.status) ? st : null;
      }, 'the sync to end', timeout);
      return { ...s, seconds: Math.round((Date.now() - since) / 1000) };
    },
    found: (n) => until(async () => ((await stored('syncState'))?.found ?? 0) >= n, `${n} posts`, 60_000, 100),
  };
}
const sync = async (mode, timeout) => (await start(mode)).end(timeout);
/** Sync again on an X that behaves: everything is there. */
async function carriesOn(patch) {
  x({}, patch);
  isDone(await sync());
  return hasAll();
}
/** The card on X’s page lives in a closed shadow root, which only the debugger can see into. */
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
const card = async () => (await overlayText((await xTab()).target()).catch(() => null))?.text ?? '';
async function cardSays(re, timeout) {
  let last = '';
  await until(async () => re.test((last = (await card()) || last)), 'the card', timeout).catch(() => assert(false, `the card never said ${re}; last: ${last}`));
}
const pageText = () => dash.evaluate(() => document.body.innerText);
async function settingsSay(re) {
  await dash.bringToFront();
  await dash.evaluate(() => (location.hash = '#/settings/sync'));
  await until(async () => re.test(await pageText()), `Settings to say ${re}`, 15_000);
}
const asked = (page) => sim.state.requests.filter((r) => r === `list bookmark ${page}`).length;

try {
  await check('install', async () => {
    x();
    extId = await browser.installExtension(EXT_DIR);
    const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extId), { timeout: 20_000 });
    (await sw.worker())?.on('console', (m) => m.type() === 'error' && errors.push(`service worker: ${m.text().slice(0, 300)}`));
    await openDash();
    await fresh();
  });

  await check('0, 1, 19, 20 and 800 bookmarks, on both sites', async () => {
    const data = {};
    for (const variant of ['classic', 'rebuilt'])
      for (const posts of [0, 1, 19, 20, 800]) {
        x({}, { variant, posts, empty: !posts });
        await fresh();
        const s = await sync('full', 400_000);
        isDone(s);
        await hasAll();
        assert(s.found === sim.expected().length, `${variant} ${posts}: ${told(s)}`);
        data[`${variant} ${posts}`] = `${s.seconds}s${s.quiet ? ' quiet' : ''}`;
      }
    return { data };
  }, { timeout: 1_000_000 });

  await check('a page after 40 seconds, every page twice, and an empty one in the middle', async () => {
    const data = {};
    for (const [name, rough] of [['late', { late: { page: 2, ms: 40_000 } }], ['twice', { twice: true }], ['empty', { blank: 2 }]]) {
      x(rough);
      await fresh();
      const s = await sync();
      isDone(s);
      await hasAll();
      assert(s.found === sim.expected().length, `${name}: counted ${told(s)}`);
      if (name === 'late') assert(asked(2) === 1, `the late page was asked for ${asked(2)} times`);
      data[name] = `${s.seconds}s`;
    }
    return { data };
  }, { timeout: 400_000 });

  await check('fields renamed or gone: nothing blank is stored, nothing stored changes', async () => {
    x();
    await fresh();
    isDone(await sync());
    const content = async () => JSON.stringify((await rows('bookmarks')).map(({ updatedAt: _, sortIndex: _s, savedAt: _a, savedAtGuess: _g, ...b }) => b).sort((a, b) => (a.id < b.id ? -1 : 1)));
    const before = await content();
    const data = {};
    for (const [name, replace, after] of [
      ['text', [['"full_text":', '"words":'], ['"text":', '"words":']]],
      ['author', [['"screen_name":', '"at_name":']]],
      ['place in the list', [['"sortIndex":', '"position":']]],
      ['kind of cursor', [['"cursorType":"Bottom"', '"cursorType":"Next"']]],
      ['name of the cursor in requests', [], true],
      ['the list itself', [['"instructions":', '"steps":']]],
    ]) {
      x({ replace, after });
      const s = await sync('full', 200_000);
      const now = await rows('bookmarks');
      assert(now.length === sim.expected().length, `${name}: ${now.length} stored`);
      assert(now.every((b) => b.text && b.author?.handle), `${name}: a post lost its words or its author`);
      if (name === 'text' || name === 'the list itself') assert((await content()) === before && s.status !== 'done', `${name}: ${told(s)}`);
      data[name] = `${told(s)}, ${s.seconds}s`;
    }
    return { data };
  }, { timeout: 900_000 });

  await check('a server fault once; for good; and a plain no', async () => {
    const data = {};
    x({ fail: { page: 2, status: 500, times: 1 }, badVideo: true });
    await fresh();
    const once = await start();
    await cardSays(/Trying again/, 40_000);
    const s = await once.end();
    isDone(s);
    await hasAll();
    assert(!(await (await xTab()).evaluate(() => window.pressed)), 'a "Retry" button inside a post was pressed');
    data.once = `${s.seconds}s`;
    for (const [status, most] of [[503, 7], [403, 2]]) {
      x({ fail: { page: 2, status, times: 1e9 } });
      await fresh();
      const never = await sync('full', 300_000);
      ended(never, 'error', 'loadFailed');
      await notComplete();
      assert(asked(2) <= most, `asked ${asked(2)} times`);
      data[status] = `${told(never)}, asked ${asked(2)} times, ${never.seconds}s`;
    }
    await carriesOn();
    return { data };
  }, { timeout: 800_000 });

  await check('X limits after every page: stops after a few, and says so', async () => {
    x({ fail: { page: 'every', status: 429, code: 88, retryAfter: 6 } }, { posts: 300 });
    await fresh();
    const s = await sync('full', 200_000);
    ended(s, 'error', 'rateLimited');
    await notComplete();
    const refused = sim.state.requests.filter((r) => r.startsWith('list')).length;
    await sleep(8000);
    assert(sim.state.requests.filter((r) => r.startsWith('list')).length === refused, 'X was asked again after the end');
    await settingsSay(/slow down/i);
    const had = (await rows('bookmarks')).length;
    assert(had >= 70, `only ${had} kept`);
    await carriesOn({ posts: 300 });
    return { data: { end: told(s), seconds: s.seconds } };
  }, { timeout: 500_000 });

  await check('a dialog of X over the list: said so, nothing pressed, goes on once closed; and one that stays', async () => {
    x({ cover: { page: 2, ms: 25_000 } });
    await fresh();
    const run = await start();
    await cardSays(/showing something over the list/, 40_000);
    const s = await run.end();
    isDone(s);
    await hasAll();
    x({ cover: { page: 2, ms: 0 } });
    await fresh();
    const stays = await sync('full', 220_000);
    ended(stays, 'stopped', 'covered');
    await notComplete();
    assert(!(await (await xTab()).evaluate(() => window.pressed)), 'a button in the dialog was pressed');
    await settingsSay(/something over the list/);
    await carriesOn();
    return { data: { closed: `${s.seconds}s`, stays: `${told(stays)}, ${stays.seconds}s` } };
  }, { timeout: 500_000 });

  await check('a captcha in the middle: stops and leaves it alone', async () => {
    x({ captcha: 2 });
    await fresh();
    const s = await sync();
    ended(s, 'error', 'locked');
    await notComplete();
    const n = sim.state.requests.length;
    await sleep(4000);
    assert(sim.state.requests.length === n, 'went on');
    await carriesOn();
    return { data: { seconds: s.seconds } };
  }, { timeout: 300_000 });

  await check('the list stops although there is more', async () => {
    x({ silentAfter: 2 });
    await fresh();
    const s = await sync();
    ended(s, 'stopped', 'loadFailed');
    await notComplete();
    // And then one that ends much too soon.
    x({}, { posts: 10 });
    const short = await sync();
    ended(short, 'stopped', 'loadFailed');
    await notComplete();
    await carriesOn();
    return { data: { cut: told(s), short: told(short) } };
  }, { timeout: 300_000 });

  await check('posts of every odd kind', async () => {
    x({ special: true });
    await fresh();
    const s = await sync();
    isDone(s);
    const got = new Map((await rows('bookmarks')).map((b) => [b.id, b]));
    const odd = sim.expected().filter((p) => p.name);
    const wrong = SPECIAL.filter((k) => !!got.get(odd.find((p) => p.name === k.name).id) !== k.kept).map((k) => k.name);
    assert(!wrong.length, `wrong: ${wrong.join(', ')}`);
    assert(!s.unread, `deleted and protected posts were called unreadable: ${told(s)}`);
    const row = (name) => got.get(odd.find((p) => p.name === name).id);
    assert(row('very long').text.length > 20_000, 'the long post was cut');
    assert(/bees/i.test(JSON.stringify(row('article'))) && /Spaces/.test(JSON.stringify(row('poll'))), 'the article or the poll lost what it says');
    return { data: { end: told(s) } };
  }, { timeout: 200_000 });

  await check('X in Hindi, Arabic (right to left) and Japanese, with a fault on the way', async () => {
    const data = {};
    for (const [lang, retryLabel] of [['hi', 'फिर से कोशिश करें'], ['ar', 'إعادة المحاولة'], ['ja', 'やりなおす']]) {
      x({ lang, fail: { page: 2, status: 500, times: 1 } }, { retryLabel });
      await fresh();
      const s = await sync();
      isDone(s);
      await hasAll();
      const run = (await rows('syncRuns')).at(-1);
      assert(run.report.includes(`in ${lang}`), 'the report does not say the language');
      data[lang] = `${s.seconds}s`;
    }
    return { data };
  }, { timeout: 400_000 });

  await check('the tab is loaded again, closed, or goes to another site halfway', async () => {
    const data = {};
    x({}, { delay: 1500 });
    await fresh();
    const again = await start();
    await again.found(35);
    await (await xTab()).reload();
    const s = await again.end();
    isDone(s);
    await hasAll();
    assert(s.found === sim.expected().length, `after a reload: ${told(s)}`);
    data.reloaded = told(s);
    for (const [name, act] of [['closed', (p) => p.close()], ['elsewhere', (p) => p.goto(`chrome-extension://${extId}/THIRD_PARTY_LICENSES.txt`).catch(() => undefined)]]) {
      x({}, { delay: 1500 });
      await fresh();
      const run = await start();
      await run.found(35);
      await act(await xTab());
      const cut = await run.end(60_000);
      assert(cut.status === 'stopped', `${name}: ${told(cut)}`);
      await notComplete();
      assert((await rows('syncRuns')).at(-1).report, `${name}: no report`);
      data[name] = told(cut);
      await carriesOn();
    }
    return { data };
  }, { timeout: 500_000 });

  await check('the X tab crashes: the sync ends by itself within seconds, and Sync carries on', async () => {
    x({}, { delay: 1500 });
    await fresh();
    const run = await start();
    await run.found(35);
    const tab = await xTab();
    const cdp = await tab.createCDPSession();
    const at = Date.now();
    void cdp.send('Page.crash').catch(() => undefined);
    const s = await run.end(30_000);
    assert(s.status === 'stopped', told(s));
    const seconds = Math.round((Date.now() - at) / 1000);
    await notComplete();
    await dash.evaluate(async () => chrome.tabs.remove((await chrome.storage.local.get('syncState')).syncState.tabId));
    await carriesOn();
    return { data: { end: told(s), noticedAfter: `${seconds}s` } };
  }, { timeout: 200_000 });

  await check('a complete library, and a list that ends above it: no hole stays', async () => {
    x({}, { posts: 60 });
    await fresh();
    isDone(await sync());
    // The newest posts are missing here, and X shows only the first few of its list.
    const newest = sim.expected().slice(0, 50).map((p) => p.id);
    const old = sim.expected().at(-1).id;
    await dash.evaluate(async (ids, covered) => {
      await new Promise((res, rej) => {
        const r = indexedDB.open('twtdash');
        r.onsuccess = () => {
          const tx = r.result.transaction('bookmarks', 'readwrite');
          ids.forEach((id) => tx.objectStore('bookmarks').delete(id));
          tx.oncomplete = () => (r.result.close(), res());
          tx.onerror = () => rej(tx.error);
        };
      });
      const { backfill } = await chrome.storage.local.get('backfill');
      backfill.bookmark.frontier = { ids: [covered] };
      await chrome.storage.local.set({ backfill });
    }, newest, old);
    x({}, { posts: 10 });
    const short = await sync('quick');
    ended(short, 'stopped', 'loadFailed');
    x({}, { posts: 60 });
    const s = await sync('quick');
    assert(s.status === 'done', told(s));
    await hasAll();
    return { data: { short: told(short), after: told(s) } };
  }, { timeout: 200_000 });

  await check('no network halfway: waits, says so, goes on', async () => {
    x({}, { delay: 1500 });
    await fresh();
    const run = await start();
    await run.found(15);
    const tab = await xTab();
    // Requests fail, and the page is told why.
    const cdp = await tab.createCDPSession();
    const network = (offline) => cdp.send('Network.overrideNetworkState', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await tab.setOfflineMode(true);
    await network(true);
    // Looking at the card puts the tab back online (the debugger lets go of it): only once.
    await sleep(12_000);
    const said = await card();
    assert(/offline/i.test(said), `the card says: ${said}`);
    await tab.setOfflineMode(false);
    await network(false);
    const s = await run.end();
    isDone(s);
    await hasAll();
    return { data: { seconds: s.seconds } };
  }, { timeout: 300_000 });

  await check('X cannot be reached at all: ends, and Sync works once it can', async () => {
    x();
    await fresh();
    for (const p of await browser.pages()) if (/x\.com/.test(p.url())) await p.close();
    sim.server.closeAllConnections();
    await new Promise((r) => sim.server.close(r));
    let s;
    try {
      s = await sync('full', 60_000);
    } finally {
      await new Promise((r) => sim.server.listen(PORT, '127.0.0.1', r));
    }
    assert(s.status === 'error' && ['couldNotOpen', 'offline'].includes(s.reason), told(s));
    await notComplete();
    await carriesOn();
    return { data: { end: told(s), seconds: s.seconds } };
  }, { timeout: 200_000 });

  await check('the report can be read in full before it is copied, and holds nothing private', async () => {
    x();
    isDone(await sync());
    await settingsSay(/Recent syncs/i);
    await dash.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Report').click());
    const text = await until(() => dash.evaluate(() => document.querySelector('main pre')?.textContent), 'the report', 10_000);
    const secrets = ['simuser', 'simauthor', 'http', '@', '900', ...sim.expected().map((p) => p.id)];
    const leaked = secrets.filter((v) => text.includes(v));
    assert(!leaked.length, `in the report: ${leaked.join(', ')}`);
    const n = String(sim.expected().length);
    assert(text.includes(`posts read: ${n}`) && /End known by: (said by X|empty page)/.test(text), text);
    return { data: { report: text } };
  }, { timeout: 120_000 });

  if (args.includes('--large'))
    await check('12,000 bookmarks', async () => {
      x({}, { posts: 12_000 });
      await fresh();
      const s = await sync('full', 1_100_000);
      isDone(s);
      const n = await hasAll();
      assert(s.found === n, told(s));
      assert((await rows('syncRuns')).at(-1).report?.includes('posts read: 11,'), 'the report is missing');
      return { data: { stored: n, seconds: s.seconds } };
    }, { timeout: 1_150_000 });

  await check('no errors in the service worker or the dashboard', async () => assert(!errors.length, errors.slice(0, 5).join(' || ')));

  // Last: the extension starts anew.
  await check('twtdash is updated halfway', async () => {
    x({}, { delay: 1500 });
    await fresh();
    const run = await start();
    await run.found(35);
    // Loading the same folder again is what an update looks like to an extension.
    await browser.installExtension(EXT_DIR);
    await sleep(4000);
    await openDash('#/settings/sync');
    const s = await until(async () => {
      const st = await stored('syncState');
      return ['stopped', 'error'].includes(st?.status) ? st : null;
    }, 'the sync to end', 30_000);
    ended(s, 'stopped', 'updated');
    await notComplete();
    assert((await rows('bookmarks')).length >= 30, 'posts were lost');
    await settingsSay(/twtdash was updated/);
    await carriesOn();
    return { data: { end: told(s) } };
  }, { timeout: 200_000 });
} finally {
  const out = { suite: 'x-sim-rough', at: new Date().toISOString(), summary: summarize(suite.results), results: suite.results, errors };
  writeFileSync(join(RESULTS_DIR, 'x-sim-rough.json'), JSON.stringify(out, null, 2));
  printTable(suite.results, 'Real extension × an X that misbehaves (simulated)');
  await browser.close().catch(() => undefined);
  await sim.close();
  rmSync(profile, { recursive: true, force: true });
  process.exitCode = suite.results.some((r) => r.status === 'fail') ? 1 : 0;
}
