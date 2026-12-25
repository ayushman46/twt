/** Insights: headlines agree with the data, charts work from the keyboard and as tables, thin data claims nothing. */
import { launch } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { idbAll, idbClear, idbPut, overflowReport, setHash, settle } from '../lib/ui.mjs';
import { demoPage } from './shared.mjs';

export const name = 'insights';

const title = (page, id) => page.$eval(`[data-insight="${id}"] h2`, (e) => e.textContent);
const range = async (page, re) => {
  await page.evaluate((src) => [...document.querySelectorAll('main [role=radio], main button')].find((b) => b.offsetWidth && new RegExp(src, 'i').test(b.textContent)).click(), re.source);
  await settle(page);
};
const asTable = (page, id, on = true) =>
  page.evaluate((s, i) => document.querySelectorAll(`[data-insight="${s}"] [role=radio], [data-insight="${s}"] [aria-pressed]`)[i].click(), id, on ? 1 : 0);
const focused = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));

export async function run({ base, suite }) {
  const { browser, close } = await launch('insights');
  try {
    const { page } = await demoPage(browser, suite, base, { hash: '#/insights', theme: 'light' });

    await suite.check('all time: topics and read share match the library', async () => {
      await range(page, /all time/);
      const rows = await idbAll(page, 'bookmarks');
      const read = rows.filter((b) => b.read).length;
      const t = await title(page, 'read');
      assert(t.includes(String(read)) && t.includes(String(rows.length)), `"${t}", expected ${read} of ${rows.length}`);
      const by = {};
      for (const b of rows) if (b.category !== 'other') by[b.category] = (by[b.category] ?? 0) + 1;
      const top = Math.max(...Object.values(by));
      assert((await title(page, 'topics')).includes(String(top)), 'the topic headline has the wrong count');
    });

    await suite.check('the table adds up to the same posts as the chart', async () => {
      const bars = await page.$$eval('[data-insight=time] [data-col]', (els) => els.length);
      await asTable(page, 'time');
      await page.waitForSelector('[data-insight=time] table');
      const cells = await page.$$eval('[data-insight=time] tbody td:last-child', (els) => els.map((e) => Number(e.textContent.replace(/\D/g, ''))));
      assertEq(cells.length, bars, 'rows and columns');
      assertEq(cells.reduce((a, b) => a + b, 0), (await idbAll(page, 'bookmarks')).length, 'table total');
      await asTable(page, 'time', false);
      await page.waitForSelector('[data-insight=time] svg [data-col]');
    });

    await suite.check('the column chart is one Tab stop walked with the arrow keys', async () => {
      assertEq((await page.$$('[data-insight=time] [data-col][tabindex="0"]')).length, 1, 'tab stops');
      // page.focus() refuses SVG elements.
      await page.evaluate(() => document.querySelector('[data-insight=time] [data-col][tabindex="0"]').focus());
      const last = await focused(page);
      await page.keyboard.press('ArrowLeft');
      assert((await focused(page)) !== last, 'ArrowLeft did not move');
      await page.keyboard.press('End');
      assertEq(await focused(page), last, 'End');
    });

    await suite.check('the week grid is one Tab stop, and every cell can be read', async () => {
      assertEq((await page.$$('[data-insight=when] [data-cell]')).length, 168, 'cells');
      assertEq((await page.$$('[data-insight=when] [data-cell][tabindex="0"]')).length, 1, 'tab stops');
      await page.focus('[data-insight=when] [data-cell][tabindex="0"]');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('End');
      assertEq(await page.evaluate(() => document.activeElement?.dataset.cell), '1-23', 'cell after Down, End');
      const label = await focused(page);
      assert(/\d/.test(label), `cell label "${label}"`);
      const tip = () => page.evaluate(() => !!document.querySelector('[data-insight=when] .pointer-events-none'));
      assert(await tip(), 'no tooltip on focus');
      await page.keyboard.press('Escape');
      assert(!(await tip()), 'Escape left the tooltip up');
    });

    await suite.check('a popular post opens here and Esc gives focus back', async () => {
      const sel = '[data-insight=popular] button[data-id]';
      await page.focus(sel);
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-detail]', { timeout: 5000 });
      await settle(page);
      await page.keyboard.press('Escape');
      await page.waitForFunction((s) => !document.querySelector('[data-detail]') && document.activeElement === document.querySelector(s), { timeout: 5000 }, sel);
    });

    await suite.check('five posts: no pattern is claimed and no week grid is drawn', async () => {
      const rows = (await idbAll(page, 'bookmarks')).sort((a, b) => b.savedAt - a.savedAt).slice(0, 5);
      await idbClear(page, 'bookmarks');
      await idbPut(page, 'bookmarks', rows);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-insight=when] h2', { timeout: 60_000 });
      await settle(page);
      assert(!(await page.$('[data-cell]')), 'week grid drawn for 5 posts');
      const all = (await page.$$eval('[data-insight] h2', (els) => els.map((e) => e.textContent))).join(' | ');
      assert(!/save most|saved most|more than anyone|come up most|most often/i.test(all), all);
    });

    await suite.check('no posts: an empty state, no charts', async () => {
      await idbClear(page, 'bookmarks');
      await setHash(page, '#/home');
      await page.goto(`${base}?x=1#/insights`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main h1', { timeout: 60_000 });
      await settle(page);
      assert(!(await page.$('[data-insight]')), 'sections without posts');
    });

    for (const width of [390, 1024]) {
      const m = await demoPage(browser, suite, base, { hash: '#/insights', viewport: { width, height: 844 }, label: `insights:${width}` });
      await suite.check(`no sideways scroll at ${width}px`, async () => {
        const r = await overflowReport(m.page);
        assert(!r.overflow, JSON.stringify(r));
      });
    }
  } finally {
    await close();
  }
}
