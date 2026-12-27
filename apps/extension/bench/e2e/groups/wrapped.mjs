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
    // 24 posts in 2026, 12 in 2025, 3 in January 2027. Local time, noon; stored a day later, or on the day itself they would look imported, with no known save time.
    const at = (y, m, d) => new Date(y, m, d, 12).getTime();
    const dates = [...Array.from({ length: 24 }, (_, i) => at(2026, i % 12, 3 + i)), ...Array.from({ length: 12 }, (_, i) => at(2025, i, 5))];
    await idbPut(seed.page, 'bookmarks', demo.map((b, i) => ({ ...b, savedAt: dates[i % dates.length], capturedAt: dates[i % dates.length] + 86_400_000, archived: 0, note: SECRET, tags: [SECRET], updatedAt: Date.now() })));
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

    for (const [name, viewport] of [['1440×900', { width: 1440, height: 900 }], ['1280×720', { width: 1280, height: 720 }], ['1024×600', { width: 1024, height: 600 }], ['390×844', { width: 390, height: 844 }]]) {
      await suite.check(`${name}: the cover shows its last line, the year grid only where it fits`, async () => {
        const c = suite.track(await newPage(browser, { viewport, label: `wrapped:${name}` }));
        await clockAt(c.page, '2026-12-25T12:00:00');
        await openApp(c.page, base, { hash: '#/wrapped/2026' });
        await c.page.waitForSelector(PICKER);
        await new Promise((r) => setTimeout(r, 900));
        const stage = () => c.page.evaluate(() => {
          const s = document.querySelector('[data-stage-scroll]');
          const tabs = document.querySelector('[data-tab-bar]');
          const box = s.closest('section').getBoundingClientRect();
          return {
            over: s.scrollHeight - s.clientHeight,
            last: Math.round(document.querySelector('main [role="group"]').firstElementChild.lastElementChild.getBoundingClientRect().bottom - s.getBoundingClientRect().bottom),
            grid: !!document.querySelector('[data-year-grid]'),
            days: document.querySelectorAll('[data-year-grid] [data-day]').length,
            under: tabs?.offsetHeight ? Math.round(box.bottom - tabs.getBoundingClientRect().top) : 0,
          };
        });
        const cover = await stage();
        assert(cover.over <= 0 && cover.last <= 0, JSON.stringify(cover));
        assert(cover.under <= 1, `the stage goes ${cover.under}px under the tab bar`);
        if (viewport.width < 640) assert(!cover.grid, 'year grid on a phone');
        if (viewport.height === 900) assert(cover.grid, 'no year grid with room for it');
        // 1 January to 25 December 2026.
        if (cover.grid) assertEq(cover.days, 359, 'days drawn');
        await c.page.evaluate(() => document.activeElement?.blur());
        for (let i = 1; i < 10 && !(await c.page.$('main figure img')); i++) {
          await c.page.keyboard.press('ArrowRight');
          await new Promise((r) => setTimeout(r, 700));
          const o = await stage();
          // The share slide may scroll; the others have to fit.
          if (!(await c.page.$('main figure img'))) assert(o.over <= 0, `slide ${i + 1}: ${o.over}px too tall`);
        }
        await c.page.close();
        suite.untrack(c);
        return { note: cover.grid ? 'with grid' : 'no grid' };
      });
    }

    await suite.check('the story waits while the mouse is on a chart column, and goes on after', async () => {
      const c = suite.track(await newPage(browser, { viewport: { width: 1280, height: 720 }, label: 'wrapped:inspect' }));
      await clockAt(c.page, '2026-12-25T12:00:00');
      await openApp(c.page, base, { hash: '#/wrapped/2026' });
      await c.page.waitForSelector(PICKER);
      await c.page.bringToFront();
      await c.page.evaluate(() => document.activeElement?.blur());
      await c.page.keyboard.press('ArrowRight');
      await c.page.waitForSelector('main [role="group"] [data-col]');
      const progress = (state) => c.page.waitForFunction((s) => document.querySelector('main section [style*="wr-progress"]')?.style.animationPlayState === s, { timeout: 3000 }, state);
      await progress('running');
      await c.page.hover('main [role="group"] [data-col]');
      await progress('paused');
      await c.page.hover('main section footer');
      await progress('running');
      await c.page.close();
      suite.untrack(c);
    });

    for (const [name, viewport] of [['640×360', { width: 640, height: 360 }], ['720×450', { width: 720, height: 450 }], ['320×256', { width: 320, height: 256 }]]) {
      await suite.check(`${name} (a zoomed window): the slide buttons stay above the tab bar, the slide scrolls`, async () => {
        const c = suite.track(await newPage(browser, { viewport, label: `wrapped:${name}` }));
        await openApp(c.page, base, { hash: '#/wrapped/all' });
        await c.page.waitForSelector(PICKER);
        await c.page.evaluate(() => document.activeElement?.blur());
        for (let i = 1; i < 10; i++) {
          const past = await c.page.evaluate(() => {
            // In a very short window the tab bar is the first line of the page: the buttons end with the window.
            const tabs = document.querySelector('[data-tab-bar]').getBoundingClientRect().top;
            return Math.round(document.querySelector('main section footer').getBoundingClientRect().bottom - (tabs > innerHeight / 2 ? tabs : innerHeight));
          });
          assert(past <= 0, `slide ${i}: the buttons go ${past}px under the tab bar`);
          if (await c.page.$('main figure img')) break;
          await c.page.keyboard.press('ArrowRight');
          await new Promise((r) => setTimeout(r, 150));
        }
        await c.page.keyboard.press('ArrowDown');
        await c.page.waitForFunction(() => document.querySelector('[data-stage-scroll]').scrollTop > 0, { timeout: 3000 });
        await c.page.close();
        suite.untrack(c);
      });
    }

    // English last: the language is kept for the checks after these.
    for (const language of ['hi', 'en']) {
      await suite.check(`${language}: day labels under their bars, one fact is a sentence, the image keeps the left edge, archived posts are named`, async () => {
        const c = suite.track(await newPage(browser, { viewport: { width: 1440, height: 900 }, label: `wrapped:details:${language}` }));
        await c.page.evaluateOnNewDocument((l) => {
          const KEY = '__twtdash_preview_storage';
          const cur = JSON.parse(localStorage.getItem(KEY) ?? '{}');
          localStorage.setItem(KEY, JSON.stringify({ ...cur, settings: { ...(cur.settings ?? {}), language: l } }));
        }, language);
        await openApp(c.page, base, { hash: '#/home' });
        // The untouched sample library, with two posts archived.
        await idbPut(c.page, 'bookmarks', demo.map((b, i) => ({ ...b, archived: i < 2 ? 1 : 0 })));
        await c.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        await c.page.goto('about:blank');
        await openApp(c.page, base, { hash: '#/wrapped/all' });
        await c.page.waitForSelector(PICKER);
        await c.page.evaluate(() => document.activeElement?.blur());
        const named = language === 'hi' ? /आर्काइव की हुई 2 पोस्ट/ : /Includes 2 archived posts/;
        let days = 0;
        let persona = false;
        for (let i = 0; i < 10; i++) {
          const o = await c.page.evaluate(() => {
            const g = document.querySelector('main [role="group"]');
            const svg = [...g.querySelectorAll('figure svg')].find((s) => s.querySelectorAll('[data-col]').length === 7);
            const mid = (e) => (({ left, right }) => (left + right) / 2)(e.getBoundingClientRect());
            return { text: g.innerText, items: g.querySelectorAll('ul li').length, off: svg ? [...svg.querySelectorAll(':scope > g')].map((x) => Math.abs(mid(x.querySelector('text')) - mid(x.querySelector('[data-col]')))) : [] };
          });
          if (i < 2) assert(named.test(o.text), `slide ${i + 1} does not name the archived posts: ${o.text}`);
          if (o.off.length) {
            days = o.off.length;
            assert(Math.max(...o.off) < 1.5, `day labels off by ${o.off.map((x) => x.toFixed(1))}`);
          }
          if (/Polymath|हरफ़नमौला/.test(o.text) && !(await c.page.$('main figure img'))) {
            persona = true;
            assert(o.items !== 1, 'a numbered list of one');
          }
          if (await c.page.$('main figure img')) break;
          await c.page.keyboard.press('ArrowRight');
          await new Promise((r) => setTimeout(r, 250));
        }
        assertEq(days, 7, 'day labels seen');
        assert(persona, 'no persona slide seen');
        const left = await c.page.evaluate(() => ['main [role="group"] h2', 'main figure img'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left)));
        assert(Math.abs(left[0] - left[1]) <= 1, `heading at ${left[0]}, image at ${left[1]}`);
        await c.page.close();
        suite.untrack(c);
      });
    }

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
    await suite.check('forced colours: the headline has no plate behind it, and days with saves stand out in the year', async () => {
      const c = suite.track(await newPage(browser, { label: 'wrapped:forced' }));
      const cdp = await c.page.createCDPSession();
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
      await openApp(c.page, base, { hash: '#/wrapped' });
      await c.page.waitForSelector(PICKER);
      assertEq(await c.page.$eval('main [role="group"] h2', (e) => getComputedStyle(e).forcedColorAdjust), 'none', 'headline');
      let days = null;
      for (let i = 0; i < 10 && !days; i++) {
        days = await c.page.evaluate(() => {
          const cells = [...document.querySelectorAll('main [data-day]')];
          return cells.length ? { colours: [...new Set(cells.map((e) => getComputedStyle(e).backgroundColor))], page: getComputedStyle(document.body).backgroundColor } : null;
        });
        await c.page.keyboard.press('ArrowRight');
        await new Promise((r) => setTimeout(r, 200));
      }
      assert(days, 'no year grid seen');
      assertEq(days.colours.length, 2, `two kinds of day: ${days.colours} on ${days.page}`);
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('saves spread over the day: Insights names no time, Wrapped says that none stands out, and the image names no hour', async () => {
      const c = suite.track(await newPage(browser, { label: 'wrapped:even' }));
      await openApp(c.page, base, { hash: '#/home' });
      const spread = demo.map((b, i) => ({ ...b, savedAt: new Date(2026, 9, 1 + (i % 28), (i * 5) % 24).getTime(), capturedAt: new Date(2026, 11, 1).getTime(), archived: 0 }));
      await idbPut(c.page, 'bookmarks', spread);
      // Insights has nothing to say about it, so it leaves the section out. The rest of the page is there.
      await openInsights(c.page, 'all time');
      await c.page.waitForSelector('[data-insight=topics] h2');
      assert(!(await c.page.$('[data-insight=when]')), 'Insights names a day or a time');
      const { words, drawn } = await story(c.page);
      assert(words.includes('No day or time of day stands out'), 'Wrapped does not say the same');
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
      assert(words.includes(`${demo.length} posts have no save date`), 'it does not say so');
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
      const told = (await slides('12m')).join('\n');
      assert(!/categor(?:y|ies) in all/.test(told), 'a second count, of categories');
      const interests = [...told.matchAll(/(\d+) (?:different )?interests/g)].map((m) => m[1]);
      assert(interests.length >= 2, 'the cover and the persona count interests');
      assertEq(new Set(interests).size, 1, `numbers of interests: ${interests}`);
      await c.page.close();
      suite.untrack(c);
      return { note: `night ${night[1]}%, ${interests.join()} interests` };
    });
  } finally {
    await close();
  }
}
