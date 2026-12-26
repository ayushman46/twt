/** Shelf: links grouped by kind, the strip of kinds, search, sort and layout, posts behind a link, export, large libraries. */
import { join } from 'node:path';
import { launch } from '../lib/browser.mjs';
import { SHOTS_DIR } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { clickText, clippedText, hash, openApp, overflowReport, readCount, setHash, settle, waitCount } from '../lib/ui.mjs';
import { newPage } from '../lib/browser.mjs';
import { demoPage } from './shared.mjs';

export const name = 'shelf';

const STRIP = 'main nav[aria-label="Show one kind of link"]';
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

    await suite.check('a section’s name is the app’s (18/600); saved titles are lighter', async () => {
      const type = await page.evaluate(() => {
        const of = (sel) => [...new Set([...document.querySelectorAll(sel)].map((e) => ((s) => `${s.fontSize}/${s.fontWeight}`)(getComputedStyle(e))))];
        return { sections: of('main section h2'), titles: of('main section h3, main section h3 a') };
      });
      assertEq(type.sections.join(), '18px/600', 'section names');
      const heavy = type.titles.filter((x) => Number(x.split('/')[1]) > 500);
      assert(type.titles.length && !heavy.length, `saved titles as heavy as the section names: ${heavy.join(', ')}`);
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

    await suite.check('the search is in the address: Back and a reload keep it, other kinds keep it, and an empty kind offers the rest', async () => {
      const q = 'machine learning';
      const field = () => page.$eval('main input[type="search"]', (i) => i.value);
      await page.keyboard.press('/');
      await page.keyboard.type(q);
      const n = await waitCount(page, (c) => c > 0 && c < total);
      await page.waitForFunction(() => location.hash === '#/shelf?q=machine+learning', { timeout: 3000 });
      await setHash(page, '#/library/all');
      await page.goBack();
      await waitCount(page, (c) => c === n);
      assertEq(await field(), q, 'search after Back');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main section h2', { timeout: 20_000 });
      await waitCount(page, (c) => c === n);
      assertEq(await field(), q, 'search after a reload');
      const none = await page.$$eval(`${STRIP} a`, (a) => a.find((x) => /\D0$/.test(x.textContent))?.dataset.kind);
      assert(none, 'every kind matches');
      await page.click(`${STRIP} a[data-kind="${none}"]`);
      await waitCount(page, (c) => c === 0);
      await clickText(page, 'main button', new RegExp(`^Show ${n} match(es)? in all kinds$`));
      await waitCount(page, (c) => c === n);
      assertEq(await field(), q, 'search after widening');
      await setHash(page, '#/shelf');
      await waitCount(page, (c) => c === total);
      assertEq(await field(), '', 'a plain link shows the whole shelf');
    });

    await suite.check('a link is found by its post’s words; a dead end hands the search to the library', async () => {
      await page.keyboard.press('/');
      await page.keyboard.type('machine learning');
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

    const strip = () => page.$$eval(`${STRIP} a`, (a) => a.map((x) => ({ kind: x.dataset.kind, href: x.getAttribute('href'), n: Number(x.textContent.replace(/\D/g, '')), on: x.getAttribute('aria-current') })));

    await suite.check('the strip of kinds filters, is in the address, and Back restores it', async () => {
      const before = await sections(page);
      const all = await strip();
      assertEq(all[0].kind + all[0].href + all[0].n + all[0].on, `all#/shelf${total}page`, 'first link');
      assertEq(all.slice(1).reduce((n, k) => n + k.n, 0), total, 'the kinds add up');
      await page.click(`${STRIP} a:nth-child(2)`);
      await waitCount(page, (c) => c === all[1].n);
      assertEq(await hash(page), all[1].href, 'address');
      assertEq((await sections(page)).length, 1, 'sections in one kind');
      assertEq((await strip()).filter((k) => k.on).map((k) => k.kind).join(), all[1].kind, 'marked');
      await page.goBack();
      await waitCount(page, (c) => c === total);
      assertEq(await hash(page), '#/shelf', 'address after Back');
      assertEq((await sections(page)).join(), before.join(), 'sections after Back');
    });

    await suite.check('the strip’s counts follow the search; it stays right under the bar while the page scrolls', async () => {
      await page.keyboard.press('/');
      await page.keyboard.type('github');
      const n = await waitCount(page, (c) => c > 0 && c < total);
      const found = await strip();
      assertEq(found[0].n, n, 'All');
      assertEq(found.slice(1).reduce((x, k) => x + k.n, 0), n, 'kinds');
      await page.keyboard.press('Escape');
      await waitCount(page, (c) => c === total);
      await page.keyboard.press('Escape');
      await page.evaluate(() => window.scrollTo(0, 900));
      await settle(page);
      const at = await page.evaluate((s) => ({ y: scrollY, bar: document.querySelector('[data-page-bar]').getBoundingClientRect().bottom, strip: document.querySelector(s).getBoundingClientRect().top }), STRIP);
      assert(at.y > 300 && Math.abs(at.bar - at.strip) <= 1, JSON.stringify(at));
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await suite.check('kinds with one link share "One of each", last; not when one kind is shown', async () => {
      const single = (await strip()).slice(1).filter((k) => k.n === 1);
      assert(single.length > 1, 'the demo library has no two such kinds');
      const names = await sections(page);
      assertEq(names.at(-1), 'One of each', 'last section');
      const rows = await page.$$eval('[data-one-of-each] article', (a) => a.map((x) => x.querySelector('a').getAttribute('href')));
      assertEq(rows.join(), single.map((k) => k.href).join(), 'rows lead to their kinds, in the order of the strip');
      await page.click('[data-one-of-each] article a');
      await waitCount(page, (c) => c === 1);
      assert(!(await sections(page)).includes('One of each'), 'One of each inside a kind');
      await page.goBack();
      await waitCount(page, (c) => c === total);
    });

    await suite.check('books stand on one line, all of one size and one cover, and are called what their posts call them', async () => {
      await setHash(page, '#/shelf/books');
      await settle(page);
      const books = await page.$$eval('main section [role="listitem"]', (b) =>
        b.map((x) => {
          const board = x.querySelector('[data-board]');
          const cover = board.previousElementSibling;
          return { row: Math.round(board.getBoundingClientRect().top), foot: Math.round(cover.getBoundingClientRect().bottom), look: `${getComputedStyle(cover).backgroundColor} ${Math.round(cover.offsetHeight)}`, name: x.querySelector('h3').textContent, w: Math.round(cover.offsetWidth) };
        }),
      );
      assert(books.length > 2, `${books.length} books`);
      assert(books.every((b) => b.foot === b.row), JSON.stringify(books.map((b) => [b.foot, b.row])));
      assertEq(new Set(books.map((b) => b.look)).size, 1, 'covers and heights');
      const names = books.map((b) => b.name);
      for (const n of ['Atomic Habits', 'The Beginning of Infinity', 'Thinking in Systems']) assert(names.includes(n), `${n} is not in ${names.join(' | ')}`);
      // The one link without a name: its post's own words, as a quote.
      assert(names.some((n) => /^“Books that changed how I think.*”$/.test(n)) && !names.includes('Book on Amazon'), names.join(' | '));
      assert(books.every((b) => b.w >= 140 && b.w <= 160), `widths ${books.map((b) => b.w)}`);
      await page.goBack();
      await waitCount(page, (c) => c === total);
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
      // The last kind, opened by its address: the strip scrolls to it by itself.
      const last = await c.page.$eval(`${STRIP} a:last-child`, (a) => a.getAttribute('href'));
      await setHash(c.page, last);
      await settle(c.page);
      const at = await c.page.$eval(`${STRIP} [aria-current]`, (a) => ({ href: a.getAttribute('href'), left: a.getBoundingClientRect().left, right: a.getBoundingClientRect().right, h: a.offsetHeight }));
      assert(at.href === last && at.left >= 0 && at.right <= 390, `shown kind: ${JSON.stringify(at)}`);
      assert(at.h >= 44, `target ${at.h}px`);
      assert(!(await overflowReport(c.page)).overflow, 'overflow with one kind');
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('going back with Shift+Tab, a link never hides under the bar and the strip; the room is given back on leaving', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf' });
      const { page: p } = c;
      await p.waitForSelector('main section h2');
      const extra = () => p.evaluate(() => document.documentElement.style.getPropertyValue('--sticky-extra'));
      assertEq(await extra(), `${await p.$eval(STRIP, (n) => n.parentElement.offsetHeight)}px`, '--sticky-extra');
      await p.evaluate(() => [...document.querySelectorAll('main section article a')].at(-1).focus());
      await p.keyboard.down('Shift');
      let worst = Infinity;
      for (let i = 0; i < 60; i++) {
        await p.keyboard.press('Tab');
        const room = await p.evaluate((s) => {
          const e = document.activeElement;
          return e.closest('main section') ? e.getBoundingClientRect().top - document.querySelector(s).parentElement.getBoundingClientRect().bottom : null;
        }, STRIP);
        if (room !== null) worst = Math.min(worst, room);
      }
      await p.keyboard.up('Shift');
      assert(worst >= 0, `focus ${-worst}px under the strip`);
      await setHash(p, '#/ask');
      await p.waitForSelector('main textarea');
      assertEq(await extra(), '', 'left behind');
      await p.close();
      suite.untrack(c);
      return { note: `${Math.round(worst)}px at the closest` };
    });

    await suite.check(
      '10,000 posts: a whole kind is windowed and scrolls to its end',
      async () => {
        const c = suite.track(await newPage(browser, { label: 'shelf:10k' }));
        await openApp(c.page, base, { query: 'bench=10000', hash: '#/shelf' });
        await c.page.waitForSelector('main section h2', { timeout: 60_000 });
        const all = await c.page.$$eval('main article', (a) => a.length);
        assert(all < 150, `${all} links in the page`);
        const slug = await c.page.$$eval(`${STRIP} a`, (a) => a.slice(1).map((x) => [Number(x.textContent.replace(/\D/g, '')), x.getAttribute('href')]).sort((x, y) => y[0] - x[0])[0][1]);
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
