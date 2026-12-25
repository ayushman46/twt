/** Shelf: links grouped by kind, the kind filter, search, sort and layout, posts behind a link, export, large libraries. */
import { join } from 'node:path';
import { launch } from '../lib/browser.mjs';
import { SHOTS_DIR } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { clickText, clippedText, hash, openApp, overflowReport, readCount, setHash, settle, waitCount } from '../lib/ui.mjs';
import { newPage } from '../lib/browser.mjs';
import { demoPage } from './shared.mjs';

export const name = 'shelf';

const sections = (page) => page.$$eval('main section h2', (h) => h.map((x) => x.textContent.trim()));

export async function run({ base, suite }) {
  const { browser, close } = await launch('shelf');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/shelf' });
    const { page } = ctx;
    let total;

    await suite.check('groups links by kind, each under its own title', async () => {
      await page.waitForSelector('main section h2');
      total = await readCount(page);
      const names = await sections(page);
      assert(names.length > 3, `sections: ${names.join(', ')}`);
      assertEq(new Set(names).size, names.length, 'distinct sections');
      const sum = await page.$$eval('main section h2 + p', (p) => p.reduce((n, x) => n + Number(x.textContent.replace(/\D/g, '')), 0));
      assertEq(sum, total, 'section counts add up to the title count');
    });

    await suite.check('every link has a heading that opens it in a new tab', async () => {
      const bad = await page.$$eval('main section article', (a) => a.filter((x) => x.querySelector('h3 a')?.getAttribute('target') !== '_blank').length);
      assertEq(bad, 0, 'links without a heading link');
    });

    await suite.check('/ searches; the count follows; Esc clears', async () => {
      await page.keyboard.press('/');
      await page.waitForFunction(() => document.activeElement?.type === 'search', { timeout: 3000 });
      await page.keyboard.type('github');
      const n = await waitCount(page, (c) => c > 0 && c < total);
      assert(n < total, 'not filtered');
      await page.keyboard.press('Escape');
      await waitCount(page, (c) => c === total);
      await page.keyboard.press('Escape');
    });

    await suite.check('no matches says so and offers a way back', async () => {
      await page.keyboard.press('/');
      await page.keyboard.type('zzqqxxnothing');
      await waitCount(page, (c) => c === 0);
      await clickText(page, 'main button', /^Clear filters$/i);
      await waitCount(page, (c) => c === total);
    });

    await suite.check('a link is found by its post’s words; a dead end hands the search to the library', async () => {
      await page.keyboard.press('/');
      await page.keyboard.type('data engineering');
      await waitCount(page, (c) => c > 0 && c < total);
      assert(await page.$('main article a[href*="coursera.org"]'), 'the course is not found by its post');
      await page.keyboard.press('Escape');
      await waitCount(page, (c) => c === total);
      await page.keyboard.type('zzqqxxnothing');
      await waitCount(page, (c) => c === 0);
      await clickText(page, 'main button', /^Search your library for “zzqqxxnothing”$/);
      await page.waitForFunction(() => /^#\/library\/all\?.*zzqqxxnothing/.test(location.hash), { timeout: 5000 });
      await setHash(page, '#/shelf');
      await waitCount(page, (c) => c === total);
    });

    await suite.check('joining words, OR and minus work as in the library', async () => {
      const titles = async (q) => {
        await page.keyboard.press('/');
        await page.keyboard.type(q);
        await waitCount(page, (c) => c < total);
        await settle(page);
        const found = await page.$$eval('main article h3 a', (a) => a.map((x) => x.textContent));
        if (q === 'useEffect OR postgres') await page.screenshot({ path: join(SHOTS_DIR, 'shelf-or.png') });
        await page.keyboard.press('Escape');
        await waitCount(page, (c) => c === total);
        await page.keyboard.press('Escape');
        return found.sort().join(' + ');
      };
      const job = await titles('postgres jobs');
      const guide = await titles('guide useEffect');
      assert(job && guide, `"${job}", "${guide}"`);
      assertEq(await titles('jobs for postgres'), job, 'jobs for postgres');
      assertEq(await titles('useEffect ka guide'), guide, 'useEffect ka guide');
      assert(!(await titles('useEffect -guide')).includes(guide), '-guide shows the guide');
      const either = await titles('useEffect OR postgres');
      assert(either.includes(guide) && either.includes(job), `either: ${either}`);
    });

    await suite.check('no link is called "Amazon link"', async () => {
      const titles = await page.$$eval('main article h3 a', (a) => a.map((x) => x.textContent));
      assert(titles.length > 0 && !titles.some((x) => /amazon link/i.test(x)), titles.filter((x) => /amazon/i.test(x)).join());
    });

    await suite.check('the kind menu filters, is in the address, and goes back', async () => {
      await page.click('main header button[aria-haspopup="menu"]');
      await page.waitForSelector('[role="menuitemradio"]');
      const items = await page.$$('[role="menuitemradio"]');
      await items[1].click();
      await page.waitForFunction(() => /^#\/shelf\/./.test(location.hash), { timeout: 4000 });
      await settle(page);
      assertEq((await sections(page)).length, 1, 'sections in one kind');
      const n = await readCount(page);
      assert(n > 0 && n < total, `count ${n}`);
      await page.goBack();
      await waitCount(page, (c) => c === total);
      assertEq(await hash(page), '#/shelf', 'address');
    });

    await suite.check('compact list and sort are remembered', async () => {
      const open = async () => {
        await page.click('main button[aria-label="Sort, layout and export"]');
        await page.waitForSelector('[role="menuitemradio"]');
      };
      await open();
      await clickText(page, '[role="menuitemradio"]', /^Compact list$/);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main section h2', { timeout: 20_000 });
      const h = await page.$eval('main section article', (a) => a.getBoundingClientRect().height);
      assert(h <= 48, `row height ${h}`);
      await open();
      await clickText(page, '[role="menuitemradio"]', /^Shelves$/);
    });

    await suite.check('"in 1 post" opens the post, Esc closes it', async () => {
      await clickText(page, 'main article button', /^in 1 post/i);
      await page.waitForFunction(() => !!document.querySelector('[data-detail]'), { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
    });

    await suite.check('an article’s author is not cut while its site or free space is there to give', async () => {
      await page.setViewport({ width: 1366, height: 768 });
      await settle(page);
      const cut = await page.$$eval('main article time', (times) =>
        times
          .map((x) => x.parentElement)
          .filter((m) => m.firstElementChild.tagName === 'SPAN' && m.firstElementChild.scrollWidth > m.firstElementChild.clientWidth)
          .map((m) => ({ text: m.textContent, site: m.querySelector('button').clientWidth, free: m.getBoundingClientRect().right - m.querySelector('time').getBoundingClientRect().right }))
          .filter((m) => m.site > 24 || m.free > 4),
      );
      assertEq(cut.length, 0, JSON.stringify(cut));
      return { note: `${await page.$$eval('main article time', (x) => x.length)} rows` };
    });

    for (const width of [1440, 1024]) {
      await suite.check(`${width}: nothing overflows or is cut off`, async () => {
        await page.setViewport({ width, height: 900 });
        await settle(page);
        const o = await overflowReport(page);
        assert(!o.overflow, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
        const c = await clippedText(page, 'main');
        assertEq(c.length, 0, JSON.stringify(c.slice(0, 3)));
      });
    }
    await page.close();
    suite.untrack(ctx);

    await suite.check('390: one search field, nothing overflows', async () => {
      const c = await demoPage(browser, suite, base, { viewport: { width: 390, height: 844 }, hash: '#/shelf' });
      await c.page.waitForSelector('main section h2');
      assertEq(await c.page.$$eval('main input[type="search"]', (i) => i.length), 1, 'search fields');
      const o = await overflowReport(c.page);
      assert(!o.overflow, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check(
      '10,000 posts: a whole kind is windowed and scrolls to its end',
      async () => {
        const c = suite.track(await newPage(browser, { label: 'shelf:10k' }));
        await openApp(c.page, base, { query: 'bench=10000', hash: '#/shelf' });
        await c.page.waitForSelector('main section h2', { timeout: 60_000 });
        const all = await c.page.$$eval('main article', (a) => a.length);
        assert(all < 150, `${all} links in the page`);
        const slug = await c.page.evaluate(async () => {
          document.querySelector('main header button[aria-haspopup="menu"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
          await new Promise((r) => setTimeout(r, 300));
          const rows = [...document.querySelectorAll('[role="menuitemradio"]')].slice(1).map((x) => [Number(x.textContent.replace(/\D/g, '')), x]);
          rows.sort((a, b) => b[0] - a[0])[0][1].click();
          await new Promise((r) => setTimeout(r, 300));
          return location.hash;
        });
        await setHash(c.page, slug);
        const n = await readCount(c.page);
        if (n > 60) {
          await c.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await c.page.waitForFunction((x) => [...document.querySelectorAll('main [aria-posinset]')].some((e) => Number(e.getAttribute('aria-posinset')) === x), { timeout: 8000 }, n);
          assert((await c.page.$$eval('main article', (a) => a.length)) < 150, 'too many cells in the page');
        }
        await c.page.close();
        suite.untrack(c);
        return { note: `${n} links in ${slug}` };
      },
      { timeout: 180_000 },
    );
    await suite.finalStrayErrors();
  } finally {
    await close();
  }
}
