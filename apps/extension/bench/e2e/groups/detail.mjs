/** Detail panel: open, j/k navigation, header buttons, notes, tags, Esc / backdrop close. */
import { join } from 'node:path';
import { launch, newPage } from '../lib/browser.mjs';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { L, ariaIn, axeViolations, clickText, clickToastAction, icon, idbAll, idbGet, idbPut, keys, openApp, replaceText, setHash, settle, waitIdb } from '../lib/ui.mjs';
import { demoPage, detailOpen, detailPosition, search } from './shared.mjs';

export const name = 'detail';

/** The picture viewer, and how large the reader sets a post (1.2.5). */
export async function pictures(suite, browser, base) {
  const four = [1, 2, 3, 4].map((n) => ({ type: 'photo', url: `https://pbs.twimg.com/media/QA${n}.jpg`, width: 1600, height: 1000, alt: `Picture number ${n}` }));
  /** A library whose first post has four pictures. `large(route)`: 'go', 'hold' or 'fail' for the large size. */
  const open = async (viewport, label) => {
    const c = suite.track(await newPage(browser, { viewport, label, intercept: false }));
    const { page } = c;
    const net = { mode: 'go', held: [] };
    await page.setRequestInterception(true);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (['127.0.0.1', 'localhost'].includes(u.hostname) || !/^https?:$/.test(u.protocol)) return void r.continue();
      const give = () => r.respond({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }, body: png }).catch(() => undefined);
      if (r.resourceType() !== 'image') return void r.abort();
      if (!/name=(large|orig)/.test(u.search) || net.mode === 'go') return void give();
      if (net.mode === 'fail') return void r.abort();
      net.held.push(give);
    });
    await openApp(page, base, { query: 'demo', hash: '#/library/all' });
    const id = await page.$eval('main article[data-id]', (e) => e.dataset.id);
    await idbPut(page, 'bookmarks', [{ ...(await idbGet(page, 'bookmarks', id)), media: four, updatedAt: Date.now() }]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`main article[data-id="${id}"] button[aria-label$="Picture number 1"]`);
    await settle(page);
    return { c, page, id, net };
  };
  const state = (page, s) => page.waitForFunction((s) => document.querySelector('[data-lightbox-picture]')?.dataset.state === s, { timeout: 4000 }, s);
  const closed = (page) => page.waitForFunction(() => !document.querySelector('[data-lightbox]'), { timeout: 3000 });
  const where = (page) => page.$eval('[data-lightbox] [role="status"]', (e) => e.textContent.split(',')[0]);

  await suite.check('pictures: the small one fills the box while the large one loads, and nothing moves when it comes', async () => {
    const { c, page, id, net } = await open('desktop', 'detail:pictures');
    net.mode = 'hold';
    await page.click(`main article[data-id="${id}"] button[aria-label$="Picture number 1"]`);
    await state(page, 'slow');
    await sleep(250);
    const look = () => page.$eval('[data-lightbox-picture]', (e) => { const r = e.getBoundingClientRect(); return { box: [r.left, r.top, r.width, r.height], small: e.querySelector('img').naturalWidth }; });
    const before = await look();
    assert(before.small > 0 && before.box[2] > 600, `while loading: ${JSON.stringify(before)}`);
    net.mode = 'go';
    net.held.forEach((give) => give());
    await state(page, 'ready');
    const after = await look();
    assert(after.box.every((x, i) => Math.abs(x - before.box[i]) <= 1), `moved from ${before.box} to ${after.box}`);
    assertEq(await where(page), '1 of 4', 'at first');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => /^2 of 4/.test(document.querySelector('[data-lightbox] [role="status"]').textContent), { timeout: 3000 });
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => /^4 of 4/.test(document.querySelector('[data-lightbox] [role="status"]').textContent), { timeout: 3000 });
    assertEq((await axeViolations(page, '[data-lightbox]')).join(), '', 'axe');
    // Closing on the wall must not reach the tile under it.
    await page.click(ariaIn('[data-lightbox]', 'close', 'button'));
    await closed(page);
    await sleep(300);
    assert(!(await page.$('[data-detail]')), 'the close button opened the post');
    await page.click(`main article[data-id="${id}"] button[aria-label$="Picture number 1"]`);
    await state(page, 'ready');
    await page.mouse.click(20, 500);
    await closed(page);
    await sleep(300);
    assert(!(await page.$('[data-detail]')), 'the backdrop opened the post');
    await page.close();
    suite.untrack(c);
  });

  await suite.check('a picture that fails says so and comes with "Try again"', async () => {
    const { c, page, id, net } = await open('desktop', 'detail:picture-fails');
    net.mode = 'fail';
    await page.click(`main article[data-id="${id}"] button[aria-label$="Picture number 2"]`);
    await state(page, 'failed');
    assert((await page.$eval('[data-lightbox] [role="alert"]', (e) => e.innerText)).length > 10, 'no words');
    net.mode = 'go';
    await clickText(page, '[data-lightbox] [role="alert"] button', /^Try again$/);
    await state(page, 'ready');
    assert(!(await page.$('[data-lightbox] [role="alert"]')), 'still says it failed');
    await page.close();
    suite.untrack(c);
  });

  await suite.check('390px: Back closes the picture and nothing else', async () => {
    const { c, page, id } = await open('mobile', 'detail:picture-back');
    await page.$eval(`main article[data-id="${id}"] h2, main article[data-id="${id}"]`, (e) => e.closest('article').click());
    await page.waitForSelector('[data-detail] button[aria-label$="Picture number 1"]', { timeout: 3000 });
    await sleep(400);
    const hash = await page.evaluate(() => location.hash);
    await page.$eval('[data-detail] button[aria-label$="Picture number 1"]', (b) => b.click());
    await state(page, 'ready');
    await page.evaluate(() => history.back());
    await closed(page);
    await sleep(300);
    assert(await page.$('[data-detail]'), 'the post closed too');
    assertEq(await page.evaluate(() => location.hash), hash, 'address');
    await page.close();
    suite.untrack(c);
  });

  await suite.check('the reader sets a short post large and a long one at reading size; nothing is wider than a phone', async () => {
    const { c, page, id } = await open('mobile', 'detail:sizes');
    const post = await idbGet(page, 'bookmarks', id);
    const sizes = [];
    for (const text of ['Ship it.', `${'A sentence of a middling post. '.repeat(6)}`, `${'A sentence of a long post that goes on for a while. '.repeat(14)}https://example.com/${'a'.repeat(120)}`]) {
      await idbPut(page, 'bookmarks', [{ ...post, text, lang: 'en', media: [], updatedAt: Date.now() }]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector(`main article[data-id="${id}"]`);
      await settle(page);
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail] [data-reader-words]', { timeout: 3000 });
      await sleep(100);
      await page.$eval('[data-detail]', (d) => Promise.all(d.getAnimations().map((a) => a.finished.catch(() => undefined)))); // it slides in
      sizes.push(await page.$eval('[data-reader-words]', (e) => Math.max(...[e, ...e.querySelectorAll('*')].map((x) => parseFloat(getComputedStyle(x).fontSize)))));
      const over = await page.$eval('[data-detail]', (d) => [...d.querySelectorAll('*')].filter((e) => e.getClientRects().length && !e.closest('.sr-only') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName} ${e.className} ${e.textContent}`.slice(0, 160)).join(' | '));
      assertEq(over, '', `parts wider than the phone (${text.slice(0, 20)})`);
      await page.keyboard.press('Escape');
    }
    assert(sizes[0] > sizes[1] && sizes[1] > sizes[2] && sizes[2] >= 17, `sizes ${sizes}`);
    await page.close();
    suite.untrack(c);
    return { note: sizes.join(' / ') };
  });

  await suite.check('the picture on screen is saved under a name that says whose it is; when it cannot be had, that is said', async () => {
    const { c, page, id } = await open('desktop', 'detail:save');
    const post = await idbGet(page, 'bookmarks', id);
    const day = await page.evaluate((at) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-'); }, post.createdAt);
    await page.evaluate(() => {
      window.__saved = [];
      window.__fail = false;
      window.__asked = [];
      const png = () => new Response(Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (x) => x.charCodeAt(0)), { headers: { 'content-type': 'image/png' } });
      window.fetch = async (u, o) => (window.__asked.push([String(u), o?.credentials]), window.__fail ? new Response('', { status: 500 }) : png());
      HTMLAnchorElement.prototype.click = function () { window.__saved.push(this.download); };
    });
    await page.click(`main article[data-id="${id}"] button[aria-label$="Picture number 1"]`);
    await state(page, 'ready');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => /^2 of 4/.test(document.querySelector('[data-lightbox] [role="status"]').textContent), { timeout: 3000 });
    await state(page, 'ready');
    await page.click('[data-lightbox] [data-save-picture]');
    await page.waitForFunction(() => window.__saved.length, { timeout: 3000 });
    assertEq(await page.evaluate(() => window.__saved.join()), `${post.author.handle}-${day}-2.png`, 'file');
    assertEq(JSON.stringify(await page.evaluate(() => window.__asked)), JSON.stringify([['https://pbs.twimg.com/media/QA2?format=jpg&name=orig', 'omit']]), 'asked of X');
    assertEq(await page.$eval('[data-lightbox] a[href*="name=orig"]', (a) => a.href), 'https://pbs.twimg.com/media/QA2?format=jpg&name=orig', 'original');
    await page.evaluate(() => (window.__fail = true));
    await page.click('[data-lightbox] [data-save-picture]');
    await page.waitForFunction(() => /Couldn’t get this picture/.test(document.querySelector('[data-lightbox]').innerText), { timeout: 3000 });
    // In a narrow window nothing in the bar lies over anything else.
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewport({ width, height: 800 });
      await sleep(100);
      const over = await page.evaluate(() => {
        const r = [...document.querySelectorAll('[data-lightbox] > button, [data-lightbox] > div > a, [data-lightbox] > div > button, [data-lightbox] > p[role=status]')].map((e) => e.getBoundingClientRect()).filter((x) => x.top < 100);
        return r.some((a, i) => a.left < 0 || a.right > innerWidth || r.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
      });
      assert(!over, `${width}px: the viewer’s buttons overlap or are cut`);
    }
    await page.close();
    suite.untrack(c);
  });

  await suite.check('a video without its file says so and leads to the post on X; one of a sample post says it is a sample', async () => {
    const { c, page, id } = await open('desktop', 'detail:still');
    const post = await idbGet(page, 'bookmarks', id);
    for (const own of [false, true]) {
      const row = { ...post, id: own ? '1800000000000000001' : id, url: 'https://x.com/qa/status/1800000000000000001', savedAt: Date.now() + 1000, media: [{ type: 'video', url: 'https://pbs.twimg.com/media/V1.jpg', width: 1600, height: 1000, alt: 'A still' }], updatedAt: Date.now() };
      await idbPut(page, 'bookmarks', [row]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector(`main article[data-id="${row.id}"] button[aria-label$="A still"]`);
      await settle(page);
      await page.click(`main article[data-id="${row.id}"] button[aria-label$="A still"]`);
      await page.waitForSelector('[data-still-note]');
      const note = await page.$eval('[data-still-note]', (e) => [e.innerText, e.querySelector('a')?.href]);
      if (own) assert(/didn’t include the video/.test(note[0]) && note[1] === row.url, JSON.stringify(note));
      else assert(/sample post/.test(note[0]) && !note[1], JSON.stringify(note));
      assertEq((await axeViolations(page, '[data-lightbox]')).join(), '', 'axe');
      await page.keyboard.press('Escape');
      await closed(page);
    }
    await page.close();
    suite.untrack(c);
  });

  await suite.check('the docked reader shows a mark on its edge while the keyboard is in it, and none after a click', async () => {
    const c = await demoPage(browser, suite, base, { hash: '#/library/all', label: 'detail:line' });
    const { page } = c;
    const id = await page.$eval('main article[data-id]', (e) => e.dataset.id);
    const box = await page.$eval('main article[data-id]', (e) => { const r = e.getBoundingClientRect(); return [r.left + 60, r.bottom - 8]; });
    await page.mouse.click(...box);
    await page.waitForSelector('[data-detail]');
    await sleep(400);
    const line = () => page.$eval('[data-detail]', (e) => getComputedStyle(e, '::before').opacity);
    assertEq(await line(), '0', 'opened with the mouse');
    assert(await page.$eval('[data-detail]', (e) => parseFloat(getComputedStyle(e, '::before').height) < 40), 'as tall as the pane');
    await page.keyboard.press('Tab');
    await sleep(250);
    assert(await page.$eval('[data-detail]', (e) => e.contains(document.activeElement)), 'Tab left the pane');
    assertEq(await line(), '1', 'with the keyboard inside');
    await page.focus(`main article[data-id="${id}"]`);
    await sleep(250);
    assertEq(await line(), '0', 'with the focus on a tile');
    await page.close();
    suite.untrack(c);
  });
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('detail');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/library/all' });
    const { page } = ctx;
    let firstId;

    await suite.check('clicking a card opens the detail panel at position 1', async () => {
      firstId = await page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      const pos = await detailPosition(page);
      assert(pos && pos.i === 1 && pos.n > 1, `position ${JSON.stringify(pos)}`);
    });

    await suite.check('j / k move through posts; Esc closes', async () => {
      await keys(page, 'j');
      await page.waitForFunction(() => /\b2\s*\/\s*\d/.test(document.querySelector('[data-detail] header')?.textContent ?? ''), { timeout: 3000 });
      await keys(page, 'j');
      assertEq((await detailPosition(page))?.i, 3, 'after j j');
      await keys(page, 'k', 'k');
      assertEq((await detailPosition(page))?.i, 1, 'after k k');
      await keys(page, 'k');
      assertEq((await detailPosition(page))?.i, 1, 'k at the first post stays put');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    });

    await suite.check('Enter opens the focused post; ArrowDown/ArrowUp navigate', async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, 'j', 'j', 'Enter');
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      const p = await detailPosition(page);
      assert(p && p.i >= 1, `position ${JSON.stringify(p)}`);
      await keys(page, 'ArrowDown');
      assertEq((await detailPosition(page))?.i, p.i + 1, 'ArrowDown');
      await keys(page, 'ArrowUp');
      assertEq((await detailPosition(page))?.i, p.i, 'ArrowUp');
      await page.keyboard.press('Escape');
    });

    await suite.check('previous/next header buttons and the last-post boundary', async () => {
      const lastId = await page.evaluate(() => [...document.querySelectorAll('main article[data-id]')].pop()?.getAttribute('data-id'));
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      const prevDisabled = await page.$eval('[data-detail] header button', (b) => b.disabled);
      assert(prevDisabled, 'previous enabled on the first post');
      await page.$$eval('[data-detail] header button', (bs) => bs[1].click());
      assertEq((await detailPosition(page))?.i, 2, 'next button');
      await page.keyboard.press('Escape');
      void lastId;
    });

    await suite.check('star / archive / read buttons in the panel update the post', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      const b0 = await idbGet(page, 'bookmarks', firstId);
      await page.click(ariaIn('[data-detail] header', 'star', 'button'));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.starred === (b0.starred ? 0 : 1));
      await page.click(ariaIn('[data-detail] header', 'star', 'button'));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.starred === b0.starred);
      await page.click(ariaIn('[data-detail] header', 'archive', 'button'));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.archived === 1);
      // The same button now reads "Unarchive".
      await page.click(`[data-detail] header button:has(${icon('archive-restore')})`);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.archived === 0);
      await page.keyboard.press('Escape');
    });

    await suite.check('archived from the pane with E, which moves on: Undo brings the post back in front, also twice', async () => {
      const [a, b, c] = await page.$$eval('main article[data-id]', (l) => l.slice(0, 3).map((e) => e.dataset.id));
      const showing = (id) => page.waitForFunction((i) => document.querySelector('main article[aria-current="true"]')?.dataset.id === i, { timeout: 3000 }, id).catch(async () => { throw new Error(`expected ${id}, the pane shows ${await page.evaluate(() => document.querySelector('main article[aria-current="true"]')?.dataset.id)}`); });
      await page.$eval(`main article[data-id="${a}"]`, (e) => e.click());
      await showing(a);
      await keys(page, 'e');
      await showing(b);
      await waitIdb(page, 'bookmarks', (r) => r.find((x) => x.id === a)?.archived === 1);
      await keys(page, 'e');
      await showing(c);
      await waitIdb(page, 'bookmarks', (r) => r.find((x) => x.id === b)?.archived === 1);
      await sleep(300);
      await keys(page, 'z');
      await showing(b);
      await keys(page, 'z');
      await showing(a);
      assertEq((await detailPosition(page))?.i, 1, 'position');
      // Reading on after archiving: Undo leaves the reader where they are.
      // Right after another letter E would be part of a word.
      await sleep(250);
      await keys(page, 'e');
      await showing(b);
      await sleep(300);
      await keys(page, 'j');
      await showing(c);
      await keys(page, 'z');
      await waitIdb(page, 'bookmarks', (r) => r.find((x) => x.id === a)?.archived === 0);
      await sleep(300);
      await showing(c);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    });

    // The post under "Related" that is not in the list: the keys printed on the reader's buttons go where the buttons go.
    const RELATED = '[data-detail] section[aria-labelledby="detail-related"] button, [data-detail] section[aria-labelledby="detail-more-from"] button';
    const shows = (id) => page.waitForFunction((i) => document.querySelector('[data-detail]') && document.querySelector('main [data-id][aria-current="true"]')?.dataset.id === i, { timeout: 3000 }, id).catch(async () => { throw new Error(`expected ${id}, the pane shows ${await page.evaluate(() => document.querySelector('main [data-id][aria-current="true"]')?.dataset.id ?? 'a post that is not listed')}`); });
    const unlisted = async (from) => {
      await page.$eval(`main [data-id="${from}"]`, (e) => e.click());
      await shows(from);
      await page.$eval(RELATED, (e) => e.click());
      await page.waitForFunction(() => document.querySelector('[data-detail]') && !document.querySelector('main [data-id][aria-current="true"]'), { timeout: 3000 });
      await settle(page);
    };
    const shut = async () => {
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    };

    await suite.check('a post opened from "Related" that is not in the list: J, K, Next, Previous and D go on from the post before it', async () => {
      const rows = (await idbAll(page, 'bookmarks')).filter((b) => !b.archived);
      const size = (b) => rows.filter((x) => x.category === b.category).length;
      const four = [];
      for (const b of rows) if (four.length < 4 && size(b) > 1 && !four.some((x) => x.category === b.category || x.author.handle === b.author.handle)) four.push(b);
      assertEq(four.length, 4, 'posts to list');
      const load = async (list) => {
        await idbPut(page, 'bookmarks', list);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 60_000 });
        await settle(page);
      };
      await setHash(page, '#/library/tag/qagap');
      await load(four.map((b) => ({ ...b, tags: [...b.tags, 'qagap'] })));
      try {
        const [a, b, c, d] = await page.evaluate(() => [...document.querySelectorAll('main [role="listitem"]')].sort((x, y) => x.ariaPosInSet - y.ariaPosInSet).map((e) => e.querySelector('[data-id]').dataset.id));
        assert(a && b && c && d, 'four posts are listed');
        await unlisted(b);
        await page.click('[data-detail] button[aria-label="Next"]');
        await shows(c);
        await unlisted(b);
        await keys(page, 'j');
        await shows(c);
        await unlisted(b);
        await page.click('[data-detail] button[aria-label="Previous"]');
        await shows(b);
        await unlisted(b);
        await keys(page, 'k');
        await shows(b);
        await unlisted(b);
        const had = new Set((await idbAll(page, 'bookmarks')).map((x) => x.id));
        await keys(page, 'd');
        await shows(c);
        await waitIdb(page, 'bookmarks', (r) => r.length === had.size - 1);
        await sleep(300);
        await keys(page, 'z');
        await waitIdb(page, 'bookmarks', (r) => r.length === had.size);
        await shut();
      } finally {
        await setHash(page, '#/library/all');
        await load(four);
      }
    });

    await suite.check('archived with the button, the post stays open: E brings it back and leaves it open, as the button does', async () => {
      // The tile says which post is open, and only tiles near the screen exist.
      await page.evaluate(() => scrollTo(0, 0));
      await settle(page);
      const id = (await page.$$eval('main article[data-id]', (l) => l.map((e) => e.dataset.id)))[1];
      const archived = (n) => waitIdb(page, 'bookmarks', (r) => r.find((x) => x.id === id)?.archived === n);
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
      await shows(id);
      await page.click(`[data-detail] button:has(${icon('archive')})`);
      await archived(1);
      await page.waitForFunction((i) => !document.querySelector(`main [data-id="${i}"]`), { timeout: 3000 }, id);
      await keys(page, 'e');
      await archived(0);
      await shows(id);
      await sleep(300);
      await shows(id);
      await shut();
    });

    await suite.check('Home: a post opened from "Related" takes the letter keys, and J and K go where Next and Previous go', async () => {
      await setHash(page, '#/home');
      await page.waitForSelector('main button.fp-item[data-id]', { timeout: 5000 });
      await settle(page);
      const listed = () => page.$$eval('main button.fp-item[data-id]', (l) => l.map((e) => e.dataset.id));
      const ids = await listed();
      const from = ids.at(-2);
      // A related post may be on the page as well: open the first one that is not.
      const away = async () => {
        await page.$eval(`main [data-id="${from}"]`, (e) => e.click());
        await shows(from);
        for (let i = 0; i < (await page.$$(RELATED)).length; i++) {
          await page.$$eval(RELATED, (l, i) => l[i].click(), i);
          await sleep(200);
          if (!(await page.$('main [data-id][aria-current="true"]'))) return;
          await page.$eval(`main [data-id="${from}"]`, (e) => e.click());
          await shows(from);
        }
        throw new Error('every related post is on the page');
      };
      const starred = async () => (await idbAll(page, 'bookmarks')).filter((b) => b.starred).map((b) => b.id).sort().join();
      await away();
      await page.click('[data-detail] button[aria-label="Next"]');
      await shows(ids.at(-1));
      await away();
      await keys(page, 'j');
      await shows(ids.at(-1));
      await away();
      await keys(page, 'k');
      await shows(from);
      await away();
      const before = await starred();
      await keys(page, 's');
      await sleep(400);
      assert((await starred()) !== before, 'S did nothing');
      await keys(page, 's');
      await sleep(400);
      assertEq(await starred(), before, 'S again');
      await shut();
      await setHash(page, '#/library/all');
    });

    await suite.check('the spoken position ("Post 2 of 64") leaves the page again, also when the reader closes at once', async () => {
      const said = () => page.evaluate(() => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent.trim()).filter((x) => /^Post \d/.test(x)).join('|'));
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      await keys(page, 'j');
      await sleep(600);
      assert(/^Post 2 of/.test(await said()), `spoken: "${await said()}"`);
      await keys(page, 'j', 'Escape');
      await sleep(2600);
      assertEq(await said(), '', 'left behind');
    });

    await suite.check('a screen reader hears the post: its name, then its words; and its words again when j moves on', async () => {
      const cdp = await page.createCDPSession();
      const b = await idbGet(page, 'bookmarks', firstId);
      const { root } = await cdp.send('DOM.getDocument');
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `main article[data-id="${firstId}"]` });
      const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
      await cdp.detach();
      const start = b.text.replace(/\s+/g, ' ').slice(0, 40);
      assert(nodes[0].name.value.startsWith(b.author.name), `name: ${nodes[0].name.value}`);
      assert(nodes[0].description?.value.startsWith(start), `description: ${nodes[0].description?.value}`);
      assert(nodes[0].description.value.length <= 241, 'the description is too long');
      const next = await page.$$eval('main article[data-id]', (l) => l[1].dataset.id);
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      await keys(page, 'j');
      await sleep(600);
      const said = await page.evaluate(() => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent.trim()).find((x) => /^Post \d/.test(x)));
      const words = (await idbGet(page, 'bookmarks', next)).text.replace(/\s+/g, ' ').slice(0, 30);
      assert(said?.includes(`: ${words}`), `spoken: ${said}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    });

    await suite.check('the reader’s More menu: Escape closes the menu, the next Escape the reader', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      await page.focus(ariaIn('[data-detail]', 'more', 'button'));
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="menu"]', { timeout: 3000 });
      const author = (await idbGet(page, 'bookmarks', firstId)).author.handle;
      const shareName = (await page.evaluate(() => typeof navigator.share === 'function')) ? 'Share…' : 'Share on WhatsApp';
      // The post turns read a moment after it opens, and the first row follows.
      const rows = await page.$$eval('[role="menuitem"]', (l) => l.map((e) => e.textContent.trim()).join());
      assertEq(rows.replace(/^Mark as (read|unread)R,/, 'READ,'), `READ,Copy link,${shareName},More from @${author},Category,Add to collection,Remove from twtdash`, 'the menu');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
      await sleep(300);
      assert(await page.$('[data-detail]'), 'the reader closed with its menu');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    });

    await suite.check('private note autosaves (debounced) and shows on the card', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail] textarea');
      const note = 'QA note — मराठी हिंदी தமிழ் 🧪 j k s e x';
      await replaceText(page, '[data-detail] textarea', note);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.note === note, { timeout: 4000 });
      assert(await detailOpen(page), 'typing j/k/e/x in the note triggered shortcuts (panel closed)');
      const b = await idbGet(page, 'bookmarks', firstId);
      assertEq(b.archived, 0, 'typing "e" archived the post');
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      await page.waitForFunction((i, n) => document.querySelector(`main article[data-id="${i}"]`)?.textContent.includes(n.slice(0, 10)), { timeout: 3000 }, firstId, note);
    });

    await suite.check('tag editor adds (Enter / comma) and removes tags', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      const input = '[data-detail] input:not([type])';
      await page.waitForSelector(input);
      await page.click(input);
      await page.type(input, 'qa-detail', { delay: 5 });
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.tags.includes('qa-detail'));
      await page.type(input, 'second,', { delay: 5 });
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.tags.includes('second'));
      // Holding Backspace to clear a half-typed tag stops at the empty field (key repeats)…
      await page.type(input, 'desgn', { delay: 5 });
      for (let i = 0; i < 14; i++) {
        await page.keyboard.down('Backspace');
        await sleep(33);
      }
      await page.keyboard.up('Backspace');
      await sleep(300);
      assertEq(await page.$eval(input, (i) => i.value), '', 'the half-typed tag');
      const kept = (await idbGet(page, 'bookmarks', firstId)).tags;
      assert(kept.includes('second') && kept.includes('qa-detail'), `holding Backspace removed saved tags: ${kept.join()}`);
      // …and a fresh press removes the last one.
      await page.keyboard.press('Backspace');
      await waitIdb(page, 'bookmarks', (r) => !r.find((b) => b.id === firstId)?.tags.includes('second'));
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
    });

    await suite.check('wide window: the pane is docked, the page beside it stays live, focus returns on Escape', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('aside[data-reading-pane][data-detail]', { timeout: 3000 });
      const state = await page.evaluate(() => {
        const pane = document.querySelector('[data-detail]');
        const main = document.querySelector('main').getBoundingClientRect();
        return { modal: pane.getAttribute('aria-modal'), named: !!document.getElementById(pane.getAttribute('aria-labelledby') ?? '')?.textContent, overlap: main.right > pane.getBoundingClientRect().left + 1, inside: pane.contains(document.activeElement), sw: document.documentElement.scrollWidth, vw: innerWidth };
      });
      assert(!state.modal && state.named && !state.overlap && state.inside && state.sw <= state.vw, JSON.stringify(state));
      // Another post opens in the same pane with one click on it.
      const other = await page.$$eval('main article[data-id]', (l, first) => l.map((e) => e.getAttribute('data-id')).find((id) => id !== first), firstId);
      await page.$eval(`main article[data-id="${other}"]`, (e) => e.click());
      await page.waitForFunction((id) => document.querySelector(`main article[data-id="${id}"]`)?.getAttribute('aria-current') === 'true', { timeout: 3000 }, other);
      assert(await detailOpen(page), 'the pane closed when another post was clicked');
      // Search is usable while a post is open.
      await page.click('main input[type="search"]');
      await page.keyboard.type('a');
      assert(await detailOpen(page), 'typing in the search box closed the pane');
      await page.keyboard.press('Escape');
      assert(await detailOpen(page), 'Escape in the search box closed the pane instead of clearing the search');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      await page.waitForFunction((id) => document.activeElement?.getAttribute('data-id') === id, { timeout: 3000 }, other);
    });

    await suite.check('wide window: one Escape closes the post and nothing else, also when opening it marked it read; then the selection, then the search', async () => {
      const box = () => page.$eval('main input[type="search"]', (e) => e.value);
      for (const select of [false, true]) {
        await search(page, 'from:mayabuilds');
        await page.evaluate(() => document.activeElement?.blur());
        const ids = await page.$$eval('main article[data-id]', (l) => l.map((e) => e.getAttribute('data-id')));
        const id = ids[0];
        // Unread by the page's own key, so that opening it changes it.
        if ((await idbGet(page, 'bookmarks', id)).read) {
          await page.focus(`main article[data-id="${id}"]`);
          await page.keyboard.press('r');
          await waitIdb(page, 'bookmarks', (rows) => !rows.find((b) => b.id === id)?.read);
          await sleep(400);
        }
        if (select) {
          await page.focus(`main article[data-id="${ids[1]}"]`);
          await page.keyboard.press('x');
          await page.waitForSelector('[data-bulk]', { timeout: 3000 });
        }
        await page.focus(`main article[data-id="${id}"]`);
        await page.keyboard.press('Enter');
        await page.waitForSelector('aside[data-reading-pane][data-detail]', { timeout: 3000 });
        await waitIdb(page, 'bookmarks', (rows) => !!rows.find((b) => b.id === id)?.read);
        await sleep(300);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
        await sleep(300);
        assertEq(await box(), 'from:mayabuilds', `the search after the Escape that closed the post${select ? ', with a selection' : ''}`);
        if (select) {
          assert(await page.$('[data-bulk]'), 'the Escape that closed the post ended the selection too');
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => !document.querySelector('[data-bulk]'), { timeout: 3000 });
          assertEq(await box(), 'from:mayabuilds', 'the search after the Escape that ended the selection');
        }
        await sleep(300);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('main input[type="search"]').value, { timeout: 3000 });
      }
    });

    await suite.check('another tab removes the post whose note is being typed: the words stay in the note, and Undo there brings both back', async () => {
      const id = await page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));
      const before = await idbAll(page, 'bookmarks');
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
      await page.waitForSelector('#detail-note', { timeout: 3000 });
      await page.focus('#detail-note');
      await page.keyboard.down('Control');
      await page.keyboard.press('End');
      await page.keyboard.up('Control');
      await page.keyboard.type(' ask her', { delay: 10 });
      await waitIdb(page, 'bookmarks', (rows) => rows.find((b) => b.id === id)?.note.endsWith(' ask her'));
      const other = suite.track(await newPage(browser, { label: 'detail:other-tab' }));
      try {
        await openApp(other.page, base, { hash: '#/library/all' });
        await other.page.waitForSelector(`main article[data-id="${id}"]`);
        await other.page.focus(`main article[data-id="${id}"]`);
        await other.page.keyboard.press('d');
        await waitIdb(other.page, 'bookmarks', (rows) => !rows.some((b) => b.id === id));
        await page.bringToFront();
        await page.waitForFunction(() => /just been removed/.test([...document.querySelectorAll('[data-sonner-toast]')].map((e) => e.textContent).join()), { timeout: 5000 });
        await page.screenshot({ path: join(SHOTS_DIR, 'detail-removed-elsewhere.png') });
        // Every one of these is a shortcut on the page behind.
        await page.keyboard.type(' x sed rent', { delay: 30 });
        assert((await page.$eval('#detail-note', (e) => e.value)).endsWith(' ask her x sed rent'), 'the words are not in the note');
        await sleep(700);
        const now = await idbAll(page, 'bookmarks');
        const was = new Map(before.map((b) => [b.id, b]));
        for (const b of now) assertEq([b.note, b.starred, b.archived].join('|'), [was.get(b.id).note, was.get(b.id).starred, was.get(b.id).archived].join('|'), `post ${b.id}`);
        await other.page.bringToFront();
        await clickToastAction(other.page);
        await waitIdb(other.page, 'bookmarks', (rows) => rows.find((b) => b.id === id)?.note.endsWith(' ask her x sed rent'));
        await page.bringToFront();
        assert(await page.evaluate(() => document.activeElement?.id === 'detail-note'), 'the note lost the focus');
        await page.keyboard.type('!');
        await waitIdb(page, 'bookmarks', (rows) => rows.find((b) => b.id === id)?.note.endsWith(' ask her x sed rent!'));

        // Removed again, and this time the field is left: the reader closes.
        await other.page.bringToFront();
        await other.page.waitForSelector(`main article[data-id="${id}"]`);
        await other.page.focus(`main article[data-id="${id}"]`);
        await other.page.keyboard.press('d');
        await waitIdb(other.page, 'bookmarks', (rows) => !rows.some((b) => b.id === id));
        await page.bringToFront();
        await sleep(500);
        assert(await page.$('#detail-note'), 'the reader closed while the note had the focus');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
        await other.page.bringToFront();
        await clickToastAction(other.page);
        await waitIdb(other.page, 'bookmarks', (rows) => rows.some((b) => b.id === id));
      } finally {
        await other.page.close();
        suite.untrack(other);
        await page.bringToFront();
      }
    });

    await suite.check('below 1280px the panel is modal: it traps focus and its backdrop closes it', async () => {
      const before = page.viewport();
      await page.setViewport({ ...before, width: 1100 });
      try {
        await page.waitForSelector(`main article[data-id="${firstId}"]`);
        await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
        await page.waitForSelector('[data-detail][aria-modal="true"]', { timeout: 3000 });
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press('Tab');
          assert(await page.evaluate(() => !!document.activeElement?.closest('[data-detail]')), `Tab ${i + 1} left the modal panel`);
        }
        await page.mouse.click(30, 450);
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      } finally {
        await page.setViewport(before);
      }
    });

    await suite.check('panel navigation follows the filtered list (search)', async () => {
      const n = await search(page, 'from:mayabuilds');
      await page.evaluate(() => document.activeElement?.blur());
      await page.$eval('main article[data-id]', (e) => e.click());
      await page.waitForSelector('[data-detail]');
      assertEq((await detailPosition(page))?.n, n, 'panel total equals filtered count');
      await page.keyboard.press('Escape');
      await search(page, '');
    });

    await suite.check('Home: detail panel opens from a resurfaced post and Esc closes it', async () => {
      await setHash(page, '#/home');
      const opened = await page.evaluate(() => {
        const btn = document.querySelector('main button[data-resurface]');
        btn?.click();
        return !!btn;
      });
      if (!opened) return { warn: 'no resurfaced post card found on Home' };
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      await sleep(100);
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      const closed = await page
        .waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 2000 })
        .then(() => true)
        .catch(() => false);
      if (!closed) {
        // clean up through the close button so later checks start clean
        await page.click(ariaIn('[data-detail] header', 'close', 'button')).catch(() => undefined);
        throw new Error('Esc does not close the detail panel on Home (only LibraryView handles Esc/j/k)');
      }
    });

    await suite.check('detail panel does not stay open when navigating to another screen', async () => {
      await setHash(page, '#/library/all');
      await page.$eval('main article[data-id]', (e) => e.click());
      await page.waitForSelector('[data-detail]');
      await setHash(page, '#/insights');
      const still = await detailOpen(page);
      await setHash(page, '#/library/all');
      const back = await detailOpen(page);
      if (back) await page.keyboard.press('Escape');
      assert(!still, 'panel visible on Insights');
      if (back) return { warn: 'panel re-opens when returning to the library (activeId kept in the global store)' };
    });

    // A-07: a post the user un-bookmarked on X is kept when it carries their own work, and says so.
    await suite.check('a kept post that was un-bookmarked on X shows "Removed from X" on its card, in the list and in the panel', async () => {
      const reload = async () => {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 60_000 });
        await settle(page);
      };
      const chips = (scope) => page.evaluate((sel, src) => [...document.querySelectorAll(sel)].filter((e) => new RegExp(src).test(e.textContent ?? "")).length, scope, L.removedFromX.source);
      await setHash(page, '#/library/all');
      const id = await page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));
      const row = await idbGet(page, 'bookmarks', id);
      assert(row && !row.removedFromX, 'the first demo post is already marked as removed');
      assertEq(await chips('main [data-id]'), 0, 'posts saying "Removed from X" before anything was removed');
      try {
        await idbPut(page, 'bookmarks', [{ ...row, removedFromX: Date.now(), note: 'kept: has my note', updatedAt: Date.now() }]);
        await reload();
        // Grid card: the chip is on that post and on no other.
        assertEq(await chips(`main article[data-id="${id}"]`), 1, 'chip on the removed post (cards)');
        assertEq(await chips('main [data-id]'), 1, 'posts carrying the chip (cards)');
        const hint = await page.$eval(`main article[data-id="${id}"] span[title]`, (e) => e.getAttribute('title')).catch(() => '');
        assert(L.removedFromXHint.test(hint ?? ''), `the chip does not explain itself: "${hint}"`);
        // List rows show it too.
        await keys(page, '2');
        await page.waitForFunction((pid) => !!document.querySelector(`main [data-id="${pid}"]`) && !document.querySelector('main article[data-id] [data-card-body]'), { timeout: 3000 }, id).catch(() => undefined);
        assertEq(await chips(`main [data-id="${id}"]`), 1, 'chip on the removed post (list)');
        await keys(page, '1');
        await page.waitForSelector(`main article[data-id="${id}"]`, { timeout: 3000 });
        // The panel says it and says why the post is still here.
        await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
        await page.waitForSelector('[data-detail]', { timeout: 3000 });
        const panel = await page.$eval('[data-detail]', (e) => e.textContent ?? '');
        assert(L.removedFromX.test(panel), 'the panel does not say "Removed from X"');
        assert(L.removedFromXHint.test(panel), 'the panel does not say why the post is kept');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      } finally {
        // Bookmarking it again on X clears the mark (ingest does this): put the post back as it was.
        await idbPut(page, 'bookmarks', [row]);
        await reload();
      }
      assertEq(await chips('main [data-id]'), 0, 'the chip stays after the post is back on X');
    });

    /* Words typed in the pane, and Back with a post open. */

    const TAG = '[data-detail] input[role="combobox"]';
    const NOTE = '[data-detail] textarea';
    const reload = async (p) => {
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 60_000 });
      await settle(p);
    };
    const openPost = async (p, id) => {
      await p.click(`main article[data-id="${id}"] [data-card-body], main article[data-id="${id}"]`);
      await p.waitForFunction((i) => document.querySelector('[data-detail]') && document.querySelector(`main article[data-id="${i}"]`)?.getAttribute('aria-current') === 'true', { timeout: 3000 }, id);
    };
    const closePost = async (p) => {
      await p.click(ariaIn('[data-detail] header', 'close', 'button'));
      await p.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    };
    const tagsOf = async (p, id) => (await idbGet(p, 'bookmarks', id)).tags;
    const waitNote = (p, id, note) => waitIdb(p, 'bookmarks', (r) => r.find((b) => b.id === id)?.note === note).catch(async () => { throw new Error(`stored note: ${JSON.stringify((await idbGet(p, 'bookmarks', id)).note)}, expected ${JSON.stringify(note)}`); });
    await setHash(page, '#/library/all');
    const [one, two] = await page.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.getAttribute('data-id')));

    for (const [width, height] of [[1440, 900], [900, 800], [390, 844], [320, 640]]) {
      await suite.check(`${width}px: Cite under a post that links to a paper; Escape closes the window and not the post; no Cite under others`, async () => {
        const c = await demoPage(browser, suite, base, { label: `detail:cite-${width}` });
        const { page: p } = c;
        await p.setViewport({ width, height });
        const rows = await idbAll(p, 'bookmarks');
        const has = rows.find((b) => !b.archived && b.links.some((l) => /arxiv\.org/.test(l.url)));
        const other = rows.find((b) => !b.archived && !b.links.length && !b.quoted && !/https?:/.test(b.text));
        const open = async (id) => {
          // The app takes the post out of the address once it is open.
          await p.evaluate((h) => history.replaceState(null, '', h), `#/library/all?post=${id}`);
          await p.reload({ waitUntil: 'domcontentloaded' });
          await p.waitForSelector('[data-detail] [data-reader-words]');
          await settle(p);
        };
        await open(other.id);
        assert(!(await p.$('[data-cite-post]')), 'Cite under a post without a paper');
        await open(has.id);
        await p.evaluate(() => (navigator.clipboard.writeText = async (x) => void (window.__copied = x)));
        const button = await p.$('[data-cite-post]');
        await button.scrollIntoView();
        await button.click();
        await p.waitForSelector('[role="dialog"]:not([data-detail]) [data-cite-authors]');
        await sleep(300);
        assertEq((await axeViolations(p, '[role="dialog"]:not([data-detail])')).length, 0, 'axe');
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(wide <= 0, `${wide}px wider than the screen`);
        await p.screenshot({ path: join(SHOTS_DIR, `cite-post-${width}.png`) });
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => !document.querySelector('[role="dialog"]:not([data-detail])'), { timeout: 3000 });
        assert(await p.$('[data-detail] [data-reader-words]'), 'Escape closed the post too');
        await p.waitForFunction(() => document.activeElement?.matches('[data-cite-post]'), { timeout: 3000 });
        await p.keyboard.press('Enter');
        await p.waitForSelector('[data-cite-authors]');
        await clickText(p, '[role="dialog"] button', /^Copy as BibTeX$/);
        await p.waitForFunction(() => /eprint = /.test(window.__copied ?? ''), { timeout: 3000 });
        assertEq([...c.log.external].filter((h) => /crossref|datacite/.test(h)).length, 0, 'papers were looked up unasked');
        await p.close();
        suite.untrack(c);
        await page.bringToFront();
      });
    }

    await suite.check('leaving the tag field: a tag you have is added, half a word waits in the field of its own post, and nothing opens before you type', async () => {
      const before = await tagsOf(page, two);
      const mine = await tagsOf(page, one);
      // A tag of the library that neither post has, and does not contain another word of this test.
      const have = (await idbAll(page, 'bookmarks')).flatMap((b) => b.tags).find((x) => ![...before, ...mine].includes(x));
      await openPost(page, one);
      await page.click(TAG);
      await sleep(150);
      assertEq(await page.$eval(TAG, (e) => e.getAttribute('aria-expanded')), 'false', 'the list is open before anything was typed');
      await page.keyboard.type('recipe id');
      await openPost(page, two);
      await sleep(300);
      assertEq(await page.$eval(TAG, (e) => e.value), '', 'text left in the field of the other post');
      assertEq(JSON.stringify(await tagsOf(page, two)), JSON.stringify(before), 'tags of the other post');
      await openPost(page, one);
      assertEq(await page.$eval(TAG, (e) => e.value), 'recipe id', 'the half-typed tag on its own post');
      assertEq(JSON.stringify(await tagsOf(page, one)), JSON.stringify(mine), 'half a word became a tag');
      assert(await page.$eval(TAG, (e) => /Enter/.test(document.getElementById(e.getAttribute('aria-describedby'))?.textContent)), 'nothing says that Enter adds it');
      // Enter adds what was typed; Enter again is done.
      await page.click(TAG);
      await page.keyboard.type('eas');
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('recipe ideas'));
      await page.keyboard.press('Enter');
      assert(await page.evaluate(() => document.activeElement?.id === 'detail-title'), 'Enter in the empty field did not go to the author');
      // The start of a longer tag stays what it is, also with the mouse over the list; leaving with a tag in full adds it.
      await page.click(TAG);
      await page.keyboard.type('recipe');
      await page.hover('[data-detail] [role="option"]');
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('recipe'));
      await page.keyboard.type(have);
      await page.click('[data-detail] h2');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes(have)).catch(async () => { throw new Error(`"${have}" typed in full was not added: ${(await tagsOf(page, one)).join()}`); });
      // Picking a suggestion with the mouse adds that one, not the letters typed so far.
      await page.click(TAG);
      await page.keyboard.type('zq');
      await page.click('[data-detail] [role="option"]');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('zq'));
      await closePost(page);
    });

    await suite.check('a waiting tag is not added by opening and leaving its post, also when another post has that tag by now', async () => {
      await openPost(page, one);
      await page.click(TAG);
      await page.keyboard.type('qawait');
      await openPost(page, two);
      await page.click(TAG);
      await page.keyboard.type('qawait');
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === two)?.tags.includes('qawait'));
      await openPost(page, one);
      assertEq(await page.$eval(TAG, (e) => e.value), 'qawait', 'the waiting word');
      await page.$eval(ariaIn('[data-detail] header', 'close', 'button'), (e) => e.click());
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      await sleep(400);
      assert(!(await tagsOf(page, one)).includes('qawait'), 'the post was tagged though nobody was in the field');
      // Being in the field and leaving is meant, with no blur first as well.
      await openPost(page, one);
      await page.click(TAG);
      await openPost(page, two);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('qawait'));
      const rows = await idbAll(page, 'bookmarks');
      await idbPut(page, 'bookmarks', rows.filter((b) => b.tags.includes('qawait')).map((b) => ({ ...b, tags: b.tags.filter((x) => x !== 'qawait') })));
      await closePost(page);
      await reload(page);
    });

    await suite.check('Escape cancels a half-typed tag: it is not saved, not in the pane, not over the page, not from the bulk bar', async () => {
      const before = JSON.stringify(await tagsOf(page, one));
      const cancel = async (p) => {
        await p.click(TAG);
        await p.keyboard.type('nope');
        await p.keyboard.press('Escape');
        await sleep(200);
        assertEq(await p.$eval(TAG, (e) => e.value), '', 'one Escape clears the field');
        assert(await p.evaluate(() => document.activeElement?.tagName === 'H2'), 'one Escape did not leave the field');
      };
      await openPost(page, one);
      await cancel(page);
      await closePost(page);
      const vp = page.viewport();
      await page.setViewport({ ...vp, width: 1100 });
      await page.click(`main article[data-id="${one}"]`);
      await page.waitForSelector('[data-detail][aria-modal="true"]');
      await cancel(page);
      await closePost(page);
      await page.setViewport(vp);
      await settle(page);
      await page.focus(`main article[data-id="${one}"]`);
      await keys(page, 'x', 't');
      const field = '[data-radix-popper-content-wrapper] input';
      await page.waitForSelector(field);
      await page.type(field, 'nope');
      await page.keyboard.press('Escape');
      await page.waitForFunction((f) => !document.querySelector(f), { timeout: 3000 }, field);
      await sleep(200);
      assertEq(JSON.stringify(await tagsOf(page, one)), before, 'tags after Escape');
      // Clicking away from the popover keeps the word in its field, as everywhere else; Enter adds it, and Enter again closes it.
      await page.focus(`main article[data-id="${one}"]`);
      await keys(page, 't');
      await page.waitForSelector(field);
      await page.type(field, 'bulk kept');
      await page.mouse.click(700, 14);
      await page.waitForFunction((f) => !document.querySelector(f), { timeout: 3000 }, field);
      assertEq(JSON.stringify(await tagsOf(page, one)), before, 'tags after clicking away');
      await page.focus(`main article[data-id="${one}"]`);
      await keys(page, 't');
      await page.waitForSelector(field);
      assertEq(await page.$eval(field, (e) => e.value), 'bulk kept', 'the word that was left');
      await page.focus(field);
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('bulk kept'));
      await page.keyboard.press('Enter');
      await page.waitForFunction((f) => !document.querySelector(f), { timeout: 3000 }, field);
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-bulk]'), { timeout: 3000 });
    });

    await suite.check('a note or a half-typed tag survives a reload, leaving the page and closing the tab right after the last key', async () => {
      await idbPut(page, 'bookmarks', [{ ...(await idbGet(page, 'bookmarks', two)), note: '', updatedAt: Date.now() }]);
      await reload(page);
      await openPost(page, two);
      await page.click(NOTE);
      await page.keyboard.type('saved part');
      await waitNote(page, two, 'saved part');
      await page.keyboard.type(' LASTWORDS');
      await reload(page);
      await waitNote(page, two, 'saved part LASTWORDS');
      // The reload shows the post that was open, with the words in it.
      await page.waitForFunction((n) => document.querySelector(n)?.value === 'saved part LASTWORDS', { timeout: 5000 }, NOTE);
      await page.click(TAG);
      await page.keyboard.type('half typed');
      await reload(page);
      await page.waitForFunction((n) => document.querySelector(n)?.value === 'half typed', { timeout: 5000 }, TAG);
      assert(!(await tagsOf(page, two)).includes('half typed'), 'a reload made a tag of half a word');
      await page.click(TAG);
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === two)?.tags.includes('half typed'));
      // Another tab, closed at once: its words are there when the dashboard opens again.
      const other = await demoPage(browser, suite, base, { label: 'detail:closed-tab' });
      await openPost(other.page, two);
      await other.page.focus(NOTE);
      await other.page.keyboard.down('Control');
      await other.page.keyboard.press('End');
      await other.page.keyboard.up('Control');
      await other.page.keyboard.type(' and more');
      await other.page.close();
      await page.bringToFront();
      await reload(page);
      await waitNote(page, two, 'saved part LASTWORDS and more');
      assertEq(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('twtdash:draft:')).length), 0, 'drafts left behind');
      if (await detailOpen(page)) await closePost(page);
    });

    await suite.check('the same post open in two tabs: the note follows the other tab, and typing never erases what was written there', async () => {
      const b = (await demoPage(browser, suite, base, { label: 'detail:tab-b' })).page;
      try {
        await page.bringToFront();
        await openPost(page, one);
        await b.bringToFront();
        await openPost(b, one);
        const long = 'Long important note from tab B: ref 88213.';
        await replaceText(b, NOTE, long);
        await waitNote(b, one, long);
        await page.bringToFront();
        await page.waitForFunction((n, v) => document.querySelector(n)?.value === v, { timeout: 5000 }, NOTE, long).catch(() => { throw new Error('the open note does not show what the other tab saved'); });
        await page.focus(NOTE);
        await page.keyboard.down('Control');
        await page.keyboard.press('End');
        await page.keyboard.up('Control');
        await page.keyboard.type(' ok');
        await waitNote(page, one, `${long} ok`);
        // Both at once: B stores something while A has unsaved words.
        await page.keyboard.type(' A');
        await b.evaluate((sel) => {
          const el = document.querySelector(sel);
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'written in B meanwhile');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        }, NOTE);
        await waitIdb(page, 'bookmarks', (r) => {
          const n = r.find((x) => x.id === one)?.note ?? '';
          return n.includes('written in B meanwhile') && n.includes(`${long} ok A`);
        });
      } finally {
        await b.close();
        await page.bringToFront();
      }
      await closePost(page);
    });

    await suite.check('following an author from a post is a step: Back finds the search, the scroll position and the post again', async () => {
      await setHash(page, '#/home');
      await setHash(page, '#/library/all?q=a');
      await page.evaluate(() => window.scrollTo(0, 700));
      await sleep(300);
      const id = await page.evaluate(() => [...document.querySelectorAll('main article[data-id]')].find((e) => e.getBoundingClientRect().top > 200)?.getAttribute('data-id'));
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      await sleep(400);
      const y = await page.evaluate(() => Math.round(scrollY));
      assert(y > 300, `not scrolled (${y})`);
      const topBefore = await page.evaluate((i) => Math.round(document.querySelector(`main article[data-id="${i}"]`).getBoundingClientRect().top), id);
      await page.evaluate(() => [...document.querySelectorAll('[data-detail] button')].find((e) => /^@/.test(e.textContent.trim())).click());
      await page.waitForFunction(() => /^#\/library\/all\?q=from/.test(location.hash) && !document.querySelector('[data-detail]'), { timeout: 3000 });
      await settle(page);
      assertEq(await page.evaluate(() => Math.round(scrollY)), 0, 'the author search starts at the top');
      await page.goBack();
      await page.waitForFunction(() => location.hash === '#/library/all?q=a' && document.querySelector('main input[type=search]')?.value === 'a', { timeout: 3000 }).catch(async () => { throw new Error(`Back went to ${await page.evaluate(() => location.hash)}`); });
      await page.waitForFunction((i) => document.querySelector(`main article[data-id="${i}"]`)?.getAttribute('aria-current') === 'true' && !!document.querySelector('[data-detail]'), { timeout: 3000 }, id).catch(() => { throw new Error('the post is not open again after Back'); });
// The wall is measured again as it mounts, so pixels from the top may differ: what counts is that the post is on screen where it was.
      const top = () => page.evaluate((i) => Math.round(document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top ?? -1), id);
      await page.waitForFunction((i, v) => scrollY > 300 && Math.abs(document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top - v) <= 120, { timeout: 5000 }, id, topBefore).catch(async () => { throw new Error(`the post is at ${await top()} after Back (scroll ${await page.evaluate(() => scrollY)}), was at ${topBefore}`); });
      await sleep(600);
      // … and the position does not leak into the next view.
      await closePost(page);
      await setHash(page, '#/library/starred');
      await sleep(600);
      assertEq(await page.evaluate(() => Math.round(scrollY)), 0, 'the next view starts at the top');
    });

    await suite.check('a link to one post (the popup) opens it, from another page and in the library; the address and a reload do not lose it', async () => {
      const ids = (await idbAll(page, 'bookmarks')).filter((b) => !b.archived).sort((a, b) => b.savedAt - a.savedAt).slice(0, 2).map((b) => b.id);
      const shows = (i) => page.waitForFunction((i) => document.querySelector('[data-detail]') && document.querySelector(`main [data-id="${i}"]`)?.getAttribute('aria-current') === 'true' && location.hash === '#/library/all', { timeout: 4000 }, i).catch(async () => { throw new Error(`${i} is not open at ${await page.evaluate(() => location.hash)}`); });
      const follow = (i) => page.evaluate((i) => void (location.hash = `#/library/all?post=${encodeURIComponent(i)}`), i);
      await setHash(page, '#/home');
      await follow(ids[0]);
      await shows(ids[0]);
      await follow(ids[1]);
      await shows(ids[1]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await shows(ids[1]);
      await closePost(page);
    });

    // [window, how far down, with a post open beside the list]
    for (const [width, height, down, open] of [[1366, 768, 900, true], [1600, 900, 900, true], [1366, 768, 6000, true], [1366, 768, 900, false], [390, 844, 900, false]]) {
      await suite.check(`${width}px, ${down} down, ${open ? 'a post open' : 'no post open'}: leaving for Shelf and coming Back, twice, and a reload land on the same place`, async () => {
        const c = suite.track(await newPage(browser, { viewport: { width, height }, label: `detail:back-${width}` }));
        try {
          await openApp(c.page, base, { query: 'demo', hash: '#/library/all' });
          await c.page.evaluate((y) => window.scrollTo(0, y), down);
          await sleep(600);
          const id = await c.page.evaluate(() => [...document.querySelectorAll('main article[data-id]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 140 && r.bottom < innerHeight; })?.dataset.id);
          assert(id, 'no whole post on screen');
          if (open) {
            await c.page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
            await c.page.waitForSelector('[data-reading-pane]', { timeout: 3000 });
            await sleep(900);
          }
          const at = () => c.page.evaluate((i) => ({ y: Math.round(scrollY), top: Math.round(document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top ?? NaN), pane: !!document.querySelector('[data-reading-pane]') }), id);
          const before = await at();
          // Far down, the posts passed on the way were measured and are estimates again after a new start: some pixels of difference are expected there.
          const near = down > 1000 ? 120 : 50;
          assert(before.y > 300, `not scrolled (${before.y})`);
          const same = async (when) => {
            // Coming back takes a moment; then it has to stay there.
            await c.page.waitForFunction((i, top, max) => Math.abs((document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top ?? NaN) - top) <= max, { timeout: 5000 }, id, before.top, near).catch(() => undefined);
            await sleep(900);
            const now = await at();
            assertEq(now.pane, open, `pane ${when}`);
            assert(Math.abs(now.top - before.top) <= near, `${when} the post is at ${now.top} (scroll ${now.y}), was at ${before.top} (scroll ${before.y})`);
            if (!open && down < 1000) assertEq(now.y, before.y, `scroll ${when}`);
          };
          for (const when of ['after Back', 'after a second Back']) {
            await setHash(c.page, '#/shelf');
            await c.page.waitForFunction(() => !document.querySelector('[data-reading-pane]') && !document.querySelector('[data-library-toolbar]'), { timeout: 3000 });
            await sleep(400);
            await c.page.goBack();
            await same(when);
          }
          await c.page.screenshot({ path: join(SHOTS_DIR, `detail-back-${width}-${down}-${open ? 'open' : 'closed'}.png`) });
          await c.page.reload({ waitUntil: 'domcontentloaded' });
          await same('after a reload');
          return { data: { before, after: await at() } };
        } finally {
          await c.page.close();
          suite.untrack(c);
          await page.bringToFront();
        }
      });
    }

    /* The reader by width (one layout at a time) and the way it leaves. */

    const openFirst = async (p) => {
      await p.$eval('main article[data-id]', (e) => e.click());
      await p.waitForSelector('[data-detail][aria-modal="true"]', { timeout: 3000 });
      await p.evaluate(() => Promise.all(document.querySelector('[data-detail]').getAnimations().map((a) => a.finished.catch(() => undefined))));
    };
    const gone = (p) => p.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    const reader = async (width, height, label, fn) => {
      const c = suite.track(await newPage(browser, { viewport: { width, height }, label: `detail:${label}` }));
      try {
        await openApp(c.page, base, { query: 'demo', hash: '#/library/all' });
        return await fn(c.page);
      } finally {
        await c.page.close();
        suite.untrack(c);
        await page.bringToFront();
      }
    };

    await suite.check('390px: the actions are at the bottom, 44px each; Previous and Next stop at the ends; Back closes', () =>
      reader(390, 844, 'phone', async (p) => {
        const id = await p.$eval('main article[data-id]', (e) => e.dataset.id);
        await openFirst(p);
        const s = await p.evaluate(() => {
          const d = document.querySelector('[data-detail]');
          const box = d.getBoundingClientRect();
          const names = (sel) => [...d.querySelectorAll(sel)].map((b) => b.getAttribute('aria-label'));
          const all = [...d.querySelectorAll('header button, footer button')];
          return {
            full: box.left === 0 && box.top === 0 && box.width === innerWidth && box.height === innerHeight,
            header: names('header button'),
            footer: names('footer button'),
            small: all.filter((b) => b.offsetWidth < 44 || b.offsetHeight < 44).length,
            atBottom: Math.round(d.querySelector('footer').getBoundingClientRect().bottom) === innerHeight,
            twice: names('button').filter((n, i, l) => n && !n.includes('#') && l.indexOf(n) !== i),
            overflow: document.documentElement.scrollWidth - innerWidth,
          };
        });
        assert(s.full && s.atBottom && !s.small && s.overflow <= 0, JSON.stringify(s));
        assertEq(s.header.join(), `Close,${(await p.evaluate(() => typeof navigator.share === 'function')) ? 'Share…' : 'Share on WhatsApp'},Open on X`, 'top bar');
        assertEq(s.footer.length, 6, `footer actions: ${s.footer.join()}`);
        assertEq(s.twice.join(), '', 'controls rendered twice');
        const was = (await idbGet(p, 'bookmarks', id)).starred;
        await p.click(ariaIn('[data-detail] footer', 'star', 'button'));
        await waitIdb(p, 'bookmarks', (r) => r.find((b) => b.id === id)?.starred === (was ? 0 : 1));
        const ends = () => p.$$eval('[data-detail] footer button', (l) => l.slice(4).map((b) => b.disabled).join());
        assertEq(await ends(), 'true,false', 'Previous, Next disabled on the first post');
        await p.click('[data-detail] footer button:nth-of-type(6)');
        await p.waitForFunction(() => /\b2\s*\/\s*\d/.test(document.querySelector('[data-detail] header').textContent), { timeout: 3000 });
        assertEq(await ends(), 'false,false', 'Previous, Next disabled on the second post');
        const { n } = await detailPosition(p);
        for (let i = 2; i < n; i++) await p.$eval('[data-detail] footer button:nth-of-type(6)', (b) => b.click());
        await p.waitForFunction((x) => new RegExp(`\\b${x}\\s*/\\s*${x}\\b`).test(document.querySelector('[data-detail] header').textContent), { timeout: 5000 }, n);
        assertEq(await ends(), 'false,true', 'Previous, Next disabled on the last post');
        // The link can still be copied: the action moved into More.
        // … and nothing in it is on the bars already.
        await p.click(ariaIn('[data-detail] footer', 'more', 'button'));
        await p.waitForSelector('[role="menu"]', { timeout: 3000 });
        assertEq(await p.$$eval('[role="menuitem"]', (l) => l.map((e) => e.textContent.trim()).join()), `Copy link,More from @${(await p.$eval('[data-detail] h2', (h) => h.closest('[data-detail]').textContent.match(/@(\w+)/)[1]))},Category,Add to collection,Remove from twtdash`, 'the menu');
        assert(await p.$$eval('[role="menuitem"]', (l) => l.every((e) => e.offsetHeight >= 44)), 'small menu rows');
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
        assert(await detailOpen(p), 'Escape in the menu closed the post');
        await p.evaluate(() => history.back());
        await gone(p);
        assertEq(await p.evaluate(() => location.hash), '#/library/all', 'after Back');
      }));

    await suite.check('390px: Archive and Remove move on first, Undo brings the post back, the last goes to the one before, an only one closes', () =>
      reader(390, 844, 'phone-archive', async (p) => {
        const ids = async () => (await idbAll(p, 'bookmarks')).filter((b) => !b.archived).sort((a, b) => b.savedAt - a.savedAt).map((b) => b.id);
        const at = (text) => p.waitForFunction((x) => document.querySelector('[data-detail] header')?.textContent.replace(/\s/g, '').includes(x), { timeout: 4000 }, text).catch(async () => { throw new Error(`expected ${text}, the bar says ${await p.$eval('[data-detail] header', (h) => h.textContent)}`); });
        const words = () => p.$eval('[data-detail]', (d) => d.querySelector('[data-reader-words]')?.textContent ?? '');
        const off = () => p.$$eval('[data-detail] footer button', (l) => l.slice(4).map((b) => b.disabled).join());
        const n = (await ids()).length;
        await openFirst(p);
        await p.click('[data-detail] footer button:nth-of-type(6)');
        await at(`2/${n}`);
        const second = await words();
        const third = (await idbGet(p, 'bookmarks', (await ids())[2])).text;
        await p.click(ariaIn('[data-detail] footer', 'archive', 'button'));
        await at(`2/${n - 1}`);
        assert((await words()).slice(0, 20) === third.slice(0, 20), `the post after it is not open: ${await words()}`);
        assertEq(await off(), 'false,false', 'Previous, Next after archiving');
        await p.evaluate(() => [...document.querySelectorAll('[data-sonner-toast] button')].find((b) => /undo/i.test(b.textContent)).click());
        await at(`2/${n}`);
        assertEq(await words(), second, 'the post after Undo');
        // Removing does the same, and the reader stays open.
        const [, removed] = await ids();
        await p.click(ariaIn('[data-detail] footer', 'more', 'button'));
        await p.waitForSelector('[role="menu"]', { timeout: 3000 });
        await p.$eval(`[role="menuitem"]:has(${icon('trash')})`, (e) => e.click());
        await at(`2/${n - 1}`);
        assert(!(await idbGet(p, 'bookmarks', removed)), 'not removed');
        await p.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
        await p.evaluate(() => [...document.querySelectorAll('[data-sonner-toast] button')].filter((b) => /undo/i.test(b.textContent))[0].click());
        await at(`2/${n}`);
        // The last post: back to the one before. One post alone: the reader closes.
        for (let i = 2; i < n; i++) await p.$eval('[data-detail] footer button:nth-of-type(6)', (b) => b.click());
        await at(`${n}/${n}`);
        await p.click(ariaIn('[data-detail] footer', 'archive', 'button'));
        await at(`${n - 1}/${n - 1}`);
        await p.click(ariaIn('[data-detail] header', 'close', 'button'));
        await gone(p);
        await setHash(p, '#/library/archived');
        await p.waitForSelector('main [data-id]');
        for (let left = (await p.$$('main [data-id]')).length; left > 0; left--) {
          await p.$eval('main [data-id]', (e) => e.click());
          await p.waitForSelector('[data-detail]');
          await p.$eval(`[data-detail] footer button:has(${icon('archive-restore')})`, (b) => b.click());
          if (left === 1) await gone(p);
          else {
            await sleep(400);
            assert(await detailOpen(p), 'closed with posts left');
            await p.click(ariaIn('[data-detail] header', 'close', 'button'));
            await gone(p);
          }
        }
      }));

    await suite.check('a long name on a tile gives way before the date and the category do: nothing in its last line overlaps', async () => {
      for (const width of [1440, 1100, 1024, 390])
        await reader(width, 900, `long-name-${width}`, async (p) => {
          const ids = await p.$$eval('main article[data-id]', (l) => l.slice(0, 3).map((e) => e.dataset.id));
          const rows = (await idbAll(p, 'bookmarks')).filter((b) => ids.includes(b.id));
          await idbPut(p, 'bookmarks', rows.map((b) => ({ ...b, author: { ...b.author, name: 'Lakshminarayana Venkatasubramaniam-Raghunathan', verified: true }, category: 'startups', starred: 1, updatedAt: Date.now() })));
          await reload(p);
          const bad = await p.evaluate((ids) => ids.flatMap((id) => {
            const f = document.querySelector(`main article[data-id="${id}"] footer`);
            const seen = [f.querySelector('[data-author]'), f.querySelector('time'), ...f.querySelectorAll('button[aria-pressed]')].map((e) => e.getBoundingClientRect());
            const chip = [...f.querySelectorAll('span')].find((e) => getComputedStyle(e).pointerEvents === 'none' && e.querySelector('svg, span') && e.getBoundingClientRect().width > 0 && !e.closest('button, a'))?.getBoundingClientRect();
            const [name, date, star] = seen;
            return name.width >= 60 && name.right <= date.left && date.right <= star.left && chip && date.right <= chip.left + 0.5 ? [] : [JSON.stringify({ id, name: name.width, date: date.right, chip: chip?.left, star: star.left })];
          }), ids);
          assertEq(bad.join('\n'), '', `${width}px`);
        });
    });

    await suite.check('390px: Share hands over the words, the author and the link, never a note; the name on a tile opens the post', () =>
      reader(390, 844, 'phone-share', async (p) => {
        const id = await p.$eval('main article[data-id]', (e) => e.dataset.id);
        await idbPut(p, 'bookmarks', [{ ...(await idbGet(p, 'bookmarks', id)), note: 'MY OWN NOTE', tags: ['own-tag'], updatedAt: Date.now() }]);
        await reload(p);
        assertEq(await p.$$eval('main article footer button[data-author]', (l) => l.length), 0, 'author buttons on tiles');
        await p.tap(`main article[data-id="${id}"] [data-author]`);
        await p.waitForSelector('[data-detail]');
        // It slides in from the right: its last buttons are off the screen until then.
        await p.evaluate(() => Promise.all(document.querySelector('[data-detail]').getAnimations().map((x) => x.finished.catch(() => undefined))));
        await p.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => void (window.__shared = d) }));
        await p.click(`[data-detail] header button:has(${icon('share-2')})`);
        const sent = await p.evaluate(() => window.__shared);
        const b = await idbGet(p, 'bookmarks', id);
        assertEq(sent.url, b.url, 'link');
        assert(sent.text.endsWith(`\n${b.author.name}`) && sent.text.length <= 202 + b.author.name.length, sent.text);
        assert(!/MY OWN NOTE|own-tag/.test(JSON.stringify(sent)), 'the note went along');
        // The menu of the reader finds everything from the author, and closes the reader.
        await p.click(ariaIn('[data-detail] footer', 'more', 'button'));
        await p.waitForSelector('[role="menu"]', { timeout: 3000 });
        await clickText(p, '[role="menuitem"]', /^More from @/);
        await gone(p);
        await p.waitForFunction((h) => decodeURIComponent(location.hash).endsWith(`q=from:"${h}"`), { timeout: 3000 }, b.author.handle);
        // One Back is the post again, not the closed menu.
        await p.goBack();
        await p.waitForFunction(() => location.hash === '#/library/all' && !!document.querySelector('[data-detail]') && !document.querySelector('[role="menu"]'), { timeout: 3000 });
      }));

    await suite.check('390px: More from @author in the menu of a tile far down starts its list at the top', () =>
      reader(390, 844, 'phone-more-from', async (p) => {
        await p.evaluate(() => scrollTo(0, 1500));
        await sleep(400);
        const id = await p.evaluate((more) => [...document.querySelectorAll('main article[data-id]')].find((e) => { const r = e.querySelector(more)?.getBoundingClientRect(); return r && r.top > 120 && r.bottom < 740; })?.dataset.id, ariaIn('', 'moreActions', 'button'));
        assert(id, 'no menu button on screen');
        await p.click(ariaIn(`main article[data-id="${id}"]`, 'moreActions', 'button'));
        await p.waitForSelector('[role="menu"]', { timeout: 3000 });
        await clickText(p, '[role="menuitem"]', /^More from @/);
        await p.waitForFunction(() => decodeURIComponent(location.hash).includes('q=from:') && !document.querySelector('[role="menu"]'), { timeout: 3000 });
        await sleep(600);
        assertEq(await p.evaluate(() => scrollY), 0, 'the new list does not start at its top');
      }));

    await suite.check('800px: the post is the page: nothing of the list shows beside it, and its margin does not close it', () =>
      reader(800, 1000, 'tablet', async (p) => {
        await openFirst(p);
        const s = await p.evaluate(() => {
          const d = document.querySelector('[data-detail]');
          const r = d.getBoundingClientRect();
          const words = d.querySelector('h2').closest('.scroll-area').firstElementChild.getBoundingClientRect();
          const under = document.elementFromPoint(3, 500);
          return { box: [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round).join(), width: Math.round(words.width), centred: Math.abs(words.left + words.right - innerWidth) <= 2, alpha: getComputedStyle(under).backgroundColor, footer: !!d.querySelector('footer') };
        });
        assertEq(s.box, '8,8,8,8', 'margins');
        assert(s.width === 640 && s.centred && !s.footer && /^rgb\(/.test(s.alpha), JSON.stringify(s));
        await p.mouse.click(3, 500);
        await sleep(400);
        assert(await detailOpen(p), 'a click in the margin closed the post');
        await p.keyboard.press('Escape');
        await gone(p);
      }));

    for (const [width, height] of [[390, 844], [800, 1000], [1100, 800]]) {
      await suite.check(`${width}px: closing keeps the words until the panel is gone, focus is back at once, and a post opened meanwhile shows`, () =>
        reader(width, height, `exit-${width}`, async (p) => {
          const ids = await p.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.dataset.id));
          // Slow motion: 180ms becomes 1.8s.
          const cdp = await p.createCDPSession();
          await cdp.send('Animation.enable');
          await openFirst(p);
          const text = () => p.$eval('[data-detail]', (e) => e.innerText);
          const before = await text();
          await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
          await p.keyboard.press('Escape');
          await sleep(300);
          assertEq(await p.$eval('[data-detail]', (e) => e.dataset.state), 'closed', 'the panel is on its way out');
          assertEq(await text(), before, 'words while leaving');
          assertEq(await p.evaluate(() => document.activeElement?.dataset.id), ids[0], 'focus while leaving');
          // A second post, opened before the first has left.
          await p.$eval(`main article[data-id="${ids[1]}"]`, (e) => e.click());
          await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
          await sleep(500);
          const s = await p.evaluate(() => ({ n: document.querySelectorAll('[data-detail]').length, state: document.querySelector('[data-detail]')?.dataset.state, inside: !!document.activeElement?.closest('[data-detail]') }));
          assert(s.n === 1 && s.state === 'open' && s.inside, JSON.stringify(s));
          assertEq((await detailPosition(p))?.i, 2, 'the second post');
          await p.keyboard.press('Escape');
          await gone(p);
          assertEq(await p.evaluate(() => document.activeElement?.dataset.id), ids[1], 'focus after closing');
          assertEq(await p.evaluate(() => getComputedStyle(document.body).pointerEvents), 'auto', 'the page takes clicks again');
        }));
    }

    for (const width of [1200, 390]) {
      await suite.check(`${width}px: Back closes the open post and leaves the library as it was; closing it leaves no dead step`, async () => {
        const vp = page.viewport();
        await page.setViewport({ ...vp, width, height: 800 });
        try {
          await setHash(page, '#/home');
          await setHash(page, '#/library/all?q=a');
          const here = () => page.evaluate(() => ({ hash: location.hash, q: document.querySelector('main input[type=search]')?.value, open: !!document.querySelector('[data-detail]') }));
          const show = async () => {
            await page.$eval('main article[data-id]', (e) => e.click());
            await page.waitForSelector('[data-detail][aria-modal="true"]', { timeout: 3000 });
          };
          const library = JSON.stringify({ hash: '#/library/all?q=a', q: 'a', open: false });
          await show();
          await keys(page, 'j', 'j');
          // Not page.goBack(): the address stays the same, and it waits for a navigation it never sees.
          await page.evaluate(() => history.back());
          await gone(page);
          assertEq(JSON.stringify(await here()), library, 'after Back');
          for (const close of [() => page.keyboard.press('Escape'), () => page.click(ariaIn('[data-detail] header', 'close', 'button'))]) {
            await show();
            await close();
            await gone(page);
            await page.waitForFunction(() => history.state?.twtdashPost === null, { timeout: 3000 });
            assertEq(JSON.stringify(await here()), library, 'after closing it');
          }
          await page.goBack();
          await page.waitForFunction(() => location.hash === '#/home', { timeout: 3000 }).catch(() => { throw new Error('a dead Back step was left behind'); });
          // Closing and going somewhere else straight away ends up there.
          await setHash(page, '#/library/all?q=a');
          await show();
          await page.evaluate((sel) => { document.querySelector(sel).click(); setTimeout(() => (location.hash = '#/insights'), 0); }, ariaIn('[data-detail] header', 'close', 'button'));
          await sleep(500);
          assertEq(await page.evaluate(() => location.hash), '#/insights', 'after closing and following a link at once');
        } finally {
          await page.setViewport(vp);
          await setHash(page, '#/library/all');
        }
      });
    }
    await pictures(suite, browser, base);
  } finally {
    await close();
  }
}
