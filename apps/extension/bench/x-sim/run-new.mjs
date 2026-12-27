#!/usr/bin/env node
/**
 * The real built extension against the site X rebuilt in 2026 (./server-new.mjs), and against an account that X moves from the
 * old site to the new one. ./run.mjs covers the old site and everything after the sync.
 *   node bench/x-sim/run-new.mjs [--skip-build] [--headful] [--large] [--only=<part of a check's name>]
 * --large also puts the dates of 20,000 posts right, as after an update from 1.2.4, in the browser's own database.
 * Writes bench/results/x-sim-new.json; exits 1 on failure.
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

const EXT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXT_DIR = process.env.XSIM_EXT_DIR || join(EXT_ROOT, '.output', 'chrome-mv3');
const PORT = Number(process.env.XSIM_PORT) || 8444;
const args = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!args.includes('--skip-build')) execSync('npx wxt build', { cwd: EXT_ROOT, stdio: 'inherit' });

const sim = await startSim(PORT, join(SCRATCH, 'certs'));
const START = structuredClone({ ...sim.state, requests: [] });
/** Every check starts from the same X, apart from what it says here. */
const x = (patch = {}) => Object.assign(sim.state, structuredClone(START), { variant: 'rebuilt' }, patch);

const profile = mkdtempSync(join(tmpdir(), 'twtdash-xsim-new-'));
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: !args.includes('--headful'),
  pipe: true,
  enableExtensions: true,
  userDataDir: profile,
  args: [`--host-resolver-rules=${['x.com', 'api.x.com', 'twitter.com'].map((h) => `MAP ${h} 127.0.0.1:${PORT}`).join(',')}`, '--ignore-certificate-errors', '--no-first-run', '--window-size=1280,900'],
});
const suite = new Suite('x-sim-new');
const only = args.find((a) => a.startsWith('--only='))?.slice(7);
// The others build on the agreement and the library of the first ones.
const check = (name, fn, opts) => (!only || name.includes(only) || /^before the agreement|^1\. |^no errors/.test(name) ? suite.check(name, fn, opts) : undefined);
const errors = [];
let extId = '';
let dash;

const idb = (store, page = dash) =>
  page.evaluate(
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
const storageGet = (key) => dash.evaluate((k) => chrome.storage.local.get(k).then((o) => o[k]), key);
async function until(fn, what, timeout = 60_000, every = 300) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(every);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};
const pageText = () => dash.evaluate(() => document.body.innerText);
/** Start a sync, wait for its end. */
async function sync(mode = 'full', source = 'bookmark', timeout = 150_000) {
  const since = Date.now();
  const res = await dash.evaluate((m) => chrome.runtime.sendMessage(m), { type: 'sync/start', source, mode });
  assert(res?.ok, `the sync did not start: ${JSON.stringify(res)}`);
  const s = await until(async () => {
    const st = await storageGet('syncState');
    return (st?.startedAt ?? 0) >= since && ['done', 'stopped', 'error'].includes(st.status) ? st : null;
  }, 'the sync to end', timeout);
  return { ...s, seconds: Math.round((Date.now() - since) / 1000) };
}
const told = (s) => `${s.status}/${s.reason ?? ''} found ${s.found} added ${s.added} unread ${s.unread ?? 0}`;
const isDone = (s) => assert(s.status === 'done' && s.ended, `the sync ended ${told(s)}`);
/** Exactly the posts of X are in the library. */
async function hasAll(posts = sim.expected()) {
  const ids = new Set((await idb('bookmarks')).map((b) => b.id));
  const gone = posts.filter((p) => !ids.has(p.id));
  assert(!gone.length && ids.size === posts.length, `${gone.length} of ${posts.length} missing, ${ids.size} stored`);
  return ids.size;
}
/** What the library holds of X's posts, without what a re-read may change. */
const content = (rows) => JSON.stringify(rows.map(({ updatedAt: _u, sortIndex: _s, savedBy: _b, ...b }) => b).sort((a, b) => (a.id < b.id ? -1 : 1)));
/** An empty library, as on a new install, that has already agreed. */
async function fresh() {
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
const openX = async (path) => {
  const page = await browser.newPage();
  await page.goto(`https://x.com${path}`, { waitUntil: 'load' });
  return page;
};
/** The page nearest to what the user sees of the last run in Settings. */
async function report() {
  await dash.evaluate(() => (location.hash = '#/settings/sync'));
  await dash.bringToFront();
  await until(() => dash.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((e) => e.textContent.trim() === 'Report');
    if (b && b.getAttribute('aria-expanded') === 'false') b.click();
    return !!document.querySelector('main pre');
  }), 'the report in Settings', 15_000);
  return dash.evaluate(() => document.querySelector('main pre').textContent);
}

try {
  await check('before the agreement the posts written into X’s page are not kept', async () => {
    x();
    extId = await browser.installExtension(EXT_DIR);
    const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extId), { timeout: 20_000 });
    (await sw.worker())?.on('console', (m) => m.type() === 'error' && errors.push(`service worker: ${m.text().slice(0, 300)}`));
    dash = await browser.newPage();
    dash.on('pageerror', (e) => errors.push(`dashboard: ${e.message}`));
    await dash.setViewport({ width: 1440, height: 900 });
    await dash.goto(`chrome-extension://${extId}/dashboard.html#/welcome`, { waitUntil: 'domcontentloaded' });
    await until(async () => /Sync bookmarks/.test(await pageText()), 'Welcome', 20_000);
    const text = await pageText();
    assert(/opens your bookmarks( or likes)? page on X and scrolls through it for you\. X’s rules restrict automation\./.test(text), 'Welcome does not say that twtdash scrolls X');
    for (const form of ['a', 'b']) {
      x({ form });
      const page = await openX('/i/bookmarks');
      await sleep(2000);
      assert(page.url().endsWith('/i/history'), `X should have gone on to /i/history, is at ${page.url()}`);
      assert(await page.evaluate(() => document.querySelectorAll('article').length > 0 && !/bookmark_timeline_v2/.test(document.documentElement.outerHTML)), 'the page did not show its posts, or kept its scripts');
      await page.close();
    }
    const kept = await dash.evaluate(() => chrome.storage.local.get(null));
    assert(!(await idb('bookmarks')).length && !kept.viewer && !kept.captureConsentAt, 'something from X was kept');
  });

  await check('1. a full sync of 90 from the button on Welcome, then a quick one that adds nothing', async () => {
    x();
    const since = Date.now();
    await dash.bringToFront();
    await dash.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /^\s*Sync bookmarks\s*$/.test(b.textContent)).click());
    const s = await until(async () => {
      const st = await storageGet('syncState');
      return (st?.startedAt ?? 0) >= since && ['done', 'stopped', 'error'].includes(st.status) ? st : null;
    }, 'the first sync', 150_000);
    isDone(s);
    const stored = await hasAll();
    const rows = new Map((await idb('bookmarks')).map((b) => [b.id, b]));
    // The very moment of each save, and X's order.
    for (const p of sim.expected()) assert(rows.get(p.id).savedAt === p.savedAt && !rows.get(p.id).savedAtGuess, `${p.id} was saved ${new Date(p.savedAt).toISOString()}, stored ${new Date(rows.get(p.id).savedAt).toISOString()}`);
    const lists = sim.state.requests.filter((r) => r.startsWith('list bookmark'));
    assert(!lists.includes('list bookmark '), 'the first page was asked for again: it came with the page');
    const q = await sync('quick');
    assert(q.status === 'done' && q.added === 0, `quick: ${told(q)}`);
    return { data: { stored, pages: lists.length + 1, quickFound: q.found } };
  }, { timeout: 300_000 });

  await check('new posts on top: a quick sync reads just those, in the other form of the page', async () => {
    x({ extra: 5, form: 'b' });
    const q = await sync('quick');
    assert(q.status === 'done' && q.added === 5, told(q));
    await hasAll();
    return { data: { pages: sim.state.requests.filter((r) => r.startsWith('list bookmark')).length + 1, seconds: q.seconds } };
  }, { timeout: 160_000 });

  await check('2. libraries of 1, 11, 20 and 21 posts', async () => {
    const data = {};
    for (const posts of [1, 11, 20, 21]) {
      x({ posts, softRedirect: posts === 11 });
      await fresh();
      const s = await sync();
      isDone(s);
      await hasAll();
      data[posts] = `${s.seconds}s`;
    }
    return { data };
  }, { timeout: 300_000 });

  await check('3. nothing saved on X says so; posts that cannot be read never do', async () => {
    x({ empty: true });
    await fresh();
    const none = await sync();
    assert(none.status === 'done' && !none.found && !none.unread, told(none));
    await dash.bringToFront();
    await until(async () => /no bookmarks|haven’t bookmarked|nothing bookmarked/i.test(await pageText()), 'the dashboard to say that there are none', 10_000);
    x({ change: 'text' });
    const bad = await sync();
    assert(bad.status === 'error' && bad.reason === 'xChanged' && bad.unread > 0, told(bad));
    assert(!(await idb('bookmarks')).length, 'a blank post was stored');
    return { data: { none: told(none), unreadable: told(bad) } };
  }, { timeout: 200_000 });

  await check('4. a first page that breaks off, or that nobody knows how to read: partly synced', async () => {
    const data = {};
    for (const form of ['cut', 'unknown']) {
      x({ form });
      await fresh();
      const s = await sync();
      assert(s.status === 'stopped' && s.reason === 'pageMissing', `${form}: ${told(s)}`);
      const n = (await idb('bookmarks')).length;
      assert(n === sim.expected().length - 20 || n > 50, `${form}: only ${n} of the posts that came are stored`);
      assert(!(await storageGet('lastSync'))?.bookmark && !(await storageGet('backfill'))?.bookmark?.completedAt, `${form}: counted as complete`);
      await dash.bringToFront();
      await dash.evaluate(() => (location.hash = '#/home'));
      await until(async () => /Partly synced/.test(await pageText()), `the dashboard to say "Partly synced" (${form})`, 10_000);
      data[form] = told(s);
      // The next one closes the gap.
      x();
      isDone(await sync('quick'));
      await hasAll();
    }
    return { data };
  }, { timeout: 360_000 });

  let shapes = '';
  await check('5. X changes its posts once more: said so, and not one stored post changes', async () => {
    const before = content(await idb('bookmarks'));
    const data = {};
    for (const change of ['text', 'moved']) {
      x({ change });
      const s = await sync();
      assert(s.status === 'error' && s.reason === 'xChanged' && s.unread > 0, `${change}: ${told(s)}`);
      assert(content(await idb('bookmarks')) === before, `${change}: the library changed`);
      shapes += await report();
      data[change] = told(s);
      assert(/X changed its page/.test(await pageText()), 'the dashboard does not say what happened');
    }
    return { data };
  }, { timeout: 200_000 });

  await check('13. the report holds none of X’s texts, handles or ids', async () => {
    assert(/body_text: string/.test(shapes) && /payload/.test(shapes), 'the report does not show what changed');
    assert(/rebuilt site, page \/i\/history/.test(shapes) && /posts not read: \d+/.test(shapes), `the report misses the basics: ${shapes.slice(0, 400)}`);
    const secrets = new Set(['900', 'simuser', 'http', 'c20', 'Recipes']);
    for (const p of sim.expected()) {
      const t = p.result.tweet ?? p.result;
      const u = t.core.user_results.result;
      for (const v of [p.id, u.core?.screen_name ?? u.legacy.screen_name, u.core?.name ?? u.legacy.name, u.rest_id, ...t.legacy.full_text.split(/\s+/).filter((w) => w.length > 7 && !/bookmark/i.test(w))]) secrets.add(v);
    }
    // Names of fields are in it on purpose.
    const lines = shapes.split('\n').map((l) => l.replace(/media_url_https/g, ''));
    const leaked = [...secrets].filter((v) => lines.some((l) => l.includes(v)));
    assert(!leaked.length, `in the report: ${leaked.slice(0, 5).join(', ')}`);
    return { data: { checked: secrets.size, lines: lines.length } };
  });

  await check('6. X gives its request a name nobody has seen', async () => {
    x({ opName: 'qZxWv' });
    await fresh();
    isDone(await sync());
    return { data: { stored: await hasAll() } };
  }, { timeout: 160_000 });

  await check('7. an account that moves from the old site to the new one, and back, loses nothing', async () => {
    x({ variant: 'classic' });
    await fresh();
    isDone(await sync());
    await hasAll();
    const before = await idb('bookmarks');
    assert(before.some((b) => b.card?.title) && before.some((b) => b.quoted), 'the old site gave no cards or quotes');
    x();
    isDone(await sync());
    assert(content(await idb('bookmarks')) === content(before), 'the new site’s copy changed the library');
    const q = await sync('quick');
    assert(q.status === 'done' && q.added === 0, told(q));
    x({ variant: 'classic', extra: 3 });
    const back = await sync('quick');
    assert(back.status === 'done' && back.added === 3, told(back));
    await hasAll();
  }, { timeout: 400_000 });

  await check('8. likes, a folder and the list of folders; a folder never counts as the bookmarks', async () => {
    x();
    const s = await sync('full', 'like');
    isDone(s);
    const liked = (await idb('bookmarks')).filter((b) => b.sources.includes('like')).length;
    assert(liked === sim.likes().length, `${liked} likes stored, expected ${sim.likes().length}`);
    await fresh();
    const page = await openX('/i/history/bookmarks/77');
    const ids = sim.folder().map((p) => p.id);
    await until(async () => {
      const [c, ...more] = await idb('collections');
      return c?.name === 'Recipes' && !more.length && (await idb('bookmarks')).filter((b) => ids.includes(b.id) && b.collections.includes(c.id)).length === ids.length;
    }, 'the folder', 20_000);
    await page.close();
    assert(!(await storageGet('lastSync'))?.bookmark && !(await storageGet('backfill'))?.bookmark?.completedAt, 'a folder counted as a sync of the bookmarks');
    isDone(await sync());
    await hasAll();
    return { data: { likes: liked, folder: ids.length } };
  }, { timeout: 300_000 });

  await check('9. the bookmark button on X’s home page saves, and takes out', async () => {
    x();
    const page = await openX('/home');
    await page.waitForSelector('body[data-ready="1"]', { timeout: 20_000 });
    await sleep(500);
    const [a] = sim.homePosts();
    const press = (label) => page.evaluate((id, l) => document.querySelector(`article[data-id="${id}"] button[aria-label="${l}"]`).click(), a.id, label);
    const row = async () => (await idb('bookmarks')).find((b) => b.id === a.id);
    await press('Bookmark');
    const saved = await until(row, 'the post', 15_000);
    assert(saved.text && saved.author.handle && Math.abs(saved.savedAt - Date.now()) < 60_000, `stored ${JSON.stringify(saved).slice(0, 200)}`);
    await press('Remove from Bookmarks');
    await until(async () => !(await row()), 'the post to go', 15_000);
    await page.close();
  }, { timeout: 90_000 });

  await check('10. every way a list can end after a full page', async () => {
    const data = {};
    for (const end of ['cursors', 'none', 'repeat']) {
      x({ posts: 40, end });
      await fresh();
      const s = await sync();
      isDone(s);
      await hasAll();
      data[end] = `${s.seconds}s`;
    }
    // X just stops after a full page: that is no end.
    x({ stallAfter: 2 });
    await fresh();
    const s = await sync();
    assert(s.status === 'stopped' && s.reason === 'loadFailed', `a stall: ${told(s)}`);
    return { data: { ...data, stall: told(s) } };
  }, { timeout: 400_000 });

  await check('11. X limits us, with a time to wait and without; and a first answer after 20 seconds', async () => {
    x({ ratelimit: 2, retryAfter: 6, exposed: true });
    await fresh();
    const known = await sync();
    isDone(known);
    assert(sim.state.rateLimited, 'X never refused');
    await hasAll();
    x({ ratelimit: 2, retryAfter: 6 });
    await fresh();
    const unknown = await sync('full', 'bookmark', 200_000);
    isDone(unknown);
    await hasAll();
    assert(unknown.seconds >= 60, `X does not say how long: ${unknown.seconds} s is too soon`);
    x({ form: 'none', firstDelay: 20_000 });
    await fresh();
    const slow = await sync();
    isDone(slow);
    await hasAll();
    return { data: { withTime: known.seconds, without: unknown.seconds, slowFirstPage: slow.seconds } };
  }, { timeout: 500_000 });

  await check('12. signed out, and a locked account: stops at once and leaves it to the user', async () => {
    const data = {};
    for (const [name, patch, reason] of [['signed out', { loggedout: true }, 'loggedOut'], ['locked page', { lockedPage: true }, 'locked'], ['locked answers', { lockedError: true }, 'locked']]) {
      x(patch);
      // A quick one may have all it needs in the page itself, before X refuses the next one.
      const s = await sync(patch.lockedError ? 'full' : 'quick');
      assert(s.status === 'error' && s.reason === reason, `${name}: ${told(s)}`);
      const asked = sim.state.requests.length;
      await sleep(3000);
      const more = sim.state.requests.slice(asked).filter((r) => r.startsWith('list'));
      assert(!more.length, `${name}: went on asking X (${more.join()})`);
      data[name] = `${s.seconds}s`;
      await dash.evaluate((m) => chrome.runtime.sendMessage(m), { type: 'sync/stop' });
    }
    await hasAll();
    return { data };
  }, { timeout: 160_000 });

  await check('14. signed out, then logged in on the X tab: the import goes on by itself, and nothing says signed out any more', async () => {
    const data = {};
    for (const [name, press] of [['from X’s own login page, which goes on to Home', false], ['from “Log in to X” in twtdash', true]]) {
      await fresh();
      x({ loggedout: true });
      const s = await sync();
      assert(s.reason === 'loggedOut' && s.awaitingLogin, told(s));
      if (press) assert((await dash.evaluate((m) => chrome.runtime.sendMessage(m), { type: 'sync/focus' }))?.ok, 'the login page did not open');
      await sleep(4000);
      assert((await storageGet('syncState')).runId === s.runId, `${name}: went on before anyone had logged in`);
      const since = Date.now();
      sim.state.loggedout = false;
      const next = await until(async () => {
        const st = await storageGet('syncState');
        return st.runId !== s.runId && ['done', 'stopped', 'error'].includes(st.status) ? st : null;
      }, `${name}: the import to go on`, 60_000);
      isDone(next);
      assert(next.resumed, 'not started by the login');
      assert(((await storageGet('viewer'))?.seenAt ?? 0) > s.finishedAt, 'the login was not noted');
      await hasAll();
      data[name] = `${Math.round((Date.now() - since) / 1000)}s`;
    }
    return { data };
  }, { timeout: 240_000 });

  if (args.includes('--large')) {
    /** With no page of twtdash open, and with the dashboard open and the background stopped after the first stretch. */
    const update = async (open) => {
      const N = 20_000;
      await fresh();
      x({ posts: 1 });
      await sync();
      const [sample] = await idb('bookmarks');
      if (!open) await dash.goto(`chrome-extension://${extId}/THIRD_PARTY_LICENSES.txt`);
      await dash.evaluate(async (row, n) => {
        const top = Date.UTC(2026, 9, 20);
        const synced = Date.UTC(2026, 9, 21);
        const db = await new Promise((r) => { const q = indexedDB.open('twtdash'); q.onsuccess = () => r(q.result); });
        const tx = db.transaction('bookmarks', 'readwrite');
        for (let i = 0; i < n; i++) {
          const saved = top - i * 1_800_000;
          // Written long ago (the wrong reading was taken), or lately (a time counted down from the sync was).
          const position = BigInt(saved) << 20n;
          const created = i % 2 ? saved - 86_400_000 : Date.UTC(2011, 5, 1);
          tx.objectStore('bookmarks').put({ ...row, id: String(3_000_000_000 + i), createdAt: created, sortIndex: String(position), savedAt: i % 2 ? synced - 1 - i : Number(position >> 22n) + 1288834974657, capturedAt: synced, savedAtGuess: undefined, updatedAt: 1 });
        }
        await new Promise((r) => (tx.oncomplete = r));
        db.close();
        await chrome.storage.local.remove('savedDates');
      }, sample, N);
      const restart = async () => {
        const t = browser.targets().find((y) => y.type() === 'service_worker' && y.url().includes(extId));
        await (await t?.worker())?.close();
        await sleep(300);
        await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'stats/get' }).catch(() => null));
      };
      const t0 = Date.now();
      await restart();
      const half = open && await until(async () => {
        const p = await storageGet('savedDates');
        return p?.changed ? p : null;
      }, 'the first stretch', 60_000, 20);
      if (open) await restart();
      const end = await until(async () => {
        const p = await storageGet('savedDates');
        return p?.done ? p : null;
      }, 'the rest', 240_000, 250);
      const seconds = (Date.now() - t0) / 1000;
      const wrong = await dash.evaluate(async () => {
        const db = await new Promise((r) => { const q = indexedDB.open('twtdash'); q.onsuccess = () => r(q.result); });
        const all = await new Promise((r) => { const q = db.transaction('bookmarks').objectStore('bookmarks').getAll(); q.onsuccess = () => r(q.result); });
        db.close();
        return all.filter((b) => b.id.startsWith('30000') && b.savedAt !== Number(BigInt(b.sortIndex) >> 20n)).length;
      });
      assert(!wrong, `${wrong} dates are still wrong`);
      assert(end.changed >= N - 1000 && end.changed <= N, `${end.changed} changed`);
      if (!open) await dash.goto(`chrome-extension://${extId}/dashboard.html#/library/all`, { waitUntil: 'domcontentloaded' });
      return { data: { posts: N, seconds, ...(open ? { stoppedAfter: half.done ? 'finished before the stop' : half.changed } : {}), counted: end.changed } };
    };
    await check('an update from 1.2.4 with 20,000 posts, no page of twtdash open: every date is put right', () => update(false), { timeout: 360_000 });
    await check('an update from 1.2.4 with the dashboard open and the browser stopping halfway: the same', () => update(true), { timeout: 360_000 });
  }

  await check('no errors in the service worker or the dashboard', async () => assert(!errors.length, errors.slice(0, 5).join(' || ')));
} finally {
  const out = { suite: 'x-sim-new', at: new Date().toISOString(), summary: summarize(suite.results), results: suite.results, errors };
  writeFileSync(join(RESULTS_DIR, 'x-sim-new.json'), JSON.stringify(out, null, 2));
  printTable(suite.results, 'Real extension × X’s rebuilt site (simulated)');
  await browser.close().catch(() => undefined);
  await sim.close();
  rmSync(profile, { recursive: true, force: true });
  process.exitCode = suite.results.some((r) => r.status === 'fail') ? 1 : 0;
}
