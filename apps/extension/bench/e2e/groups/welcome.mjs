/** Empty library → welcome screen, empty states on every route, demo load/remove, ?demo / ?reset. */
import { launch, newPage } from '../lib/browser.mjs';
import { sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { L, clickText, clickToastAction, icon, idbAll, idbPut, openApp, overflowReport, readCount, screenSanity, setHash, settle, waitIdb } from '../lib/ui.mjs';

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
  '#/settings/about',
  '#/recall',
  '#/shelf',
  '#/ask',
  '#/wrapped',
];

/** Reload into a state the background would have written: what is given replaces what is stored. */
async function withState(page, base, state, hash) {
  await page.evaluate((s) => localStorage.setItem('__twtdash_preview_storage', JSON.stringify({ ...JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}'), viewer: null, captureConsentAt: 1, ...s })), state);
  // A new address each time: the same one would only change the hash, not load the page.
  await openApp(page, base, { query: `state=${Date.now()}`, hash });
}
const DAY = 86_400_000;
/** A first import that ended `ago` ms ago because nobody was logged in. */
const loggedOut = (ago) => ({
  syncState: { status: 'error', reason: 'loggedOut', source: 'bookmark', mode: 'full', runId: 'run_e2e', tabId: 1, found: 0, added: 0, startedAt: Date.now() - ago - 5000, finishedAt: Date.now() - ago, awaitingLogin: true },
  lastSync: { bookmark: null, like: null },
  backfill: { bookmark: { startedAt: Date.now() - ago - 5000 } },
});
/** A finished sync that found `found` posts, `ago` ms ago. */
const synced = (ago, found, source = 'bookmark') => ({
  syncState: { status: 'done', ended: true, source, mode: 'full', runId: 'run_e2e', found, added: found, startedAt: Date.now() - ago - 5000, finishedAt: Date.now() - ago },
  lastSync: { bookmark: null, like: null, [source]: Date.now() - ago },
  backfill: { [source]: { startedAt: Date.now() - ago - 5000, completedAt: Date.now() - ago } },
});
/** What the preview has stored under `key`. */
const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}')[k] ?? null, key);
const mainText = (page) => page.$eval('main', (m) => m.innerText);
const buttons = (page) => page.$$eval('main button', (l) => l.filter((b) => b.offsetParent).map((b) => b.innerText.trim()));
const inked = (page) => page.$$eval('main button', (l) => l.filter((b) => b.offsetParent && b.classList.contains('btn-brand')).map((b) => b.innerText.trim()));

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
          assertEq(await stored(page, 'captureConsentAt'), null, 'sample data counts as an agreement');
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

        await suite.check('the first-run screen over sample posts has one "Sync bookmarks": the one under the text', async () => {
          await setHash(page, '#/welcome');
          await page.waitForSelector('main [data-consent-text]', { timeout: 5000 });
          const sync = await page.$$eval('main button', (l) => l.filter((b) => b.offsetParent && b.innerText.trim() === 'Sync bookmarks').map((b) => b.getAttribute('aria-describedby')));
          assertEq(sync.join(), 'consent-text', 'Sync bookmarks');
          assert(await page.$('main [data-demo-banner] [data-action="remove-demo"]'), 'no way to remove the samples');
          await setHash(page, '#/home');
          await page.waitForSelector('main [data-demo-banner] [data-action="demo-sync"]', { timeout: 5000 });
        });

        let mineId;
        await suite.check('"Remove sample data" (banner) empties the library', async () => {
          const first = (await idbAll(page, 'bookmarks'))[0];
          mineId = first.id;
          await idbPut(page, 'bookmarks', [{ ...first, note: 'my own words on a sample' }]);
          const ok = await page.evaluate(() => {
            const btn = document.querySelector('main [data-demo-banner] [data-action="remove-demo"]');
            btn?.click();
            return !!btn;
          });
          assert(ok, 'banner remove button not found');
          await waitIdb(page, 'bookmarks', (r) => r.length === 0, { timeout: 8000 });
          await page.waitForFunction(() => location.hash === '#/home', { timeout: 5000 });
          await page.waitForFunction(() => !!document.querySelector('main input[type="file"]'), { timeout: 8000 });
          // Focus goes to the page that is left, and the message says what is left.
          await page.waitForFunction(() => document.activeElement?.matches('main h1'), { timeout: 5000 });
          await page.waitForFunction(() => /Sample data removed\. Your library is empty\./.test(document.querySelector('[data-sonner-toast]')?.textContent ?? ''), { timeout: 5000 });
        });

        await suite.check('… and its Undo brings the samples back, with a note written on one', async () => {
          await clickToastAction(page);
          const rows = await waitIdb(page, 'bookmarks', (r) => r.length > 0, { timeout: 8000 }).then(() => idbAll(page, 'bookmarks'));
          assertEq(rows.find((r) => r.id === mineId)?.note, 'my own words on a sample', 'the note');
          await page.waitForSelector('main [data-demo-banner] [data-action="remove-demo"]', { timeout: 5000 });
          await page.$eval('main [data-demo-banner] [data-action="remove-demo"]', (e) => e.click());
          await waitIdb(page, 'bookmarks', (r) => r.length === 0, { timeout: 8000 });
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
    await suite.check('says what is saved beside the button, in English and Hindi; other Sync buttons lead there; pressing it agrees', async () => {
      const { page } = sync;
      const SAYS = {
        en: [/reads the posts X loads in this browser/, /which X account is signed in/, /saved in this browser, and nowhere else/, 'Sync bookmarks'],
        hi: [/X की लोड की हुई पोस्ट पढ़ता है/, /कौन-सा X अकाउंट साइन इन है/, /सिर्फ़ इसी ब्राउज़र में सेव होते हैं/, 'बुकमार्क सिंक करें'],
      };
      for (const l of ['hi', 'en']) {
        await openApp(page, base, { hash: '#/settings/general' });
        await page.select('#settings-language', l);
        await page.waitForFunction((x) => document.documentElement.lang.startsWith(x), {}, l);
        for (const hash of ['#/home', '#/welcome']) {
          await openApp(page, base, { hash });
          const text = await page.$eval('main [data-consent-text]', (e) => e.innerText);
          const button = SAYS[l].at(-1);
          for (const re of SAYS[l].slice(0, -1)) assert(re.test(text), `${l}: the text says "${text}"`);
          assert(text.includes(button), `${l}: the text does not name the button`);
          assertEq((await inked(page)).join(), button, `${l}: filled buttons`);
          assertEq(await page.$eval('main .btn-brand', (b) => document.getElementById(b.getAttribute('aria-describedby') ?? '')?.hasAttribute('data-consent-text')), true, 'the button is not described by the text');
        }
      }
      // Saving likes left on from before starts again too: then the text names them.
      const likes = async (on) => {
        await openApp(page, base, { hash: '#/settings/sync' });
        await page.click('main [data-setting="capture-likes"] [role="switch"]');
        await page.waitForFunction((v) => JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}').settings?.captureLikes === v, { timeout: 5000 }, on);
      };
      await likes(true);
      for (const [l, re] of [['hi', /बुकमार्क और लाइक सेव.*बुकमार्क या लाइक की हुई पोस्ट/s], ['en', /bookmark or like\..*you bookmark or like, your X handle/s]]) {
        await openApp(page, base, { hash: '#/settings/general' });
        await page.select('#settings-language', l);
        await page.waitForFunction((x) => document.documentElement.lang.startsWith(x), {}, l);
        await openApp(page, base, { hash: '#/welcome' });
        const text = await page.$eval('main [data-consent-text]', (e) => e.innerText);
        assert(re.test(text), `${l}, saving likes on: the text says "${text}"`);
      }
      await likes(false);
      await openApp(page, base, { hash: '#/welcome' });
      assert(!/\blikes?\b/i.test(await page.$eval('main [data-consent-text]', (e) => e.innerText)), 'names likes though they are not saved');
      // Sync anywhere else: no sync, but the text.
      await openApp(page, base, { hash: '#/settings/sync' });
      await clickText(page, 'main [data-setting="sync-quick"] button', /^Sync bookmarks$/);
      await page.waitForFunction(() => location.hash === '#/welcome' && document.querySelector('main [data-consent-text]'), { timeout: 5000 });
      assertEq(await stored(page, 'captureConsentAt'), null, 'agreed without pressing the button beside the text');
      await clickText(page, 'main button', /^Sync bookmarks$/);
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}').captureConsentAt > 0, { timeout: 5000 });
      await openApp(page, base, { hash: '#/welcome' });
      assertEq(await page.$('main [data-consent-text]'), null, 'asks again');
      await page.goto(`${base}?reset#/home`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !location.search.includes('reset'), { timeout: 15000 });
    });
    await suite.check('a library from before the question: nothing is lost, the text is shown once, "Not now" keeps it away', async () => {
      const { page } = sync;
      await openApp(page, base, { query: 'demo', hash: '#/home' });
      const samples = await idbAll(page, 'bookmarks');
      const own = samples.slice(0, 20).map((b, i) => ({ ...b, id: String(1_900_000_000_000 + i) }));
      await openApp(page, base, { query: 'consent=none', hash: '#/home' });
      assertEq(await page.$('main [data-consent-notice]'), null, 'asked about sample posts alone');
      await idbPut(page, 'bookmarks', own);
      for (const hash of ['#/home', '#/library/all']) {
        await openApp(page, base, { query: `consent=none&at=${hash.length}`, hash });
        const text = await page.$eval('main [data-consent-notice]', (e) => e.innerText);
        assert(/New bookmarks are not being saved until you agree/.test(text), text);
        // The whole text stands beside the button that agrees, on Home. The Library has one line that leads there.
        assertEq(/reads the posts X loads/.test(text) && /Sync bookmarks/.test(text), hash === '#/home', `the text on ${hash}`);
      }
      await clickText(page, 'main [data-consent-notice] button', /^Read what is saved, and agree$/);
      await page.waitForFunction(() => location.hash === '#/home' && /reads the posts X loads/.test(document.querySelector('main [data-consent-notice]')?.innerText ?? ''), { timeout: 5000 });
      assertEq((await idbAll(page, 'bookmarks')).length, samples.length + own.length, 'posts');
      // Posts from a file, before any sync: one question with one button, not a second line that leads to it.
      await page.click('main [data-demo-banner] [data-action="remove-demo"]');
      await waitIdb(page, 'bookmarks', (r) => r.length === own.length, { timeout: 8000 });
      await openApp(page, base, { query: 'consent=none&sync=never', hash: '#/home' });
      await page.waitForSelector('main [data-consent-notice]', { timeout: 5000 });
      assertEq(await page.$$eval('main button', (l) => l.filter((b) => b.offsetParent && b.innerText.trim() === 'Sync bookmarks').length), 1, 'Sync buttons beside the question');
      await openApp(page, base, { query: 'consent=none&at=0', hash: '#/home' });
      await clickText(page, 'main [data-consent-notice] button', /^Not now$/);
      await page.waitForFunction(() => !document.querySelector('[data-consent-notice]'), { timeout: 5000 });
      await openApp(page, base, { query: 'again', hash: '#/home' });
      assertEq(await page.$('main [data-consent-notice]'), null, 'shown again after "Not now"');
      assertEq(await stored(page, 'captureConsentAt'), null, '"Not now" counts as an agreement');
      await page.goto(`${base}?reset#/home`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !location.search.includes('reset'), { timeout: 15000 });
      await waitIdb(page, 'bookmarks', (r) => r.length === 0, { timeout: 15000 });
    });
    await suite.check('a picture of a sorted library from 1024px up: still, unread by screen readers, captioned', async () => {
      const { page } = sync;
      const p = await page.evaluate(() => {
        const pic = document.querySelector('main [data-sample-preview]');
        return { hidden: pic?.getAttribute('aria-hidden'), shown: !!pic?.offsetParent, tiles: pic?.querySelectorAll('p[lang]').length, hindi: !!pic?.querySelector('p[lang="hi"]'), focusable: pic?.querySelectorAll('a,button,input,[tabindex]').length, caption: pic?.closest('figure')?.querySelector('figcaption')?.textContent };
      });
      assertEq(JSON.stringify(p), JSON.stringify({ hidden: 'true', shown: true, tiles: 4, hindi: false, focusable: 0, caption: 'Sample posts, sorted by topic' }), 'picture');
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
      const speak = async (l) => {
        await openApp(page, base, { hash: '#/settings/general' });
        await page.select('#settings-language', l);
        await page.waitForFunction((x) => document.documentElement.lang.startsWith(x), {}, l);
      };
      try {
        for (const l of ['hi', 'en']) {
          await speak(l);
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
        await speak('en'); // the checks after this one read English
      }
      return { data };
    });
    await suite.check('during an import: progress, then the newest posts as they arrive', async () => {
      await openApp(sync.page, base, { query: 'sync=syncing', hash: '#/welcome' });
      const text = () => sync.page.$eval('main', (m) => m.innerText);
      assert(/58\s*found/.test(await text()), 'no progress');
      assert(!/sample data/i.test(await text()), 'samples offered during an import');
      // Sample posts did not arrive from X; the user's own posts did.
      await openApp(sync.page, base, { query: 'demo&sync=syncing', hash: '#/welcome' });
      assertEq(await sync.page.$$eval('main section[aria-labelledby="arrivals"] li', (l) => l.length), 0, 'sample posts shown as arrivals');
      const samples = await idbAll(sync.page, 'bookmarks');
      await idbPut(sync.page, 'bookmarks', samples.slice(0, 20).map((b, i) => ({ ...b, id: String(1_900_000_000_000 + i) })));
      await openApp(sync.page, base, { query: 'sync=syncing', hash: '#/welcome' });
      await sync.page.waitForFunction(() => document.querySelectorAll('main section[aria-labelledby="arrivals"] li').length === 6, { timeout: 8000 });
      await sync.page.goto(`${base}?reset#/home`, { waitUntil: 'domcontentloaded' });
      await sync.page.waitForFunction(() => !location.search.includes('reset'), { timeout: 15000 });
      await waitIdb(sync.page, 'bookmarks', (r) => r.length === 0, { timeout: 15000 });
    });
    await suite.check('logged out of X: asks for the login, says the import starts by itself, and offers to cancel', async () => {
      const { page } = sync;
      await withState(page, base, loggedOut(60_000), '#/welcome');
      const text = await mainText(page);
      assert(/Log in to X first/.test(text) && /Log in on the X tab\. The import starts by itself\./.test(text), text.slice(-700));
      assertEq((await inked(page)).join(), 'Log in to X', 'filled buttons');
      assertEq(await page.$$eval('main .btn-brand svg', (l) => l.length), 0, 'icons on the button');
      assert((await buttons(page)).includes('Cancel'), 'no Cancel');
      assertEq(await page.$$eval('main ol li', (l) => l.length), 0, 'steps of another button');
      assertEq(await page.$$eval('[data-sonner-toast]', (l) => l.length), 0, 'messages on top');
      assertEq(await page.$eval('main h1', (h) => h.innerText), 'Log in to X first', 'heading');
      // Logged in in another tab: nothing starts by itself, and the button says what it does.
      await withState(page, base, { ...loggedOut(60_000), viewer: { handle: 'me', seenAt: Date.now() } }, '#/welcome');
      assert(/You’re logged in\. Ready to import\./.test(await mainText(page)), 'does not say the login is there');
      assertEq((await inked(page)).join(), 'Sync bookmarks', 'filled buttons once logged in');
      // Too late: no promise any more.
      await withState(page, base, loggedOut(16 * 60_000), '#/welcome');
      assert(!/starts by itself/.test(await mainText(page)), 'still promises that it starts by itself after 16 minutes');
    });
    await suite.check('no bookmarks on X: says so and offers the likes, a new check and the samples; no steps', async () => {
      const { page } = sync;
      await withState(page, base, synced(60_000, 0), '#/home');
      const text = await mainText(page);
      assert(/No bookmarks found on X/.test(text) && /on another X account, switch to it on X, then press “Check again”/.test(text), text.slice(-700));
      assertEq((await inked(page)).join(), 'Import likes', 'filled buttons');
      const all = await buttons(page);
      for (const b of ['Open X', 'Check again', 'Explore sample data']) assert(all.includes(b), `no "${b}" in ${all.join(', ')}`);
      assertEq(await page.$$eval('main ol li', (l) => l.length), 0, 'steps');
      // No likes either, after the bookmarks were read.
      const none = synced(120_000, 0);
      const likes = synced(60_000, 0, 'like');
      await withState(page, base, { ...likes, lastSync: { ...likes.lastSync, bookmark: none.lastSync.bookmark }, backfill: { ...none.backfill, ...likes.backfill } }, '#/home');
      assert(/No likes found on X/.test(await mainText(page)), 'says nothing about likes');
      assertEq((await inked(page)).join(), 'Open X', 'filled buttons without likes');
    });
    await suite.check('no likes on X, bookmarks never read: the first import stays the button to press', async () => {
      const { page } = sync;
      await withState(page, base, synced(60_000, 0, 'like'), '#/home');
      const text = await mainText(page);
      assert(!/No likes found on X|another X account/.test(text), text.slice(0, 500));
      assertEq((await inked(page)).join(), 'Sync bookmarks', 'filled buttons');
      const all = await buttons(page);
      for (const b of ['Open X', 'Check again']) assert(!all.includes(b), `"${b}" is offered before the bookmarks were read`);
    });
    await suite.check('Home says when the last sync is days old, until it is hidden for the day', async () => {
      const { page } = sync;
      await openApp(page, base, { query: 'demo', hash: '#/home' });
      const line = () => page.evaluate(() => document.querySelector('main [data-sync-notice="stale"]')?.innerText ?? null);
      await withState(page, base, synced(0.9 * DAY, 58), '#/home');
      assertEq(await line(), null, 'line after 22 hours');
      await withState(page, base, synced(5.2 * DAY, 58), '#/home');
      assertEq(await line(), null, 'line with nothing but sample posts, whose banner has the Sync link');
      await idbPut(page, 'bookmarks', (await idbAll(page, 'bookmarks')).slice(0, 1).map((b) => ({ ...b, id: '1900000000000' })));
      await withState(page, base, {}, '#/home');
      const text = await line();
      assert(/Last synced 5 days ago\. Anything you bookmarked on another device since then isn’t here yet\.\s*Sync now/.test(text ?? ''), `line: ${text}`);
      await page.click('main [data-sync-notice="stale"] button[aria-label]');
      await page.waitForFunction(() => !document.querySelector('main [data-sync-notice="stale"]'), { timeout: 5000 });
      await withState(page, base, {}, '#/home');
      assertEq(await line(), null, 'line on the same day');
      await page.evaluate(() => localStorage.setItem('twtdash:stale-hidden', '2020-01-01'));
      await withState(page, base, {}, '#/home');
      assert(await line(), 'gone on the next day too');
      // An import that ended early, with posts in the library: the welcome screen says what is left to do, not what twtdash is.
      const cut = loggedOut(60_000);
      await withState(page, base, { ...cut, syncState: { ...cut.syncState, status: 'stopped', reason: 'tabClosed', awaitingLogin: false } }, '#/welcome');
      assertEq(await page.$eval('main h1', (h) => h.innerText), 'Bookmark import not finished — the X tab was closed', 'heading after a stopped import');
      assertEq((await inked(page)).join(), 'Resume import', 'filled buttons after a stopped import');
      assert((await buttons(page)).some((t) => /^Go to your library \(\d+\)$/.test(t)), 'no way to the library');
      assertEq(await page.$$eval('main ol li, main [data-sample-preview]', (l) => l.length), 0, 'steps or picture after a stopped import');
      await withState(page, base, synced(5.2 * DAY, 58), '#/home');
      // Taking the samples out by hand says so once: they did not make way for a new post.
      await page.click('main [data-demo-banner] [data-action="remove-demo"]');
      await waitIdb(page, 'bookmarks', (r) => r.length === 1, { timeout: 8000 });
      await page.waitForFunction(() => !document.querySelector('[data-demo-banner]'), { timeout: 8000 });
      await sleep(600);
      const said = await page.$$eval('[data-sonner-toast]', (l) => l.map((e) => e.textContent));
      assertEq(said.length, 1, `messages (${said.join(' / ')})`);
      await page.goto(`${base}?reset#/home`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !location.search.includes('reset'), { timeout: 15000 });
      await waitIdb(page, 'bookmarks', (r) => r.length === 0, { timeout: 15000 });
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
