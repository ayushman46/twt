/** Wrapped: the finished year stays reachable around New Year, any year can be picked, the story moves by keyboard, the share image has its real size and no notes. */
import { join } from 'node:path';
import { launch, newPage } from '../lib/browser.mjs';
import { SHOTS_DIR } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { idbAll, idbClear, idbPut, openApp, overflowReport } from '../lib/ui.mjs';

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
    const openInsights = async (p, range) => {
      await p.goto('about:blank');
      await openApp(p, base, { hash: '#/insights' });
      await p.waitForSelector('main [role=radio]');
      await p.evaluate((r) => [...document.querySelectorAll('main [role=radio]')].find((b) => b.offsetWidth && b.textContent.trim().toLowerCase() === r).click(), range);
    };
    const whenOnInsights = async (p) => {
      await openInsights(p, 'all time');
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

    await suite.check('12 months: Wrapped counts the saves Insights counts; one number of interests, and shares of dated saves only', async () => {
      const c = suite.track(await newPage(browser, { label: 'wrapped:12m' }));
      await openApp(c.page, base, { hash: '#/home' });
      const now = new Date();
      const month = (back, day, m = 30) => new Date(now.getFullYear(), now.getMonth() - back, day, 23, m).getTime();
      const cats = [...new Set(demo.map((b) => b.category))].filter((x) => x !== 'other');
      // All at 11 PM: 40 in the last months, 20 in the month that is only partly within 365 days, 12 a year before the 40; then 40 without a save time.
      const dated = [...Array.from({ length: 40 }, (_, i) => month(1 + (i % 5), 1 + (i % 27))), ...Array.from({ length: 20 }, (_, i) => month(12, 28, i)), ...Array.from({ length: 12 }, (_, i) => month(13 + (i % 5), 5, i))];
      const ran = Date.now() - 60_000;
      /** `move` puts the dated saves at other hours of their day. */
      const fill = async (move = () => 0) => {
        await c.page.goto('about:blank');
        await openApp(c.page, base, { hash: '#/home' });
        await idbClear(c.page, 'bookmarks');
        await idbPut(c.page, 'bookmarks', Array.from({ length: dated.length + 40 }, (_, i) => {
          const { sortIndex: _s, ...b } = demo[i % demo.length];
          const at = i < dated.length ? dated[i] - move(i) * 3_600_000 : ran - 1 - i;
          return { ...b, id: String(1000 + i), savedAt: at, capturedAt: i < dated.length ? at : ran, archived: 0, category: i % 11 ? cats[i % cats.length] : 'other' };
        }));
      };
      await fill();
      await openInsights(c.page, '12 months');
      const total = async () => (await c.page.$$eval('[data-insight=time] [data-col]', (e) => e.map((x) => Number(x.getAttribute('aria-label').match(/(\d+)\D*$/)[1])))).reduce((a, b) => a + b, 0);
      assertEq(await total(), 40, 'saves on Insights');
      await c.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      const slides = async (period) => {
        await c.page.goto('about:blank');
        await openApp(c.page, base, { hash: `#/wrapped/${period}` });
        await c.page.waitForSelector(PICKER);
        const out = [];
        for (let i = 0; i < 8; i++) {
          out.push(await c.page.$eval('main [role="group"]', (e) => e.innerText));
          if (await c.page.$('main figure img')) break;
          if (i === 1 || /Night Owl|Polymath/.test(out[i])) await c.page.screenshot({ path: join(SHOTS_DIR, `wrapped-${period}-${i}.png`) });
          await c.page.keyboard.press('ArrowRight');
          await new Promise((r) => setTimeout(r, 250));
        }
        return out;
      };
      const year = await slides('12m');
      assert(year[0].includes('40 saves'), `Wrapped: ${year[0]}`);
      assert(/vs this time last year/.test(year[1]), `compared with: ${year[1]}`);
      const all = (await slides('all')).join('\n');
      const night = /(\d+)% of your saves happened between/.exec(all);
      assert(night, 'no night owl');
      assertEq(night[1], '100', 'share of the dated saves at night');
      await fill((i) => (i * 5) % 24);
      const interests = [...(await slides('12m')).join('\n').matchAll(/(\d+) (?:different )?interests/g)].map((m) => m[1]);
      assertEq(interests.length, 2, 'times the story counts interests');
      assertEq(interests[0], interests[1], 'interests on the cover and in the persona');
      await c.page.close();
      suite.untrack(c);
      return { note: `night ${night[1]}%, ${interests.join()} interests` };
    });
  } finally {
    await close();
  }
}
