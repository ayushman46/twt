/** Recall: one post at a time, the answers and what they promise, undo, shortcuts on and off, the end screen. */
import { launch } from '../lib/browser.mjs';
import { join } from 'node:path';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { axeViolations, clickText, clippedText, idbAll, idbClear, idbPut, openApp, overflowReport, settle } from '../lib/ui.mjs';
import { demoPage, detailOpen, heard, listen } from './shared.mjs';

export const name = 'recall';

const post = (page) => page.evaluate(() => document.querySelector('main article[aria-roledescription]')?.getAttribute('aria-label') ?? null);
/** What a screen reader was last told. */
const said = (page) => page.$eval('[data-recall-said]', (p) => p.textContent);
const progress = (page) => page.evaluate(() => Number(document.querySelector('main [role="progressbar"]')?.getAttribute('aria-valuenow') ?? -1));
const waitProgress = (page, n) => page.waitForFunction((v) => Number(document.querySelector('main [role="progressbar"]')?.getAttribute('aria-valuenow')) === v, { timeout: 8000 }, n);
/** The next post is on screen and its answers take input. */
const answerable = (page) => page.waitForFunction(() => document.querySelector('main article[aria-roledescription]') && !document.querySelector('main [class*="recall-out"]') && [...document.querySelectorAll('main button[aria-keyshortcuts="2"], main button')].some((b) => b.getAttribute('aria-disabled') !== 'true'), { timeout: 8000 });

/** A real reload: going to the address the page already shows would keep the old state in memory. */
async function reopen(page, base) {
  await page.goto('about:blank');
  await openApp(page, base, { query: 'demo', hash: '#/recall' });
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('recall');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/recall' });
    const { page } = ctx;

    await suite.check('opens on one post, with four answers and one suggested', async () => {
      await page.waitForSelector('main article[aria-roledescription]');
      assertEq(await page.$$eval('main article', (a) => a.length), 1, 'posts on screen');
      const answers = await page.$$eval('main [role="group"] button', (b) => b.map((x) => x.textContent.trim()));
      assertEq(answers.length, 4, `answers: ${answers.join(' | ')}`);
      assertEq(await progress(page), 0, 'progress');
    });

    await suite.check('answers are on screen without scrolling (1440 and 1024)', async () => {
      for (const width of [1440, 1024]) {
        await page.setViewport({ width, height: 800 });
        await settle(page);
        const bottom = await page.$eval('main [role="group"]', (g) => g.getBoundingClientRect().bottom);
        assert(bottom <= 800, `answers end at ${bottom} in an 800px window (${width}px wide)`);
      }
      await page.setViewport({ width: 1440, height: 900 });
    });

    await suite.check('each post is read out with its place, author and words; R says it again; the answers are described by it', async () => {
      const card = () => page.evaluate(() => ({ name: document.querySelector('main article h2')?.textContent, words: document.querySelector('main article .text-pretty.text-fg')?.textContent ?? '' }));
      const check = async (n) => {
        const { name, words } = await card();
        assert(name, 'the author is not a heading');
        const heard = await said(page);
        assert(new RegExp(`Card ${n} of \\d+, `).test(heard) && heard.includes(`${name}: `), heard);
        assert(!/https?:/.test(heard) && heard.length < 420, heard);
        if (words) assert(heard.includes(words.replace(/\s+/g, ' ').slice(0, 30)), `${heard} | ${words.slice(0, 60)}`);
        const described = await page.$eval('main [role="group"]', (g) => document.getElementById(g.getAttribute('aria-describedby'))?.textContent);
        assert(described && heard.includes(described), `described by ${described}`);
        return heard;
      };
      const heard = await check(1);
      await answerable(page);
      await page.keyboard.press('r');
      await page.waitForFunction((h) => document.querySelector('[data-recall-said]').textContent !== h, { timeout: 3000 }, heard);
      assertEq((await said(page)).trim(), heard.trim(), 'said again');
      await page.keyboard.press('2');
      await waitProgress(page, 1);
      await answerable(page);
      await check(2);
      await page.keyboard.press('z');
      await waitProgress(page, 0);
      await answerable(page);
    });

    await suite.check('the options button is "Recall options" with an ellipsis, and says how a day is made up', async () => {
      const button = await page.waitForSelector('main [data-page-bar] button[aria-label="Recall options"]:has(svg.lucide-ellipsis)', { timeout: 3000 });
      await button.click();
      await page.waitForFunction(() => /A mix of posts that are due and ones you haven’t gone over yet/.test(document.querySelector('[role="dialog"]')?.textContent ?? ''), { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      await page.evaluate(() => document.activeElement?.blur());
    });

    let first;
    await suite.check('2 answers the post and moves on; Z brings it back', async () => {
      first = await post(page);
      await page.keyboard.press('2');
      await waitProgress(page, 1);
      await answerable(page);
      await page.keyboard.press('z');
      await waitProgress(page, 0);
      await page.waitForFunction((f) => document.querySelector('main article[aria-roledescription]')?.getAttribute('aria-label') === f, { timeout: 5000 }, first);
    });

    await suite.check('Z and Ctrl+Z right after an answer, while it is still being saved, take that answer back', async () => {
      for (const ctrl of [false, true]) {
        await answerable(page);
        await page.evaluate(() => document.activeElement?.blur());
        await page.evaluate((c) => {
          const key = (k, ctrlKey = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey, bubbles: true, cancelable: true }));
          key('2');
          key('z', c);
        }, ctrl);
        await sleep(1500);
        await waitProgress(page, 0);
        assertEq(await post(page), first, ctrl ? 'post after Ctrl+Z' : 'post after Z');
      }
    });

    await suite.check('the answer given keeps an ink ring while its post leaves; a focused answer keeps the accent ring', async () => {
      await answerable(page);
      await page.evaluate(() => {
        window.__chosen = [];
        new MutationObserver(() => {
          const b = document.querySelector('main [data-chosen]');
          if (b && document.querySelector('main [class*="recall-out"]')) window.__chosen.push(b.getAttribute('aria-keyshortcuts'));
        }).observe(document.querySelector('main'), { subtree: true, childList: true, attributes: true });
      });
      await page.keyboard.press('3');
      await waitProgress(page, 1);
      await answerable(page);
      assertEq([...new Set(await page.evaluate(() => window.__chosen))].join(), '3', 'marked answers');
      assert(!(await page.$('main [data-chosen]')), 'still marked on the next post');
      await page.keyboard.press('z');
      await waitProgress(page, 0);
      await answerable(page);
      const ring = await page.evaluate(async () => {
        const [b, other] = document.querySelectorAll('main [role="group"] button');
        const read = async (el) => (await new Promise((r) => setTimeout(r, 250)), getComputedStyle(el).outlineColor);
        const probe = document.body.appendChild(document.createElement('i'));
        const token = (v) => ((probe.style.color = `var(${v})`), getComputedStyle(probe).color);
        b.focus({ focusVisible: true });
        const focus = await read(b);
        other.setAttribute('data-chosen', 'true');
        const chosen = await read(other);
        other.removeAttribute('data-chosen');
        b.blur();
        const rest = await read(b);
        const out = { focus, chosen, rest, accent: token('--accent'), fg: token('--fg') };
        probe.remove();
        return out;
      });
      assertEq(ring.focus, ring.accent, 'focus ring');
      assertEq(ring.chosen, ring.fg, 'chosen ring');
      assertEq(ring.rest, 'rgba(0, 0, 0, 0)', 'ring at rest');
    });

    await suite.check('Ctrl+Z reverses the newest thing done: the answer first, then the star before it', async () => {
      const starred = () => page.$eval('main button[aria-pressed]:has(svg.lucide-star)', (b) => b.getAttribute('aria-pressed'));
      const ctrlZ = async () => {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.down('Control');
        await page.keyboard.press('z');
        await page.keyboard.up('Control');
      };
      await answerable(page);
      const was = await starred();
      await page.click('main button[aria-pressed]:has(svg.lucide-star)');
      const turned = (v) => page.waitForFunction((x) => document.querySelector('main button[aria-pressed]:has(svg.lucide-star)')?.getAttribute('aria-pressed') === x, { timeout: 5000 }, v);
      await turned(was === 'true' ? 'false' : 'true');
      await page.keyboard.press('2');
      await waitProgress(page, 1);
      await answerable(page);
      await ctrlZ();
      await waitProgress(page, 0);
      await answerable(page);
      await turned(was === 'true' ? 'false' : 'true');
      await ctrlZ();
      await turned(was);
    });

    await suite.check('S skips without counting it', async () => {
      const body = () => page.$eval('main article[aria-roledescription]', (a) => a.textContent);
      const before = await body();
      await answerable(page);
      await page.keyboard.press('s');
      await page.waitForFunction((b) => document.querySelector('main article[aria-roledescription]')?.textContent !== b, { timeout: 5000 }, before);
      assertEq(await progress(page), 0, 'progress after a skip');
    });

    await suite.check('N opens a note, which is saved and does not answer the post', async () => {
      await answerable(page);
      await sleep(250);
      await page.keyboard.press('n');
      await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', { timeout: 3000 });
      await page.keyboard.type('note 2 self');
      await page.evaluate(() => document.activeElement.blur());
      const deadline = Date.now() + 5000;
      let saved = false;
      while (!saved && Date.now() < deadline) {
        saved = (await idbAll(page, 'bookmarks')).some((b) => b.note === 'note 2 self');
        if (!saved) await sleep(100);
      }
      assert(saved, 'note not written');
      assertEq(await progress(page), 0, 'typing 2 in a note answered the post');
    });

    await suite.check('a note survives a reload right after the last key', async () => {
      await answerable(page);
      await sleep(250);
      await page.keyboard.press('n');
      await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', { timeout: 3000 });
      await page.keyboard.down('Control');
      await page.keyboard.press('End');
      await page.keyboard.up('Control');
      await page.keyboard.type(' last words');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await answerable(page);
      const deadline = Date.now() + 8000;
      let notes = [];
      while (Date.now() < deadline) {
        notes = (await idbAll(page, 'bookmarks')).map((b) => b.note).filter(Boolean);
        if (notes.some((n) => n.endsWith('last words'))) break;
        await sleep(150);
      }
      assert(notes.some((n) => n.endsWith('last words')), `the note was lost: ${JSON.stringify(notes)}`);
    });

    await suite.check('finishing shows the end screen with what was read, and a post opens from it', async () => {
      const max = Number(await page.$eval('main [role="progressbar"]', (p) => p.getAttribute('aria-valuemax')));
      for (let i = 0; i < max; i++) {
        await answerable(page);
        await sleep(200);
        await page.keyboard.press('2');
        if (i < max - 1) await waitProgress(page, i + 1);
      }
      await page.waitForSelector('#recall-done-title', { timeout: 8000 });
      const ids = await page.$$eval('main li [data-id]', (e) => e.map((x) => x.dataset.id));
      // All of them at once, under what happens to them next: new posts answered "Got it" are back within the week.
      assertEq(ids.length, max, 'posts of today');
      assertEq(await page.$$eval('[data-recall-group]', (g) => g.map((x) => x.querySelector('h3').textContent).join()), 'Coming back soon', 'groups');
      assertEq(await page.evaluate(() => document.activeElement.id), 'recall-done-title', 'focus');
      await page.click(`main [data-id="${ids[0]}"]`);
      await page.waitForFunction(() => !!document.querySelector('[data-detail]'), { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
      assert(!(await detailOpen(page)), 'post still open');
    });

    await suite.check('on the first day, the six days before it are "before you started", not missed', async () => {
      const days = await page.$$eval('main ol li .sr-only', (e) => e.map((x) => x.textContent));
      assertEq(days.length, 7, 'days');
      assertEq(days.filter((d) => /before you started/.test(d)).length, 6, days.join(' | '));
      assert(!days.some((d) => /missed/.test(d)) && /: done$/.test(days[6]), days.join(' | '));
    });

    await suite.check('the last answer can be undone from the end screen, by mouse', async () => {
      await clickText(page, 'main section button', /^Undo “/);
      await page.waitForSelector('main article[aria-roledescription]', { timeout: 5000 });
      await answerable(page);
      await sleep(200);
      await page.keyboard.press('2');
      await page.waitForSelector('#recall-done-title', { timeout: 8000 });
    });

    await suite.check('the end screen survives a reload', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#recall-done-title', { timeout: 15_000 });
    });
    await page.close();
    suite.untrack(ctx);

    await suite.check('1366x768: "Not useful" twice in a row by mouse, and the bar’s Undo stays clear of the message', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', viewport: { width: 1366, height: 768 }, label: 'recall:toast' });
      await c.page.evaluate(() => localStorage.clear());
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]');
      const box = await c.page.$eval('main [role="group"] button:nth-of-type(4)', (b) => b.getBoundingClientRect().toJSON());
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await c.page.mouse.click(x, y);
      await c.page.waitForSelector('[data-sonner-toast]', { timeout: 5000 });
      await sleep(500);
      const covered = await c.page.evaluate(() =>
        [...document.querySelectorAll('main [role="group"] button, main button[aria-keyshortcuts="Z"], main [data-page-bar] button')].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-sonner-toast]');
        }).map((b) => b.textContent || b.getAttribute('aria-label')),
      );
      assertEq(covered.join(), '', 'covered buttons');
      await answerable(c.page);
      await c.page.mouse.click(x, y);
      await waitProgress(c.page, 2);
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('Z after "Not useful" also takes away its message, so no used-up Undo stays on screen', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', viewport: { width: 1366, height: 768 }, label: 'recall:stale-toast' });
      await c.page.evaluate(() => localStorage.clear());
      await reopen(c.page, base);
      await answerable(c.page);
      const shown = (on) => c.page.waitForFunction((v) => [...document.querySelectorAll('[data-sonner-toast]')].some((x) => /Archived/.test(x.textContent)) === v, { timeout: 2500 }, on);
      await c.page.keyboard.press('4');
      await waitProgress(c.page, 1);
      await shown(true);
      await answerable(c.page);
      await c.page.keyboard.press('z');
      await waitProgress(c.page, 0);
      await shown(false);
      await c.page.screenshot({ path: join(SHOTS_DIR, 'recall-after-z.png') });
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('one-key shortcuts off: digits do nothing, keycaps are gone, buttons still answer', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/recall', label: 'recall:keys-off' });
      await c.page.evaluate(() => {
        localStorage.clear();
        localStorage.setItem('__twtdash_preview_storage', JSON.stringify({ settings: { singleKeyShortcuts: false } }));
      });
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]');
      await c.page.keyboard.press('2');
      await sleep(500);
      assertEq(await progress(c.page), 0, 'a digit answered');
      assertEq(await c.page.$$eval('main kbd', (k) => k.length), 0, 'keycaps');
      await c.page.click('main [role="group"] button:nth-of-type(2)');
      await waitProgress(c.page, 1);
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('a plan whose posts are all gone is made again, not called finished', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', label: 'recall:orphans' });
      await c.page.evaluate(() => localStorage.clear());
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]');
      const planned = await c.page.evaluate(() => {
        const KEY = '__twtdash_preview_storage';
        const all = JSON.parse(localStorage.getItem(KEY));
        const key = Object.keys(all).find((k) => Array.isArray(all[k]?.ids) && Array.isArray(all[k]?.reviewed));
        if (!key) return 0;
        all[key].ids = all[key].ids.map((id) => `gone-${id}`);
        localStorage.setItem(KEY, JSON.stringify(all));
        return all[key].ids.length;
      });
      assert(planned > 0, 'no stored plan found');
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]', { timeout: 10_000 });
      await c.page.close();
      suite.untrack(c);
    });

    for (const theme of ['dark', 'light']) {
      await suite.check(`${theme}/390: nothing overflows and all four answers are reachable`, async () => {
        const c = await demoPage(browser, suite, base, { viewport: { width: 390, height: 844 }, theme, hash: '#/home' });
        // Same profile as the checks above: start from a day without a finished session.
        await c.page.evaluate(() => localStorage.clear());
        await reopen(c.page, base);
        await c.page.waitForSelector('main article[aria-roledescription]');
        const o = await overflowReport(c.page);
        assert(!o.overflow, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
        assertEq((await clippedText(c.page, 'main')).length, 0, 'clipped text');
        const box = await c.page.$eval('main [role="group"]', (g) => g.getBoundingClientRect().bottom);
        assert(box <= 844, `answers end at ${box}`);
        const tabs = await c.page.$eval('[data-tab-bar]', (n) => n.getBoundingClientRect().top);
        assert(box <= tabs, `answers end at ${box}, the tab bar starts at ${tabs}`);
        await c.page.close();
        suite.untrack(c);
      });
    }
    /** A phone on a fresh day, in a language. */
    const phone = async (language, viewport, label) => {
      const c = await demoPage(browser, suite, base, { viewport, theme: 'light', hash: '#/home', label });
      await c.page.evaluate((l) => {
        localStorage.clear();
        localStorage.setItem('__twtdash_preview_storage', JSON.stringify({ settings: { language: l } }));
      }, language);
      await reopen(c.page, base);
      await answerable(c.page);
      await sleep(250);
      return c;
    };
    const answersAt = (page) => page.$eval('main [role="group"]', (g) => [g.getBoundingClientRect().top, g.getBoundingClientRect().bottom].map(Math.round).join('-'));

    await suite.check('390: Skip is beside the answers and works, Undo appears, and the answers never move over three posts', async () => {
      const c = await phone('en', { width: 390, height: 844 }, 'recall:phone');
      const { page: p } = c;
      const at = await answersAt(p);
      const button = (re) => p.evaluateHandle((s) => [...document.querySelectorAll('main button')].find((b) => b.getBoundingClientRect().width && new RegExp(s).test(b.textContent.trim())), re.source);
      const skip = (await button(/^Skip/)).asElement();
      assert(skip, 'no Skip button');
      const box = await skip.boundingBox();
      assert(box.height >= 44 && box.y > 844 / 2, `Skip is ${box.height}px tall at ${box.y}`);
      assert(!(await button(/^Undo/)).asElement(), 'Undo before any answer');
      const before = await p.$eval('main article[aria-roledescription]', (a) => a.textContent);
      await skip.click();
      await p.waitForFunction((b) => document.querySelector('main article[aria-roledescription]')?.textContent !== b, { timeout: 5000 }, before);
      await answerable(p);
      assertEq(await progress(p), 0, 'progress after a skip');
      assertEq(await answersAt(p), at, 'answers after a skip');
      for (const n of [1, 2]) {
        await sleep(250);
        await p.click('main [role="group"] button:nth-of-type(2)');
        await waitProgress(p, n);
        await answerable(p);
        await sleep(250);
        assertEq(await answersAt(p), at, `answers on post ${n + 1}`);
      }
      const undo = (await button(/^Undo “Got it”/)).asElement();
      assert(undo, 'no Undo after an answer');
      assert((await undo.boundingBox()).height >= 44, 'Undo is under 44px');
      await undo.click();
      await waitProgress(p, 1);
      await p.close();
      suite.untrack(c);
    });

    await suite.check('ml/360: Skip and Undo share their line without widening the page', async () => {
      const c = await phone('ml', { width: 360, height: 740 }, 'recall:ml');
      await c.page.click('main [role="group"] button:nth-of-type(2)');
      await waitProgress(c.page, 1);
      await answerable(c.page);
      await settle(c.page);
      const o = await overflowReport(c.page);
      assert(!o.overflow, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
      await c.page.close();
      suite.untrack(c);
    });

    for (const [language, width] of [['ta', 360], ['hi', 360], ['bn', 360], ['en', 360], ['hi', 320], ['en', 320]]) {
      await suite.check(`${language}/${width}: no answer overflows its button, and nothing overflows the page`, async () => {
        const c = await phone(language, { width, height: 740 }, `recall:${language}${width}`);
        const over = await c.page.$$eval('main [role="group"] button', (l) => l.flatMap((b) => [...b.querySelectorAll('span')].filter((s) => s.offsetWidth > 1 && (s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().bottom > b.getBoundingClientRect().bottom)).map((s) => s.textContent)));
        assertEq(over.join(' | '), '', 'words outside their button');
        // Four in a row only where every hint keeps to one line; labels of a row stand at one height.
        const rows = await c.page.$$eval('main [role="group"] button', (l) => l.map((b) => {
          const [label, hint] = [...b.querySelectorAll('span.block')];
          return { top: Math.round(b.getBoundingClientRect().top), label: Math.round(label.getBoundingClientRect().top), lines: Math.round(hint.offsetHeight / parseFloat(getComputedStyle(hint).lineHeight)) };
        }));
        if (language !== 'ta') assert(rows.every((r) => r.lines === 1), `a hint wraps: ${JSON.stringify(rows)}`);
        assert(rows.every((r) => rows.filter((x) => x.top === r.top).every((x) => x.label === r.label)), `labels at different heights: ${JSON.stringify(rows)}`);
        const o = await overflowReport(c.page);
        assert(!o.overflow, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
        assertEq((await clippedText(c.page, 'main')).length, 0, 'clipped text');
        const [bottom, tabs] = await c.page.evaluate(() => [document.querySelector('main [role="group"]').getBoundingClientRect().bottom, document.querySelector('[data-tab-bar]').getBoundingClientRect().top]);
        assert(bottom <= tabs, `answers end at ${bottom}, the tab bar starts at ${tabs}`);
        await c.page.close();
        suite.untrack(c);
      });
    }

    await suite.check('1280x800: a single picture is shown whole, in a frame of its own shape at the left edge, above the answers', async () => {
      const c = await phone('en', { width: 1280, height: 800 }, 'recall:picture');
      const { page: p } = c;
      let seen = null;
      for (let i = 0; i < 10 && !seen; i++) {
        await p.waitForFunction(() => [...document.querySelectorAll('main article img')].every((x) => x.complete), { timeout: 8000 });
        await sleep(250);
        seen = await p.evaluate(() => {
          const img = document.querySelector('main [data-recall-picture] button img.object-contain, main [data-recall-picture] a > img');
          if (!img) return null;
          const r = img.getBoundingClientRect();
          const frame = (img.closest('a') ? img : img.closest('button').parentElement).getBoundingClientRect();
          return { bottom: r.bottom, dock: document.querySelector('[data-recall-dock]').getBoundingClientRect().top, shown: r.width / r.height, real: img.naturalWidth / img.naturalHeight, height: r.height, left: frame.left - document.querySelector('main [role="group"]').getBoundingClientRect().left, mat: [frame.width - r.width, frame.height - r.height] };
        });
        if (seen) break;
        await p.keyboard.press('s');
        await answerable(p);
      }
      assert(seen, 'no post with a picture in ten');
      assert(seen.bottom <= seen.dock, `the picture ends at ${seen.bottom}, the answers begin at ${seen.dock}`);
      assert(Math.abs(seen.shown / seen.real - 1) < 0.02, `shape ${seen.shown}, the file is ${seen.real}`);
      assert(Math.abs(seen.left) <= 1 && seen.mat.every((d) => Math.abs(d) <= 1) && seen.height <= 433, `a mat, or not at the left edge, or too tall: ${JSON.stringify(seen)}`);
      await p.screenshot({ path: join(SHOTS_DIR, 'recall-picture.png') });
      await p.close();
      suite.untrack(c);
    });

    await suite.check('pictures of any shape, known or not, keep their place: nothing moves as posts come and go', async () => {
      const c = await phone('en', { width: 1280, height: 800 }, 'recall:shapes');
      const { page: p } = c;
      const planned = await p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('__twtdash_preview_storage'))).find((v) => Array.isArray(v?.ids) && Array.isArray(v?.reviewed)).ids);
      const rows = await idbAll(p, 'bookmarks');
      const photo = 'https://pbs.example/media/x';
      const SHAPES = [
        { media: [{ type: 'photo', url: `${photo}1.png`, width: 900, height: 1600 }] },
        { media: [{ type: 'photo', url: `${photo}2.png`, width: 2400, height: 800 }] },
        { media: [{ type: 'photo', url: `${photo}3.png` }] },
        { media: [{ type: 'video', url: `${photo}4.png`, width: 1280, height: 720, videoUrl: 'https://video.example/x.mp4', durationMs: 42_000 }] },
        { media: [], card: { url: 'https://example.com/a', title: 'A field report', domain: 'example.com', image: `${photo}5.png` } },
        { media: [{ type: 'photo', url: `${photo}6.png`, width: 120, height: 90 }] },
      ];
      const small = { poll: undefined, quoted: undefined, article: undefined, card: undefined, text: 'A few words above a picture, and nothing else.' };
      await idbPut(p, 'bookmarks', SHAPES.map((s, i) => ({ ...rows.find((b) => b.id === planned[i]), ...small, ...s })));
      await p.evaluateOnNewDocument(() => {
        // Every frame: where the post, its picture and what is under it stand. (Chrome's own layout-shift also counts the change from one post to the next.)
        window.__moved = [];
        let last = {};
        const look = () => {
          const post = document.querySelector('main article[aria-roledescription]');
          if (post && !/recall-out/.test(post.className)) {
            const top = post.getBoundingClientRect().top;
            const at = (el) => (el ? Math.round(el.getBoundingClientRect().top - top) : null);
            const picture = post.querySelector('[data-recall-picture]');
            const now = [post.parentElement.offsetTop, post.offsetHeight, at(picture), picture?.offsetHeight, at(picture?.querySelector('a > span')), at([...(picture?.parentElement.children ?? [])].find((x) => x.offsetHeight && picture.compareDocumentPosition(x) & 4))].join();
            if (last.post === post && last.now !== now) window.__moved.push(`${last.now} > ${now}`);
            last = { post, now };
          }
          requestAnimationFrame(look);
        };
        look();
      });
      // Each shape also comes first once, so that its picture is not loaded beforehand.
      for (const start of [0, 2, 4]) {
        await p.evaluate((ids, at) => {
          const KEY = '__twtdash_preview_storage';
          const all = JSON.parse(localStorage.getItem(KEY));
          const key = Object.keys(all).find((k) => Array.isArray(all[k]?.ids) && Array.isArray(all[k]?.reviewed));
          all[key].ids = [...ids.slice(at), ...ids.slice(0, at)];
          localStorage.setItem(KEY, JSON.stringify(all));
        }, planned, start);
        await reopen(p, base);
        for (let i = start; i < SHAPES.length; i++) {
          await answerable(p);
          await p.waitForFunction(() => [...document.querySelectorAll('main article img')].every((x) => x.complete && x.naturalWidth), { timeout: 8000 });
          await sleep(300);
          const got = await p.evaluate(() => {
            const img = document.querySelector('main [data-recall-picture] img');
            const frame = (img.closest('a') ? img : img.closest('button').parentElement).getBoundingClientRect();
            return { w: frame.width, h: frame.height, left: frame.left - document.querySelector('main [role="group"]').getBoundingClientRect().left };
          });
          const m = SHAPES[i].media[0];
          const shape = m?.width ? m.width / m.height : 32 / 20;
          assert(Math.abs(got.w / got.h / shape - 1) < 0.03, `post ${i}, first ${start}: ${JSON.stringify(got)}, its shape is ${shape}`);
          assert(Math.abs(got.left) <= 1 && got.h <= 433, `post ${i}: ${JSON.stringify(got)}`);
          if (m?.width === 120) assert(got.w <= 121, `a small picture is blown up: ${got.w}`);
          if (start === 0) await p.screenshot({ path: join(SHOTS_DIR, `recall-shape-${i}.png`) });
          await p.keyboard.press('s');
          await sleep(200);
        }
        assertEq((await p.evaluate(() => window.__moved)).join(' | '), '', `moved, with post ${start} first`);
      }
      // The measure itself works: something put above a post is noticed.
      await p.evaluate(() => document.querySelector('main article').prepend(Object.assign(document.createElement('div'), { style: 'height:60px' })));
      await p.waitForFunction(() => window.__moved.length > 0, { timeout: 3000 });
      await p.close();
      suite.untrack(c);
    });

    await suite.check('axe finds nothing on Recall, wide and on a phone, light and dark', async () => {
      const bad = [];
      for (const [theme, viewport] of [['light', 'desktop'], ['dark', 'desktop'], ['light', 'mobile'], ['dark', 'mobile']]) {
        const c = await demoPage(browser, suite, base, { hash: '#/home', theme, viewport, label: `recall:axe-${theme}-${viewport}` });
        await c.page.evaluate(() => localStorage.clear());
        await reopen(c.page, base);
        await answerable(c.page);
        // A long post runs on behind the answers of a phone: what is under them is scrolled clear, or its size is that of the part that shows.
        await c.page.evaluate(() => [...document.querySelectorAll('main [data-add-note]')].find((x) => x.offsetWidth)?.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await sleep(250);
        bad.push(...(await axeViolations(c.page, 'main')).map((v) => `${theme} ${viewport} ${v}`));
        await c.page.close();
        suite.untrack(c);
      }
      assert(!bad.length, bad.slice(0, 6).join('; '));
    });

    for (const [width, height] of [[720, 450], [640, 360]]) {
      await suite.check(`${width}x${height} (200% zoom): the post can be read, nothing sticks over it, and the answers follow it`, async () => {
        const c = await phone('en', { width, height }, `recall:zoom${width}`);
        const { page: p } = c;
        // Two whole lines of the words are uncovered on opening.
        const read = await p.evaluate(() => {
          const el = document.querySelector('main article [data-tweet-text], main article .text-pretty.text-fg');
          const line = parseFloat(getComputedStyle(el).lineHeight);
          const box = el.getBoundingClientRect();
          const clear = (y) => y < innerHeight && el.contains(document.elementFromPoint(box.left + 20, y));
          let lines = 0;
          while (lines * line < box.height && clear(box.top + lines * line + 4) && clear(box.top + (lines + 1) * line - 4)) lines++;
          return { lines, of: Math.round(box.height / line), dock: getComputedStyle(document.querySelector('[data-recall-dock]')).position };
        });
        assert(read.lines >= Math.min(2, read.of), `lines that can be read: ${JSON.stringify(read)}`);
        assert(/^(static|relative)$/.test(read.dock), `the answers are ${read.dock}`);
        await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await sleep(200);
        const after = await p.evaluate(() => {
          const g = document.querySelector('main [role="group"]').getBoundingClientRect();
          return { below: g.top >= document.querySelector('main article').getBoundingClientRect().bottom, reach: [...document.querySelectorAll('main [role="group"] button')].every((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }) };
        });
        assert(after.below && after.reach, JSON.stringify(after));
        await p.close();
        suite.untrack(c);
      });
    }

    await suite.check('1024x768: "Add a note" is beside Skip, clear of the answers, on every post', async () => {
      const c = await phone('en', { width: 1024, height: 768 }, 'recall:note');
      const { page: p } = c;
      for (let i = 0; i < 4; i++) {
        const free = await p.evaluate(() => {
          const l = [...document.querySelectorAll('[data-add-note]')].filter((b) => b.offsetWidth);
          return l.map((b) => { const r = b.getBoundingClientRect(); const [mx, my] = [r.x + r.width / 2, r.y + r.height / 2]; return [[r.left + 2, my], [r.right - 2, my], [mx, r.top + 2], [mx, r.bottom - 2]].every(([x, y]) => b.contains(document.elementFromPoint(x, y))); });
        });
        // Posts with a note show the note instead.
        assert(free.length <= 1 && free.every(Boolean) && (free.length || i), `reachable: ${free}`);
        await p.keyboard.press('s');
        await answerable(p);
        await sleep(200);
      }
      await p.close();
      suite.untrack(c);
    });

    await suite.check('a new note closed with Escape or Ctrl+Enter leaves the keyboard on "Edit note"; left empty, on "Add a note"', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/recall', label: 'recall:note-focus' });
      const { page: p } = c;
      const on = () => p.evaluate(() => { const e = document.activeElement; return e === document.body ? 'the page' : (e.getAttribute('aria-label') ?? e.textContent.trim()); });
      const undoNote = async () => {
        await p.keyboard.press('n');
        await p.waitForSelector('main textarea');
        await p.keyboard.down('Control');
        await p.keyboard.press('a');
        await p.keyboard.up('Control');
        await p.keyboard.press('Backspace');
      };
      for (const how of ['Escape', 'Ctrl+Enter', 'empty']) {
        await answerable(p);
        await undoNote();
        if (how !== 'empty') await p.keyboard.type('why I kept this');
        if (how === 'Ctrl+Enter') {
          await p.keyboard.down('Control');
          await p.keyboard.press('Enter');
          await p.keyboard.up('Control');
        } else await p.keyboard.press('Escape');
        await p.waitForFunction(() => !document.querySelector('main textarea'), { timeout: 3000 });
        await sleep(800);
        const at = await on();
        assert(how === 'empty' ? /^Add a note/.test(at) : at === 'Edit note', `${how}: the focus is on ${at}`);
        if (how === 'Escape') {
          await undoNote();
          await p.keyboard.press('Escape');
          await sleep(800);
        }
      }
      await p.close();
      suite.untrack(c);
    });

    await suite.check('undo and "Read tomorrow" are said once, whichever way they are done; the options read no post out until they close', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/recall', label: 'recall:said-once' });
      const { page: p } = c;
      const times = async (re) => (await heard(p)).filter((x) => re.test(x));
      const once = async (re, what) => {
        const l = await times(re);
        assertEq(l.length, 1, `${what}: ${JSON.stringify(await heard(p))}`);
      };
      const back = async (ctrl) => {
        if (ctrl) await p.keyboard.down('Control');
        await p.keyboard.press('z');
        if (ctrl) await p.keyboard.up('Control');
      };
      for (const ctrl of [false, true]) {
        const way = ctrl ? 'Ctrl+Z' : 'Z';
        await answerable(p);
        await p.keyboard.press('2');
        await waitProgress(p, 1);
        await answerable(p);
        await sleep(600);
        await listen(p);
        await back(ctrl);
        await waitProgress(p, 0);
        await answerable(p);
        await sleep(1200);
        await once(/Undid|Undone/, `an answer taken back with ${way}`);
        await once(/Card 1 of/, `the post that came back with ${way}`);

        await listen(p);
        await p.evaluate(() => [...document.querySelectorAll('[data-recall-later]')].find((b) => b.offsetWidth).click());
        await sleep(1500);
        await once(/It comes back tomorrow/, 'read tomorrow');
        await answerable(p);
        await listen(p);
        await back(ctrl);
        await sleep(1500);
        await once(/Undid|Undone/, `read tomorrow taken back with ${way}`);
      }
      await answerable(p);
      await sleep(4000);
      await p.click('main [data-page-bar] button[aria-label="Recall options"]');
      await p.waitForSelector('[role="dialog"] [role="checkbox"]', { timeout: 3000 });
      await listen(p);
      for (let i = 0; i < 3; i++) {
        await p.evaluate((n) => document.querySelectorAll('[role="dialog"] [role="checkbox"][aria-checked="true"]')[n].click(), 0);
        await sleep(700);
      }
      assertEq(JSON.stringify(await times(/Card \d+ of/)), '[]', 'posts read out while options are ticked');
      const was = await p.evaluate(() => document.querySelector('main article h2')?.textContent);
      await p.keyboard.press('Escape');
      await sleep(900);
      const after = await times(/Card \d+ of/);
      assert(after.length <= 1 && (!after.length || after[0].includes(was)), JSON.stringify(after));
      await p.close();
      suite.untrack(c);
    });

    await suite.check('390, touch: the note says nothing of Esc and closes with Done; what was typed is kept', async () => {
      const c = await phone('en', { width: 390, height: 844 }, 'recall:note-touch');
      const { page: p } = c;
      assert(await p.evaluate(() => matchMedia('(hover: none)').matches), 'this Chrome does not emulate touch');
      await p.evaluate(() => [...document.querySelectorAll('[data-add-note]')].find((b) => b.offsetWidth).click());
      await p.waitForSelector('main textarea');
      await p.keyboard.type('from a phone');
      await settle(p);
      const shown = await p.evaluate(() => document.querySelector('main textarea').parentElement.innerText);
      assert(!/Esc/.test(shown) && /Saves as you type/.test(shown), shown);
      await p.screenshot({ path: join(SHOTS_DIR, 'recall-note-touch.png') });
      const done = await p.evaluateHandle(() => [...document.querySelectorAll('main article button')].find((b) => b.offsetWidth && b.textContent.trim() === 'Done'));
      const box = await done.asElement().boundingBox();
      assert(box.height >= 44, `Done is ${box.height}px tall`);
      await done.asElement().tap();
      await p.waitForFunction(() => !document.querySelector('main textarea'), { timeout: 3000 });
      await p.waitForFunction(() => document.querySelector('main article').textContent.includes('from a phone'), { timeout: 5000 });
      assertEq(await progress(p), 0, 'closing the note answered the post');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('"Done with: 1" in Recall options opens the list; Bring back takes the post out of it, Undo puts it back (390)', async () => {
      const c = await phone('en', { width: 390, height: 844 }, 'recall:done-with');
      const { page: p } = c;
      await idbClear(p, 'recall');
      await reopen(p, base);
      await answerable(p);
      await p.keyboard.press('3');
      await waitProgress(p, 1);
      await answerable(p);
      const done = async () => (await idbAll(p, 'recall')).filter((r) => r.state === 'done').length;
      assertEq(await done(), 1, 'retired');
      await p.click('main [data-page-bar] button[aria-label="Recall options"]');
      await clickText(p, '[role="dialog"] button', /^Done with: 1$/);
      await clickText(p, '[role="dialog"] li button', /^Bring back$/);
      await p.waitForFunction(() => /Back in Recall from tomorrow/.test(document.querySelector('[role="dialog"] li')?.textContent ?? ''), { timeout: 3000 });
      assertEq(await done(), 0, 'still retired');
      assertEq((await axeViolations(p, '[role="dialog"]')).join(), '', 'axe');
      await clickText(p, '[role="dialog"] li button', /^Undo$/);
      const deadline = Date.now() + 3000;
      while (!(await done()) && Date.now() < deadline) await sleep(100);
      assertEq(await done(), 1, 'after Undo');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('"Read tomorrow" puts a post off until tomorrow without an answer, and Z brings it back; L opens the link', async () => {
      const c = await phone('en', { width: 1280, height: 800 }, 'recall:later');
      const { page: p } = c;
      const total = () => p.$eval('main [role="progressbar"]', (e) => Number(e.getAttribute('aria-valuemax')));
      const n = await total();
      const first = await p.$eval('main article', (a) => a.textContent);
      await p.click('[data-recall-dock] [data-recall-later]');
      await p.waitForFunction((x) => Number(document.querySelector('main [role="progressbar"]').getAttribute('aria-valuemax')) === x, { timeout: 4000 }, n - 1);
      await answerable(p);
      assertEq(await progress(p), 0, 'counted as an answer');
      const row = (await idbAll(p, 'recall')).find((r) => r.state === 'new');
      assert(row && row.due > Date.now() && row.due < Date.now() + 25 * 3_600_000 && !row.reviews, JSON.stringify(row));
      await p.keyboard.press('z');
      await p.waitForFunction((x) => Number(document.querySelector('main [role="progressbar"]').getAttribute('aria-valuemax')) === x, { timeout: 4000 }, n);
      await answerable(p);
      assertEq(await p.$eval('main article', (a) => a.textContent), first, 'the same post');
      assert(!(await idbAll(p, 'recall')).some((r) => r.id === row.id), 'its card is still there');
      assertEq(await p.$$eval('[data-sonner-toast]:not([data-removed="true"])', (e) => e.length), 0, 'its message stays');
      // All of them put off: nothing is left, and the focus is on the title instead of nowhere.
      for (let i = 0; i < n; i++) {
        await p.click('[data-recall-dock] [data-recall-later]');
        if (i < n - 1) await answerable(p);
        await sleep(200);
      }
      await p.waitForFunction(() => /All caught up/.test(document.querySelector('main').textContent), { timeout: 5000 });
      assertEq(await p.evaluate(() => document.activeElement.tagName), 'H1', 'focus after the last one');
      await p.keyboard.press('z');
      await answerable(p);

      // The post that came back, now with a link.
      const later = new Set((await idbAll(p, 'recall')).map((r) => r.id));
      const id = (await p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('__twtdash_preview_storage'))).find((v) => Array.isArray(v?.ids) && Array.isArray(v?.reviewed)).ids)).find((x) => !later.has(x));
      const b = (await idbAll(p, 'bookmarks')).find((x) => x.id === id);
      await idbPut(p, 'bookmarks', [{ ...b, media: [], poll: undefined, quoted: undefined, article: undefined, card: { url: 'https://example.com/a', title: 'A field report', domain: 'example.com' } }]);
      await reopen(p, base);
      await p.waitForSelector('[data-recall-link]');
      await p.evaluate(() => {
        window.__opened = '';
        document.querySelector('[data-recall-link]').addEventListener('click', (e) => (e.preventDefault(), (window.__opened = e.currentTarget.href)));
      });
      await answerable(p);
      await p.keyboard.press('l');
      assertEq(await p.evaluate(() => window.__opened), 'https://example.com/a', 'L');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('390, touch: a short flick answers, a slow short drag does not, and Undo returns the post from the side it left', async () => {
      const c = await phone('en', { width: 390, height: 844, isMobile: true, hasTouch: true }, 'recall:flick');
      const { page: p } = c;
      const drag = async (by, steps, wait) => {
        const y = await p.$eval('main article', (a) => a.getBoundingClientRect().top + 20);
        await p.touchscreen.touchStart(200, y);
        for (let i = 1; i <= steps; i++) {
          await p.touchscreen.touchMove(200 + (by * i) / steps, y);
          if (wait) await sleep(wait);
        }
        await p.touchscreen.touchEnd();
      };
      await drag(60, 6, 60);
      await sleep(400);
      assertEq(await progress(p), 0, 'a slow drag of 60px answered');
      await p.evaluate(() => {
        window.__in = [];
        new MutationObserver(() => {
          const a = document.querySelector('main article');
          const m = a?.className.match(/recall-in[\w-]*/)?.[0];
          if (m && window.__in.at(-1) !== m) window.__in.push(m);
        }).observe(document.querySelector('main'), { subtree: true, childList: true, attributes: true });
      });
      await drag(60, 3, 0);
      await waitProgress(p, 1);
      await answerable(p);
      await clickText(p, '[data-recall-slot] button', /^Undo/);
      await waitProgress(p, 0);
      await answerable(p);
      assertEq(await p.evaluate(() => window.__in.at(-1)), 'recall-in-right', 'where it came from');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('ml/360 and hi/360: "Add a note" and "Read tomorrow" stay inside the page', async () => {
      for (const language of ['ml', 'hi']) {
        const c = await phone(language, { width: 360, height: 800 }, `recall:later-${language}`);
        assert(!(await overflowReport(c.page)).overflow, language);
        const r = await c.page.$eval('main article [data-recall-later]', (e) => ({ h: e.offsetHeight, right: e.getBoundingClientRect().right }));
        assert(r.h >= 44 && r.right <= 360, JSON.stringify(r));
        await c.page.close();
        suite.untrack(c);
      }
    });

    // Posts seen before show their opening and ask for the rest (E7).
    const OPENING = 'One rule for pricing a small product.';
    const REST = 'Charge for the hour you save, not for the hour you spent, and say so on the page in plain words.';
    const waiting = (p) => p.waitForFunction(() => document.querySelector('main article[data-hidden]') && !document.querySelector('main [class*="recall-out"]'), { timeout: 8000 });
    /** Today's plan with its first `n` posts seen once before. */
    const seenBefore = async (label, viewport, n = 3) => {
      const c = await demoPage(browser, suite, base, { hash: '#/home', label, viewport });
      await idbClear(c.page, 'recall');
      await c.page.evaluate(() => localStorage.clear());
      await reopen(c.page, base);
      await c.page.waitForSelector('main article[aria-roledescription]');
      const plan = await c.page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('__twtdash_preview_storage'))).find((v) => Array.isArray(v?.ids) && Array.isArray(v?.reviewed)).ids);
      const rows = await idbAll(c.page, 'bookmarks');
      const now = Date.now();
      await idbPut(c.page, 'bookmarks', plan.slice(0, n).map((id, i) => ({ ...rows.find((b) => b.id === id), text: `${OPENING} ${REST} (${i})`, lang: 'en', note: i ? '' : 'my own words', media: [], poll: undefined, quoted: undefined, article: undefined, card: { url: 'https://example.com/a', title: 'The secret title', domain: 'example.com' }, updatedAt: now })));
      await idbPut(c.page, 'recall', plan.slice(0, n).map((id) => ({ id, due: now - 86_400_000, interval: 3, ease: 2.2, reps: 1, lapses: 0, state: 'learning', reviews: 1, lastRating: 'good', lastReviewedAt: now - 4 * 86_400_000, firstReviewedAt: now - 4 * 86_400_000 })));
      await reopen(c.page, base);
      await waiting(c.page);
      return c;
    };

    await suite.check('a post seen before shows its opening; nothing on the page or read out gives the rest away; Space shows it', async () => {
      const c = await seenBefore('recall:hidden');
      const { page: p } = c;
      const text = () => p.evaluate(() => document.querySelector('main').textContent + document.querySelector('[data-recall-said]').textContent);
      const before = await text();
      assert(before.includes(OPENING) && before.includes('What was the rest?') && before.includes('You wrote a note on this'), before.slice(0, 400));
      for (const secret of ['Charge for the hour', 'The secret title', 'my own words']) assert(!before.includes(secret), `given away: ${secret}`);
      assert(/One rule for pricing.*What was the rest\?/.test(await said(p)), await said(p));
      const dock = await p.$eval('[data-recall-dock]', (d) => d.offsetHeight);
      for (const k of ['2', '1', 'ArrowRight', 'ArrowLeft']) await p.keyboard.press(k);
      await sleep(300);
      assertEq(await progress(p), 0, 'answered while hidden');
      assert(await p.$('main article[data-hidden]'), 'shown by an answer key');
      await p.keyboard.press('Space');
      await p.waitForFunction(() => !document.querySelector('main article[data-hidden]'), { timeout: 3000 });
      const after = await text();
      for (const x of ['Charge for the hour', 'The secret title', 'my own words']) assert(after.includes(x), `still hidden: ${x}`);
      assertEq(await p.evaluate(() => document.activeElement.getAttribute('role')), 'group', 'focus');
      assertEq(await p.$eval('[data-recall-dock]', (d) => d.offsetHeight), dock, 'the answers moved');
      assertEq((await axeViolations(p, 'main')).join(), '', 'axe');
      // Answered, then taken back: it was just read, so it is not a question again. A reload makes it one.
      await p.keyboard.press('2');
      await waitProgress(p, 1);
      await waiting(p);
      assertEq(await p.evaluate(() => document.activeElement.hasAttribute('data-recall-show')), true, 'focus on "Show the post"');
      await p.keyboard.press('z');
      await waitProgress(p, 0);
      await answerable(p);
      assert(!(await p.$('main article[data-hidden]')), 'hidden again after Undo');
      await reopen(p, base);
      await waiting(p);
      // Skipped: the next one waits too, and nothing of the first flashes by.
      await p.keyboard.press('s');
      await p.waitForFunction(() => /\(1\)/.test(document.querySelector('main article')?.textContent) === false && document.querySelector('main article[data-hidden]'), { timeout: 3000 });
      assertEq(await progress(p), 0, 'progress after a skip');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('skipped from "Show the post" to a post that is not hidden, the focus is on the answers, not lost', async () => {
      const c = await seenBefore('recall:hidden-skip', undefined, 1);
      const { page: p } = c;
      await p.focus('[data-recall-show]');
      await p.keyboard.press('s');
      await p.waitForFunction(() => document.querySelector('main article') && !document.querySelector('main article[data-hidden]') && !document.querySelector('main [class*="recall-out"]'), { timeout: 5000 });
      assertEq(await p.evaluate(() => document.activeElement.getAttribute('role')), 'group', 'focus');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('390: "Show the post" stands where the answers will; a swipe does nothing before it', async () => {
      const c = await seenBefore('recall:hidden-phone', { width: 390, height: 844, isMobile: true, hasTouch: true });
      const { page: p } = c;
      const box = (s) => p.$eval(s, (e) => (({ top, bottom, height }) => ({ top, bottom, height }))(e.getBoundingClientRect()));
      const button = await box('[data-recall-show]');
      const answers = await box('[data-recall-dock] [role="group"]');
      assert(button.height >= 44 && button.top >= answers.top - 1 && button.bottom <= answers.bottom + 1, JSON.stringify({ button, answers }));
      await p.touchscreen.touchStart(300, 300);
      for (let x = 280; x >= 80; x -= 20) await p.touchscreen.touchMove(x, 300);
      await p.touchscreen.touchEnd();
      await sleep(300);
      assertEq(await progress(p), 0, 'a swipe answered a hidden post');
      // Chrome takes a tap this soon after a fling as the end of the fling, not as a press.
      await sleep(1200);
      await p.tap('[data-recall-show]');
      await p.waitForFunction(() => !document.querySelector('main article[data-hidden]'), { timeout: 3000 });
      assert(!(await overflowReport(p)).overflow, 'overflow');
      await p.close();
      suite.untrack(c);
    });

    await suite.check('with "Hide the post until I ask" off, a post seen before is simply shown', async () => {
      const c = await seenBefore('recall:hidden-off');
      const { page: p } = c;
      await p.click('main [data-page-bar] button[aria-label="Recall options"]');
      await p.waitForSelector('[role="switch"][aria-label="Hide the post until I ask"][data-state="checked"]', { timeout: 3000 });
      await p.click('[role="switch"][aria-label="Hide the post until I ask"]');
      await p.waitForFunction(() => !document.querySelector('main article[data-hidden]'), { timeout: 3000 });
      await p.close();
      suite.untrack(c);
    });

    await suite.check('no posts: the title stands where the other screens have theirs', async () => {
      const c = await phone('en', { width: 1280, height: 720 }, 'recall:empty');
      const { page: p } = c;
      await idbClear(p, 'bookmarks');
      const left = async (hash) => {
        await p.goto('about:blank');
        await p.goto(`${base}${hash}`, { waitUntil: 'domcontentloaded' });
        await p.waitForSelector('main [data-page-bar] h1', { timeout: 60_000 });
        await settle(p);
        return Math.round(await p.$eval('main [data-page-bar] h1', (h) => h.getBoundingClientRect().left));
      };
      assertEq(await left('#/recall'), await left('#/shelf'), 'left edge of the title');
      await p.close();
      suite.untrack(c);
    });
    await suite.finalStrayErrors();
  } finally {
    await close();
  }
}
