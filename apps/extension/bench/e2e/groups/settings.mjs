/** Settings: search, deep links to a row, the AI tab's honest count, licence re-check races, destructive row apart. */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { idbAll, openApp, overflowReport, setHash } from '../lib/ui.mjs';

export const name = 'settings';
const SECTIONS = ['general', 'categories', 'ai', 'sync', 'data', 'plan', 'about'];

export async function run({ base, suite }) {
  const { browser, close } = await launch('settings');
  try {
    const ctx = suite.track(await newPage(browser, { label: 'settings' }));
    const { page } = ctx;
    await openApp(page, base, { query: 'demo', hash: '#/settings/general' });

    await suite.check('before the first import, Sync & capture offers one sync and an honest time (newcomer-4)', async () => {
      await setHash(page, '#/settings/sync');
      const row = await page.waitForSelector('main [data-setting="sync-quick"]').then((e) => e.evaluate((x) => x.textContent));
      assert(/Sync bookmarks/.test(row) && /minute per 1,000/.test(row), `first sync row says "${row}"`);
      assert(!/seconds/.test(row), 'a first import does not take seconds');
      assert(!(await page.$('main [data-setting="sync-full"]')), 'Full resync is offered before anything was synced');
      assert(await page.$('aside [aria-label="Sync bookmarks"]'), 'the sidebar does not offer the first import');
      // From here on the bookmarks have been synced once: every row is there.
      await openApp(page, base, { query: 'demo&sync=synced', hash: '#/settings/sync' });
      await page.waitForSelector('main [data-setting="sync-full"]');
      assert(/seconds/.test(await page.$eval('main [data-setting="sync-quick"]', (e) => e.textContent)), 'a later sync is the quick one');
      assertEq(await page.$eval('aside [data-sync-status]', (e) => e.textContent), 'Synced 2h', 'sidebar status');
    });

    await suite.check('every row that search can find is on its section', async () => {
      const missing = [];
      for (const s of SECTIONS) {
        await setHash(page, `#/settings/${s}`);
        await page.waitForSelector('main h2');
        const have = await page.$$eval('main [data-setting]', (l) => l.map((e) => e.getAttribute('data-setting')));
        assert(have.length > 0, `no rows on ${s}`);
        // Rows that only exist with AI on, a finished sync or an installed extension are not expected here.
        const need = { general: ['language', 'theme', 'layout', 'density', 'rail', 'gists', 'single-key', 'shortcuts'], categories: ['resort', 'keep-ai', 'add-category', 'categories'], ai: ['ai-pro', 'ai-nvidia'], sync: ['sync-quick', 'sync-full', 'sync-likes', 'mirror', 'toasts', 'page-button'], data: ['export-csv', 'export-md', 'export-zip', 'export-json', 'restore', 'storage', 'delete-all'], plan: ['plans', 'currency', 'license'], about: ['version', 'links'] }[s];
        for (const id of need) if (!have.includes(id)) missing.push(`${s}/${id}`);
      }
      assertEq(missing.join(), '', 'rows without their id');
    });

    await suite.check('search: type, Enter opens the row and focuses its control', async () => {
      await setHash(page, '#/settings/general');
      await page.type('main nav input[type="search"]', 'spreadsheet');
      await page.waitForFunction(() => document.querySelectorAll('main nav li a').length === 1);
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

    await suite.check('"Delete everything" is the last row, in a group of its own', async () => {
      await setHash(page, '#/settings/data');
      const r = await page.$$eval('main [data-setting]', (l) => ({ last: l.at(-1).getAttribute('data-setting'), alone: l.at(-1).parentElement.children.length }));
      assertEq(r.last, 'delete-all', 'last row');
      assertEq(r.alone, 1, 'rows in its group');
    });

    await suite.check('a late licence answer never overwrites a changed key', async () => {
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
        v.settings = { ...v.settings, ai: { ...v.settings?.ai, provider: 'pro' }, license: { key: 'QA-TEST-KEY-0001', status: 'active' } };
        localStorage.setItem(k, JSON.stringify(v));
        location.hash = '#/settings/ai';
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main [data-setting="organize"]');
      const rows = await idbAll(page, 'bookmarks');
      const n = rows.filter((b) => !b.aiAt && !b.partial).length;
      await page.waitForFunction((c) => (document.querySelector('main [data-setting="organize"]')?.textContent ?? '').includes(c ? String(c) : 'organized'), { timeout: 8000 }, n);
      return { data: { waiting: n } };
    });
    await page.close();
    suite.untrack(ctx);

    const m = suite.track(await newPage(browser, { viewport: 'mobile', theme: 'light', label: 'settings:mobile' }));
    await openApp(m.page, base, { query: 'demo', hash: '#/settings/general' });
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
