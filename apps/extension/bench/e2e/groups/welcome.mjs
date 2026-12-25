/** Empty library → welcome screen, empty states on every route, demo load/remove, ?demo / ?reset. */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { L, clickText, icon, idbAll, openApp, overflowReport, readCount, screenSanity, setHash, settle, waitIdb } from '../lib/ui.mjs';

export const name = 'welcome';

const EMPTY_ROUTES = [
  '#/library/all',
  '#/library/unread',
  '#/library/starred',
  '#/library/archived',
  '#/library/likes',
  '#/insights',
  '#/settings/general',
  '#/settings/categories',
  '#/settings/ai',
  '#/settings/sync',
  '#/settings/data',
  '#/settings/plan',
  '#/settings/about',
  '#/recall',
  '#/shelf',
  '#/ask',
  '#/wrapped',
];

const isWelcome = (page) =>
  page.evaluate(() => ({
    fileInput: !!document.querySelector('main input[type="file"], #root input[type="file"]'),
    cards: document.querySelectorAll('[data-id]').length,
    h1: document.querySelector('h1')?.textContent?.trim() ?? '',
    sidebar: !!document.querySelector('aside nav'),
  }));

export async function run({ base, suite }) {
  const { browser, close } = await launch('welcome');
  try {
    for (const theme of ['dark', 'light']) {
      const ctx = suite.track(await newPage(browser, { viewport: 'desktop', theme, label: `welcome:${theme}` }));
      const { page } = ctx;

      await suite.check(`${theme}: empty library shows the welcome screen on #/home`, async () => {
        await openApp(page, base, { hash: '#/home' });
        const w = await isWelcome(page);
        assert(w.fileInput, 'welcome (backup restore input) not rendered');
        assertEq(w.cards, 0, 'cards in an empty library');
        assert(w.h1.length > 0, 'no heading');
        const s = await screenSanity(page);
        assertEq(s.dark, theme === 'dark', 'html.dark follows prefers-color-scheme');
      });

      await suite.check(`${theme}: #/welcome is full-bleed (no sidebar, no mobile bar)`, async () => {
        await setHash(page, '#/welcome');
        const w = await isWelcome(page);
        assert(!w.sidebar, 'sidebar shown on full-bleed welcome');
        assert(!(await page.$('main > div.sticky')), 'mobile top bar shown on full-bleed welcome');
        const o = await overflowReport(page);
        assert(!o.overflow, `horizontal overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
      });

      if (theme === 'dark') {
        for (const route of EMPTY_ROUTES) {
          await suite.check(`empty library renders ${route}`, async () => {
            await setHash(page, route);
            const s = await screenSanity(page);
            assert(s.rootChildren > 0 && s.mainText > 0, 'blank screen');
            if (route.startsWith('#/library/')) {
              assertEq(await page.$$eval('main [data-id]', (l) => l.length), 0, 'items rendered');
              const n = await readCount(page);
              assert(n === 0, `count pill shows ${n}`);
            }
          });
        }
      }

      if (theme === 'dark') {
        await suite.check('"Explore with sample data" loads the demo library', async () => {
          await setHash(page, '#/welcome');
          await clickText(page, 'main button', L.exploreSample);
          await page.waitForFunction(() => location.hash === '#/home', { timeout: 15000 });
          const rows = await waitIdb(page, 'bookmarks', (r) => (r.length > 0 ? r : null), { timeout: 15000 });
          assert(rows.every((b) => b.id.startsWith('demo-')), 'non-demo ids');
          await page.waitForSelector('main [data-demo-banner]', { timeout: 8000 });
          // The banner says it to the eye; screen readers hear it. No message on top of the page (newcomer-5).
          await page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some((e) => /Loaded \d+ sample posts/.test(e.textContent)), { timeout: 5000 });
          await settle(page);
          assertEq(await page.$$eval('[data-sonner-toast]', (l) => l.length), 0, 'messages over the page');
          const w = await isWelcome(page);
          assert(!w.fileInput, 'still on the welcome screen after loading samples');
          return { data: { demoPosts: rows.length } };
        });

        await suite.check('library shows the demo posts with correct count', async () => {
          await setHash(page, '#/library/all');
          const rows = await idbAll(page, 'bookmarks');
          await page.waitForSelector('main [data-id]');
          assertEq(await readCount(page), rows.filter((b) => !b.archived).length, 'count pill');
        });

        await suite.check('sample data asks no other site for anything, and its pictures load (skeptic-5)', async () => {
          await page.waitForFunction(() => document.querySelector('main img[src^="/demo/"]'), { timeout: 8000 });
          for (const hash of ['#/library/all', '#/shelf', '#/home']) {
            await setHash(page, hash);
            await settle(page);
            const broken = await page.$$eval('main img', (l) => l.filter((i) => i.complete && !i.naturalWidth).map((i) => i.src));
            assertEq(broken.join(), '', `broken pictures on ${hash}`);
          }
          assertEq([...ctx.log.external].join(), '', 'other hosts asked');
        });

        await suite.check('"Remove sample data" (banner) empties the library', async () => {
          const ok = await page.evaluate(() => {
            const btn = document.querySelector('main [data-demo-banner] [data-action="remove-demo"]');
            btn?.click();
            return !!btn;
          });
          assert(ok, 'banner remove button not found');
          await waitIdb(page, 'bookmarks', (r) => r.length === 0, { timeout: 8000 });
          await page.waitForFunction(() => location.hash === '#/home', { timeout: 5000 });
          await page.waitForFunction(() => !!document.querySelector('main input[type="file"]'), { timeout: 8000 });
        });
      }

      await page.close();
      suite.untrack(ctx);
    }

    const sync = suite.track(await newPage(browser, { viewport: 'desktop', theme: 'light', label: 'welcome:sync' }));
    await suite.check('one filled button, and what it does in words', async () => {
      await openApp(sync.page, base, { hash: '#/welcome' });
      const w = await sync.page.evaluate(() => ({ buttons: [...document.querySelectorAll('main button')].filter((b) => getComputedStyle(b).backgroundColor === getComputedStyle(document.body).color).length, steps: document.querySelectorAll('main ol li').length, text: document.querySelector('main').innerText }));
      assertEq(w.steps, 3, 'steps');
      assert(/never asks for your X password/i.test(w.text), 'the password promise is missing');
      assert(w.buttons <= 1, `${w.buttons} filled buttons`);
    });
    await suite.check('a picture of a sorted library from 1024px up: still, unread by screen readers, captioned', async () => {
      const { page } = sync;
      const p = await page.evaluate(() => {
        const pic = document.querySelector('main [data-sample-preview]');
        return { hidden: pic?.getAttribute('aria-hidden'), shown: !!pic?.offsetParent, tiles: pic?.querySelectorAll('p[lang]').length, hindi: !!pic?.querySelector('p[lang="hi"]'), focusable: pic?.querySelectorAll('a,button,input,[tabindex]').length, caption: pic?.closest('figure')?.querySelector('figcaption')?.textContent };
      });
      assertEq(JSON.stringify(p), JSON.stringify({ hidden: 'true', shown: true, tiles: 4, hindi: true, focusable: 0, caption: 'Sample posts, sorted by topic' }), 'picture');
      for (const [width, shown] of [[1024, true], [1000, false], [768, false], [360, false]]) {
        await page.setViewport({ width, height: 900 });
        assertEq(await page.$eval('main [data-sample-preview]', (e) => !!e.offsetParent), shown, `picture at ${width}px`);
        const o = await overflowReport(page);
        assert(!o.overflow, `overflow at ${width}: ${o.sw}>${o.vw}`);
      }
      await page.setViewport({ width: 1440, height: 900 });
    });
    await suite.check('at 1280x720 the three steps and the privacy promise are on the first screen, in English and Hindi (newcomer-3)', async () => {
      const { page } = sync;
      const data = {};
      try {
        for (const l of ['hi', 'en']) {
          await openApp(page, base, { hash: '#/settings/general' });
          await page.select('#settings-language', l);
          await page.waitForFunction((x) => document.documentElement.lang.startsWith(x), {}, l);
          await page.setViewport({ width: 1280, height: 720 });
          for (const hash of ['#/home', '#/welcome']) {
            await openApp(page, base, { hash });
            const r = await page.evaluate(() => ({ y: scrollY, end: Math.round(document.querySelector('main [aria-labelledby="what-happens"]').getBoundingClientRect().bottom), picture: !!document.querySelector('main [data-sample-preview]')?.offsetParent }));
            assert(r.y === 0 && r.end <= 704 && r.picture, `${l} ${hash}: ${JSON.stringify(r)}`);
            data[`${l}${hash}`] = r.end;
          }
        }
      } finally {
        await page.setViewport({ width: 1440, height: 900 });
      }
      return { data };
    });
    await suite.check('during an import: progress, then the newest posts as they arrive', async () => {
      await openApp(sync.page, base, { query: 'sync=syncing', hash: '#/welcome' });
      const text = () => sync.page.$eval('main', (m) => m.innerText);
      assert(/58\s*found/.test(await text()), 'no progress');
      assert(!/sample data/i.test(await text()), 'samples offered during an import');
      await openApp(sync.page, base, { query: 'demo&sync=syncing', hash: '#/welcome' });
      await sync.page.waitForFunction(() => document.querySelectorAll('main section[aria-labelledby="arrivals"] li').length === 6, { timeout: 8000 });
      await sync.page.goto(`${base}?reset#/home`, { waitUntil: 'domcontentloaded' });
      await sync.page.waitForFunction(() => !location.search.includes('reset'), { timeout: 15000 });
      await waitIdb(sync.page, 'bookmarks', (r) => r.length === 0, { timeout: 15000 });
    });
    await sync.page.close();
    suite.untrack(sync);

    const ctx = suite.track(await newPage(browser, { viewport: 'desktop', theme: 'dark', label: 'welcome:params' }));
    await suite.check('?demo seeds only an empty library; ?reset clears posts', async () => {
      const { page } = ctx;
      await openApp(page, base, { query: 'demo', hash: '#/library/all' });
      const n1 = (await idbAll(page, 'bookmarks')).length;
      assert(n1 > 0, 'demo not seeded');
      await openApp(page, base, { query: 'demo', hash: '#/library/all' });
      assertEq((await idbAll(page, 'bookmarks')).length, n1, 'demo re-seeded on reload');
      await page.goto(`${base}?reset#/home`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !location.search.includes('reset'), { timeout: 15000 });
      await waitIdb(page, 'bookmarks', (r) => r.length === 0, { timeout: 15000 });
    });
  } finally {
    await close();
  }
}
