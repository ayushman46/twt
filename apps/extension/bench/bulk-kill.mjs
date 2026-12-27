#!/usr/bin/env node
/**
 * Large bulk changes in real Chrome, with the browser killed in the middle of them.
 *
 *   node bench/bulk-kill.mjs [--ext=.output/chrome-mv3] [--posts=8000] [--only=archive,star,…] [--phases=do,undo,close,z]
 *
 * Fills a library, then for each action: does it from the keyboard, kills Chrome's whole process tree partway, starts
 * it again on the same profile and compares every record of every table with how it was. Each must be changed as a
 * whole or not at all, and nothing else may differ. Exit code 1 when a record does.
 */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const EXT = resolve(arg('ext') ?? '.output/chrome-mv3');
const POSTS = Number(arg('posts') ?? 8000);
if (!existsSync(join(EXT, 'manifest.json'))) throw new Error(`no build in ${EXT}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(join(tmpdir(), 'twtdash-kill-'));

const drop = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    console.log(`  (left behind: ${e.path})`); // Chrome had not let go of it yet
  }
};
/** How long after the key Chrome is killed at the latest: something that takes its time is caught in the middle of it. */
const PATIENCE = 2500;

async function start(profile) {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, pipe: true, enableExtensions: true, userDataDir: profile, protocolTimeout: 300_000, defaultViewport: { width: 1440, height: 900 }, args: ['--no-first-run', '--lang=en-US', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  const id = await browser.installExtension(EXT);
  const open = async (hash) => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => console.log('  page error:', e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(`chrome-extension://${id}/${hash === null ? 'manifest.json' : `dashboard.html${hash}`}`);
    // Chrome counts the unpacked folder as newly installed each time: the first page may greet instead.
    if (hash && hash !== '#/welcome') await p.waitForFunction((h) => { if (location.hash !== h) location.hash = h; return !!document.querySelector('main [data-count], main h2'); }, { timeout: 90_000, polling: 300 }, hash);
    return p;
  };
  /** As when the power goes: nothing gets to finish. */
  const kill = async (pid = browser.process().pid) => {
    try {
      if (process.platform === 'win32') execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
      else process.kill(pid, 'SIGKILL');
    } catch {
      /* it reports a child that was already gone */
    }
    // Gone only when it lets go of its lock on the profile.
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      try {
        rmSync(join(profile, 'lockfile'), { force: true });
        break;
      } catch {
        /* still held */
      }
    }
    await sleep(500);
  };
  return { browser, id, open, kill };
}

/** Runs in a page of the extension: a library that has been used, made of copies of the sample posts. */
const fill = async (n) => {
  const db = await new Promise((r) => ((q) => (q.onsuccess = () => r(q.result)))(indexedDB.open('twtdash')));
  const seeds = await new Promise((r) => ((q) => (q.onsuccess = () => r(q.result)))(db.transaction('bookmarks').objectStore('bookmarks').getAll()));
  const tx = db.transaction(['bookmarks', 'collections', 'recall'], 'readwrite');
  const posts = tx.objectStore('bookmarks');
  for (const s of seeds) posts.delete(s.id);
  for (let i = 0; i < n; i++) {
    const row = { ...seeds[(i * 7) % seeds.length], id: String(1_800_000_000_000_000_000n - BigInt(i)), savedAt: 1_790_000_000_000 - i * 3_600_000, updatedAt: 1_790_000_000_000 - i, archived: 0, starred: i % 11 ? 0 : 1, read: i % 3 ? 1 : 0, note: i % 7 ? '' : `Note ${i}: “quoted”, हिंदी`, collections: i % 9 ? [] : ['c-1'], savedBy: { bookmark: ['42'] } };
    if (i % 5 === 0) row.tags = [...row.tags, `tag-${i % 40}`];
    posts.put(row);
  }
  tx.objectStore('collections').put({ id: 'c-1', name: 'Kept', emoji: '', icon: 'rocket', color: '#64748B', createdAt: 1, order: 0 });
  for (let i = 0; i < 300; i++) tx.objectStore('recall').put({ id: String(1_800_000_000_000_000_000n - BigInt(i * 3)), due: 1_795_000_000_000, interval: 3, ease: 2.5, reps: 2, lapses: 0, state: 'review' });
  await new Promise((r, no) => ((tx.oncomplete = r), (tx.onerror = () => no(tx.error))));
  db.close();
};

/** Runs in a page: every record, without the times of a change; and how many are waiting in the journal. */
const dump = async () => {
  const db = await new Promise((r) => ((q) => (q.onsuccess = () => r(q.result)))(indexedDB.open('twtdash')));
  // One transaction: what waits in the journal and the posts it is about are from the same moment.
  const tx = db.transaction([...db.objectStoreNames]);
  const read = Object.fromEntries([...db.objectStoreNames].map((name) => [name, new Promise((r) => ((q) => (q.onsuccess = () => r(q.result)))(tx.objectStore(name).getAll()))]));
  const all = (name) => read[name];
  const out = {};
  for (const name of db.objectStoreNames) if (name !== 'journal') out[name] = (await all(name)).map((x) => JSON.stringify({ ...x, updatedAt: undefined, editedAt: undefined, at: undefined }));
  const waiting = db.objectStoreNames.contains('journal') ? (await all('journal')).reduce((n, p) => n + p.ids.length, 0) : 0;
  db.close();
  return { tables: out, waiting };
};
/** Runs in a page: how many posts wait in the journal. Asked often, so it reads nothing else. */
const waiting = async () => {
  const db = await new Promise((r) => ((q) => (q.onsuccess = () => r(q.result)))(indexedDB.open('twtdash')));
  const parts = db.objectStoreNames.contains('journal') ? await new Promise((r) => ((q) => (q.onsuccess = () => r(q.result)))(db.transaction('journal').objectStore('journal').getAll())) : [];
  db.close();
  return parts.reduce((n, p) => n + p.ids.length, 0);
};
const count = (what) => `(async () => { const db = await new Promise((r) => { const q = indexedDB.open('twtdash'); q.onsuccess = () => r(q.result); }); const q = db.transaction('bookmarks').objectStore('bookmarks').getAll(); const rows = await new Promise((r) => { q.onsuccess = () => r(q.result); }); db.close(); return rows.filter((b) => ${what}).length; })()`;

const ctrl = async (p, key) => {
  await p.keyboard.down('Control');
  await p.keyboard.press(key);
  await p.keyboard.up('Control');
};
const toast = (p, re, timeout = 120_000) => p.waitForFunction((r) => [...document.querySelectorAll('[data-sonner-toast]')].some((x) => new RegExp(r).test(x.innerText)), { timeout, polling: 50 }, re);
const press = (p, re, sel) => p.waitForFunction((r, s) => { const b = [...document.querySelectorAll(s)].find((x) => x.getClientRects().length && new RegExp(r, 'i').test(x.innerText || x.getAttribute('aria-label') || '')); b?.click(); return !!b; }, { timeout: 10_000 }, re, sel);

const typeTag = async (p) => {
  await p.keyboard.press('t');
  await sleep(500);
  await p.keyboard.type('bulk-kill');
  await sleep(400);
  await p.keyboard.press('Enter');
};
const pick = (key, name) => async (p) => {
  await p.keyboard.press(key);
  await press(p, name, '[role^="menuitem"]');
};
const shiftE = async (p) => {
  await p.keyboard.down('Shift');
  await p.keyboard.press('E');
  await p.keyboard.up('Shift');
};
const remove = async (p) => {
  await press(p, 'Remove from twtdash', '[data-bulk] button');
  await press(p, '^Remove', '[role="dialog"] button, [role="alertdialog"] button');
};
/** `did`: whether a post shows that the action was done. `edit`: what it does to one. */
const ACTIONS = {
  archive: { go: shiftE, did: 'b.archived === 1', edit: (b) => ({ ...b, archived: 1 }), said: '^Archived' },
  star: { go: (p) => p.keyboard.press('s'), did: 'b.starred === 1', edit: (b) => ({ ...b, starred: 1 }), said: '^Starred' },
  tag: { go: typeTag, did: "b.tags.includes('bulk-kill')", edit: (b) => ({ ...b, tags: [...b.tags, 'bulk-kill'] }), said: 'bulk-kill' },
  collection: { go: pick('m', '^Kept'), did: "b.collections.includes('c-1')", edit: (b) => (b.collections.includes('c-1') ? b : { ...b, collections: [...b.collections, 'c-1'] }), said: 'added to Kept' },
  category: { go: pick('c', '^Programming'), did: "b.category === 'dev' && b.categorySource === 'user'", edit: (b) => ({ ...b, category: 'dev', categorySource: 'user' }), said: '^Moved' },
  remove: { go: remove, did: 'false', said: '^Removed' },
};

const byId = (rows) => new Map(rows.map((r) => [JSON.parse(r).id, JSON.parse(r)]));
const canon = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))));
/** How many posts are as they were, how many are as the action leaves them, and how many are neither. */
function compare(before, after, edit) {
  const was = byId(before.tables.bookmarks);
  const now = byId(after.tables.bookmarks);
  let same = 0, changed = 0, gone = 0, other = 0;
  for (const [id, b] of was) {
    const n = now.get(id);
    const want = edit && edit(b);
    if (!n) gone++;
    else if (want && canon(n) === canon(want)) changed++;
    else if (canon(n) === canon(b)) same++;
    else other++;
  }
  const rest = Object.keys(before.tables).filter((t) => !['bookmarks', 'dismissed', 'syncRuns'].includes(t) && JSON.stringify(before.tables[t]) !== JSON.stringify(after.tables[t]));
  return { same, changed, gone, other: other + [...now.keys()].filter((id) => !was.has(id)).length, rest, dismissed: after.tables.dismissed.length - before.tables.dismissed.length };
}

let failed = 0;
const check = (ok, text) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${text}`);
  if (!ok) failed++;
};

// One profile, copied for each run: filling it takes the longest.
const base = join(work, 'base');
{
  const c = await start(base);
  await sleep(2500);
  const p = await c.open('#/welcome');
  await press(p, 'explore', 'main button');
  await sleep(4000);
  await p.evaluate(fill, POSTS);
  await sleep(1000);
  // Closed as people do, with time to write everything down; then nothing of it may still hold the folder that is copied.
  const { pid } = c.browser.process();
  await Promise.race([c.browser.close().catch(() => undefined), sleep(60_000)]);
  await c.kill(pid);
}

const only = arg('only')?.split(',') ?? Object.keys(ACTIONS);
let n = 0;
for (const name of only) {
  const a = ACTIONS[name];
  for (const phase of arg('phases')?.split(',') ?? (name === 'archive' ? ['do', 'undo', 'close', 'z'] : ['do', 'undo'])) {
    const profile = join(work, `p${n++}`);
    cpSync(base, profile, { recursive: true });
    let c = await start(profile);
    let p = await c.open('#/library/all');
    for (const q of await c.browser.pages()) if (q !== p) await q.close();
    await p.waitForFunction((want) => document.querySelector('main [data-count]')?.getAttribute('data-count') === String(want), { timeout: 90_000 }, POSTS);
    const before = await p.evaluate(dump);
    await p.evaluate(() => document.activeElement?.blur());
    await ctrl(p, 'a');
    await p.waitForSelector('[data-bulk]');
    await sleep(400);
    const t0 = Date.now();
    await a.go(p);
    let said;
    if (phase === 'z' || phase === 'close') {
      // Undo at once, while the change is being stored; or only the page goes, and Chrome stays.
      // E and D wait 200 ms before they do anything (hooks/key-hold.ts); a Z in that time only cancels them.
      if (phase === 'z') await sleep(300);
      else await toast(p, a.said);
      const t1 = Date.now();
      let look = p;
      if (phase === 'z') {
        await p.keyboard.press('z');
        await toast(p, '^Undone');
      } else {
        // Not a page of the app: nothing in it could finish the change instead of the background.
        look = await c.open(null);
        await p.close();
      }
      const saidAt = Date.now() - t1;
      while ((await look.evaluate(waiting)) && Date.now() - t1 < 180_000) await sleep(300);
      const took = Date.now() - t1;
      const after = await look.evaluate(dump);
      const r = compare(before, after, a.edit);
      console.log(`${name}, ${phase === 'z' ? `Z right after it: said after ${saidAt} ms` : 'its page closed in the middle'}, whole after ${(took / 1000).toFixed(1)} s: ${JSON.stringify(r)}`);
      check((phase === 'z' ? r.same : r.changed) === POSTS && !r.other, phase === 'z' ? 'every post is as it was' : 'every post was changed');
      check(!r.rest.length && !after.waiting, 'nothing else differs, nothing is left waiting');
      await c.kill();
      drop(profile);
      continue;
    }
    if (phase === 'do' && name !== 'remove') said = await Promise.race([toast(p, a.said).then(() => Date.now() - t0, () => undefined), sleep(PATIENCE)]);
    if (phase === 'undo') {
      said = await toast(p, a.said).then(() => Date.now() - t0);
      if (name === 'remove') await sleep(500);
      const t1 = Date.now();
      await p.evaluate(() => document.activeElement?.blur());
      await p.keyboard.press('z');
      if (name !== 'remove') said += ` ms; taken back after ${(await Promise.race([toast(p, '^Undone').then(() => Date.now() - t1, () => undefined), sleep(PATIENCE)])) ?? '-'}`;
    }
    await sleep(phase === 'do' ? 700 : 300);
    await c.kill();

    c = await start(profile);
    p = await c.open('#/library/all');
    const t2 = Date.now();
    await p.waitForFunction(() => document.querySelector('main [data-count], main h2'), { timeout: 90_000 });
    const midway = name === 'remove' ? undefined : await p.evaluate(count(a.did)).catch(() => undefined);
    while ((await p.evaluate(waiting)) && Date.now() - t2 < 180_000) await sleep(300);
    const took = Date.now() - t2;
    const after = await p.evaluate(dump);
    const r = compare(before, after, a.edit);
    console.log(`${name}, killed during ${phase === 'do' ? 'it' : 'its undo'}: said after ${said ?? '-'} ms, ${midway ?? '?'} posts stored when it is opened again, whole ${(took / 1000).toFixed(1)} s after the restart: ${JSON.stringify(r)}`);
    const whole = name === 'remove' ? r.same === POSTS || (r.gone === POSTS && r.dismissed === POSTS) : phase === 'do' ? r.changed === POSTS || (!said && [...byId(after.tables.bookmarks).values()].every((b) => canon(b) === canon(byIdOf(before).get(b.id)))) : (/ after -$/.test(said) && r.changed === POSTS) || [...byId(after.tables.bookmarks).values()].every((b) => canon(b) === canon(byIdOf(before).get(b.id)));
    // "None" only while nothing was said yet: what was said to be done has to be done.
    check(whole && !r.other, phase === 'do' ? 'every post was changed, or none' : 'every post is as it was, or none is');
    check(!r.rest.length, 'nothing else in the database differs');
    check(!after.waiting, 'nothing is left waiting');
    await c.kill();
    drop(profile);
  }
}
function byIdOf(d) {
  return (d.map ??= byId(d.tables.bookmarks));
}
drop(work);
console.log(failed ? `${failed} checks failed` : 'all records are whole');
process.exit(failed ? 1 : 0);
