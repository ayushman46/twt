/** Home: the featured post (open, shuffle, dismiss, undo, reload), the reading list, the numbers and the small-library states. */
import { launch } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { clickToastAction, idbAll, idbClear, idbPut, overflowReport, readCount, setHash, settle } from '../lib/ui.mjs';
import { demoPage } from './shared.mjs';

export const name = 'home';

const OPEN = 'main button[data-resurface]';
const featured = (page) => page.$eval(OPEN, (e) => e.getAttribute('data-id'));
const featuredIs = (page, id, not = false) => page.waitForFunction((s, x, n) => (document.querySelector(s)?.getAttribute('data-id') === x) !== n, { timeout: 5000 }, OPEN, id, not);

async function reload(page) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 60_000 });
  await settle(page);
}

/** Opens with Enter on `selector`, then Escape must close the post and give focus back. */
async function openAndClose(page, selector) {
  await page.focus(selector);
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-detail]', { timeout: 5000 });
  await settle(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
  await page.waitForFunction((s) => document.activeElement === document.querySelector(s), { timeout: 3000 }, selector);
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('home');
  try {
    const { page } = await demoPage(browser, suite, base, { hash: '#/home', theme: 'light' });
    let first;

    await suite.check('one featured post, not repeated in the newest list', async () => {
      await page.waitForSelector(OPEN);
      first = await featured(page);
      const list = await page.$$eval('main li button[data-id]', (els) => els.map((e) => e.dataset.id));
      assertEq(list.length, 8, 'newest posts');
      assert(!list.includes(first), 'the featured post is also in the newest list');
      const rows = (await idbAll(page, 'bookmarks')).filter((b) => !b.archived && b.id !== first).sort((a, b) => b.savedAt - a.savedAt);
      assertEq(list.join(), rows.slice(0, 8).map((b) => b.id).join(), 'newest first');
    });

    await suite.check('featured post and list rows open from the keyboard; Esc gives focus back', async () => {
      await openAndClose(page, OPEN);
      await openAndClose(page, 'main li:nth-child(2) button[data-id]');
    });

    await suite.check('show another moves on and stays put after a reload', async () => {
      await page.click('[data-home-shuffle]');
      await featuredIs(page, first, true);
      const second = await featured(page);
      await reload(page);
      await page.waitForSelector(OPEN);
      assertEq(await featured(page), second, 'featured after reload');
    });

    await suite.check('390 px: the featured post’s buttons fit one line and Sync shows its menu arrow', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', viewport: { width: 390, height: 844 }, label: 'home:phone' });
      try {
        await c.page.waitForSelector('[data-home-dismiss]');
        const r = await c.page.evaluate(() => {
          const row = document.querySelector('[data-home-dismiss]').parentElement;
          const sync = [...document.querySelectorAll('[data-page-bar] [data-sync] button')].at(-1);
          const box = sync.closest('[data-page-bar] > div').getBoundingClientRect();
          return { tops: new Set([...row.children].map((b) => Math.round(b.getBoundingClientRect().y + b.offsetHeight / 2))).size, cut: Math.max(0, sync.getBoundingClientRect().right - box.right) };
        });
        assertEq(r.tops, 1, 'lines of buttons');
        assert(r.cut < 1, `Sync arrow cut by ${r.cut}px`);
      } finally {
        await c.page.close();
        suite.untrack(c);
        await page.bringToFront();
      }
    });

    await suite.check('show another stays under the pointer, post after post', async () => {
      const at = () => page.$eval('[data-home-shuffle]', (e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)}`; });
      const start = await at();
      const box = await page.$eval('[data-home-shuffle]', (e) => e.getBoundingClientRect().toJSON());
      for (let i = 0; i < 8; i++) {
        const id = await featured(page);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await featuredIs(page, id, true);
        assertEq(await at(), start, `button after click ${i + 1}`);
      }
    });

    await suite.check('dismiss hides the post, undo brings it back, and a dismissal outlives a reload', async () => {
      const id = await featured(page);
      assertEq(await page.$eval('[data-home-dismiss]', (e) => e.textContent.trim()), 'Hide from Home', 'the button says what it does');
      await page.click('[data-home-dismiss]');
      await featuredIs(page, id, true);
      await clickToastAction(page);
      await featuredIs(page, id);
      await page.click('[data-home-dismiss]');
      await featuredIs(page, id, true);
      await reload(page);
      await page.waitForSelector(OPEN);
      const left = await page.$eval('[data-home-shuffle]', (e) => Number(e.title.match(/\d+/)?.[0]));
      for (let i = 0; i < left; i++) {
        assert((await featured(page)) !== id, 'a dismissed post came back');
        await page.click('[data-home-shuffle]');
      }
      assert((await idbAll(page, 'bookmarks')).some((b) => b.id === id && !b.archived), 'dismissing touched the post itself');
    });

    await suite.check('each number leads to exactly that many posts', async () => {
      const links = await page.$$eval('[data-home-numbers] a', (els) => els.map((e) => ({ href: e.getAttribute('href'), n: Number(e.textContent.match(/\d+/)[0]), text: e.textContent })));
      assert(links.length >= 2, `links: ${JSON.stringify(links)}`);
      for (const l of links) {
        await setHash(page, '#/home');
        await page.click(`[data-home-numbers] a[href="${l.href}"]`);
        await page.waitForFunction(() => location.hash.startsWith('#/library'), { timeout: 5000 });
        await settle(page);
        assertEq(await readCount(page), l.n, l.text);
      }
    });

    await suite.check('five recent posts still make a page', async () => {
      const rows = (await idbAll(page, 'bookmarks')).sort((a, b) => b.savedAt - a.savedAt).slice(0, 5);
      await setHash(page, '#/home');
      await idbClear(page, 'bookmarks');
      await idbPut(page, 'bookmarks', rows);
      await reload(page);
      await page.waitForSelector(OPEN);
      assertEq((await page.$$('main li button[data-id]')).length, 4, 'the other four posts');
    });

    await suite.check('an archive-only library says so', async () => {
      await idbPut(page, 'bookmarks', (await idbAll(page, 'bookmarks')).map((b) => ({ ...b, archived: 1 })));
      await reload(page);
      await page.waitForSelector('main a[href="#/library/archived"]');
      assert(!(await page.$(OPEN)), 'an archived post is featured');
    });

    for (const width of [390, 1024]) {
      const m = await demoPage(browser, suite, base, { hash: '#/home', viewport: { width, height: 844 }, label: `home:${width}` });
      await suite.check(`no sideways scroll at ${width}px`, async () => {
        const r = await overflowReport(m.page);
        assert(!r.overflow, JSON.stringify(r));
      });
    }
  } finally {
    await close();
  }
}
