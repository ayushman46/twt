/** Global keyboard shortcuts: ? help, g-chords, / search focus, keys ignored while typing. */
import { launch } from '../lib/browser.mjs';
import { sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { clickToastAction, hash, idbGet, keys, setHash, settle, waitIdb } from '../lib/ui.mjs';
import { demoPage, detailPosition } from './shared.mjs';

export const name = 'shortcuts';

/** Resolve once the main thread has an idle period (React effects flushed), then a short pause. */
const idle = (page) =>
  page.evaluate(
    () =>
      new Promise((r) => {
        const ric = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 50));
        ric(() => setTimeout(r, 150), { timeout: 1500 });
      }),
  );

const CHORDS = [
  ['h', '#/home'],
  ['a', '#/library/all'],
  ['u', '#/library/unread'],
  ['s', '#/library/starred'],
  ['i', '#/insights'],
  ['c', '#/settings/categories'],
  ['r', '#/recall'],
  ['l', '#/shelf'],
  ['q', '#/ask'],
  ['w', '#/wrapped'],
];

export async function run({ base, suite }) {
  const { browser, close } = await launch('shortcuts');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/home' });
    const { page } = ctx;

    await suite.check('? opens the shortcuts dialog; Esc closes it', async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('?');
      await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"]')].some((d) => d.querySelectorAll('kbd').length > 10), { timeout: 3000 });
      const d = await page.$eval('[role="dialog"]', (x) => ({ rows: x.querySelectorAll('tr').length, groups: [...x.querySelectorAll('h3')].map((h) => h.textContent).join(), top: new Set([...x.querySelectorAll('section')].map((s) => Math.round(s.getBoundingClientRect().left))).size }));
      assertEq(d.rows, 42, 'shortcuts listed');
      assertEq(d.groups, 'Posts,Recall,General,Select several,Go to', 'groups in reading order');
      assertEq(d.top, 2, 'columns');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    for (const [k, target] of CHORDS) {
      await suite.check(`g ${k} → ${target}`, async () => {
        const start = target === '#/home' ? '#/library/all' : '#/home';
        // The chord state lives in an effect that re-subscribes on every page change, so a "g"
        // pressed while the previous route is still committing is dropped. Wait for idle first.
        const attempt = async () => {
          await setHash(page, start, { quiet: 50 });
          await idle(page);
          await page.evaluate(() => document.activeElement?.blur());
          await keys(page, 'g', k);
          return page
            .waitForFunction((h) => location.hash === h, { timeout: 2500 }, target)
            .then(() => true)
            .catch(() => false);
        };
        if (await attempt()) return;
        if (await attempt()) return { note: 'needed a second attempt (chord pressed during a route commit)' };
        throw new Error(`g ${k} did not navigate to ${target} (hash ${await hash(page)})`);
      });
    }

    await suite.check('g-chord expires (g, pause, h does nothing)', async () => {
      await setHash(page, '#/library/all', { quiet: 50 });
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('g');
      await sleep(1200);
      await page.keyboard.press('h');
      await sleep(200);
      assertEq(await hash(page), '#/library/all', 'navigated after the chord timeout');
    });

    await suite.check('/ focuses the library search box', async () => {
      await setHash(page, '#/library/all');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('/');
      const ok = await page.evaluate(() => document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('main'));
      assert(ok, 'search not focused');
      const v = await page.$eval('main input:not([type=file])', (i) => i.value);
      assertEq(v, '', '"/" was typed into the box');
    });

    await suite.check('/ opens the palette where a page has no search field', async () => {
      await setHash(page, '#/insights');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('/');
      await page.waitForSelector('[cmdk-input]', { timeout: 3000 });
      await page.waitForFunction(() => document.activeElement?.matches('[cmdk-input]'), { timeout: 3000 });
      assertEq(await page.$eval('[cmdk-input]', (i) => i.value), '', '"/" was typed into the palette');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[cmdk-input]'), { timeout: 3000 });
      await setHash(page, '#/library/all');
      await page.keyboard.press('/');
    });

    await suite.check('shortcuts are ignored while typing in the search box', async () => {
      await page.keyboard.type('g h 2 ?', { delay: 20 });
      await sleep(200);
      // The address carries the search itself (#/library/all?q=…); the page must not have changed.
      assertEq((await hash(page)).split('?')[0], '#/library/all', 'navigated while typing');
      assertEq(await page.$eval('main input:not([type=file])', (i) => i.value), 'g h 2 ?', 'the keys were not typed into the box');
      const dialog = await page.$('[role="dialog"]');
      assert(!dialog, 'help dialog opened while typing');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    });

    const NEWEST = 'main li button[data-id]';
    const newest = () => page.$$eval(NEWEST, (els) => els.map((e) => e.dataset.id));
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-id'));
    const openId = () => page.$eval('main [data-id][aria-current="true"]', (e) => e.dataset.id);
    const flag = (id, key, on) => waitIdb(page, 'bookmarks', (rows) => !!rows.find((b) => b.id === id)?.[key] === on);

    await suite.check('Home: J, K, S, R and E act on the post that has focus, and Z takes it back', async () => {
      await setHash(page, '#/home');
      const ids = await newest();
      await page.focus(NEWEST);
      await keys(page, 'j', 'j', 'k');
      assertEq(await focused(), ids[1], 'focus after J J K');
      const was = await idbGet(page, 'bookmarks', ids[1]);
      for (const [key, field] of [['s', 'starred'], ['r', 'read']]) {
        await keys(page, key);
        await flag(ids[1], field, !was[field]);
        await keys(page, 'z');
        await flag(ids[1], field, !!was[field]);
      }
      // Right after another letter E would be part of a word.
      await sleep(250);
      await keys(page, 'e');
      await flag(ids[1], 'archived', true);
      await page.waitForFunction((s, id) => !document.querySelector(`${s}[data-id="${id}"]`), { timeout: 5000 }, NEWEST, ids[1]);
      assertEq(await focused(), ids[2], 'focus after E');
      await clickToastAction(page);
      await flag(ids[1], 'archived', false);
    });

    await suite.check('Home: beside an open post J, K and the arrows step, E archives and moves on, N goes to the note', async () => {
      const ids = await newest();
      await page.click(NEWEST);
      await page.waitForSelector('[data-detail]', { timeout: 5000 });
      await settle(page);
      const { i } = await detailPosition(page);
      await keys(page, 'j', 'ArrowDown', 'k');
      await settle(page);
      assertEq((await detailPosition(page)).i, i + 1, 'position after J, Down, K');
      assertEq(await openId(), ids[1], 'open post');
      await keys(page, 'e');
      await flag(ids[1], 'archived', true);
      assertEq(await openId(), ids[2], 'open post after E');
      await keys(page, 'z');
      await flag(ids[1], 'archived', false);
      await keys(page, 'n');
      await page.waitForFunction(() => document.activeElement?.id === 'detail-note', { timeout: 3000 });
      await keys(page, 'e');
      assertEq(await page.$eval('#detail-note', (e) => e.value), 'e', 'a letter in the note is a word');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
      assert(!(await idbGet(page, 'bookmarks', ids[2])).archived, 'E in the note archived the post');
    });

    await suite.check('Home: letters do nothing when no post is open or has focus', async () => {
      const count = async () => (await waitIdb(page, 'bookmarks', (r) => r)).filter((b) => b.archived).length;
      const before = await count();
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, 'e', 's', 'd');
      await sleep(300);
      assertEq(await count(), before, 'archived posts');
    });

    await suite.check('number keys do not switch layouts outside the library', async () => {
      await setHash(page, '#/home');
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, '3');
      await setHash(page, '#/library/all');
      const table = await page.$('main tr[data-id]');
      assert(!table, 'pressing 3 on Home switched the library to table');
    });
  } finally {
    await close();
  }
}
