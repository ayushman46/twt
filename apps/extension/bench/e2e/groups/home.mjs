/** Home: the featured post (open, shuffle, dismiss, undo, reload), the reading list, the numbers and the small-library states. */
import { join } from 'node:path';
import { launch } from '../lib/browser.mjs';
import { SHOTS_DIR } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { ariaIn, axeViolations, clickToastAction, idbAll, idbClear, idbPut, overflowReport, readCount, setHash, settle, waitIdb } from '../lib/ui.mjs';
import { demoPage, detailPosition, stableCount } from './shared.mjs';

export const name = 'home';

const OPEN = 'main button[data-resurface]';
/** The two posts under the featured one. */
const NEXT = 'main button[data-home-next]';
const NEWEST = 'main li button[data-id]';
const ids = (page, selector) => page.$$eval(selector, (els) => els.map((e) => e.dataset.id));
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
      assertEq(list.length, 12, 'newest posts');
      assert(!list.includes(first), 'the featured post is also in the newest list');
      const rows = (await idbAll(page, 'bookmarks')).filter((b) => !b.archived && b.id !== first).sort((a, b) => b.savedAt - a.savedAt);
      assertEq(list.join(), rows.slice(0, 12).map((b) => b.id).join(), 'newest first');
    });

    await suite.check('Home and Recall do not show the same posts: none of today’s session is offered', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/recall', label: 'home:recall' });
      try {
        await c.page.waitForSelector('main article[aria-roledescription]');
        const plan = await c.page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('__twtdash_preview_storage'))).find((v) => Array.isArray(v?.ids) && Array.isArray(v?.reviewed)).ids);
        assert(plan.length >= 10, `plan of ${plan.length}`);
        await setHash(c.page, '#/home');
        await c.page.waitForSelector(OPEN);
        const count = await c.page.$eval('[data-home-shuffle]', (e) => Number(e.title.match(/\d+/)?.[0]));
        const seen = new Set();
        for (let i = 0; i < count; i++) {
          const id = await featured(c.page);
          seen.add(id);
          for (const x of [id, ...(await ids(c.page, NEXT))]) assert(!plan.includes(x), `${x} is in today’s Recall`);
          await c.page.click('[data-home-shuffle]');
          await featuredIs(c.page, id, true);
        }
        assert(seen.size > 3, `only ${seen.size} posts to look through`);
      } finally {
        await c.page.evaluate(() => localStorage.removeItem('twtdash:home'));
        await c.page.close();
        suite.untrack(c);
        await page.bringToFront();
      }
    });

    await suite.check('featured post and list rows open from the keyboard; Esc gives focus back', async () => {
      await openAndClose(page, OPEN);
      await openAndClose(page, 'main li:nth-child(2) button[data-id]');
    });

    await suite.check('the two posts under it are on the page once, open like the rest, and count in the pane', async () => {
      const next = await ids(page, NEXT);
      const rest = [await featured(page), ...(await ids(page, NEWEST))];
      assertEq(new Set(next).size, 2, 'posts under the featured one');
      assert(!next.some((id) => rest.includes(id)), `${next} already on the page`);
      for (const id of next) await openAndClose(page, `${NEXT}[data-id="${id}"]`);
      await page.click(OPEN);
      await page.waitForSelector('[data-detail]', { timeout: 5000 });
      const at = await detailPosition(page);
      assertEq(`${at?.i} / ${at?.n}`, '1 / 15', 'the pane walks through everything on the page');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
    });

    await suite.check('the page keeps its posts while one is open', async () => {
      const rows = await idbAll(page, 'bookmarks');
      const before = await ids(page, NEWEST);
      await page.click(NEWEST);
      await page.waitForSelector('[data-detail]', { timeout: 5000 });
      await page.click(ariaIn('[data-detail] header', 'archive', 'button'));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === before[0])?.archived === 1);
      await page.waitForFunction((s, id) => !document.querySelector(`${s}[data-id="${id}"]`), { timeout: 5000 }, NEWEST, before[0]);
      assertEq((await ids(page, NEWEST)).join(), before.slice(1).join(), 'nothing moves up into the list while a post is open');
      await page.keyboard.press('Escape');
      await page.waitForFunction((s) => document.querySelectorAll(s).length === 12, { timeout: 5000 }, NEWEST);
      await idbPut(page, 'bookmarks', rows);
      await reload(page);
      await page.waitForSelector(OPEN);
      assertEq((await ids(page, NEWEST)).join(), before.join(), 'as it was');
    });

    await suite.check('1440 px: the newest saves fill three columns of about the same height', async () => {
      const cols = await page.$$eval(NEWEST, (els) => {
        const by = new Map();
        for (const e of els) {
          const r = e.getBoundingClientRect();
          by.set(Math.round(r.x), { n: (by.get(Math.round(r.x))?.n ?? 0) + 1, bottom: r.bottom });
        }
        return [...by.values()];
      });
      assertEq(cols.length, 3, 'columns');
      const ends = cols.map((c) => c.bottom);
      assert(Math.max(...ends) - Math.min(...ends) < 240, `column ends ${ends.map(Math.round)}`);
    });

    await suite.check('the post you open stays at the height it was clicked at, and closing puts the page back', async () => {
      const top = (id) => page.$eval(`main [data-id="${id}"]`, (e) => e.getBoundingClientRect().top);
      const all = await ids(page, NEWEST);
      for (const id of [all[0], all[4], all[7], all[11], (await ids(page, NEXT))[1]]) {
        await page.$eval(`main [data-id="${id}"]`, (e) => window.scrollTo({ top: window.scrollY + e.getBoundingClientRect().top - 390, behavior: 'instant' }));
        const [was, y] = [await top(id), await page.evaluate(() => window.scrollY)];
        await page.click(`main [data-id="${id}"]`);
        await page.waitForSelector('[data-reading-pane]', { timeout: 5000 });
        await settle(page);
        assert(Math.abs((await top(id)) - was) <= 2, `${id} opened at ${await top(id)}, clicked at ${was}`);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-reading-pane]'), { timeout: 5000 });
        await settle(page);
        assert(Math.abs((await page.evaluate(() => window.scrollY)) - y) <= 2, `${id}: page left at ${await page.evaluate(() => window.scrollY)}, was ${y}`);
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    });

    await suite.check('show another moves on and stays put after a reload', async () => {
      const [promised] = await ids(page, NEXT);
      await page.click('[data-home-shuffle]');
      await featuredIs(page, first, true);
      const second = await featured(page);
      assertEq(second, promised, 'the first post under it comes next');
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

    /** Presses Show another where it was the first time, again and again; `still` is what else must not move. */
    const seen = new Set();
    const walk = async (p, press, still = []) => {
      const at = () => p.evaluate((sel) => sel.map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)}`; }).join(' '), ['[data-home-shuffle]', ...still]);
      const start = await at();
      const box = await p.$eval('[data-home-shuffle]', (e) => e.getBoundingClientRect().toJSON());
      for (let i = 0; i < 8; i++) {
        const id = await featured(p);
        await press(box.x + box.width / 2, box.y + box.height / 2);
        await featuredIs(p, id, true);
        assertEq(await at(), start, `places after click ${i + 1}`);
        const look = await p.evaluate(() => {
          const h = document.querySelector('.fp-headline');
          const s = getComputedStyle(h);
          const next = document.querySelector('.fp-next')?.getBoundingClientRect();
          return { type: `${s.fontSize}/${s.fontWeight}`, gap: next?.height ? next.top - Math.max(...[...document.querySelectorAll('.fp-story, .fp-story > *')].map((e) => e.getBoundingClientRect().bottom)) : 0, solo: !!document.querySelector('.fp-solo') };
        });
        seen.add(look.type);
        if (look.solo) assert(look.gap < 30, `${id}: ${look.gap}px empty under a post of words alone`);
      }
    };

    await suite.check('show another stays under the pointer, post after post, and nothing below it moves', () =>
      walk(page, (x, y) => page.mouse.click(x, y), ['.fp-next', '#home-newest']).then(() => {
        assert([...seen].every((s) => s === '32px/600' || s === '26px/600'), `headline type: ${[...seen]}`);
      }));

    await suite.check('a phone’s Home has one way to sync, not two one above the other', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', viewport: 'mobile', label: 'home:one-sync' });
      const shown = () => c.page.$eval('[data-action="demo-sync"]', (b) => b.getClientRects().length > 0);
      assertEq(await shown(), false, 'the sample line’s "Sync bookmarks" on Home');
      await setHash(c.page, '#/library/all');
      await settle(c.page);
      assertEq(await shown(), true, 'in the Library, whose bar has no Sync');
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('360 px, Tamil: Sync gives way before its menu arrow does', async () => {
      const db = await browser.createBrowserContext();
      try {
        const c = await demoPage(db, suite, base, { hash: '#/home', viewport: 'mobile', label: 'home:ta' });
        await c.page.evaluate((key) => {
          const cur = JSON.parse(localStorage.getItem(key) ?? '{}');
          localStorage.setItem(key, JSON.stringify({ ...cur, settings: { ...cur.settings, language: 'ta' } }));
        }, '__twtdash_preview_storage');
        await reload(c.page);
        for (const width of [360, 390]) {
          await c.page.setViewport({ width, height: 740, isMobile: true, hasTouch: true });
          await settle(c.page);
          const r = await c.page.evaluate(() => {
            const h1 = document.querySelector('[data-page-bar] h1');
            return { lang: document.documentElement.lang, right: [...document.querySelectorAll('[data-page-bar] [data-sync] button')].at(-1).getBoundingClientRect().right, title: h1.scrollWidth - h1.clientWidth };
          });
          assertEq(r.lang, 'ta', 'language');
          assert(r.right <= width - 16, `arrow ends at ${r.right} of ${width}`);
          assert(r.title <= 1, 'the page title is cut');
        }
        await c.page.close();
        suite.untrack(c);
      } finally {
        await db.close();
        await page.bringToFront();
      }
    });

    await suite.check('bylines cut sideways only, so no stroke above a letter is lost', async () => {
      const cut = await page.$$eval('main .fp-lead *, main .fp-newest *, main .fp-shelf *', (els) => els.filter((e) => getComputedStyle(e).textOverflow === 'ellipsis' && getComputedStyle(e).overflowY !== 'visible').map((e) => e.className));
      assert(!cut.length, cut.join('; '));
    });

    await suite.check('390 px: show another stays under the thumb', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', viewport: { width: 390, height: 844 }, label: 'home:thumb' });
      try {
        await c.page.waitForSelector('[data-home-shuffle]');
        await walk(c.page, (x, y) => c.page.touchscreen.tap(x, y));
      } finally {
        await c.page.close();
        suite.untrack(c);
        await page.bringToFront();
      }
    });

    await suite.check('show another: the tile stays, only what stands on it fades', async () => {
      const count = await page.$eval('[data-home-shuffle]', (e) => Number(e.title.match(/\d+/)?.[0]));
      let tiles = 0;
      for (let i = 0; i < count && tiles < 2; i++) {
        const id = await featured(page);
        const now = await page.evaluate(() => {
          document.querySelector('[data-home-shuffle]').click();
          return new Promise((r) => requestAnimationFrame(() => {
            const s = document.querySelector('.fp-story');
            r({ solo: s.classList.contains('fp-solo'), tile: s.getAnimations().length, words: s.firstElementChild.getAnimations().length });
          }));
        });
        await featuredIs(page, id, true);
        if (!now.solo) continue;
        tiles++;
        assertEq(now.tile, 0, 'animations on the tile');
        assertEq(now.words, 1, 'animations on the words');
      }
      assert(tiles > 0, 'no post of words alone came up');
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

    await suite.check('one search field, on every visit, also after a search; / goes to it', async () => {
      const memory = (m) => page.evaluate((x) => (localStorage.setItem('twtdash:home', JSON.stringify({ ...JSON.parse(localStorage.getItem('twtdash:home') ?? '{}'), ...x })), localStorage.removeItem('twtdash:recent-searches')), m);
      const offered = async () => !!(await page.$('[data-first-search]'));
      await setHash(page, '#/home');
      await memory({ visits: 0, searched: false });
      await reload(page);
      await page.waitForFunction(() => /^Search your \d+ posts$/.test(document.querySelector('[data-first-search] input')?.getAttribute('aria-label') ?? ''), { timeout: 5000 });
      assertEq(await page.$eval('[data-first-search] input', (i) => i.offsetHeight), 44, 'field height');
      await page.type('[data-first-search] input', 'design');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash.startsWith('#/library/all?q=design'), { timeout: 5000 });
      assert((await stableCount(page)) > 0, 'the search found nothing');
      await setHash(page, '#/home');
      await page.waitForSelector(OPEN);
      assert(await offered(), 'gone after a search');
      await memory({ visits: 3, searched: true });
      await reload(page);
      await page.waitForSelector(OPEN);
      assert(await offered(), 'gone on a fourth visit');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('/');
      assert(await page.evaluate(() => !!document.activeElement?.closest('[data-first-search]') && !document.activeElement.value), '/ did not go to the field');
    });

    await suite.check('Home search shows posts as you type: arrows and Enter open one, Esc closes the list, Enter alone goes to the Library', async () => {
      const FIELD = '[data-first-search] input';
      await setHash(page, '#/home');
      await page.waitForSelector(FIELD);
      const rows = () => page.$$eval('[data-found]', (l) => l.map((e) => e.dataset.found));
      await page.focus(FIELD);
      assertEq((await rows()).length, 0, 'rows before typing');
      await page.keyboard.type('design');
      await page.waitForSelector('[data-found]', { timeout: 5000 });
      const found = await rows();
      assert(found.length > 0 && found.length <= 5, `${found.length} rows`);
      assertEq(await page.$eval(FIELD, (i) => [i.getAttribute('role'), i.getAttribute('aria-expanded'), i.getAttribute('aria-activedescendant')].join()), 'combobox,true,', 'the field to a screen reader');
      await page.click('[data-first-search] button[aria-label="Clear search"]');
      assertEq(await page.$eval(FIELD, (i) => `${i.value}|${document.activeElement === i}`), '|true', 'cleared, and still in the field');
      await page.keyboard.type('design');
      await page.waitForSelector('[data-found]', { timeout: 5000 });
      await page.keyboard.press('ArrowDown');
      const on = await page.$eval(FIELD, (i) => document.getElementById(i.getAttribute('aria-activedescendant'))?.dataset.found);
      assertEq(on, found[0], 'row after Down');
      await page.screenshot({ path: join(SHOTS_DIR, 'home-found.png') });
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-detail]', { timeout: 5000 });
      assertEq(await page.evaluate(() => location.hash.split('?')[0]), '#/home', 'page');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
      await page.focus(FIELD);
      await page.waitForSelector('[data-found]', { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-found]'), { timeout: 5000 });
      assertEq(await page.$eval(FIELD, (i) => i.value), 'design', 'words after Esc');
      await page.$eval(FIELD, (i) => i.select());
      await page.keyboard.type('zzqqxx');
      await page.waitForFunction(() => /No posts found/.test(document.querySelector('[data-found-posts]')?.innerText ?? ''), { timeout: 5000 });
      await page.$eval(FIELD, (i) => i.select());
      await page.keyboard.type('design');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash.startsWith('#/library/all?q=design'), { timeout: 5000 });
    });

    await suite.check('"Show all" opens as many posts as it says: without those in the Archive, and in the Archive when they are all there', async () => {
      const FIELD = '[data-first-search] input';
      const promised = async () => {
        await setHash(page, '#/home');
        await page.waitForSelector(FIELD);
        await page.$eval(FIELD, (i) => i.select());
        await page.type(FIELD, 'python', { delay: 10 });
        await page.waitForSelector('[data-found-all]', { timeout: 5000 });
        await new Promise((r) => setTimeout(r, 400));
        return page.$eval('[data-found-all]', (e) => Number(e.textContent.match(/\d+/)?.[0] ?? 1));
      };
      const follow = async () => {
        await page.click('[data-found-all]');
        await page.waitForFunction(() => location.hash.startsWith('#/library/'), { timeout: 5000 });
        await settle(page);
        return [await page.evaluate(() => location.hash.split('?')[0]), await stableCount(page)];
      };
      const before = await idbAll(page, 'bookmarks');
      const all = await promised();
      assertEq((await follow()).join(), `#/library/all,${all}`, 'nothing archived');
      const ids = await page.$$eval('main [data-id]', (l) => l.map((e) => e.dataset.id));
      assert(all > 1 && ids.length === all, `${ids.length} of ${all} on screen`);
      const archive = async (list) => {
        await idbPut(page, 'bookmarks', before.map((b) => ({ ...b, archived: list.includes(b.id) ? 1 : 0 })));
        await setHash(page, '#/home');
        await reload(page);
      };
      await archive(ids.slice(0, 1));
      const some = await promised();
      assertEq(some, all - 1, 'promised with one archived');
      assertEq((await follow()).join(), `#/library/all,${some}`, 'opened with one archived');
      await archive(ids);
      const none = await promised();
      assertEq((await follow()).join(), `#/library/archived,${none}`, 'opened with all of them archived');
      await idbPut(page, 'bookmarks', before);
      await setHash(page, '#/home');
      await reload(page);
    });

    await suite.check('a newer version: one line on Home once, a dot on Settings until About was opened, nothing with the check off', async () => {
      const store = (patch) =>
        page.evaluate((p) => {
          const k = '__twtdash_preview_storage';
          const all = JSON.parse(localStorage.getItem(k) ?? '{}');
          localStorage.setItem(k, JSON.stringify({ ...all, ...p, settings: { ...all.settings, ...p.settings } }));
        }, patch);
      const line = () => page.$eval('[data-update-notice]', (e) => `${e.dataset.updateNotice}: ${e.innerText}`).catch(() => '');
      const dot = () => page.$$eval('[data-update-dot]', (l) => l.filter((e) => e.getClientRects().length).length);
      const open = async () => {
        await setHash(page, '#/home');
        await reload(page);
        await page.waitForSelector(OPEN);
        await settle(page);
      };
      const latest = { version: '9.9.0', notes: 'New: a test release.' };
      // Checked a moment ago, so that nothing is asked of the network.
      const known = { checkedAt: Date.now(), latest, offset: 0 };
      await store({ updateCheck: known, settings: { updateCheck: false } });
      await open();
      assertEq(`${await line()}/${await dot()}`, '/0', 'with the check off');
      await store({ updateCheck: known, settings: { updateCheck: true } });
      await open();
      const said = await line();
      assert(/^newer: /.test(said) && /9\.9\.0/.test(said) && /New: a test release\./.test(said) && /same folder/i.test(said), `the line: ${said}`);
      assertEq(await dot(), 1, 'dots');
      assert(!(await page.$('[role="dialog"], [role="alertdialog"]')), 'something popped up');
      await page.screenshot({ path: join(SHOTS_DIR, 'home-update-newer.png') });
      await open();
      assertEq(`${await line()}/${await dot()}`, '/1', 'the next time: line / dot');
      await setHash(page, '#/settings/about');
      await page.waitForFunction(() => /9\.9\.0/.test(document.querySelector('main')?.innerText ?? ''), { timeout: 5000 });
      await setHash(page, '#/home');
      await page.waitForFunction(() => ![...document.querySelectorAll('[data-update-dot]')].some((e) => e.getClientRects().length), { timeout: 5000 });
      await store({ updateCheck: null });
    });

    await suite.check('after an update: one line, once; that the library is unchanged only when it was compared', async () => {
      const store = (patch) =>
        page.evaluate((p) => {
          const k = '__twtdash_preview_storage';
          localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), ...p }));
        }, patch);
      const now = await page.evaluate(() => globalThis.chrome?.runtime?.getManifest?.().version ?? '1.0.0');
      const line = () => page.$eval('[data-update-notice]', (e) => `${e.dataset.updateNotice}: ${e.innerText}`).catch(() => '');
      const open = async () => {
        await setHash(page, '#/home');
        await reload(page);
        await page.waitForSelector(OPEN);
        await settle(page);
      };
      // The library's own sum is written a few seconds after it was read.
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}').libraryMark, { timeout: 10_000 });
      await store({ updated: { from: '0.9.0', to: now } });
      await open();
      await page.waitForSelector('[data-update-notice]', { timeout: 10_000 });
      assert(/^done: /.test(await line()) && /unchanged/i.test(await line()), `compared: ${await line()}`);
      await page.screenshot({ path: join(SHOTS_DIR, 'home-update-done.png') });
      await open();
      assertEq(await line(), '', 'the next time');
      await store({ updated: { from: '0.9.0', to: now }, libraryMark: { posts: 1, sum: 1 } });
      await open();
      await page.waitForSelector('[data-update-notice]', { timeout: 10_000 });
      assert(!/unchanged/i.test(await line()), `not the same: ${await line()}`);
      await page.click('[data-update-notice] button');
      await page.waitForFunction(() => !document.querySelector('[data-update-notice]'), { timeout: 3000 });
    });

    await suite.check('right after the first import: help with one search, once, with words that find something', async () => {
      const storage = (patch) =>
        page.evaluate((p) => {
          const k = '__twtdash_preview_storage';
          const all = JSON.parse(localStorage.getItem(k) ?? '{}');
          localStorage.setItem(k, JSON.stringify({ ...all, backfill: p }));
        }, patch);
      const fresh = async (startedAt) => {
        await setHash(page, '#/home');
        await storage({ bookmark: { startedAt, completedAt: startedAt + 60_000 } });
        await page.evaluate(() => (localStorage.removeItem('twtdash:home'), localStorage.removeItem('twtdash:recent-searches')));
        await reload(page);
        await page.waitForSelector('[data-first-search]');
      };
      const helped = async () => !!(await page.$('[data-first-find]'));
      const HOUR = 3_600_000;
      await fresh(Date.now() - 90 * 24 * HOUR);
      assert(!(await helped()), 'offered to a library that has been there for months');

      await fresh(Date.now() - HOUR);
      await page.waitForSelector('[data-first-find]');
      const words = await page.$$eval('[data-first-word]', (l) => l.map((e) => e.dataset.firstWord));
      assert(words.length <= 3, `${words.length} words`);
      for (const box of await page.$$eval('[data-first-find] button', (l) => l.map((e) => e.offsetHeight))) assert(box >= 28, `a button ${box} px high`);
      const bad = await axeViolations(page, '[data-first-find]');
      assert(!bad.length, JSON.stringify(bad));
      for (const [i, w] of words.entries()) {
        if (i) await fresh(Date.now() - HOUR);
        await page.waitForSelector('[data-first-word]');
        await page.evaluate((x) => [...document.querySelectorAll('[data-first-word]')].find((e) => e.dataset.firstWord === x).click(), w);
        await page.waitForFunction(() => location.hash.startsWith('#/library/all?q='), { timeout: 5000 });
        assert((await stableCount(page)) >= 3, `“${w}” finds fewer than three posts`);
      }
      if (words.length) {
        await setHash(page, '#/home');
        await page.waitForSelector(OPEN);
        assert(!(await helped()), 'still there after a search');
      }

      // Put away: the help goes for good, the field stays, and the focus goes somewhere.
      await fresh(Date.now() - HOUR);
      await page.waitForSelector('[data-first-find]');
      await page.focus('[data-first-find] button');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('[data-first-find]') && document.querySelector('[data-first-search]'), { timeout: 5000 });
      assertEq(await page.evaluate(() => document.activeElement?.tagName), 'H1', 'focus after it was put away');
      await reload(page);
      await page.waitForSelector(OPEN);
      assert(!(await helped()), 'back after it was put away');

      // The import ends while someone types: the help comes, and the letters still arrive.
      await setHash(page, '#/home');
      const end = Date.now() + 5000;
      await storage({ bookmark: { startedAt: end, completedAt: end } });
      await page.evaluate(() => (localStorage.removeItem('twtdash:home'), localStorage.removeItem('twtdash:recent-searches')));
      await reload(page);
      await page.focus('[data-first-search] input');
      await page.keyboard.type('hel');
      assert(!(await helped()), 'the help came before the import ended');
      await page.waitForFunction((t) => Date.now() > t && (window.dispatchEvent(new Event('focus')), !!document.querySelector('[data-first-find]')), { timeout: 15_000, polling: 200 }, end);
      await page.keyboard.type('lo');
      assertEq(await page.evaluate(() => document.activeElement?.value), 'hello', 'typed while the import ended');

      // Neither used nor put away: the next visit has the plain field again.
      await fresh(Date.now() - HOUR);
      await page.waitForSelector('[data-first-find]');
      await setHash(page, '#/library/all');
      await setHash(page, '#/home');
      await page.waitForSelector('[data-first-find]');
      await reload(page);
      await page.waitForSelector('[data-first-search]');
      assert(!(await helped()), 'shown a second time');
      await page.evaluate(() => localStorage.setItem('twtdash:home', JSON.stringify({ hidden: [], day: '', turn: 0, visits: 3 })));
      return { data: { words } };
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

    await suite.check('with every post hidden from Home there is no lead, and the rest stays', async () => {
      const hidden = (await idbAll(page, 'bookmarks')).map((b) => b.id);
      const memory = (list) => page.evaluate((h) => localStorage.setItem('twtdash:home', JSON.stringify({ hidden: h, day: '', turn: 0 })), list);
      await memory(hidden);
      await reload(page);
      await page.waitForSelector(NEWEST);
      assert(!(await page.$('#home-featured')), 'a hidden post is featured');
      assertEq((await page.$$(NEWEST)).length, 5, 'newest saves');
      await memory([]);
    });

    await suite.check('an archive-only library says so', async () => {
      await idbPut(page, 'bookmarks', (await idbAll(page, 'bookmarks')).map((b) => ({ ...b, archived: 1 })));
      await reload(page);
      await page.waitForSelector('main a[href="#/library/archived"]');
      assert(!(await page.$(OPEN)), 'an archived post is featured');
    });

    await suite.check('a single post leads the page, with no empty list under it', async () => {
      const [only] = (await idbAll(page, 'bookmarks')).filter((b) => /[a-z]{3}/i.test(b.text.replace(/https?:\S+/g, '')));
      await idbPut(page, 'bookmarks', [{ ...only, archived: 0 }]);
      await reload(page);
      await page.waitForSelector(OPEN);
      assertEq(await page.$eval(OPEN, (e) => e.dataset.id), only.id, 'the lead');
      assert(!(await page.$('#home-newest')), 'an empty "Newest saves"');
      const start = only.text.replace(/\s+/g, ' ').slice(0, 24);
      assertEq((await page.$eval('main', (m) => m.innerText.replace(/\s+/g, ' '))).split(start).length - 1, 1, 'times the post is on the page');
      assert(!(await page.$('[data-home-recall], [data-home-links]')), 'the same post again beside the lead');
    });

    await suite.check('axe finds nothing on Home, wide and on a phone, light and dark', async () => {
      const bad = [];
      const db = await browser.createBrowserContext();
      try {
        for (const [theme, viewport] of [['light', 'desktop'], ['dark', 'desktop'], ['light', 'mobile'], ['dark', 'mobile']]) {
          const c = await demoPage(db, suite, base, { hash: '#/home', theme, viewport, label: `home:axe-${theme}-${viewport}` });
          await c.page.waitForSelector(OPEN);
          bad.push(...(await axeViolations(c.page, 'main')).map((v) => `${theme} ${viewport} ${v}`));
          await c.page.close();
          suite.untrack(c);
        }
      } finally {
        await db.close();
      }
      assert(!bad.length, bad.slice(0, 6).join('; '));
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
