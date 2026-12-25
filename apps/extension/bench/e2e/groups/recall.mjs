/** Recall: one post at a time, the answers and what they promise, undo, shortcuts on and off, the end screen. */
import { launch } from '../lib/browser.mjs';
import { join } from 'node:path';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { clickText, clippedText, idbAll, openApp, overflowReport, settle } from '../lib/ui.mjs';
import { demoPage, detailOpen } from './shared.mjs';

export const name = 'recall';

const post = (page) => page.evaluate(() => document.querySelector('main article[aria-roledescription]')?.getAttribute('aria-label') ?? null);
const progress = (page) => page.evaluate(() => Number(document.querySelector('main [role="progressbar"]')?.getAttribute('aria-valuenow') ?? -1));
const waitProgress = (page, n) => page.waitForFunction((v) => Number(document.querySelector('main [role="progressbar"]')?.getAttribute('aria-valuenow')) === v, { timeout: 8000 }, n);
/** The next post is on screen and its answers take input. */
const answerable = (page) => page.waitForFunction(() => document.querySelector('main article[aria-roledescription]') && !document.querySelector('main [class*="recall-out"]') && [...document.querySelectorAll('main button[aria-keyshortcuts="2"], main button')].some((b) => b.getAttribute('aria-disabled') !== 'true'), { timeout: 8000 });

/** A real reload: going to the address the page already shows would keep the old state in memory. */
async function reopen(page, base) {
  await page.goto('about:blank');
  await openApp(page, base, { query: 'demo', hash: '#/recall' });
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('recall');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/recall' });
    const { page } = ctx;

    await suite.check('opens on one post, with four answers and one suggested', async () => {
      await page.waitForSelector('main article[aria-roledescription]');
      assertEq(await page.$$eval('main article', (a) => a.length), 1, 'posts on screen');
      const answers = await page.$$eval('main [role="group"] button', (b) => b.map((x) => x.textContent.trim()));
      assertEq(answers.length, 4, `answers: ${answers.join(' | ')}`);
      assertEq(await progress(page), 0, 'progress');
    });

    await suite.check('answers are on screen without scrolling (1440 and 1024)', async () => {
      for (const width of [1440, 1024]) {
        await page.setViewport({ width, height: 800 });
        await settle(page);
        const bottom = await page.$eval('main [role="group"]', (g) => g.getBoundingClientRect().bottom);
        assert(bottom <= 800, `answers end at ${bottom} in an 800px window (${width}px wide)`);
      }
      await page.setViewport({ width: 1440, height: 900 });
    });

    let first;
    await suite.check('2 answers the post and moves on; Z brings it back', async () => {
      first = await post(page);
      await page.keyboard.press('2');
      await waitProgress(page, 1);
      await answerable(page);
      await page.keyboard.press('z');
      await waitProgress(page, 0);
      await page.waitForFunction((f) => document.querySelector('main article[aria-roledescription]')?.getAttribute('aria-label') === f, { timeout: 5000 }, first);
    });

    await suite.check('Ctrl+Z reverses the newest thing done: the answer first, then the star before it', async () => {
      const starred = () => page.$eval('main button[aria-pressed]:has(svg.lucide-star)', (b) => b.getAttribute('aria-pressed'));
      const ctrlZ = async () => {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.down('Control');
        await page.keyboard.press('z');
        await page.keyboard.up('Control');
      };
      await answerable(page);
      const was = await starred();
      await page.click('main button[aria-pressed]:has(svg.lucide-star)');
      const turned = (v) => page.waitForFunction((x) => document.querySelector('main button[aria-pressed]:has(svg.lucide-star)')?.getAttribute('aria-pressed') === x, { timeout: 5000 }, v);
      await turned(was === 'true' ? 'false' : 'true');
      await page.keyboard.press('2');
      await waitProgress(page, 1);
      await answerable(page);
      await ctrlZ();
      await waitProgress(page, 0);
      await answerable(page);
      await turned(was === 'true' ? 'false' : 'true');
      await ctrlZ();
      await turned(was);
    });

    await suite.check('S skips without counting it', async () => {
      const body = () => page.$eval('main article[aria-roledescription]', (a) => a.textContent);
      const before = await body();
      await answerable(page);
      await page.keyboard.press('s');
      await page.waitForFunction((b) => document.querySelector('main article[aria-roledescription]')?.textContent !== b, { timeout: 5000 }, before);
      assertEq(await progress(page), 0, 'progress after a skip');
    });

    await suite.check('N opens a note, which is saved and does not answer the post', async () => {
      await answerable(page);
      await sleep(250);
      await page.keyboard.press('n');
      await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', { timeout: 3000 });
      await page.keyboard.type('note 2 self');
      await page.evaluate(() => document.activeElement.blur());
      const deadline = Date.now() + 5000;
      let saved = false;
      while (!saved && Date.now() < deadline) {
        saved = (await idbAll(page, 'bookmarks')).some((b) => b.note === 'note 2 self');
        if (!saved) await sleep(100);
      }
      assert(saved, 'note not written');
      assertEq(await progress(page), 0, 'typing 2 in a note answered the post');
    });

    await suite.check('a note survives a reload right after the last key', async () => {
      await answerable(page);
      await sleep(250);
      await page.keyboard.press('n');
      await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', { timeout: 3000 });
      await page.keyboard.down('Control');
      await page.keyboard.press('End');
      await page.keyboard.up('Control');
      await page.keyboard.type(' last words');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await answerable(page);
      const deadline = Date.now() + 8000;
      let notes = [];
      while (Date.now() < deadline) {
        notes = (await idbAll(page, 'bookmarks')).map((b) => b.note).filter(Boolean);
        if (notes.some((n) => n.endsWith('last words'))) break;
        await sleep(150);
      }
      assert(notes.some((n) => n.endsWith('last words')), `the note was lost: ${JSON.stringify(notes)}`);
    });

    await suite.check('finishing shows the end screen with what was read, and a post opens from it', async () => {
      const max = Number(await page.$eval('main [role="progressbar"]', (p) => p.getAttribute('aria-valuemax')));
      for (let i = 0; i < max; i++) {
        await answerable(page);
        await sleep(200);
        await page.keyboard.press('2');
        if (i < max - 1) await waitProgress(page, i + 1);
      }
      await page.waitForSelector('#recall-done-title', { timeout: 8000 });
      const ids = await page.$$eval('main li [data-id]', (e) => e.map((x) => x.dataset.id));
      assert(ids.length > 0, 'no list of today’s posts');
      await page.click(`main [data-id="${ids[0]}"]`);
      await page.waitForFunction(() => !!document.querySelector('[data-detail]'), { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
      assert(!(await detailOpen(page)), 'post still open');
    });

    await suite.check('the last answer can be undone from the end screen, by mouse', async () => {
      await clickText(page, 'main section button', /^Undo “/);
      await page.waitForSelector('main article[aria-roledescription]', { timeout: 5000 });
      await answerable(page);
      await sleep(200);
      await page.keyboard.press('2');
      await page.waitForSelector('#recall-done-title', { timeout: 8000 });
    });

    await suite.check('the end screen survives a reload', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#recall-done-title', { timeout: 15_000 });
    });
    await page.close();
    suite.untrack(ctx);

    await suite.check('1366x768: "Not useful" twice in a row by mouse, and the bar’s Undo stays clear of the message', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', viewport: { width: 1366, height: 768 }, label: 'recall:toast' });
      await c.page.evaluate(() => localStorage.clear());
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]');
      const box = await c.page.$eval('main [role="group"] button:nth-of-type(4)', (b) => b.getBoundingClientRect().toJSON());
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await c.page.mouse.click(x, y);
      await c.page.waitForSelector('[data-sonner-toast]', { timeout: 5000 });
      await sleep(500);
      const covered = await c.page.evaluate(() =>
        [...document.querySelectorAll('main [role="group"] button, main button[aria-keyshortcuts="Z"], main [data-page-bar] button')].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-sonner-toast]');
        }).map((b) => b.textContent || b.getAttribute('aria-label')),
      );
      assertEq(covered.join(), '', 'covered buttons');
      await answerable(c.page);
      await c.page.mouse.click(x, y);
      await waitProgress(c.page, 2);
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('Z after "Not useful" also takes away its message, so no used-up Undo stays on screen', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', viewport: { width: 1366, height: 768 }, label: 'recall:stale-toast' });
      await c.page.evaluate(() => localStorage.clear());
      await reopen(c.page, base);
      await answerable(c.page);
      const shown = (on) => c.page.waitForFunction((v) => [...document.querySelectorAll('[data-sonner-toast]')].some((x) => /Archived/.test(x.textContent)) === v, { timeout: 2500 }, on);
      await c.page.keyboard.press('4');
      await waitProgress(c.page, 1);
      await shown(true);
      await answerable(c.page);
      await c.page.keyboard.press('z');
      await waitProgress(c.page, 0);
      await shown(false);
      await c.page.screenshot({ path: join(SHOTS_DIR, 'recall-after-z.png') });
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('one-key shortcuts off: digits do nothing, keycaps are gone, buttons still answer', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/recall', label: 'recall:keys-off' });
      await c.page.evaluate(() => {
        localStorage.clear();
        localStorage.setItem('__twtdash_preview_storage', JSON.stringify({ settings: { singleKeyShortcuts: false } }));
      });
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]');
      await c.page.keyboard.press('2');
      await sleep(500);
      assertEq(await progress(c.page), 0, 'a digit answered');
      assertEq(await c.page.$$eval('main kbd', (k) => k.length), 0, 'keycaps');
      await c.page.click('main [role="group"] button:nth-of-type(2)');
      await waitProgress(c.page, 1);
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('a plan whose posts are all gone is made again, not called finished', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', label: 'recall:orphans' });
      await c.page.evaluate(() => localStorage.clear());
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]');
      const planned = await c.page.evaluate(() => {
        const KEY = '__twtdash_preview_storage';
        const all = JSON.parse(localStorage.getItem(KEY));
        const key = Object.keys(all).find((k) => Array.isArray(all[k]?.ids) && Array.isArray(all[k]?.reviewed));
        if (!key) return 0;
        all[key].ids = all[key].ids.map((id) => `gone-${id}`);
        localStorage.setItem(KEY, JSON.stringify(all));
        return all[key].ids.length;
      });
      assert(planned > 0, 'no stored plan found');
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]', { timeout: 10_000 });
      await c.page.close();
      suite.untrack(c);
    });

    for (const theme of ['dark', 'light']) {
      await suite.check(`${theme}/390: nothing overflows and all four answers are reachable`, async () => {
        const c = await demoPage(browser, suite, base, { viewport: { width: 390, height: 844 }, theme, hash: '#/home' });
        // Same profile as the checks above: start from a day without a finished session.
        await c.page.evaluate(() => localStorage.clear());
        await reopen(c.page, base);
        await c.page.waitForSelector('main article[aria-roledescription]');
        const o = await overflowReport(c.page);
        assert(!o.overflow, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
        assertEq((await clippedText(c.page, 'main')).length, 0, 'clipped text');
        const box = await c.page.$eval('main [role="group"]', (g) => g.getBoundingClientRect().bottom);
        assert(box <= 844, `answers end at ${box}`);
        await c.page.close();
        suite.untrack(c);
      });
    }
    await suite.finalStrayErrors();
  } finally {
    await close();
  }
}
