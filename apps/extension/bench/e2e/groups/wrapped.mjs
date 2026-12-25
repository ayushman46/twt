/** Wrapped: the finished year stays reachable around New Year, any year can be picked, the story moves by keyboard, the share image has its real size and no notes. */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { idbAll, idbPut, openApp, overflowReport } from '../lib/ui.mjs';

export const name = 'wrapped';
const PICKER = 'main [data-page-bar] select';
const SECRET = 'zebra-private-note';

/** Make the page's clock start at `iso` (it keeps ticking). */
const clockAt = (page, iso) =>
  page.evaluateOnNewDocument((t0) => {
    const Real = Date;
    const shift = t0 - Real.now();
    const now = () => Real.now() + shift;
    window.Date = class extends Real {
      constructor(...a) {
        super(...(a.length ? a : [now()]));
      }
      static now() {
        return now();
      }
    };
  }, Date.parse(iso));

const picker = (page) => page.$eval(PICKER, (s) => ({ value: s.value, options: [...s.options].map((o) => o.value) }));

export async function run({ base, suite }) {
  const { browser, close } = await launch('wrapped');
  try {
    const seed = suite.track(await newPage(browser, { label: 'wrapped:seed' }));
    await openApp(seed.page, base, { query: 'demo', hash: '#/home' });
    const demo = await idbAll(seed.page, 'bookmarks');
    // 24 posts in 2026, 12 in 2025, 3 in January 2027. Local time, noon.
    const at = (y, m, d) => new Date(y, m, d, 12).getTime();
    const dates = [...Array.from({ length: 24 }, (_, i) => at(2026, i % 12, 3 + i)), ...Array.from({ length: 12 }, (_, i) => at(2025, i, 5))];
    await idbPut(seed.page, 'bookmarks', demo.map((b, i) => ({ ...b, savedAt: dates[i % dates.length], archived: 0, note: SECRET, tags: [SECRET], updatedAt: Date.now() })));
    const in2026 = demo.filter((_, i) => i % dates.length < 24).length;
    await seed.page.close();
    suite.untrack(seed);

    for (const [when, year] of [
      ['2026-12-25T12:00:00', '2026'],
      ['2027-01-01T00:30:00', '2026'],
      ['2027-01-31T23:00:00', '2026'],
      ['2027-02-01T09:00:00', '12m'],
    ]) {
      await suite.check(`on ${when.slice(0, 10)} it opens on ${year}, with 2026 and 2025 in the picker`, async () => {
        const ctx = suite.track(await newPage(browser, { label: `wrapped:${when}` }));
        await clockAt(ctx.page, when);
        await openApp(ctx.page, base, { hash: '#/wrapped' });
        await ctx.page.waitForSelector(PICKER);
        const p = await picker(ctx.page);
        assertEq(p.value, year, 'period shown');
        assert(p.options.includes('2026') && p.options.includes('2025'), `years offered: ${p.options}`);
        assertEq(p.options[0], when.slice(0, 4), 'newest year');
        await ctx.page.close();
        suite.untrack(ctx);
      });
    }

    const ctx = suite.track(await newPage(browser, { label: 'wrapped' }));
    const { page } = ctx;
    await clockAt(page, '2027-02-10T12:00:00');
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await openApp(page, base, { hash: '#/wrapped' });
    await page.waitForSelector(PICKER);

    await suite.check('picking 2026 shows that whole year', async () => {
      await page.select(PICKER, '2026');
      await page.waitForFunction(() => document.querySelector('main h2')?.textContent === '2026');
      assert((await page.$eval('main [role="group"]', (e) => e.textContent)).includes(`${in2026} saves`), 'saves on the cover');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => /vs 2025/.test(document.querySelector('main [role="group"]')?.textContent ?? ''), { timeout: 3000 });
    });

    await suite.check('arrow keys reach the share slide; every slide fits its stage', async () => {
      for (let i = 0; i < 10; i++) {
        const o = await overflowReport(page);
        assert(!o.overflow, `slide ${i} overflows`);
        if (await page.$('main figure img')) break;
        await page.keyboard.press('ArrowRight');
        await new Promise((r) => setTimeout(r, 250));
      }
      await page.waitForSelector('main figure img', { timeout: 15_000 });
    });

    await suite.check('the share image is 1080×1350, then 1080×1920, and carries no note or tag', async () => {
      const size = () => page.$eval('main figure img', (i) => `${i.naturalWidth}x${i.naturalHeight}`);
      await page.waitForFunction(() => document.querySelector('main figure img')?.naturalWidth === 1080);
      assertEq(await size(), '1080x1350', 'feed');
      // Everything the card writes goes through fillText.
      await page.evaluate(() => {
        window.__drawn = [];
        const real = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...a) {
          window.__drawn.push(text);
          return real.call(this, text, ...a);
        };
      });
      await page.evaluate(() => [...document.querySelectorAll('main [role="radio"]')].find((b) => /9:16/.test(b.textContent)).click());
      await page.waitForFunction(() => document.querySelector('main figure img')?.naturalHeight === 1920, { timeout: 15_000 });
      const drawn = await page.evaluate(() => window.__drawn);
      assert(drawn.length > 10, 'nothing was drawn');
      assert(!drawn.join(' ').includes('zebra'), 'a private note is on the image');
      assert(drawn.some((x) => x.includes('2026')), 'the image does not name its year');
    });
    await page.close();
    suite.untrack(ctx);

    /** Every slide's words, and what the share image draws. */
    const story = async (p) => {
      await p.evaluateOnNewDocument(() => {
        window.__drawn = [];
        const real = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...a) {
          window.__drawn.push(text);
          return real.call(this, text, ...a);
        };
      });
      await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await p.goto('about:blank');
      await openApp(p, base, { hash: '#/wrapped' });
      await p.waitForSelector(PICKER);
      const words = [];
      for (let i = 0; i < 10; i++) {
        words.push(await p.$eval('main [role="group"]', (e) => e.textContent));
        if (await p.$('main figure img')) break;
        await p.keyboard.press('ArrowRight');
        await new Promise((r) => setTimeout(r, 200));
      }
      await p.waitForSelector('main figure img', { timeout: 15_000 });
      return { words: words.join('\n'), drawn: (await p.evaluate(() => window.__drawn)).join('\n') };
    };
    const whenOnInsights = async (p) => {
      await p.goto('about:blank');
      await openApp(p, base, { hash: '#/insights' });
      await p.waitForSelector('main [role=radio]');
      await p.evaluate(() => [...document.querySelectorAll('main [role=radio]')].find((b) => b.offsetWidth && /all time/i.test(b.textContent)).click());
      await p.waitForSelector('[data-insight=when] h2');
      return p.$eval('[data-insight=when] h2', (e) => e.textContent);
    };

    await suite.check('saves spread over the day: Wrapped says what Insights says, and the image names no hour', async () => {
      const c = suite.track(await newPage(browser, { label: 'wrapped:even' }));
      await openApp(c.page, base, { hash: '#/home' });
      const spread = demo.map((b, i) => ({ ...b, savedAt: new Date(2026, 9, 1 + (i % 28), (i * 5) % 24).getTime(), capturedAt: new Date(2026, 11, 1).getTime(), archived: 0 }));
      await idbPut(c.page, 'bookmarks', spread);
      const title = await whenOnInsights(c.page);
      assertEq(title, 'No day or time of day stands out', 'Insights');
      const { words, drawn } = await story(c.page);
      assert(words.includes(title), 'Wrapped does not say the same');
      assert(!/Your hour is|are for saving|Night Owl/.test(words), 'Wrapped claims a pattern');
      assert(!/peak hour/.test(drawn) && /accounts saved/.test(drawn), 'the image claims an hour');
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('posts without a save time: no year, hour, streak or biggest day is made up', async () => {
      const c = suite.track(await newPage(browser, { label: 'wrapped:undated' }));
      await openApp(c.page, base, { hash: '#/home' });
      const ran = Date.now() - 60_000;
      await idbPut(c.page, 'bookmarks', demo.map(({ sortIndex: _, ...b }, i) => ({ ...b, savedAt: ran - 1 - i, capturedAt: ran, archived: 0 })));
      const { words, drawn } = await story(c.page);
      assertEq((await picker(c.page)).value, 'all', 'period shown');
      assert(words.includes(`X didn’t say when ${demo.length} posts were saved`), 'it does not say so');
      const made = /Your hour|are for saving|Night Owl|Early Bird|Weekend Scholar|in a row|biggest day|biggest month|a day\.|a week\.|days with a save/.exec(words);
      assert(!made, `made up: ${made}`);
      assert(!/peak hour|day streak/.test(drawn), 'the image claims a time');
      await c.page.close();
      suite.untrack(c);
    });
  } finally {
    await close();
  }
}
