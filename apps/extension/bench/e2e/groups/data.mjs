/**
 * Own-your-data flows: export Markdown / CSV / JSON from Settings → Data and
 * check each file against IndexedDB, re-import the JSON backup over the same
 * library, then delete everything and restore it from the welcome screen.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, newPage, allowDownloads } from '../lib/browser.mjs';
import { SCRATCH } from '../lib/env.mjs';
import { assert, assertEq, parseCsv } from '../lib/oracle.mjs';
import { ariaIn, clickText, dismissToasts, idbAll, idbPut, openApp, setHash, settle, waitIdb } from '../lib/ui.mjs';

export const name = 'data';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait for a finished download whose name matches `re` (Chrome writes *.crdownload first). */
async function waitFile(dir, re, timeout = 15_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const hit = readdirSync(dir).find((f) => re.test(f) && !f.endsWith('.crdownload'));
    if (hit && statSync(join(dir, hit)).size > 0) return join(dir, hit);
    await sleep(150);
  }
  throw new Error(`no download matching ${re} in ${dir}`);
}

/** Click a Settings → Data export button (`data-export="md|csv|zip|json"`). */
async function clickDataButton(page, kind) {
  const ok = await page.evaluate((k) => {
    const btn = document.querySelector(`main button[data-export="${k}"]`);
    btn?.click();
    return !!btn;
  }, kind);
  assert(ok, `no Settings → Data export button for ${kind}`);
}

/** Wait for a toast matching `re`; an import that fails also ends in a toast, so show what was there instead. */
async function waitToast(page, re, timeout = 15_000) {
  const t0 = Date.now();
  let seen = [];
  while (Date.now() - t0 < timeout) {
    seen = await page.$$eval('[data-sonner-toast]', (l) => l.map((e) => e.textContent));
    const hit = seen.find((x) => re.test(x));
    if (hit) return hit;
    await sleep(100);
  }
  throw new Error(`no toast matching ${re}; saw: ${seen.join(' | ') || 'none'}`);
}

/** Rows by id with sorted keys and without `updatedAt` (a restore stamps it). */
const canon = (rows) =>
  Object.fromEntries(
    rows.map((row) => [
      row.id,
      JSON.stringify(row, (k, v) => (k === 'updatedAt' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)),
    ]),
  );

function assertSameRows(actual, expected, what) {
  const a = canon(actual);
  const e = canon(expected);
  assertEq(Object.keys(a).sort().join(), Object.keys(e).sort().join(), `${what}: ids`);
  for (const id of Object.keys(e)) assertEq(a[id], e[id], `${what}: ${id}`);
}

const LIBRARY = ['bookmarks', 'collections', 'categories', 'recall'];
async function readLibrary(page) {
  const out = {};
  for (const s of LIBRARY) out[s] = await idbAll(page, s);
  return out;
}

export async function run({ base, suite }) {
  const dir = join(SCRATCH, `downloads-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const { browser, close } = await launch('data');
  try {
    const ctx = suite.track(await newPage(browser, { label: 'data' }));
    const { page } = ctx;
    await allowDownloads(page, dir);
    let rows = [];
    let backupFile = '';
    let saved = null;
    let withNotes = '';

    await suite.check('demo library loads for export', async () => {
      await openApp(page, base, { query: 'demo', hash: '#/settings/data' });
      rows = await idbAll(page, 'bookmarks');
      assert(rows.length >= 20, `expected a demo library, got ${rows.length} posts`);
      return { data: { posts: rows.length } };
    });

    await suite.check('the library holds work of the user before it is backed up', async () => {
      const [a, b] = rows;
      const now = Date.now();
      await idbPut(page, 'collections', [{ id: 'col_e2e', name: 'पढ़ना है, "later"', emoji: '', color: '#3B82F6', createdAt: now, order: 99 }]);
      const cats = await idbAll(page, 'categories');
      const other = cats.find((c) => c.id === 'other');
      await idbPut(page, 'categories', [
        { ...cats.find((c) => c.id === 'ai'), name: 'LLMs', keywords: 'sarvam' },
        { id: 'cat_e2e', name: 'கிரிக்கெட்', emoji: '', color: '#10B981', description: '', keywords: 'ipl', builtin: false, enabled: true, order: other.order },
        { ...other, order: other.order + 1 },
      ]);
      await idbPut(page, 'bookmarks', [
        { ...a, note: '=SUM(A1)\nमेरा नोट 🏏 "quoted"', tags: ['e2e', 'क्रिकेट'], collections: ['col_e2e'], starred: 1, updatedAt: now },
        { ...b, category: 'cat_e2e', categorySource: 'user', read: 1, updatedAt: now },
      ]);
      await idbPut(page, 'recall', [{ id: a.id, due: now, interval: 3, ease: 2.5, reps: 2, lapses: 0, state: 'review', lastReviewedAt: now }]);
      saved = await readLibrary(page);
      rows = saved.bookmarks;
    });

    await suite.check('JSON backup contains every post', async () => {
      await setHash(page, '#/settings/data');
      await clickDataButton(page, 'json');
      const file = await waitFile(dir, /\.json$/);
      backupFile = file;
      const data = JSON.parse(readFileSync(file, 'utf8'));
      const list = Array.isArray(data) ? data : (data.bookmarks ?? data.posts ?? []);
      assertEq(list.length, rows.length, 'posts in the JSON backup');
      const ids = new Set(list.map((b) => b.id));
      assert(rows.every((b) => ids.has(b.id)), 'a stored post is missing from the backup');
      return { data: { bytes: statSync(file).size } };
    });

    await suite.check('CSV export has a header and one row per post', async () => {
      await clickDataButton(page, 'csv');
      const file = await waitFile(dir, /\.csv$/);
      const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
      const table = parseCsv(text);
      assert(table.length >= 2, 'CSV has no rows');
      const header = table[0].map((h) => h.toLowerCase());
      assert(header.some((h) => /url|link/.test(h)), `CSV header lacks a URL column: ${header.join(', ')}`);
      const body = table.slice(1).filter((r) => r.some((c) => c.trim()));
      assert(body.length >= rows.filter((b) => !b.archived).length, `CSV rows ${body.length} < live posts`);
      // Private notes only when asked for.
      assert(!text.includes('मेरा नोट'), 'the note is in a file nobody asked to have it in');
      rmSync(file);
      await page.click('main [data-setting="export-notes"] [role="switch"]');
      await clickDataButton(page, 'csv');
      withNotes = await waitFile(dir, /\.csv$/);
      assert(readFileSync(withNotes, 'utf8').includes("'=SUM(A1)\nमेरा नोट"), 'the note is missing, or could run as a formula');
      await page.click('main [data-setting="export-notes"] [role="switch"]');
      return { data: { rows: body.length } };
    });

    await suite.check('Markdown export is grouped and links to the posts', async () => {
      await clickDataButton(page, 'md');
      const file = await waitFile(dir, /\.md$/);
      const md = readFileSync(file, 'utf8');
      assert(/^#\s+\S/m.test(md), 'Markdown has no title heading');
      assert(/^##\s+\S/m.test(md), 'Markdown has no category sections');
      // Every post links to its own URL (sample posts use example.com, real ones x.com).
      const linked = rows.filter((b) => md.includes(`](${b.url})`)).length;
      assert(linked >= Math.min(10, rows.length), `only ${linked} post links in the Markdown`);
      return { data: { links: linked } };
    });

    await suite.check('Obsidian vault is a zip with one note per post and an index', async () => {
      await clickDataButton(page, 'zip');
      const file = await waitFile(dir, /\.zip$/);
      const buf = readFileSync(file);
      assertEq(buf.readUInt32LE(0), 0x04034b50, 'zip signature');
      const end = buf.length - 22;
      assertEq(buf.readUInt32LE(end), 0x06054b50, 'end-of-archive record');
      assertEq(buf.readUInt16LE(end + 10), rows.length + 1, 'files in the vault (notes + index)');
      const text = buf.toString('utf8');
      assert(text.includes('---\nauthor: "'), 'notes have no front-matter');
      assert(text.includes('[['), 'the index does not link to the notes');
      return { data: { bytes: buf.length } };
    });

    await suite.check('exports say what happened', async () => {
      const toasts = await page.$$eval('[data-sonner-toast]', (l) => l.map((e) => e.textContent));
      assert(toasts.some((x) => new RegExp(String(rows.length)).test(x)), `no "Exported N posts" message: ${toasts.join(' | ')}`);
    });

    await suite.check('a file for an AI app: notes only when asked for, and nothing is sent', async () => {
      // The notes were written past the app: it reads them when it starts.
      await openApp(page, base, { query: 'demo', hash: '#/settings/data' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 30_000 });
      const requests = [];
      const onRequest = (r) => /^https?:/.test(r.url()) && !['image', 'script', 'stylesheet', 'font'].includes(r.resourceType()) && requests.push(`${r.method()} ${r.url()}`);
      page.on('request', onRequest);
      const own = '[role="dialog"] input[type="checkbox"]';
      const save = async (withOwn) => {
        await clickDataButton(page, 'ai');
        await page.waitForSelector(own, { timeout: 5000 });
        assertEq(await page.$eval(own, (e) => e.checked), false, 'notes are off when the dialog opens');
        const said = await page.$eval('[role="dialog"]', (e) => e.innerText);
        assert(/twtdash doesn’t send this file anywhere/.test(said), `the dialog does not say that nothing is sent: ${said}`);
        if (withOwn) {
          // The dialog moves while it opens.
          await settle(page);
          await page.click(own);
          await page.waitForFunction((s) => document.querySelector(s).checked, { timeout: 3000 }, own);
        }
        await page.waitForFunction(() => !document.querySelector('[role="dialog"] button[aria-disabled="true"]'), { timeout: 10_000 });
        await clickText(page, '[role="dialog"] button', /^Save file$/);
        const file = await waitFile(dir, /\.txt$/);
        const text = readFileSync(file, 'utf8');
        rmSync(file);
        return text;
      };
      const plain = await save(false);
      assert(!plain.includes('- my '), 'a line of the person’s own in a file without notes');
      const mine = ['मेरा नोट', 'क्रिकेट', 'पढ़ना है'];
      for (const x of mine) assert(!plain.includes(x), `“${x}” is in a file without notes`);
      // Sample posts have no address of their own: by their first words.
      const start = (b) => b.text.split('\n')[0].replace(/https?:.*/, '').trim().slice(0, 24);
      assertEq(rows.filter((b) => !plain.includes(start(b))).map(start).join(' | '), '', 'posts that are not in the file');
      const full = await save(true);
      for (const x of mine) assert(full.includes(x), `“${x}” is not in a file with notes`);

      // The copy never has them.
      await page.browser().defaultBrowserContext().overridePermissions(new URL(base).origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
      const noted = rows.find((b) => b.note);
      await setHash(page, `#/library/all?q=${encodeURIComponent(`from:${noted.author.handle}`)}`);
      await page.waitForSelector(`main [data-id="${noted.id}"]`, { timeout: 10_000 });
      await dismissToasts(page);
      await page.click(ariaIn(`main [data-id="${noted.id}"]`, 'moreActions', 'button'));
      await clickText(page, '[role="menuitem"]', /^\s*Copy post$/);
      await clickText(page, '[role="menuitem"]', /^\s*Copy for an AI app/);
      const toast = await waitToast(page, /^Copied 1 post/);
      assert(/twtdash sent nothing/.test(toast), `the message does not say that nothing was sent: ${toast}`);
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert(copied.includes(start(noted)) && copied.trimEnd().endsWith('My question:'), `copied: ${copied.slice(-200)}`);
      for (const x of mine) assert(!copied.includes(x), `“${x}” was copied`);
      page.off('request', onRequest);
      assertEq(requests.join(), '', 'requests');
      await setHash(page, '#/settings/data');
      return { data: { bytes: plain.length } };
    });

    await suite.check('re-importing the JSON backup merges without duplicates', async () => {
      assert(backupFile, 'backup file missing');
      await setHash(page, '#/settings/data');
      const input = await page.$('main input[type="file"]');
      assert(input, 'no import file input in Settings → Data');
      await input.uploadFile(backupFile);
      const toast = await waitToast(page, /\d+ new · \d+ already here/);
      assert(new RegExp(`(^|\\D)0 new · ${rows.length} already here`).test(toast), `expected 0 new and ${rows.length} already here: ${toast}`);
      const after = await readLibrary(page);
      for (const s of LIBRARY) assertSameRows(after[s], saved[s], s);
    });

    await suite.check('a backup with another note on a post keeps both, says so, and a second time adds nothing', async () => {
      const file = join(dir, 'two-notes.json');
      const data = JSON.parse(readFileSync(backupFile, 'utf8'));
      const mine = (await idbAll(page, 'bookmarks')).find((b) => b.note.trim());
      data.bookmarks = data.bookmarks.filter((b) => b.id === mine.id).map(({ noteAt, noteSum, ...b }) => ({ ...b, note: 'Words from the other computer' }));
      writeFileSync(file, JSON.stringify(data));
      const input = () => page.$('main input[type="file"]');
      await dismissToasts(page);
      await (await input()).uploadFile(file);
      await waitToast(page, /1 post had two different notes: both are kept, the one from this browser first/);
      const both = `${mine.note}\n\nWords from the other computer`;
      await waitIdb(page, 'bookmarks', (l) => l.find((b) => b.id === mine.id).note === both);
      await dismissToasts(page);
      await (await input()).uploadFile(file);
      // The first message may still be there, hidden.
      const said = await page.waitForFunction(() => [...document.querySelectorAll('[data-sonner-toast]')].find((e) => e.style.visibility !== 'hidden' && /0 new · 1 already here/.test(e.textContent))?.textContent, { timeout: 15_000 }).then((h) => h.jsonValue());
      assert(!/two different notes/.test(said), 'joined a second time');
      assertEq((await idbAll(page, 'bookmarks')).find((b) => b.id === mine.id).note, both, 'the note after the second time');
      await idbPut(page, 'bookmarks', [mine]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main input[type="file"]', { timeout: 10_000 });
    });

    await suite.check('a damaged backup is refused and changes nothing', async () => {
      const bad = join(dir, 'damaged-backup.json');
      const data = JSON.parse(readFileSync(backupFile, 'utf8'));
      data.bookmarks[0].tags = 5;
      data.bookmarks[1].note = 'must not be written';
      writeFileSync(bad, JSON.stringify(data));
      await (await page.$('main input[type="file"]')).uploadFile(bad);
      await waitToast(page, /not restored.*1 item in this backup could not be read.*Nothing was changed/s);
      const after = await readLibrary(page);
      for (const s of LIBRARY) assertSameRows(after[s], saved[s], s);
    });

    await suite.check('a damaged backup can be restored without the bad post, and says which one was skipped', async () => {
      const bad = join(dir, 'damaged-backup.json');
      const first = JSON.parse(readFileSync(bad, 'utf8')).bookmarks[0];
      await clickText(page, '[data-sonner-toast] button', /^Restore the rest$/);
      const toast = await waitToast(page, /already here.*Skipped/s);
      assert(toast.includes('1 post') && toast.includes(first.url.replace('https://', '')), `does not name the skipped post: ${toast}`);
      assertEq((await idbAll(page, 'bookmarks')).length, rows.length, 'posts after restoring the readable ones');
      // Back to what was saved, for the checks below.
      await idbPut(page, 'bookmarks', saved.bookmarks);
      await dismissToasts(page);
    });

    await suite.check('a backup whose end is missing says so and offers its whole posts', async () => {
      const cut = join(dir, 'cut-backup.json');
      writeFileSync(cut, readFileSync(backupFile, 'utf8').slice(0, -200));
      await (await page.$('main input[type="file"]')).uploadFile(cut);
      await waitToast(page, new RegExp(`cut short.*Nothing was changed.*${rows.length - 1} posts in it can still be restored`, 's'));
      const after = await readLibrary(page);
      for (const s of LIBRARY) assertSameRows(after[s], saved[s], s);
      await dismissToasts(page);
    });

    const importButton = '[role="dialog"] button';
    /** Post ids with a time in them, as X gives them out. */
    const postId = (n) => String(((BigInt(Date.UTC(2026, 9, 16, 12)) + BigInt(n) * 1000n - 1288834974657n) << 22n) + BigInt(n));
    const openImporter = async () => {
      await setHash(page, '#/settings/data');
      await dismissToasts(page);
      await clickText(page, 'main [data-setting="import"] button', /^\s*Import\s*$/);
      await page.waitForSelector('[role="dialog"] textarea', { timeout: 5000 });
    };
    const summary = async (re) => {
      await page.waitForFunction((src) => new RegExp(src, 's').test(document.querySelector('[role="dialog"] [role="status"]')?.innerText ?? ''), { timeout: 30_000 }, re.source);
      return page.$eval('[role="dialog"]', (e) => e.innerText);
    };
    const importNow = async () => {
      await page.waitForFunction(() => ![...document.querySelectorAll('[role="dialog"] button')].some((b) => b.getAttribute('aria-disabled') === 'true'), { timeout: 15_000 });
      await clickText(page, importButton, /^\s*Import [\d,]+ posts?$/);
    };
    const canonNow = async () => Object.fromEntries(await Promise.all(LIBRARY.map(async (s) => [s, canon(await idbAll(page, s))])));

    await suite.check('import: links pasted from anywhere; honest until a sync finds them; Undo', async () => {
      const before = await canonNow();
      await openImporter();
      await page.type('[role="dialog"] textarea', `see https://x.com/i/web/status/${postId(1)} and https://twitter.com/dan/status/${postId(2)}?s=20 https://netflix.com/a/status/3`);
      await clickText(page, importButton, /^Continue$/);
      const said = await summary(/2 posts found.*2 new.*2 known only by their links/);
      assert(!/What the columns are/.test(said), 'a list has no columns to choose');
      await importNow();
      await waitToast(page, /^Added 2 posts/);
      const rows = await idbAll(page, 'bookmarks');
      const b = rows.find((x) => x.id === postId(1));
      assert(b?.partial && !b.sources.length && !b.text, `stored: ${JSON.stringify(b)}`);
      await setHash(page, `#/library/all?q=${encodeURIComponent('from:dan')}`);
      await page.waitForSelector(`main [data-id="${postId(2)}"]`, { timeout: 10_000 });
      const tile = await page.$eval(`main [data-id="${postId(2)}"]`, (e) => e.innerText);
      assert(/Only the link is known so far/.test(tile), `the tile says: ${tile}`);
      await clickText(page, '[data-sonner-toast] button', /^Undo$/);
      await waitIdb(page, 'bookmarks', (l) => !l.some((x) => x.id === postId(1) || x.id === postId(2)));
      assertEq(JSON.stringify(await canonNow()), JSON.stringify(before), 'the library after Undo');
    });

    await suite.check('import: a wrong guess is corrected before anything is written; a post that is here keeps what it has', async () => {
      const before = await canonNow();
      const file = join(dir, 'other-tool.csv');
      writeFileSync(file, `\ufeffWhere;Words;Pile;Labels;Thoughts\r\nhttps://x.com/priya/status/${postId(3)};"Hello; ""you""\r\nsecond line";Garden;a, b;=1+1\r\n;no link;;;\r\n`, 'utf16le');
      await openImporter();
      await (await page.$('[role="dialog"] input[type="file"]')).uploadFile(file);
      await summary(/1 post found.*1 known only by its link.*1 row has no link/);
      for (const [field, column] of [['text', 'Words'], ['collection', 'Pile'], ['tags', 'Labels'], ['note', 'Thoughts']]) {
        await page.evaluate((f, c) => {
          const s = document.querySelector(`[role="dialog"] select[id$="-${f}"]`);
          const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          set.call(s, [...s.options].find((o) => o.text === c).value);
          s.dispatchEvent(new Event('change', { bubbles: true }));
        }, field, column);
      }
      await summary(/1 new collection: Garden/);
      await importNow();
      await waitToast(page, /^Added 1 post/);
      const b = (await idbAll(page, 'bookmarks')).find((x) => x.id === postId(3));
      const col = (await idbAll(page, 'collections')).find((c) => c.name === 'Garden');
      assertEq(JSON.stringify([b.text, b.note, b.tags, b.collections, b.author.handle]), JSON.stringify(['Hello; "you"\r\nsecond line'.replace('\r', ''), '=1+1', ['a', 'b'], [col.id], 'priya']), 'what was stored');
      await clickText(page, '[data-sonner-toast] button', /^Undo$/);
      await waitIdb(page, 'collections', (l) => !l.some((c) => c.name === 'Garden'));
      assertEq(JSON.stringify(await canonNow()), JSON.stringify(before), 'the library after Undo');
    });

    await suite.check('import: 20,000 rows, through "Restore" too; the page stays usable', async () => {
      const before = await canonNow();
      const file = join(dir, 'large.csv');
      writeFileSync(file, `Tweet URL,Text,Folder,Tags,Note\n${Array.from({ length: 20_000 }, (_, i) => `https://twitter.com/user${i % 900}/status/${postId(i + 10)},"Post ${i}, about ""design"" and code",Folder ${i % 30},"x,y",note ${i}`).join('\n')}`);
      await setHash(page, '#/settings/data');
      await dismissToasts(page);
      const t0 = Date.now();
      await (await page.$('main input[type="file"]')).uploadFile(file);
      await summary(/20,000 posts found.*20,000 new.*30 new collections: Folder 0, Folder 1, Folder 2, Folder 3 and 26 more/);
      const previewMs = Date.now() - t0;
      const t1 = Date.now();
      await importNow();
      await waitToast(page, /^Added 20,000 posts/, 90_000);
      const importMs = Date.now() - t1;
      const t2 = Date.now();
      await clickText(page, '[data-sonner-toast] button', /^Undo$/);
      // Counted in the page: reading 20,000 rows over and over would be most of the time.
      await page.waitForFunction((n) => new Promise((done) => {
        const open = indexedDB.open('twtdash');
        open.onsuccess = () => {
          const count = open.result.transaction('bookmarks').objectStore('bookmarks').count();
          count.onsuccess = () => (open.result.close(), done(count.result === n));
        };
      }), { timeout: 120_000, polling: 3000 }, rows.length);
      const undoMs = Date.now() - t2;
      assertEq(JSON.stringify(await canonNow()), JSON.stringify(before), 'the library after Undo');
      await dismissToasts(page);
      assert(previewMs < 15_000 && importMs < 60_000, `preview ${previewMs} ms, import ${importMs} ms`);
      return { data: { previewMs, importMs, undoMs } };
    }, { timeout: 240_000 });

    await suite.check('import: files that hold no posts are answered with a sentence, and change nothing', async () => {
      const before = await canonNow();
      await openImporter();
      for (const [name, data, re] of [['book.csv', Buffer.from([0x50, 0x4b, 3, 4, 0, 0]), /Excel or zip file/], ['empty.csv', '\n', /file is empty/], ['none.csv', 'a,b\n1,2', /No links to posts/], ['twtdash-backup.txt', readFileSync(backupFile), /This is a twtdash backup/]]) {
        writeFileSync(join(dir, name), data);
        await (await page.$('[role="dialog"] input[type="file"]')).uploadFile(join(dir, name));
        await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[role="dialog"] [role="alert"]')?.innerText ?? ''), { timeout: 10_000 }, re.source);
      }
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      assertEq(JSON.stringify(await canonNow()), JSON.stringify(before), 'the library');
    });

    const SESSION = 'twtdash:ask:session';
    let other = null;
    await suite.check('both open tabs hold an Ask conversation before the library is deleted', async () => {
      other = suite.track(await newPage(browser, { label: 'data:other-tab' }));
      await openApp(other.page, base, { hash: '#/ask' });
      // A hidden tab does not paint, so what waits for a frame needs it in front.
      await page.bringToFront();
      await setHash(page, '#/ask');
      for (const [p, q] of [[page, 'tools question of this tab'], [other.page, 'habits question of the other tab']]) {
        await p.bringToFront();
        await p.waitForSelector('main textarea');
        await p.type('main textarea', q);
        await p.keyboard.press('Enter');
        await p.waitForFunction((k, text) => sessionStorage.getItem(k)?.includes(text), { timeout: 10_000 }, SESSION, q);
      }
      await page.bringToFront();
      await setHash(page, '#/settings/data');
    });

    await suite.check('delete everything, then restore the backup from the welcome screen', async () => {
      await dismissToasts(page); // they cover the button
      await clickText(page, 'main button', /^\s*Delete\s*$/);
      await page.waitForSelector('[role="dialog"] button[data-confirm]', { timeout: 5000 });
      await page.click('[role="dialog"] button[data-confirm]');
      await waitIdb(page, 'bookmarks', (l) => l.length === 0, { timeout: 15_000 });
      assertEq((await idbAll(page, 'collections')).length, 0, 'collections after deleting everything');
      assertEq((await idbAll(page, 'categories')).find((c) => c.id === 'ai').name, 'AI & ML', 'category name after deleting everything');
      await setHash(page, '#/home');
      const input = await page.waitForSelector('input[type="file"]', { timeout: 10_000 });
      await input.uploadFile(backupFile);
      await waitToast(page, new RegExp(`(^|\\D)${rows.length} new · 0 already here`));
      await waitIdb(page, 'bookmarks', (l) => l.length === rows.length, { timeout: 15_000 });
      const after = await readLibrary(page);
      for (const s of LIBRARY) assertSameRows(after[s], saved[s], s);
      // The open screen shows it too, without a reload.
      await setHash(page, '#/library');
      await page.waitForFunction(() => document.querySelectorAll('main article, main [role="article"]').length > 0, { timeout: 10_000 });
    });

    await suite.check('the Ask conversations did not survive, in either tab (skeptic-8, wipe-keeps-ask)', async () => {
      for (const p of [page, other.page]) {
        await p.bringToFront();
        await setHash(p, '#/ask');
        await p.waitForSelector('main textarea', { timeout: 10_000 });
        assert(!(await p.evaluate((k) => sessionStorage.getItem(k) ?? '', SESSION)).includes('question of'), 'the question is still stored');
        assert(!/question of/.test(await p.$eval('main', (m) => m.innerText)), 'the old conversation is still on screen');
      }
      await other.page.close();
      suite.untrack(other);
    });

    await suite.check('delete everything while a note is being typed in another tab: the post closes and no word of it stays', async () => {
      const writer = suite.track(await newPage(browser, { label: 'data:writer' }));
      try {
        await openApp(writer.page, base, { hash: '#/library/all' });
        await writer.page.waitForSelector('main article[data-id]', { timeout: 10_000 });
        await writer.page.$eval('main article[data-id]', (e) => e.click());
        await writer.page.waitForSelector('#detail-note', { timeout: 5000 });
        await writer.page.focus('#detail-note');
        await writer.page.keyboard.type('private words', { delay: 10 });
        await waitIdb(writer.page, 'bookmarks', (l) => l.some((b) => b.note.includes('private words')));
        await page.bringToFront();
        await setHash(page, '#/settings/data');
        await dismissToasts(page);
        await clickText(page, 'main button', /^\s*Delete\s*$/);
        await page.waitForSelector('[role="dialog"] button[data-confirm]', { timeout: 5000 });
        await page.click('[role="dialog"] button[data-confirm]');
        await waitIdb(page, 'bookmarks', (l) => l.length === 0, { timeout: 15_000 });
        await writer.page.bringToFront();
        await writer.page.waitForFunction(() => !document.querySelector('#detail-note'), { timeout: 5000 });
        await writer.page.keyboard.type(' and more', { delay: 10 });
        await new Promise((r) => setTimeout(r, 900));
        const kept = await writer.page.evaluate(() => JSON.stringify({ ...localStorage }) + document.body.innerText);
        assert(!/private words|and more|just been removed/.test(kept), 'words of the note are still there');
        assertEq((await idbAll(writer.page, 'bookmarks')).length, 0, 'posts after deleting everything');
      } finally {
        await writer.page.close();
        suite.untrack(writer);
      }
    });

    await page.close();
    suite.untrack(ctx);
  } finally {
    await close();
    rmSync(dir, { recursive: true, force: true });
  }
}
