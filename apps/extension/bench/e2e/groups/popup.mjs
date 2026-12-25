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
        await page.goto(`${base}?popup&sync=never`, { waitUntil: 'domcontentloaded' });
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
        return { data: { buttons: info.buttons } };
      });

      await suite.check(`popup says the posts are samples and offers the first sync (${theme})`, async () => {
        await page.waitForSelector('#root [data-samples]');
        assert(/sample data/i.test(await page.$eval('#root [data-samples]', (e) => e.textContent)), 'no word about sample data');
        const text = await page.$eval('#root', (e) => e.innerText);
        assert(/Sync bookmarks/.test(text), 'the first sync is called something else');
        assert(!/Full resync/.test(text), 'Full resync is offered before anything was synced');
        assertEq(await page.$eval('#root input', (e) => e.placeholder), 'Search your bookmarks…', 'search field');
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
        await sleep(400);
      };
      await suite.check(`synced: the three posts saved last, one row of categories, Sync steps back (${theme})`, async () => {
        await openPopup('sync=synced');
        const want = rows.filter((b) => !b.archived).sort((a, b) => b.savedAt - a.savedAt).slice(0, 3);
        const got = await s.page.$$eval('[data-recent] li', (l) => l.map((e) => ({ text: e.textContent, lang: e.querySelector('[lang]')?.lang ?? '' })));
        assertEq(got.length, 3, 'recent posts');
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
        assert(/2 hours ago/.test(p.status ?? ''), `status "${p.status}"`);
        assertEq(p.filled, 0, 'filled buttons when everything is up to date');
        assert(p.chips >= 1 && p.cut === 0, `${p.chips} category chips, ${p.cut} cut off`);
        const h = await height();
        assert(h <= 600, `popup is ${h}px high; Chrome shows 600`);
        return { data: { height: h, chips: p.chips } };
      });
      await suite.check(`a cache written before there were recent posts still renders (${theme})`, async () => {
        await s.page.evaluateOnNewDocument(() => localStorage.setItem('twtdash:popup-stats', JSON.stringify({ total: 5, library: 4, samples: 0, unread: 1, starred: 1, top: [{ id: 'ai', name: 'AI & ML', emoji: '', builtin: true, count: 3 }] })));
        await openPopup('sync=synced');
        assertEq(await s.page.$$eval('[data-recent] li', (l) => l.length), 3, 'recent posts once counted');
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
