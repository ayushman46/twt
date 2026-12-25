/** AI sorting: turning AI off, removing the key and Stop end sending at once. NVIDIA is answered inside the page, slowly. */
import { join } from 'node:path';
import { launch } from '../lib/browser.mjs';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { clickText, idbAll, overflowReport, setHash, settle } from '../lib/ui.mjs';
import { aiPage } from './ask.mjs';

export const name = 'ai';

const ORGANIZE = 'main [data-setting="organize"]';

/** Settings > AI with every request answered after `ms`; window.__sort counts them. */
async function sortPage(browser, suite, base, opts = {}) {
  const ctx = await aiPage(browser, suite, base, opts);
  await ctx.page.evaluate((ms) => {
    const sort = (window.__sort = { sent: 0, cancelled: 0 });
    window.fetch = (_url, init) => {
      sort.sent++;
      const ids = [...String(init.body).matchAll(/<post id=\\"([^"\\]+)\\">/g)].map((m) => m[1]);
      return new Promise((done, fail) => {
        const timer = setTimeout(() => done(Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ results: ids.map((id) => ({ id, category: 'other', tags: [], summary: '' })) }) } }] })), ms);
        init.signal?.addEventListener('abort', () => (clearTimeout(timer), sort.cancelled++, fail(init.signal.reason)));
      });
    };
  }, 1200);
  await setHash(ctx.page, '#/settings/ai');
  await ctx.page.waitForSelector(ORGANIZE);
  return ctx;
}

/** "Sort everything again", confirmed; resolves once requests are on their way. */
async function start(page) {
  await clickText(page, 'main button', /^(Start|शुरू करें)$/);
  await page.waitForSelector('[role="dialog"], [role="alertdialog"]');
  await clickText(page, '[role="dialog"] button, [role="alertdialog"] button', /again with AI|AI से/);
  await page.waitForFunction(() => window.__sort.sent >= 2, { timeout: 10_000 });
}
const sort = (page) => page.evaluate(() => ({ ...window.__sort }));

/** What was sent stays the same for longer than a whole round takes, and the progress is gone. */
async function ended(page, before) {
  await page.waitForFunction(() => !document.querySelector('[role="progressbar"]'), { timeout: 3000 });
  await sleep(4000);
  const after = await sort(page);
  assertEq(after.sent, before.sent, 'requests after it was ended');
  assert(after.cancelled >= 2, `requests on their way were not cancelled: ${JSON.stringify(after)}`);
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('ai');
  try {
    const ways = [
      ['Turn off', (page) => clickText(page, 'main [data-setting="ai-off"] button', /./)],
      [
        'Remove key',
        async (page) => {
          if (!(await page.$$eval('main button', (l) => l.some((b) => /^Remove key$/.test(b.textContent.trim()))))) await page.click('main [data-ai-option="nvidia"] button');
          await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Remove key'));
          await clickText(page, 'main button', /^Remove key$/);
        },
      ],
    ];
    for (const [label, act] of ways) {
      await suite.check(`${label} during a run: nothing more is sent`, async () => {
        const ctx = await sortPage(browser, suite, base);
        await start(ctx.page);
        const before = await sort(ctx.page);
        await act(ctx.page);
        await ended(ctx.page, before);
        await ctx.page.evaluate(() => localStorage.clear());
        await ctx.page.close();
        suite.untrack(ctx);
      });
    }

    await suite.check('Stop: ends the run, says what was done, and the cursor moves to Organize now', async () => {
      const ctx = await sortPage(browser, suite, base);
      const { page } = ctx;
      await start(page);
      await page.waitForFunction(() => window.__sort.sent >= 4, { timeout: 10_000 });
      await page.screenshot({ path: join(SHOTS_DIR, 'ai-running-dark.png') });
      const before = await sort(page);
      await clickText(page, `${ORGANIZE} button`, /^Stop$/);
      await page.waitForFunction(() => /AI sorting stopped after \d+ posts/.test(document.querySelector('[data-sonner-toast]')?.textContent ?? ''), { timeout: 3000 });
      await ended(page, before);
      assertEq(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Organize now', 'focus after Stop');
      const kept = (await idbAll(page, 'bookmarks')).filter((b) => b.aiAt > Date.now() - 60_000).length;
      assert(kept >= 20, `finished batches kept: ${kept}`);
      await page.evaluate(() => localStorage.clear());
      await page.close();
      suite.untrack(ctx);
    });

    await suite.check('the Stop button beside the progress in the sidebar', async () => {
      const ctx = await sortPage(browser, suite, base);
      await start(ctx.page);
      const before = await sort(ctx.page);
      await ctx.page.click('button[aria-label="Stop AI sorting"]:not(main *)');
      await ended(ctx.page, before);
      await ctx.page.evaluate(() => localStorage.clear());
      await ctx.page.close();
      suite.untrack(ctx);
    });

    for (const [theme, language, name] of [['light', 'en', /Stop AI sorting/], ['dark', 'hi', /AI छंटाई रोकें/]]) {
      await suite.check(`the icon sidebar (${theme} ${language}): progress and Stop while sorting, gone afterwards`, async () => {
        const ctx = await sortPage(browser, suite, base, { viewport: { width: 1100, height: 768 }, theme, language });
        const { page } = ctx;
        assertEq(await page.$$eval('aside [data-ai-run]', (l) => l.length), 0, 'before a run');
        await start(page);
        await setHash(page, '#/library/all');
        const stop = await page.waitForSelector('aside [data-ai-run]', { timeout: 3000 });
        assert(name.test(await stop.evaluate((e) => e.getAttribute('aria-label'))), 'its name');
        await stop.hover();
        await page.waitForSelector('[role="tooltip"]', { timeout: 3000 });
        const tip = await page.$eval('[role="tooltip"]', (e) => e.textContent);
        assert(/\d+/.test(tip) && name.test(tip), `tooltip "${tip}"`);
        await page.waitForFunction(() => parseFloat(document.querySelector('aside [data-ai-run] circle:last-of-type').getAttribute('stroke-dasharray')) > 0, { timeout: 8000 });
        await page.screenshot({ path: join(SHOTS_DIR, `ai-rail-${theme}-${language}.png`) });
        await ended(page, await stop.evaluate((e) => (e.click(), { ...window.__sort })));
        assertEq(await page.$$eval('aside [data-ai-run]', (l) => l.length), 0, 'after Stop');
        await page.evaluate(() => localStorage.clear());
        await page.close();
        suite.untrack(ctx);
      });
    }

    for (const [theme, language] of [['light', 'en'], ['dark', 'hi']]) {
      await suite.check(`390 ${theme} ${language}: what AI is sent, and Stop, fit`, async () => {
        const ctx = await sortPage(browser, suite, base, { viewport: { width: 390, height: 844 }, theme, language });
        const { page } = ctx;
        await start(page);
        await settle(page);
        const o = await overflowReport(page);
        assertEq(o.overflow, false, `overflow ${o.sw}>${o.vw}`);
        assertEq(await page.$$eval('main [data-ai-sent] li', (l) => l.length), 4);
        await page.$eval(ORGANIZE, (e) => e.scrollIntoView({ block: 'center' }));
        await page.screenshot({ path: join(SHOTS_DIR, `ai-390-${theme}-${language}.png`), fullPage: true });
        await page.evaluate(() => localStorage.clear());
        await page.close();
        suite.untrack(ctx);
      });
    }
    await suite.finalStrayErrors();
  } finally {
    await close();
  }
}
