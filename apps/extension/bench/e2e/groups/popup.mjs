/**
 * Toolbar popup (preview harness `?popup`): renders counts that match the
 * library, offers search and sync, and fits its fixed width without overflow,
 * in both themes.
 */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { idbAll } from '../lib/ui.mjs';

export const name = 'popup';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run({ base, suite, opts = {} }) {
  const themes = opts.themes ?? ['dark', 'light'];
  const { browser, close } = await launch('popup');
  try {
    const empty = suite.track(await newPage(browser, { viewport: { width: 520, height: 760 }, label: 'popup:empty' }));
    await suite.check('nothing found on X: bookmarks can still be synced, or checked again, from the popup', async () => {
      const { page } = empty;
      const at = Date.now() - 60_000;
      const done = { startedAt: at - 5000, completedAt: at };
      const open = async (source, last, backfill, state) => {
        await page.evaluate((s) => localStorage.setItem('__twtdash_preview_storage', JSON.stringify(s)), {
          syncState: { status: 'done', ended: true, source, mode: 'full', runId: 'run_e2e', found: 0, added: 0, startedAt: at - 5000, finishedAt: at, ...state },
          lastSync: { bookmark: null, like: null, ...last },
          backfill,
          captureConsentAt: 1,
        });
        await page.goto(`${base}?popup&state=${source}${Object.keys(last).length}${state ? 'x' : ''}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelectorAll('#root main button').length > 1, { timeout: 30_000 });
        await sleep(600);
        return page.evaluate(() => ({
          text: document.querySelector('#root main').innerText,
          search: !!document.querySelector('#root input'),
          inked: [...document.querySelectorAll('#root .btn-brand')].map((b) => b.innerText.trim()).join(),
          buttons: [...document.querySelectorAll('#root main button')].map((b) => b.innerText.trim()).join(),
        }));
      };
      await page.goto(`${base}?popup`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#root nav');
      // Only the likes were read.
      const likes = await open('like', { like: at }, { like: done });
      assertEq(likes.inked, 'Sync bookmarks', 'filled buttons after an import of no likes');
      assert(!likes.search && /Bring in your X bookmarks/.test(likes.text) && /No likes found on X\. X opens/.test(likes.text), likes.text);
      // The bookmarks were read: another look is one press away.
      const bookmarks = await open('bookmark', { bookmark: at }, { bookmark: done });
      assert(/No bookmarks found on X/.test(bookmarks.text), bookmarks.text);
      assertEq(bookmarks.buttons, 'Import likes,Check again', 'buttons without bookmarks');
      const both = await open('like', { bookmark: at, like: at }, { bookmark: done, like: done });
      assertEq(both.buttons, 'Open X,Check again', 'buttons without bookmarks and likes');
      // A likes import that was cut short takes the main button: the bookmarks can still be synced.
      const cut = await open('like', { bookmark: at }, { bookmark: done, like: { startedAt: at } }, { status: 'stopped', ended: false, reason: 'tabClosed' });
      assert(/(^|,)Sync bookmarks(,|$)/.test(cut.buttons) && cut.inked !== 'Sync bookmarks' && !/Import likes/.test(cut.buttons), `buttons after half an import of likes: ${cut.buttons}`);
      await page.evaluate(() => localStorage.clear());
    });
    await suite.check('before the agreement, Sync in the popup opens the welcome screen and starts nothing', async () => {
      const { page } = empty;
      await page.goto(`${base}?popup&consent=none`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#root .btn-brand');
      await sleep(400);
      await page.click('#root .btn-brand');
      await sleep(400);
      const asked = await page.evaluate(() => window.__asked);
      assert(!asked.some((m) => m.type === 'sync/start'), 'asked for a sync');
      assert(asked.some((m) => m.type === 'open/dashboard' && m.hash === '#/welcome'), `asked for ${JSON.stringify(asked)}`);
      await page.goto(`${base}?popup`, { waitUntil: 'domcontentloaded' });
      await page.evaluate(() => localStorage.clear());
    });
    await empty.page.close();
    suite.untrack(empty);

    // Seed the demo library once in this profile.
    const seed = suite.track(await newPage(browser, { label: 'popup:seed' }));
    await seed.page.goto(`${base}?demo#/home`, { waitUntil: 'domcontentloaded' });
    await seed.page.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 120_000 });
    const rows = await idbAll(seed.page, 'bookmarks');
    await seed.page.close();
    suite.untrack(seed);

    for (const theme of themes) {
      const ctx = suite.track(await newPage(browser, { theme, viewport: { width: 520, height: 760 }, label: `popup:${theme}` }));
      const { page } = ctx;
      await suite.check(`popup renders counts, search and actions (${theme})`, async () => {
        await page.goto(`${base}?popup&sync=synced`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('#root')?.textContent?.match(/\d/), { timeout: 30_000 });
        await sleep(600);
        const info = await page.evaluate(() => {
          const root = document.querySelector('#root');
          const text = root?.textContent ?? '';
          return {
            numbers: (text.match(/\d[\d,.]*/g) ?? []).map((n) => Number(n.replace(/,/g, ''))),
            hasSearch: !!root?.querySelector('input'),
            buttons: root?.querySelectorAll('button').length ?? 0,
          };
        });
        const live = rows.filter((b) => !b.archived).length;
        assert(info.numbers.includes(live) || info.numbers.includes(rows.length), `popup does not show the library count (${live}); saw ${info.numbers.slice(0, 8).join(', ')}`);
        assert(info.hasSearch, 'popup has no search input');
        assert(info.buttons >= 3, 'popup is missing its actions');
        assertEq(await page.$eval('#root input', (e) => e.placeholder), 'Search your bookmarks…', 'search field');
        return { data: { buttons: info.buttons } };
      });

      await suite.check(`popup says the posts are samples and offers the first sync (${theme})`, async () => {
        await page.goto(`${base}?popup&sync=never`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#root [data-samples]');
        await sleep(600);
        assert(/sample data/i.test(await page.$eval('#root [data-samples]', (e) => e.textContent)), 'no word about sample data');
        const text = await page.$eval('#root', (e) => e.innerText);
        assert(/Sync bookmarks/.test(text), 'the first sync is called something else');
        assert(!/Full resync/.test(text), 'Full resync is offered before anything was synced');
        assert(/Bring in your X bookmarks/.test(text) && /never asks for your X password/.test(text), text);
        assert(!(await page.$('#root input')), 'a search over nothing of your own');
        assertEq(await page.evaluate(() => document.activeElement?.textContent.trim()), 'Sync bookmarks', 'focused');
        assertEq(await page.$$eval('#root .btn-brand', (l) => l.length), 1, 'filled buttons');
      });

      await suite.check(`before the agreement the popup offers one sync, not a second that leads to the same question (${theme})`, async () => {
        await page.goto(`${base}?popup&sync=never&consent=none`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => /You first see what twtdash saves/.test(document.querySelector('#root')?.innerText ?? ''), { timeout: 10_000 });
        await sleep(600);
        const names = await page.$$eval('#root main button', (l) => l.map((b) => b.innerText.trim()));
        assertEq(names.join(), 'Sync bookmarks', 'buttons');
        await page.goto(`${base}?popup&sync=never`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => /Import likes/.test(document.querySelector('#root')?.innerText ?? ''), { timeout: 10_000 });
      });

      await suite.check(`popup content fits its frame (${theme})`, async () => {
        const fit = await page.evaluate(() => {
          const card = document.querySelector('#root .w-fit, #root > div > div');
          const r = card?.getBoundingClientRect();
          const inner = card ? [...card.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > (r?.right ?? 0) + 1).length : 0;
          return { width: Math.round(r?.width ?? 0), overflowing: inner };
        });
        assert(fit.width > 280 && fit.width <= 440, `popup width ${fit.width}px is outside 280–440px`);
        assert(fit.overflowing === 0, `${fit.overflowing} elements stick out of the popup`);
        return { data: fit };
      });
      await suite.check(`popup shows the last numbers before it has counted (${theme})`, async () => {
        // Every IndexedDB count is held back, as it is while a big sync writes: the numbers must still be there.
        await page.evaluateOnNewDocument(() => {
          IDBObjectStore.prototype.count = IDBIndex.prototype.count = function () {
            return { addEventListener() {}, set onsuccess(_) {}, set onerror(_) {} };
          };
        });
        await page.goto(`${base}?popup&sync=syncing`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#root nav');
        const live = rows.filter((b) => !b.archived).length;
        const nums = await page.$eval('#root nav', (e) => (e.textContent.match(/\d[\d,.]*/g) ?? []).map((n) => Number(n.replace(/,/g, ''))));
        assert(nums.includes(live), `library count (${live}) missing while counting; saw ${nums.join()}`);
        assert(await page.$('[data-sync-status="syncing"]'), 'sync progress missing');
      });
      await page.close();
      suite.untrack(ctx);

      const s = suite.track(await newPage(browser, { theme, viewport: { width: 520, height: 760 }, label: `popup:synced:${theme}` }));
      const height = () => s.page.$eval('#root > div > div > div', (e) => e.offsetHeight);
      const openPopup = async (query) => {
        await s.page.goto(`${base}?popup&${query}`, { waitUntil: 'domcontentloaded' });
        await s.page.waitForSelector('#root nav [data-recent] li', { timeout: 30_000 });
        await s.page.waitForSelector('#root nav [data-recall]', { timeout: 10_000 });
        await sleep(400);
      };
      await suite.check(`synced: the posts saved last, today's Recall, one row of categories, Sync steps back (${theme})`, async () => {
        await openPopup('sync=synced');
        const want = rows.filter((b) => !b.archived).sort((a, b) => b.savedAt - a.savedAt).slice(0, 2);
        const got = await s.page.$$eval('[data-recent] li', (l) => l.map((e) => ({ text: e.textContent, lang: e.querySelector('[lang]')?.lang ?? '' })));
        // The row of Recall takes the place of the third post.
        assertEq(got.length, 2, 'recent posts');
        assert(/Today’s Recall\s*\d+ cards?/.test(await s.page.$eval('[data-recall]', (e) => e.innerText)), 'no row for Recall');
        const quiet = await s.page.$eval('#root main', (e) => e.innerText);
        assert(/Import likes/.test(quiet) && !/Full resync/.test(quiet), `syncs offered: ${quiet}`);
        // One of them opens that very post, in the library.
        const asked = await s.page.evaluate(async () => {
          window.close = () => undefined;
          document.querySelector('[data-recent] li button').click();
          await new Promise((r) => setTimeout(r, 200));
          return window.__asked.findLast((m) => m.type === 'open/dashboard')?.hash;
        });
        assertEq(asked, `#/library/all?post=${want[0].id}`, 'what the first recent post opens');
        want.forEach((b, i) => {
          assert(got[i].text.startsWith(b.text.replace(/\s+/g, ' ').slice(0, 60)), `post ${i} is "${got[i].text.slice(0, 60)}"`);
          assert(got[i].text.includes(b.author.name), `post ${i} does not say who wrote it`);
          assertEq(got[i].lang, b.lang, `language of post ${i}`);
        });
        const p = await s.page.evaluate(() => {
          const chips = [...document.querySelectorAll('#root nav ul:not([data-recent]) li')];
          const box = chips[0].parentElement.getBoundingClientRect();
          return {
            status: document.querySelector('[data-sync-status="synced"]')?.textContent,
            filled: [...document.querySelectorAll('#root button')].filter((b) => b.classList.contains('btn-brand')).length,
            chips: chips.filter((c) => getComputedStyle(c).visibility === 'visible').length,
            cut: chips.filter((c) => { const r = c.getBoundingClientRect(); return getComputedStyle(c).visibility === 'visible' && (r.bottom > box.bottom + 1 || r.right > box.right + 1); }).length,
          };
        });
        // Between midnight and two, those two hours reach into yesterday.
        assert((new Date().getHours() < 2 ? /yesterday at 1\d:\d\d PM/ : /2 hours ago/).test(p.status ?? ''), `status "${p.status}"`);
        assertEq(p.filled, 0, 'filled buttons when everything is up to date');
        assert(p.chips >= 1 && p.cut === 0, `${p.chips} category chips, ${p.cut} cut off`);
        const h = await height();
        assert(h <= 600, `popup is ${h}px high; Chrome shows 600`);
        return { data: { height: h, chips: p.chips } };
      });
      await suite.check(`a cache written before there were recent posts still renders (${theme})`, async () => {
        await s.page.evaluateOnNewDocument(() => localStorage.setItem('twtdash:popup-stats', JSON.stringify({ total: 5, library: 4, samples: 0, unread: 1, starred: 1, top: [{ id: 'ai', name: 'AI & ML', emoji: '', builtin: true, count: 3 }] })));
        await openPopup('sync=synced');
        assertEq(await s.page.$$eval('[data-recent] li', (l) => l.length), 2, 'recent posts once counted');
      });
      await suite.check(`synced popup in Hindi is no higher than 600px and cuts no letters (${theme})`, async () => {
        await s.page.goto(`${base}#/settings/general`, { waitUntil: 'domcontentloaded' });
        await s.page.waitForSelector('#settings-language');
        await s.page.select('#settings-language', 'hi');
        await s.page.waitForFunction(() => document.documentElement.lang.startsWith('hi'), { timeout: 8000 });
        await sleep(300);
        await openPopup('sync=synced');
        await s.page.waitForFunction(() => /हाल में/.test(document.querySelector('#root nav')?.textContent ?? ''), { timeout: 5000 });
        const h = await height();
        assert(h <= 600, `popup is ${h}px high in Hindi`);
        // Categories that do not fit in the row are hidden, not cut: only what is painted counts.
        const sideways = await s.page.evaluate(() => {
          const edge = document.querySelector('#root > div > div').getBoundingClientRect().right + 1;
          return [...document.querySelectorAll('#root > div > div *')].filter((e) => getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().right > edge).map((e) => `${e.tagName} "${e.textContent.slice(0, 30)}"`).join('; ');
        });
        assertEq(sideways, '', 'elements sticking out');
        return { data: { height: h } };
      });
      await suite.check(`five days after the last sync, Sync is the button to press (${theme})`, async () => {
        const at = Date.now() - 5.2 * 86_400_000;
        await s.page.evaluate((x) => {
          const kept = JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}');
          localStorage.setItem('__twtdash_preview_storage', JSON.stringify({ ...kept, lastSync: { bookmark: x, like: null }, backfill: { bookmark: { startedAt: x - 1000, completedAt: x } }, syncState: { ...kept.syncState, finishedAt: x } }));
        }, at);
        await openPopup('stale');
        const p = await s.page.evaluate(() => ({ status: document.querySelector('[data-sync-status="synced"]')?.textContent, inked: [...document.querySelectorAll('#root .btn-brand')].map((b) => b.textContent.trim()), recent: document.querySelectorAll('[data-recent] li').length }));
        assert(/5 दिन/.test(p.status ?? ''), `status "${p.status}"`);
        assertEq(p.inked.length, 1, 'filled buttons');
        assertEq(p.recent, 2, 'recent posts');
        const h = await height();
        assert(h <= 600, `popup is ${h}px high`);
        return { data: { height: h, ...p } };
      });
      // The next theme shares this browser's storage: back to English, whatever happened above.
      await s.page.goto(`${base}#/settings/general`, { waitUntil: 'domcontentloaded' });
      await s.page.waitForSelector('#settings-language');
      await s.page.select('#settings-language', 'en');
      await s.page.waitForFunction(() => document.documentElement.lang.startsWith('en'), { timeout: 8000 });
      await sleep(300);
      await s.page.close();
      suite.untrack(s);
    }
  } finally {
    await close();
  }
}
