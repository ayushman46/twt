/** Settings: search, deep links to a row, the AI tab's honest count, licence re-check races, destructive row apart. */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { axeViolations, idbAll, openApp, overflowReport, setHash, settle } from '../lib/ui.mjs';

export const name = 'settings';
/** twtdash is free: only a build made with WXT_PRO=1 has a Plan section and a licence. */
const PRO = process.env.WXT_PRO === '1';
const SECTIONS = ['general', 'categories', 'ai', 'sync', 'data', ...(PRO ? ['plan'] : []), 'about'];

export async function run({ base, suite }) {
  const { browser, close } = await launch('settings');
  try {
    const ctx = suite.track(await newPage(browser, { label: 'settings' }));
    const { page } = ctx;
    await openApp(page, base, { query: 'demo', hash: '#/settings/general' });

    await suite.check('before the first import, Sync & capture offers one sync and an honest time (newcomer-4)', async () => {
      await setHash(page, '#/settings/sync');
      const row = await page.waitForSelector('main [data-setting="sync-quick"]').then((e) => e.evaluate((x) => x.textContent));
      assert(/Sync bookmarks/.test(row) && /the longer it takes/.test(row), `first sync row says "${row}"`);
      assert(!/seconds|minutes/.test(row), 'promises how long a first import takes');
      assert(!(await page.$('main [data-setting="sync-full"]')), 'Full resync is offered before anything was synced');
      assert(await page.$('aside [aria-label="Sync bookmarks"]'), 'the sidebar does not offer the first import');
      // From here on the bookmarks have been synced once: every row is there.
      await openApp(page, base, { query: 'demo&sync=synced', hash: '#/settings/sync' });
      await page.waitForSelector('main [data-setting="sync-full"]');
      assert(/since the last sync/.test(await page.$eval('main [data-setting="sync-quick"]', (e) => e.textContent)), 'a later sync is the quick one');
      assertEq(await page.$eval('aside [data-sync-status]', (e) => e.textContent), 'Synced 2h', 'sidebar status');
      // Its name starts with the words on it (axe label-content-name-mismatch, off by default), so "click Synced 2h" works.
      assertEq(await page.$eval('aside button:has([data-sync-status])', (e) => e.getAttribute('aria-label').startsWith(e.textContent)), true, 'the button is named after its words');
      await axeViolations(page, 'aside');
      const bad = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'rule', values: ['label-content-name-mismatch'] }, rules: { 'label-content-name-mismatch': { enabled: true } } })).violations.flatMap((v) => v.nodes.map((n) => n.html.slice(0, 120))));
      assertEq(bad.join(' | '), '', 'visible words missing from a name');
    });

    await suite.check('every row that search can find is on its section', async () => {
      const missing = [];
      for (const s of SECTIONS) {
        await setHash(page, `#/settings/${s}`);
        await page.waitForSelector('main h2');
        const have = await page.$$eval('main [data-setting]', (l) => l.map((e) => e.getAttribute('data-setting')));
        assert(have.length > 0, `no rows on ${s}`);
        // Rows that only exist with AI on, a finished sync or an installed extension are not expected here.
        const need = { general: ['language', 'theme', 'contrast', 'layout', 'density', 'rail', 'gists', 'single-key', 'shortcuts'], categories: ['resort', 'keep-ai', 'add-category', 'categories'], ai: PRO ? ['ai-pro', 'ai-nvidia'] : ['ai-nvidia'], sync: ['sync-quick', 'sync-full', 'sync-likes', 'mirror', 'toasts', 'page-button'], data: ['export-csv', 'export-md', 'export-zip', 'export-json', 'restore', 'storage', 'delete-all'], plan: ['plans', 'currency', 'license'], about: ['version', 'links'] }[s];
        for (const id of need) if (!have.includes(id)) missing.push(`${s}/${id}`);
      }
      assertEq(missing.join(), '', 'rows without their id');
    });

    await suite.check('theme: three pictures, one Tab stop, arrow keys choose and wrap', async () => {
      await setHash(page, '#/settings/general');
      const group = '[data-setting="theme"] [role="radiogroup"]';
      await page.waitForSelector(group);
      const read = () =>
        page.$eval(group, (g) => ({
          name: document.getElementById(g.getAttribute('aria-labelledby'))?.textContent,
          labels: [...g.children].map((b) => b.textContent).join(),
          checked: [...g.children].filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.dataset.themeChoice).join(),
          stops: [...g.children].filter((b) => b.tabIndex === 0).length,
          focused: document.activeElement?.dataset.themeChoice,
          dark: document.documentElement.classList.contains('dark'),
        }));
      const start = await read();
      assertEq(start.name, 'Theme', 'name of the group');
      assertEq(start.labels, 'System,Light,Dark', 'choices');
      assertEq(start.stops, 1, 'Tab stops');
      await page.focus(`${group} [tabindex="0"]`);
      for (const [key, want] of [['Home', 'system'], ['ArrowRight', 'light'], ['ArrowRight', 'dark'], ['ArrowRight', 'system'], ['ArrowLeft', 'dark'], ['ArrowUp', 'light'], ['End', 'dark'], ['ArrowDown', 'system']]) {
        await page.keyboard.press(key);
        await page.waitForFunction((g, w) => document.querySelector(`${g} [data-theme-choice="${w}"]`)?.getAttribute('aria-checked') === 'true', { timeout: 3000 }, group, want);
        const r = await read();
        assertEq(`${r.checked}/${r.focused}/${r.stops}`, `${want}/${want}/1`, `after ${key}`);
        if (want !== 'system') assertEq(r.dark, want === 'dark', `page theme after ${key}`);
      }
    });

    await suite.check('higher contrast: the switch changes the page, and a device that asks for it turns it on', async () => {
      await setHash(page, '#/settings/general');
      const sw = '[data-setting="contrast"] [role="switch"]';
      const read = () => page.$eval(sw, (s) => ({ on: s.getAttribute('aria-checked'), off: s.disabled, root: document.documentElement.dataset.contrast ?? '', muted: getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() }));
      await page.waitForSelector(sw);
      const was = await read();
      assertEq(`${was.on} ${was.off} ${was.root}`, 'false false ', 'to begin with');
      await page.click(sw);
      await page.waitForFunction(() => document.documentElement.dataset.contrast === 'more', { timeout: 3000 });
      assert((await read()).muted !== was.muted, 'the quiet text colour did not change');
      await page.click(sw);
      await page.waitForFunction(() => !document.documentElement.dataset.contrast, { timeout: 3000 });
      const cdp = await page.createCDPSession();
      try {
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'more' }] });
        await page.waitForFunction(() => document.documentElement.dataset.contrast === 'more', { timeout: 3000 });
        const asked = await read();
        assertEq(`${asked.on} ${asked.off}`, 'true true', 'the switch while the device asks');
      } finally {
        await cdp.send('Emulation.setEmulatedMedia', { features: [] });
        await cdp.detach();
      }
      await page.waitForFunction(() => !document.documentElement.dataset.contrast, { timeout: 3000 });
    });

    await suite.check('search: type, Enter opens the row and focuses its control', async () => {
      await setHash(page, '#/settings/general');
      await page.type('main nav input[type="search"]', 'spreadsheet');
      // Other rows speak of spreadsheets too; the one that is named so comes first, and Enter takes the first.
      await page.waitForFunction(() => document.querySelector('main nav li a')?.textContent.startsWith('Spreadsheet'));
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash.startsWith('#/settings/data?at=export-csv'));
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-export') === 'csv', { timeout: 3000 });
      assertEq(await page.$eval('main nav input[type="search"]', (e) => e.value), '', 'search is cleared');
    });

    await suite.check('search: nothing found is said, Escape clears', async () => {
      await page.type('main nav input[type="search"]', 'zzzz');
      await page.waitForFunction(() => /No setting/.test(document.querySelector('main nav [role="status"]')?.textContent ?? ''));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !!document.querySelector('main nav a[aria-current="page"]'));
    });

    await suite.check('at 1280x720 the section menu stays in view, a new section opens at its top, Back returns to the place (newcomer-1, newcomer-2)', async () => {
      await page.setViewport({ width: 1280, height: 720 });
      try {
        const inView = () => page.$$eval('main nav a, main nav input', (l) => l.every((e) => { const r = e.getBoundingClientRect(); return r.top >= 60 && r.bottom <= innerHeight; }));
        for (const s of SECTIONS) {
          await setHash(page, `#/settings/${s}`);
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await settle(page);
          assert(await inView(), `the menu leaves the screen at the bottom of ${s}`);
        }
        await setHash(page, '#/settings/data');
        await page.evaluate(() => window.scrollTo(0, 180));
        await page.click('main nav a[href="#/settings/about"]');
        await page.waitForFunction(() => document.querySelector('main h2')?.textContent === 'About');
        await settle(page);
        assertEq(await page.evaluate(() => scrollY), 0, 'About opens at');
        await page.goBack();
        await page.waitForSelector('main [data-setting="export-csv"]');
        await settle(page);
        assertEq(await page.evaluate(() => scrollY), 180, 'Back to Data returns to');
      } finally {
        await page.setViewport({ width: 1440, height: 900 });
      }
    });

    await suite.check('"Delete everything" is the last row, in a group of its own', async () => {
      await setHash(page, '#/settings/data');
      const r = await page.$$eval('main [data-setting]', (l) => ({ last: l.at(-1).getAttribute('data-setting'), alone: l.at(-1).parentElement.children.length }));
      assertEq(r.last, 'delete-all', 'last row');
      assertEq(r.alone, 1, 'rows in its group');
    });

    await suite.check('a changed category keeps its reminder to sort again, also after leaving the section and reloading', async () => {
      const row = 'main [data-setting="sort-needed"]';
      const toggle = () => page.$eval('main [data-cat-row="humor"] [role="switch"]', (e) => e.click());
      await setHash(page, '#/settings/categories');
      await page.waitForSelector('main [data-cat-row="humor"]');
      assert(!(await page.$(row)), 'a reminder before anything changed');
      await toggle();
      await page.waitForSelector(row);
      await setHash(page, '#/settings/general');
      await page.waitForSelector('main [data-setting="theme"]');
      await setHash(page, '#/settings/categories');
      await page.waitForSelector(`${row} button:not([disabled])`);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector(row);
      // The preview has no background to sort with: put it back by hand, once the second change has been noted too.
      const noted = () => page.evaluate(() => localStorage.getItem('twtdash:sort-needed'));
      const before = await noted();
      await toggle();
      await page.waitForFunction((was) => localStorage.getItem('twtdash:sort-needed') !== was, { timeout: 5000 }, before);
      await page.evaluate(() => localStorage.removeItem('twtdash:sort-needed'));
    });

    if (!PRO) await suite.check('a free build shows no plan and no licence, whatever was stored', async () => {
      const store = (license) =>
        page.evaluate((lic) => {
          const k = '__twtdash_preview_storage';
          const v = JSON.parse(localStorage.getItem(k) ?? '{}');
          v.settings = { ...v.settings, license: lic };
          localStorage.setItem(k, JSON.stringify(v));
        }, license);
      await store({ key: 'QA-TEST-KEY-0001', status: 'active' });
      for (const s of ['plan', ...SECTIONS]) {
        await page.evaluate((h) => (location.hash = h), `#/settings/${s}`);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('main [data-setting]');
        const r = await page.$eval('main', (m) => ({ rows: m.querySelectorAll('[data-setting="plans"], [data-setting="currency"], [data-setting="license"], [data-setting="ai-pro"], a[href="#/settings/plan"]').length, pro: /\bPro\b|licen[cs]e key/.exec(m.innerText)?.[0] ?? '' }));
        assertEq(`${r.rows} ${r.pro}`, '0 ', `plan or licence on ${s}`);
      }
      await store(null);
    });

    if (PRO) await suite.check('a late licence answer never overwrites a changed key', async () => {
      const seed = (license) =>
        page.evaluate((lic) => {
          const k = '__twtdash_preview_storage';
          const v = JSON.parse(localStorage.getItem(k) ?? '{}');
          v.settings = { ...v.settings, license: lic };
          localStorage.setItem(k, JSON.stringify(v));
        }, license);
      const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('__twtdash_preview_storage')).settings?.license ?? null);
      await seed({ key: 'QA-TEST-KEY-0001', status: 'active' });
      await page.evaluate(() => (location.hash = '#/settings/plan'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main [data-setting="license"] button');
      // Hold the check's answer until the licence has been removed.
      await page.evaluate(() => {
        const real = window.fetch;
        window.__asked = 0;
        window.fetch = (...a) => {
          if (!/license/i.test(String(a[0]?.url ?? a[0]))) return real(...a);
          window.__asked++;
          return new Promise((r) => (window.__answer = () => r(new Response(JSON.stringify({ valid: true, ok: true, status: 'active', plan: 'pro' }), { status: 200, headers: { 'content-type': 'application/json' } }))));
        };
      });
      await page.evaluate(() => document.querySelectorAll('main [data-setting="license"] button')[0].click());
      await page.waitForFunction(() => window.__asked === 1, { timeout: 5000 });
      await page.evaluate(() => document.querySelectorAll('main [data-setting="license"] button')[1].click());
      await page.waitForSelector('[role="dialog"] [data-confirm]');
      await page.click('[role="dialog"] [data-confirm]');
      await page.waitForSelector('main [data-setting="license"] form, main form[data-setting="license"], main [data-setting="license"] input');
      await page.evaluate(() => window.__answer());
      await new Promise((r) => setTimeout(r, 500));
      assertEq(await read(), null, 'licence after the late answer');
      assert(!(await page.$$eval('[data-sonner-toast]', (l) => l.map((e) => e.textContent).join())).match(/active/i), 'a toast claims the removed licence is active');
    });

    await suite.check('AI tab: counts from memory and is right', async () => {
      await page.evaluate(() => {
        const k = '__twtdash_preview_storage';
        const v = JSON.parse(localStorage.getItem(k) ?? '{}');
        v.settings = { ...v.settings, ai: { ...v.settings?.ai, provider: 'byok', apiKey: 'test-key-for-the-stand-in', autoRun: false } };
        localStorage.setItem(k, JSON.stringify(v));
        location.hash = '#/settings/ai';
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main [data-setting="organize"]');
      const rows = await idbAll(page, 'bookmarks');
      const n = rows.filter((b) => !b.aiAt && !b.partial).length;
      await page.waitForFunction((c) => (document.querySelector('main [data-setting="organize"]')?.textContent ?? '').includes(c ? String(c) : 'All posts sorted'), { timeout: 8000 }, n);
      return { data: { waiting: n } };
    });
    await page.close();
    suite.untrack(ctx);

    const m = suite.track(await newPage(browser, { viewport: 'mobile', theme: 'light', label: 'settings:mobile' }));
    await openApp(m.page, base, { query: 'demo', hash: '#/settings/general' });
    await suite.check('all three theme pictures fit their tile at 360px, rings included', async () => {
      const r = await m.page.$eval('[data-theme-picker]', (g) => {
        // The rows have no tile around them: what may cut the pictures off is the nearest box that clips, or the screen.
        let box = g.parentElement;
        while (box !== document.body && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
        const tile = box === document.body ? { left: 0, right: innerWidth } : box.getBoundingClientRect();
        const pics = [...g.querySelectorAll(':scope > button > svg')].map((e) => e.getBoundingClientRect());
        return { n: pics.length, left: Math.min(...pics.map((p) => p.left)) - tile.left, right: tile.right - Math.max(...pics.map((p) => p.right)), width: Math.min(...pics.map((p) => p.width)), rows: new Set(pics.map((p) => Math.round(p.top))).size };
      });
      assertEq(r.n, 3, 'pictures');
      assertEq(r.rows, 1, 'rows');
      assert(r.left >= 4 && r.right >= 4 && r.width > 70, `pictures do not fit: ${JSON.stringify(r)}`);
      return { data: r };
    });
    await suite.check("on a phone a row's button stands under its text, which has the whole tile (hindi-4)", async () => {
      for (const s of ['data', 'sync']) {
        await setHash(m.page, `#/settings/${s}`);
        const bad = await m.page.$$eval('main [data-setting]', (l) =>
          l
            .filter((r) => r.children[1]?.querySelector('button:not([role="switch"])'))
            .filter((r) => {
              const [text, control] = [...r.children].map((c) => c.getBoundingClientRect());
              return control.top < text.bottom || text.width < r.clientWidth - 1;
            })
            .map((r) => r.dataset.setting),
        );
        assertEq(bad.join(), '', `squeezed rows on ${s}`);
      }
    });
    for (const s of SECTIONS) {
      await suite.check(`${s} fits a phone, its tab in view`, async () => {
        await setHash(m.page, `#/settings/${s}`);
        const o = await overflowReport(m.page);
        assert(!o.overflow, `overflow ${o.sw}>${o.vw}`);
        const tab = await m.page.$eval('main nav a[aria-current="page"]', (a) => { const r = a.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; });
        assert(tab, 'the current section is scrolled out of view');
      });
    }
    await m.page.close();
    suite.untrack(m);
  } finally {
    await close();
  }
}
