/** Insights: headlines agree with the data, charts work from the keyboard and as tables, thin data claims nothing. */
import { join } from 'node:path';
import { launch } from '../lib/browser.mjs';
import { SHOTS_DIR } from '../lib/env.mjs';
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

/** Demo hours follow the clock it was loaded at. Every other save on a Tuesday, at any hour: a day stands out, and no time of day. */
const tuesdays = async (page) => {
  const rows = await idbAll(page, 'bookmarks');
  const move = (b, i) => {
    const d = new Date(b.savedAt - 7 * 86_400_000);
    // The rest goes round the week, so that the picture is the same whatever day the test runs on.
    const day = i % 2 ? 2 : (i / 2) % 7;
    d.setDate(d.getDate() + ((day - d.getDay() + 7) % 7));
    return d.setHours((i * 5) % 24, 0, 0, 0);
  };
  await idbPut(page, 'bookmarks', rows.map((b, i) => ({ ...b, savedAt: move(b, i) })));
};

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

    await suite.check('up to 14 columns say their own numbers and draw no scale', async () => {
      await range(page, /12 months/);
      const c = await page.$$eval('[data-insight=time] svg[role=group]', ([svg]) => ({
        values: [...svg.querySelectorAll('text.tabular-nums')].map((x) => x.textContent).join(),
        spoken: [...svg.querySelectorAll('[data-col]')].map((x) => x.getAttribute('aria-label').match(/(\d+)\D*$/)[1]).join(),
        lines: svg.querySelectorAll('line').length,
      }));
      assert(c.values && c.values === c.spoken, `written ${c.values}, spoken ${c.spoken}`);
      assertEq(c.lines, 1, 'lines: only the baseline');
      await range(page, /30 days/);
      assert((await page.$$('[data-insight=time] svg[role=group] line')).length > 1, '30 columns have no scale');
      await range(page, /all time/);
    });

    await suite.check('no number stands on the end of its bar', async () => {
      const at = await page.$$eval('[data-insight=topics] li', (l) =>
        l.map((li) => {
          const [bar, , count] = (li.firstElementChild).children;
          const text = document.createRange();
          text.selectNodeContents(count);
          return Math.round(text.getBoundingClientRect().left - bar.getBoundingClientRect().right);
        }),
      );
      assert(at.length > 3 && at.every((gap) => gap >= 0), `pixels between bars and numbers: ${at.join()}`);
    });

    await suite.check('a row opens the posts of the chosen period, and Back finds that period again', async () => {
      await range(page, /90 days/);
      const from = await page.evaluate(() => location.hash);
      assertEq(from, '#/insights?range=90d', 'address');
      const row = '[data-insight=topics] li a';
      const said = await page.$eval(row, (a) => Number(a.lastElementChild.textContent.replace(/\D/g, '')));
      const to = await page.$eval(row, (a) => a.getAttribute('href'));
      const [, id, day] = /category\/([^?]+)\?q=saved%3A(\d{4}-\d\d-\d\d)$/.exec(to) ?? [];
      assert(day, `link "${to}"`);
      const start = await page.evaluate((d) => new Date(`${d}T00:00`).getTime(), day);
      assertEq((await idbAll(page, 'bookmarks')).filter((b) => b.category === decodeURIComponent(id) && b.savedAt >= start).length, said, 'posts behind the link');
      await page.$eval(row, (a) => a.click());
      await page.waitForFunction(() => location.hash.startsWith('#/library/category/'), { timeout: 5000 });
      await page.evaluate(() => history.back());
      await page.waitForFunction((h) => location.hash === h && document.querySelector('[data-insight=topics] li a'), { timeout: 5000 }, from);
      assertEq(await page.$eval(row, (a) => a.getAttribute('href')), to, 'the first row after Back');
      await range(page, /all time/);
      assert(!(await page.$eval(row, (a) => a.getAttribute('href'))).includes('?'), 'all time is not a search');
    });

    await suite.check('few saves: the week is 56 blocks of three hours with their counts, one Tab stop, every block readable', async () => {
      await tuesdays(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-insight=when] h2', { timeout: 60_000 });
      await range(page, /all time/);
      assertEq((await page.$$('[data-insight=when] [data-cell]')).length, 56, 'cells');
      const off = await page.$$eval('[data-insight=when] [data-cell]', (els) => els.filter((e) => (e.textContent || '0') !== e.getAttribute('aria-label').match(/(\d+)\D*$/)[1]).map((e) => e.getAttribute('aria-label')));
      assertEq(off.join(), '', 'written and spoken counts differ');
      assertEq((await page.$$('[data-insight=when] [data-cell][tabindex="0"]')).length, 1, 'tab stops');
      await page.focus('[data-insight=when] [data-cell][tabindex="0"]');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('End');
      assertEq(await page.evaluate(() => document.activeElement?.dataset.cell), '1-7', 'cell after Down, End');
      const label = await focused(page);
      assert(/^Tuesday 9 PM–12 AM: \d/.test(label.replace(/\s+/g, ' ')), `cell label "${label}"`);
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

    await suite.check('an hour with five saves: the week keeps its 168 hours', async () => {
      const rows = await idbAll(page, 'bookmarks');
      const by = new Map();
      for (const b of rows) {
        const d = new Date(b.savedAt);
        const k = `${d.getDay()}-${d.getHours()}`;
        by.set(k, [...(by.get(k) ?? []), b]);
      }
      const [first] = [...by.values()].sort((a, b) => b.length - a.length);
      const twin = first[0];
      await idbPut(page, 'bookmarks', Array.from({ length: 5 - first.length }, (_, i) => ({ ...twin, id: `9000${i}` })));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-insight=when] h2', { timeout: 60_000 });
      await range(page, /all time/);
      assertEq((await page.$$('[data-insight=when] [data-cell]')).length, 168, 'cells');
    });

    await suite.check('no day or hour stands out: the week is left out, and nothing says that nothing was found', async () => {
      const rows = await idbAll(page, 'bookmarks');
      await idbPut(page, 'bookmarks', rows.map((b, i) => ({ ...b, savedAt: new Date(2026, 5, 1 + (i % 7), (i * 5) % 24).getTime() })));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-insight=topics] h2', { timeout: 60_000 });
      await range(page, /all time/);
      assert(!(await page.$('[data-insight=when]')), 'a week without a pattern is drawn');
      const all = (await page.$$eval('[data-insight] h2', (els) => els.map((e) => e.textContent))).join(' | ');
      assert(!/stands? out|too few|too early/i.test(all), all);
    });

    await suite.check('five posts: no pattern is claimed and no week grid is drawn', async () => {
      const rows = (await idbAll(page, 'bookmarks')).sort((a, b) => b.savedAt - a.savedAt).slice(0, 5);
      await idbClear(page, 'bookmarks');
      await idbPut(page, 'bookmarks', rows);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-insight=topics] h2', { timeout: 60_000 });
      await settle(page);
      assert(!(await page.$('[data-cell]')), 'week grid drawn for 5 posts');
      assert(!(await page.$('[data-insight=time], [data-insight=popular], main [role=radio]')), 'a chart, a ranking or a choice of periods for 5 posts');
      assert(/^5 posts so far/.test(await page.$eval('[data-insights-tiny]', (e) => e.innerText)), 'does not say how many there are');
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
      const buttons = await page.$$eval('main button', (b) => b.filter((x) => x.offsetWidth).map((x) => x.textContent.trim()));
      assert(buttons.some((x) => /^Sync/.test(x)) && buttons.includes('Explore sample data'), `buttons: ${buttons}`);
    });

    for (const language of ['bn', 'ta', 'hi']) {
      const m = await demoPage(browser, suite, base, { hash: '#/insights', viewport: { width: 360, height: 740 }, label: `insights:${language}` });
      await suite.check(`${language}/360: the names of the days keep clear of the first column`, async () => {
        await m.page.evaluate((l) => localStorage.setItem('__twtdash_preview_storage', JSON.stringify({ ...JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}'), settings: { language: l } })), language);
        await tuesdays(m.page);
        await m.page.reload({ waitUntil: 'domcontentloaded' });
        await m.page.waitForSelector('[data-insight=when] [data-day]', { timeout: 60_000 });
        await settle(m.page);
        const gaps = await m.page.$$eval('[data-insight=when] tbody tr', (l) => l.map((r) => Math.round(r.querySelector('[data-cell]').getBoundingClientRect().left - r.querySelector('[data-day]').getBoundingClientRect().right)));
        assert(gaps.length === 7 && gaps.every((g) => g >= 4), `gaps ${gaps}`);
        const o = await overflowReport(m.page);
        assert(!o.overflow, JSON.stringify(o));
        await m.page.$eval('[data-insight=when]', (e) => e.scrollIntoView());
        await m.page.screenshot({ path: join(SHOTS_DIR, `insights-days-${language}.png`) });
      });
      await m.page.close();
      suite.untrack(m);
    }

    await suite.check('320px, a window at 400%: no time range is cut', async () => {
      const m = await demoPage(browser, suite, base, { hash: '#/insights', viewport: { width: 320, height: 640 }, label: 'insights:320' });
      await m.page.waitForSelector('[role="radiogroup"][aria-label="Time range"]');
      const cut = await m.page.$$eval('[role="radiogroup"][aria-label="Time range"]', (l) => l.filter((g) => g.offsetWidth).map((g) => g.scrollWidth - g.clientWidth));
      assertEq(JSON.stringify(cut), '[0]', 'px that are hidden');
      await m.page.close();
      suite.untrack(m);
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
