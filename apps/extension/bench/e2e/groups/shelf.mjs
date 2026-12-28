/** Shelf: links grouped by kind, the strip of kinds, search, sort and layout, posts behind a link, export, large libraries. */
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { allowDownloads, launch } from '../lib/browser.mjs';
import { DOWNLOADS_DIR, SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { axeViolations, clickText, clickToastAction, clippedText, hash, idbAll, idbPut, openApp, idbClear, overflowReport, readCount, setHash, settle, waitCount, waitIdb } from '../lib/ui.mjs';
import { newPage } from '../lib/browser.mjs';
import { demoPage, heard, listen } from './shared.mjs';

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

    await suite.check('a search is told of once, when typing stops, also when nothing is found', async () => {
      await listen(page);
      await page.keyboard.press('/');
      await page.keyboard.type('github', { delay: 150 });
      await sleep(1200);
      const n = await readCount(page);
      const one = await heard(page);
      assertEq(one.length, 1, JSON.stringify(one));
      assert(one[0].startsWith(`${n} `) && one[0].includes('github'), one[0]);
      await page.keyboard.type('zzqq', { delay: 150 });
      await sleep(1200);
      const two = (await heard(page)).slice(1);
      assertEq(JSON.stringify(two), '["Nothing matches"]', 'after a search that finds nothing');
      // Typed and cleared again: no count of a search that is over.
      await page.keyboard.press('Escape');
      await page.keyboard.type('git', { delay: 60 });
      await page.keyboard.press('Escape');
      await sleep(1200);
      assertEq((await heard(page)).slice(2).filter((x) => /git/.test(x)).length, 0, 'said after it was cleared');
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
        await page.click('main button[aria-label="Sort, layout, cite and export"]');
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

    await suite.check('while selecting, one Escape closes the open post and the next one ends the selection', async () => {
      await page.focus('main [data-link]');
      await page.keyboard.press('x');
      await sleep(300);
      const selecting = () => page.$eval('main button[aria-label="Select links"]', (b) => b.getAttribute('aria-pressed') === 'true');
      assert(await selecting(), 'not selecting');
      await page.evaluate(() => [...document.querySelectorAll('main article button')].find((b) => /^in 1 post/i.test(b.textContent.trim())).click());
      await page.waitForFunction(() => !!document.querySelector('[data-detail]'), { timeout: 5000 });
      await sleep(500);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
      await sleep(300);
      assert(await selecting(), 'the Escape that closed the post ended the selection too');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('main button[aria-label="Select links"]').getAttribute('aria-pressed') === 'false', { timeout: 3000 });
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

    await suite.check('320: what is typed in the search can be read, with the filter still there', async () => {
      const c = await demoPage(browser, suite, base, { viewport: { width: 320, height: 640 }, hash: '#/shelf' });
      const { page: p } = c;
      await p.waitForSelector('main section h2');
      await p.focus('main input[type="search"]');
      await p.keyboard.type('sqlite');
      await waitCount(p, (n) => n > 0 && n < total);
      const at = await p.evaluate(() => {
        const i = document.querySelector('main input[type="search"]');
        const f = document.querySelector('main [aria-label="Show read or unread links"]').getBoundingClientRect();
        return { /* Of a search field, Chrome gives this without the padding. */ room: i.clientWidth, left: f.left, right: f.right };
      });
      assert(at.room >= 150, `${at.room}px for the words`);
      // A computer's window at 400% is as narrow, with a keyboard: its key hint must not lie on the placeholder.
      await p.keyboard.press('Escape');
      await p.setViewport({ width: 320, height: 256, isMobile: false, hasTouch: false });
      await settle(p);
      const hint = await p.evaluate(() => {
        const i = document.querySelector('main input[type="search"]');
        const s = getComputedStyle(i);
        const pen = document.createElement('canvas').getContext('2d');
        pen.font = s.font;
        return { words: i.getBoundingClientRect().left + parseFloat(s.paddingLeft) + pen.measureText(i.placeholder).width, key: [...i.parentElement.querySelectorAll('kbd')].filter((k) => k.offsetWidth).map((k) => k.getBoundingClientRect().left)[0] ?? null };
      });
      assert(hint.key === null || hint.key >= hint.words, `the key hint covers the placeholder: ${JSON.stringify(hint)}`);
      assert(at.left >= 0 && at.right <= 320, JSON.stringify(at));
      const o = await overflowReport(p);
      assert(!o.overflow, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
      await p.close();
      suite.untrack(c);
      return { note: `${at.room}px` };
    });

    await suite.check('going back with Shift+Tab, a link never hides under the bar and the strip; the room is given back on leaving', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf' });
      const { page: p } = c;
      await p.waitForSelector('main section h2');
      const extra = () => p.evaluate(() => document.documentElement.style.getPropertyValue('--sticky-extra'));
      assertEq(await extra(), `${await p.$eval(STRIP, (n) => n.closest('.sticky').offsetHeight)}px`, '--sticky-extra');
      await p.evaluate(() => [...document.querySelectorAll('main section article a')].at(-1).focus());
      await p.keyboard.down('Shift');
      let worst = Infinity;
      for (let i = 0; i < 60; i++) {
        await p.keyboard.press('Tab');
        const room = await p.evaluate((s) => {
          const e = document.activeElement;
          return e.closest('main section') ? e.getBoundingClientRect().top - document.querySelector(s).closest('.sticky').getBoundingClientRect().bottom : null;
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

    await suite.check('several people come first, said as a count; one person is not dressed up', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf/papers' });
      const { page: p } = c;
      await p.waitForSelector('main [data-people]');
      for (const kind of ['papers', 'videos', 'articles', 'tools']) {
        await setHash(p, `#/shelf/${kind}`);
        await settle(p);
        const n = await p.$$eval('main section [data-link]', (l) => l.map((x) => Number(x.querySelector('[data-people]')?.dataset.people ?? 1)));
        assertEq(n.join(), [...n].sort((a, b) => b - a).join(), `${kind}: order`);
        assert(!(await p.$('[data-people="1"], [data-people="0"]')), `${kind}: one person counted`);
      }
      await setHash(p, '#/shelf/papers');
      await settle(p);
      const said = await p.$eval('main [data-people]', (b) => ({ text: b.textContent, n: b.dataset.people }));
      assert(said.text.startsWith(`Shared by ${said.n} people you saved`), said.text);
      await p.click('main [data-people]');
      await p.waitForSelector('[role="dialog"]');
      await p.close();
      suite.untrack(c);
      return { note: `${said.n} people` };
    });

    const focused = (p) => p.evaluate(() => document.activeElement?.closest('[data-link]')?.dataset.link ?? null);
    const readIn = (rows) => rows.filter((m) => m.read).map((m) => m.id);

    await suite.check('read: R marks the link in focus, the filter follows, the focus goes on, Undo brings it back', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf/articles' });
      const { page: p } = c;
      await p.waitForSelector('main [data-link]');
      await idbClear(p, 'linkMarks');
      const all = await readCount(p);
      const postsRead = (await idbAll(p, 'bookmarks')).filter((b) => b.read).length;
      await p.keyboard.press('j');
      const first = await focused(p);
      await p.keyboard.press('r');
      await waitIdb(p, 'linkMarks', (r) => readIn(r).join() === first);
      await p.waitForSelector(`[data-link="${first}"] [data-read]`);
      assertEq((await idbAll(p, 'bookmarks')).filter((b) => b.read).length, postsRead, 'posts marked read with it');
      const pick = (t) => clickText(p, 'main [aria-label="Show read or unread links"] button', new RegExp(`^${t}$`));
      await pick('Unread');
      await waitCount(p, (n) => n === all - 1);
      assertEq(await hash(p), '#/shelf/articles?show=unread', 'address');
      assert(!(await p.$(`[data-link="${first}"]`)), 'a read link is listed as unread');
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('main [data-link]');
      await waitCount(p, (n) => n === all - 1);
      // The kinds keep the filter.
      const hrefs = await p.$$eval(`${STRIP} a`, (a) => a.map((x) => x.getAttribute('href')));
      assert(hrefs.every((h) => h.endsWith('show=unread')), hrefs.join(' '));
      await p.evaluate(() => document.activeElement?.blur());
      await p.keyboard.press('j');
      const second = await focused(p);
      await p.keyboard.press('r');
      await waitCount(p, (n) => n === all - 2);
      await p.waitForFunction((k) => { const on = document.activeElement?.closest('[data-link]')?.dataset.link; return on && on !== k; }, { timeout: 3000 }, second);
      await p.keyboard.press('z');
      await waitCount(p, (n) => n === all - 1);
      await p.waitForFunction((k) => document.activeElement?.closest('[data-link]')?.dataset.link === k, { timeout: 3000 }, second);
      await p.keyboard.press('r');
      await waitCount(p, (n) => n === all - 2);
      await clickToastAction(p);
      await waitCount(p, (n) => n === all - 1);
      await pick('Read');
      await waitCount(p, (n) => n === 1);
      assertEq(await p.$eval('main [data-link]', (x) => x.dataset.link), first, 'the read one');
      await p.hover(`[data-link="${first}"]`);
      await p.$eval(`[data-link="${first}"] .pointer-coarse\\:hidden [data-mark-read]`, (b) => b.click());
      await waitCount(p, (n) => n === 0);
      const empty = await p.$eval('main', (m) => m.textContent);
      assert(empty.includes('No links marked read yet'), 'what is empty is not said');
      await clickText(p, 'main button', /^Show all links$/);
      await waitCount(p, (n) => n === all);
      // Opening a link is not reading it.
      assertEq(readIn(await idbAll(p, 'linkMarks')).length, 0, 'marks left');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('J and K go from link to link; G then R still goes to Recall', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf' });
      const { page: p } = c;
      await p.waitForSelector('main [data-link]');
      await idbClear(p, 'linkMarks');
      await p.keyboard.press('j');
      const a = await focused(p);
      await p.keyboard.press('j');
      const b = await focused(p);
      assert(a && b && a !== b, `${a} ${b}`);
      await p.keyboard.press('k');
      assertEq(await focused(p), a, 'K goes back');
      await p.keyboard.press('g');
      await p.keyboard.press('r');
      await p.waitForFunction(() => location.hash.startsWith('#/recall'), { timeout: 3000 });
      assertEq((await idbAll(p, 'linkMarks')).length, 0, 'marked by G R');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('select, copy as BibTeX, save as RIS: only what is known, no author', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf/papers' });
      const { page: p } = c;
      await idbClear(p, 'linkMarks');
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('main [data-link]');
      const total = await readCount(p);
      await p.evaluate(() => {
        window.__copied = null;
        navigator.clipboard.writeText = async (x) => void (window.__copied = x);
      });
      await p.keyboard.press('j');
      await p.keyboard.press('x');
      await p.waitForSelector('main [data-link] > [role="checkbox"][aria-checked="true"]');
      const said = () => p.$eval('[data-bulk-count]', (x) => x.textContent);
      assertEq(await said(), '1 link selected', 'one');
      await p.keyboard.down('Shift');
      await p.keyboard.press('j');
      await p.keyboard.up('Shift');
      await p.waitForFunction(() => document.querySelector('[data-bulk-count]')?.textContent === '2 links selected', { timeout: 3000 });
      await p.keyboard.down('Control');
      await p.keyboard.press('a');
      await p.keyboard.up('Control');
      await p.waitForFunction((n) => document.querySelector('[data-bulk-count]')?.textContent === `${n} links selected`, { timeout: 3000 }, total);
      const v = await axeViolations(p, 'main');
      assertEq(v.length, 0, JSON.stringify(v).slice(0, 600));
      await clickText(p, '[data-bulk] button', /^Cite$/);
      await clickText(p, '[role="dialog"] button', /^Copy as BibTeX$/);
      await p.waitForFunction(() => window.__copied, { timeout: 3000 });
      const bib = await p.evaluate(() => window.__copied);
      assertEq(bib.match(/^@misc\{/gm)?.length, total, 'entries');
      assert(/eprint = \{1706\.03762\}/.test(bib) && /year = \{2017\}/.test(bib), bib.slice(0, 400));
      assert(!/author/i.test(bib), 'an author in BibTeX');
      const dir = join(DOWNLOADS_DIR, 'cite');
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      await allowDownloads(p, dir);
      await clickText(p, '[data-bulk] button', /^Cite$/);
      await clickText(p, '[role="dialog"] [role="radio"]', /^RIS$/);
      await clickText(p, '[role="dialog"] button', /^Save as RIS/);
      let name;
      for (let i = 0; i < 50 && !name; i++) {
        await sleep(100);
        name = readdirSync(dir).find((f) => f.endsWith('.ris'));
      }
      assert(name, `no file: ${readdirSync(dir)}`);
      const ris = readFileSync(join(dir, name), 'utf8');
      assertEq(ris.match(/^TY  - ELEC\r$/gm)?.length, total, 'records');
      assert(!/^A[U1-4]  - /m.test(ris), 'an author in RIS');
      assertEq([...c.log.external].filter((h) => /crossref|datacite/.test(h)).length, 0, 'papers were looked up unasked');
      await clickText(p, '[data-bulk] button', /^Mark read$/);
      await waitIdb(p, 'linkMarks', (r) => readIn(r).length === total);
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('[data-bulk]'), { timeout: 3000 });
      await p.keyboard.press('z');
      await waitIdb(p, 'linkMarks', (r) => r.length === total && !readIn(r).length);
      await p.close();
      suite.untrack(c);
      return { note: `${total} papers, ${name}` };
    });

    await suite.check('look up authors: only when pressed, only DOIs, with Cancel; remembered; in the file', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf/papers' });
      const { page: p } = c;
      await idbClear(p, 'papers');
      // The two services, on this computer.
      const asked = [];
      let slow = true;
      p.__qaServe = (req) => {
        const u = new URL(req.url());
        if (!/^api\.(crossref|datacite)\.org$/.test(u.hostname)) return false;
        asked.push(req.url());
        const headers = { 'access-control-allow-origin': '*' };
        const doi = decodeURIComponent(u.pathname.split('/').slice(2).join('/'));
        const body = u.hostname.includes('datacite')
          ? { data: { attributes: { doi, titles: [{ title: `<i>Paper</i> ${doi}` }], publisher: 'arXiv', publicationYear: 2017, types: { resourceTypeGeneral: 'Preprint' }, creators: [{ name: 'Vaswani, Ashish', nameType: 'Personal', givenName: 'Ashish', familyName: 'Vaswani' }, { name: '<img src=x onerror=alert(1)>' }] } } }
          : { message: { DOI: doi, type: 'journal-article', title: ['T'], 'container-title': ['J'], issued: { 'date-parts': [[2015]] }, author: [{ family: 'LeCun', given: 'Yann' }] } };
        setTimeout(() => void req.respond({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) }).catch(() => undefined), slow ? 1500 : 0);
        return true;
      };
      await p.waitForSelector('main [data-link]');
      const total = await readCount(p);
      await p.evaluate(() => {
        window.__copied = null;
        navigator.clipboard.writeText = async (x) => void (window.__copied = x);
      });
      const open = async () => {
        await p.click('main button[aria-label="Sort, layout, cite and export"]');
        await clickText(p, '[role="menuitem"]', /^Cite what’s shown/);
        await p.waitForSelector('[role="dialog"] [data-cite-authors] h3');
        await sleep(300);
      };
      await open();
      assertEq(await p.evaluate(() => document.activeElement?.textContent.trim()), 'Copy as RIS', 'the focus as it opens, and the format of the last time');
      await clickText(p, '[role="dialog"] [role="radio"]', /^BibTeX$/);
      assertEq(await p.$$eval('[role="tooltip"]', (x) => x.length), 0, 'tooltips over the window');
      const text = () => p.$eval('[role="dialog"]', (d) => d.innerText);
      assert(/Crossref and DataCite/.test(await text()) && /IP address/.test(await text()), await text());
      await sleep(500);
      assertEq(asked.length, 0, 'asked before the button was pressed');
      const v = await axeViolations(p, '[role="dialog"]');
      assertEq(v.length, 0, JSON.stringify(v).slice(0, 600));
      await clickText(p, '[role="dialog"] button', /^Look up authors$/);
      await p.waitForSelector('[role="dialog"] [role="progressbar"]');
      await clickText(p, '[role="dialog"] button', /^Cancel$/);
      await p.waitForFunction(() => !document.querySelector('[role="dialog"] [role="progressbar"]'), { timeout: 3000 });
      const before = asked.length;
      await sleep(1000);
      assertEq(asked.length, before, 'asked after Cancel');
      slow = false;
      await clickText(p, '[role="dialog"] button', /^Look up authors$/);
      await p.waitForFunction(() => /have authors|has authors/.test(document.querySelector('[data-cite-count]')?.textContent ?? '') && ![...document.querySelectorAll('[role="dialog"] button')].some((b) => /Look up|Cancel/.test(b.textContent)), { timeout: 30_000 });
      const focus = await p.evaluate(() => document.activeElement?.textContent.trim());
      assertEq(focus, 'Copy as BibTeX', 'the focus');
      for (const u of asked) assert(/^https:\/\/api\.(crossref\.org\/works|datacite\.org\/dois)\/10\.\d+\/[^?#]+$/.test(u), u);
      const said = await p.$eval('[data-cite-count]', (x) => x.textContent);
      await clickText(p, '[role="dialog"] button', /^Copy as BibTeX$/);
      await p.waitForFunction(() => window.__copied && !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      const bib = await p.evaluate(() => window.__copied);
      const yes = bib.match(/^ {2}author = /gm)?.length ?? 0;
      assert(yes > 0 && said.includes(String(yes)), `${said} / ${yes} in the file`);
      assertEq(bib.match(/^@\w+\{/gm)?.length, total, 'entries');
      assert(bib.includes('Vaswani, Ashish') && !bib.includes('<i>'), bib.slice(0, 400));
      const n = asked.length;
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('main [data-link]');
      await open();
      assert((await text()).includes(said) && !/Look up authors/.test(await text()), await text());
      assertEq(asked.length, n, 'asked again');
      await p.keyboard.press('Escape');
      await p.close();
      suite.untrack(c);
      return { note: `${said} ${n} requests` };
    });

    await suite.check('look up authors: a double click does not cancel it, the focus is not taken away, and a full disk is named, at 320 px', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf/papers' });
      const { page: p } = c;
      await idbClear(p, 'papers');
      await p.setViewport({ width: 320, height: 640 });
      let asked = 0;
      p.__qaServe = (req) => {
        const u = new URL(req.url());
        if (!/^api\.(crossref|datacite)\.org$/.test(u.hostname)) return false;
        asked++;
        const doi = decodeURIComponent(u.pathname.split('/').slice(2).join('/'));
        const body = u.hostname.includes('datacite') ? { data: { attributes: { doi, creators: [{ name: 'A' }] } } } : { message: { DOI: doi, author: [{ name: 'A' }] } };
        setTimeout(() => void req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }).catch(() => undefined), 300);
        return true;
      };
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('main [data-link]');
      await p.evaluate(() => {
        window.__put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...a) {
          if (this.name === 'papers') throw new DOMException('full', 'QuotaExceededError');
          return window.__put.apply(this, a);
        };
      });
      await p.click('main button[aria-label="Sort, layout, cite and export"]');
      await clickText(p, '[role="menuitem"]', /^Cite what’s shown/);
      await p.waitForSelector('[data-cite-authors] button');
      await sleep(400);
      const button = await p.$('[data-cite-authors] button');
      await button.scrollIntoView();
      await button.click({ count: 2 });
      await sleep(100);
      assert(await p.$('[role="progressbar"]'), 'the second click cancelled it');
      await p.waitForFunction(() => /disk may be full/.test(document.querySelector('[data-cite-authors] [role="status"]')?.textContent ?? ''), { timeout: 10_000 });
      assert(asked <= 3, `${asked} requests, though nothing could be stored`);
      assert(!/can be looked up/.test(await p.$eval('[role="dialog"]', (d) => d.innerText)), 'says that they can be looked up right after that failed');
      const wide = await p.$eval('[role="dialog"]', (d) => [d.scrollWidth - d.clientWidth, d.getBoundingClientRect().right]);
      assert(wide[0] <= 0 && wide[1] <= 320, `wider than the screen: ${wide}`);
      assertEq((await axeViolations(p, '[role="dialog"]')).length, 0, 'axe');
      await p.evaluate(() => void (IDBObjectStore.prototype.put = window.__put));
      await clickText(p, '[role="dialog"] button', /^Look up authors$/);
      await p.waitForSelector('[role="progressbar"]');
      await p.focus('[role="dialog"] [role="radio"][aria-checked="true"]');
      await p.waitForFunction(() => document.querySelector('[data-cite-count]') && !document.querySelector('[data-cite-authors] button'), { timeout: 30_000 });
      await sleep(200);
      assertEq(await p.evaluate(() => document.activeElement?.getAttribute('role')), 'radio', 'the focus was taken away');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('Cite on a paper: looking up comes first, Enter copies and sends nothing; ACL and SSRN are asked for, and who has no authors is named', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf/papers' });
      const { page: p } = c;
      await idbClear(p, 'papers');
      const [seed] = await idbAll(p, 'bookmarks');
      const links = [['https://aclanthology.org/N19-1423/', 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding - ACL Anthology'], ['https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4573321', 'Navigating the Jagged Technological Frontier :: SSRN'], ['https://openreview.net/forum?id=nZeVKeeFYf9', 'LoRA: Low-Rank Adaptation of Large Language Models | OpenReview']];
      await idbPut(p, 'bookmarks', links.map(([url, title], i) => ({ ...seed, id: `qa-paper-${i}`, url: `https://x.com/qa/status/${i}`, text: 'A paper worth reading twice', links: [{ url, display: url, domain: new URL(url).hostname }], card: { url, title, domain: new URL(url).hostname }, quoted: undefined, article: undefined, media: [], savedAt: Date.now() + i })));
      const asked = [];
      p.__qaServe = (req) => {
        const u = new URL(req.url());
        if (!/^api\.(crossref|datacite)\.org$/.test(u.hostname)) return false;
        const doi = decodeURIComponent(u.pathname.split('/').slice(2).join('/'));
        asked.push(doi);
        const body = u.hostname.includes('datacite') ? { data: { attributes: { doi, publicationYear: 2017, titles: [{ title: `Paper ${doi}` }], creators: [{ name: 'Vaswani, Ashish', nameType: 'Personal' }] } } } : { message: { DOI: doi, type: 'proceedings-article', 'container-title': ['Proc. of NAACL'], title: [doi.includes('ssrn') ? 'Navigating the Jagged Technological Frontier' : 'BERT: Pre-training of Deep Bidirectional Transformers'], issued: { 'date-parts': [[2019]] }, author: [{ family: doi.includes('ssrn') ? 'Dell’Acqua' : 'Devlin', given: 'J' }] } };
        void req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }).catch(() => undefined);
        return true;
      };
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('main [data-link="acl:n19-1423"]');
      const stub = () => p.evaluate(() => {
        window.__copied = null;
        navigator.clipboard.writeText = async (x) => void (window.__copied = x);
      });
      await stub();
      const titles = await p.$$eval('main [data-link] h3', (h) => h.map((x) => x.textContent));
      assert(!titles.some((x) => /ACL Anthology|SSRN|OpenReview/.test(x)), titles.join(' | '));
      const cell = 'main [data-link="acl:n19-1423"]';
      await p.hover(cell);
      await p.click(`${cell} span > [data-cite-one]`);
      await p.waitForSelector('[data-cite-authors] button');
      await sleep(300);
      const look = await p.$$eval('[role="dialog"] button', (b) => b.map((x) => [x.textContent.trim(), getComputedStyle(x).backgroundColor]));
      const colour = (re) => look.find(([x]) => re.test(x))?.[1];
      assert(colour(/^Look up authors$/) !== colour(/^Copy as/) && colour(/^Copy as/) === colour(/^Save as/), JSON.stringify(look));
      if (!/BibTeX/.test(look.map(([x]) => x).find((x) => /^Copy/.test(x)))) await clickText(p, '[role="dialog"] [role="radio"]', /^BibTeX$/);
      await p.focus('[role="dialog"] [data-autofocus]');
      await p.keyboard.press('Enter');
      await p.waitForFunction(() => window.__copied && !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      assert(/^@misc\{bert-pretraining-deep,/.test(await p.evaluate(() => window.__copied)), await p.evaluate(() => window.__copied));
      assertEq(asked.length, 0, 'asked by Enter');
      await p.click('main button[aria-label="Sort, layout, cite and export"]');
      await clickText(p, '[role="menuitem"]', /^Cite what’s shown/);
      await p.waitForSelector('[data-cite-authors] button');
      await clickText(p, '[role="dialog"] button', /^Look up authors$/);
      await p.waitForSelector('[data-cite-without]', { timeout: 30_000 });
      assert(asked.includes('10.18653/v1/N19-1423'.toLowerCase()) && asked.includes('10.2139/ssrn.4573321') && !asked.some((d) => /nZeV/i.test(d)), asked.join());
      const without = await p.$$eval('[data-cite-without] li', (l) => l.map((x) => x.textContent));
      assertEq(without.join('|'), 'LoRA: Low-Rank Adaptation of Large Language Models', 'named');
      assertEq((await axeViolations(p, '[role="dialog"]')).length, 0, 'axe');
      await stub();
      await clickText(p, '[role="dialog"] button', /^Copy as BibTeX$/);
      await p.waitForFunction(() => window.__copied, { timeout: 3000 });
      const bib = await p.evaluate(() => window.__copied);
      for (const x of ['@inproceedings{devlin2019bert,', 'title = {{BERT}: Pre-training', 'doi = {10.18653/v1/N19-1423}', '{dellacqua2019navigating,', '{lora-lowrank-adaptation,', 'title = {{LoRA}: Low-Rank']) assert(bib.includes(x), `${x} is not in ${bib}`);
      await p.close();
      suite.untrack(c);
      return { note: `${asked.length} requests` };
    });

    await suite.check('Cite from the command palette: the links are ready to be picked, then the picked ones are cited', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home' });
      const { page: p } = c;
      const palette = async (word) => {
        await p.keyboard.down('Control');
        await p.keyboard.press('k');
        await p.keyboard.up('Control');
        await p.waitForSelector('[cmdk-input]');
        await p.keyboard.type(word);
        await clickText(p, '[cmdk-item]', /^Cite links from your Shelf/);
      };
      for (const word of ['citation', 'bibtex', 'ris', 'zotero', 'reference']) {
        await p.keyboard.down('Control');
        await p.keyboard.press('k');
        await p.keyboard.up('Control');
        await p.waitForSelector('[cmdk-input]');
        await p.keyboard.type(word);
        await p.waitForFunction(() => [...document.querySelectorAll('[cmdk-item]')].some((x) => /^Cite links/.test(x.textContent.trim())), { timeout: 5000 });
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => !document.querySelector('[cmdk-input]'), { timeout: 3000 });
      }
      await palette('cite');
      await p.waitForSelector('[data-bulk]');
      assert((await hash(p)).startsWith('#/shelf/papers'), await hash(p));
      await p.click('main [data-link] > [role="checkbox"]');
      await palette('cite');
      await p.waitForFunction(() => /^Cite 1 link/.test(document.querySelector('[role="dialog"] h2')?.textContent ?? ''), { timeout: 5000 });
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      assert(await p.$('[data-bulk]'), 'Esc ended selecting too');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('while selecting, the boxes scroll away under the bar, not over it', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/shelf' });
      const { page: p } = c;
      await p.waitForSelector('main [data-link]');
      await p.click('main button[aria-label="Select links"]');
      await p.waitForSelector('main [role="checkbox"]');
      let seen = 0;
      for (let y = 100; y <= 400; y += 20) {
        await p.evaluate((to) => window.scrollTo(0, to), y);
        await settle(p);
        const r = await p.evaluate((s) => {
          const end = document.querySelector(s).closest('.sticky').getBoundingClientRect().bottom;
          const under = [...document.querySelectorAll('main [role="checkbox"]')].map((b) => b.firstElementChild.getBoundingClientRect()).filter((b) => b.top > 0 && b.bottom < end);
          return { n: under.length, over: under.filter((b) => document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('[data-link]')).length };
        }, STRIP);
        seen += r.n;
        assertEq(r.over, 0, `boxes over the bar at ${y}`);
      }
      assert(seen > 0, 'no box went under the bar');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('360: a long date does not squeeze who shared an article', async () => {
      const c = await demoPage(browser, suite, base, { viewport: 'mobile', hash: '#/shelf/articles' });
      const { page: p } = c;
      await p.waitForSelector('main [data-link]');
      // Dates of the long kind: a time of saving that is not known.
      const posts = await idbAll(p, 'bookmarks');
      await idbPut(p, 'bookmarks', posts.map((b, i) => ({ ...b, createdAt: Date.UTC(2023, 11, 18), savedAtGuess: true, author: { ...b.author, name: i % 2 ? b.author.name : 'Alexandra Konstantinopoulos' } })));
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('main [data-lead]');
      await settle(p);
      const rows = await p.$$eval('main [data-lead]', (l) =>
        l.map((x) => ({ text: x.textContent, w: x.clientWidth, need: x.scrollWidth, date: x.parentElement.querySelector('time')?.textContent, room: x.parentElement.clientWidth })),
      );
      const bad = rows.filter((r) => r.need > r.w && r.w < r.room - 1);
      assertEq(bad.length, 0, JSON.stringify(bad.slice(0, 3)));
      const cells = await p.$$eval('main [data-link]', (l) => l.map((x) => x.getBoundingClientRect()).every((r, i, a) => !i || r.top >= a[i - 1].bottom - 1));
      assert(cells, 'articles overlap');
      const o = await overflowReport(p);
      assert(!o.overflow, `overflow: ${JSON.stringify(o.offenders)}`);
      await p.screenshot({ path: join(SHOTS_DIR, 'shelf-360-dates.png') });
      assert(rows.some((r) => /^Posted /.test(r.date)), `no long date: ${rows.map((r) => r.date).slice(0, 4)}`);
      await p.close();
      suite.untrack(c);
      return { note: `${rows.length} rows` };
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
