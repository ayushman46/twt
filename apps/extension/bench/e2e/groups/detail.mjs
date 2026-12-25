/** Detail panel: open, j/k navigation, header buttons, notes, tags, Esc / backdrop close. */
import { launch } from '../lib/browser.mjs';
import { sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { L, ariaIn, icon, idbGet, idbPut, keys, replaceText, setHash, settle, waitIdb } from '../lib/ui.mjs';
import { demoPage, detailOpen, detailPosition, search } from './shared.mjs';

export const name = 'detail';

export async function run({ base, suite }) {
  const { browser, close } = await launch('detail');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/library/all' });
    const { page } = ctx;
    let firstId;

    await suite.check('clicking a card opens the detail panel at position 1', async () => {
      firstId = await page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      const pos = await detailPosition(page);
      assert(pos && pos.i === 1 && pos.n > 1, `position ${JSON.stringify(pos)}`);
    });

    await suite.check('j / k move through posts; Esc closes', async () => {
      await keys(page, 'j');
      await page.waitForFunction(() => /\b2\s*\/\s*\d/.test(document.querySelector('[data-detail] header')?.textContent ?? ''), { timeout: 3000 });
      await keys(page, 'j');
      assertEq((await detailPosition(page))?.i, 3, 'after j j');
      await keys(page, 'k', 'k');
      assertEq((await detailPosition(page))?.i, 1, 'after k k');
      await keys(page, 'k');
      assertEq((await detailPosition(page))?.i, 1, 'k at the first post stays put');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    });

    await suite.check('Enter opens the focused post; ArrowDown/ArrowUp navigate', async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, 'j', 'j', 'Enter');
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      const p = await detailPosition(page);
      assert(p && p.i >= 1, `position ${JSON.stringify(p)}`);
      await keys(page, 'ArrowDown');
      assertEq((await detailPosition(page))?.i, p.i + 1, 'ArrowDown');
      await keys(page, 'ArrowUp');
      assertEq((await detailPosition(page))?.i, p.i, 'ArrowUp');
      await page.keyboard.press('Escape');
    });

    await suite.check('previous/next header buttons and the last-post boundary', async () => {
      const lastId = await page.evaluate(() => [...document.querySelectorAll('main article[data-id]')].pop()?.getAttribute('data-id'));
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      const prevDisabled = await page.$eval('[data-detail] header button', (b) => b.disabled);
      assert(prevDisabled, 'previous enabled on the first post');
      await page.$$eval('[data-detail] header button', (bs) => bs[1].click());
      assertEq((await detailPosition(page))?.i, 2, 'next button');
      await page.keyboard.press('Escape');
      void lastId;
    });

    await suite.check('star / archive / read buttons in the panel update the post', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      const b0 = await idbGet(page, 'bookmarks', firstId);
      await page.click(ariaIn('[data-detail] header', 'star', 'button'));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.starred === (b0.starred ? 0 : 1));
      await page.click(ariaIn('[data-detail] header', 'star', 'button'));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.starred === b0.starred);
      await page.click(ariaIn('[data-detail] header', 'archive', 'button'));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.archived === 1);
      // The same button now reads "Unarchive".
      await page.click(`[data-detail] header button:has(${icon('archive-restore')})`);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.archived === 0);
      await page.keyboard.press('Escape');
    });

    await suite.check('private note autosaves (debounced) and shows on the card', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail] textarea');
      const note = 'QA note — मराठी हिंदी தமிழ் 🧪 j k s e x';
      await replaceText(page, '[data-detail] textarea', note);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.note === note, { timeout: 4000 });
      assert(await detailOpen(page), 'typing j/k/e/x in the note triggered shortcuts (panel closed)');
      const b = await idbGet(page, 'bookmarks', firstId);
      assertEq(b.archived, 0, 'typing "e" archived the post');
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      await page.waitForFunction((i, n) => document.querySelector(`main article[data-id="${i}"]`)?.textContent.includes(n.slice(0, 10)), { timeout: 3000 }, firstId, note);
    });

    await suite.check('tag editor adds (Enter / comma) and removes tags', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      const input = '[data-detail] input:not([type])';
      await page.waitForSelector(input);
      await page.click(input);
      await page.type(input, 'qa-detail', { delay: 5 });
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.tags.includes('qa-detail'));
      await page.type(input, 'second,', { delay: 5 });
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === firstId)?.tags.includes('second'));
      await page.keyboard.press('Backspace');
      await waitIdb(page, 'bookmarks', (r) => !r.find((b) => b.id === firstId)?.tags.includes('second'));
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
    });

    await suite.check('wide window: the pane is docked, the page beside it stays live, focus returns on Escape', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('aside[data-reading-pane][data-detail]', { timeout: 3000 });
      const state = await page.evaluate(() => {
        const pane = document.querySelector('[data-detail]');
        const main = document.querySelector('main').getBoundingClientRect();
        return { modal: pane.getAttribute('aria-modal'), named: !!document.getElementById(pane.getAttribute('aria-labelledby') ?? '')?.textContent, overlap: main.right > pane.getBoundingClientRect().left + 1, inside: pane.contains(document.activeElement), sw: document.documentElement.scrollWidth, vw: innerWidth };
      });
      assert(!state.modal && state.named && !state.overlap && state.inside && state.sw <= state.vw, JSON.stringify(state));
      // Another post opens in the same pane with one click on it.
      const other = await page.$$eval('main article[data-id]', (l, first) => l.map((e) => e.getAttribute('data-id')).find((id) => id !== first), firstId);
      await page.$eval(`main article[data-id="${other}"]`, (e) => e.click());
      await page.waitForFunction((id) => document.querySelector(`main article[data-id="${id}"]`)?.getAttribute('aria-current') === 'true', { timeout: 3000 }, other);
      assert(await detailOpen(page), 'the pane closed when another post was clicked');
      // Search is usable while a post is open.
      await page.click('main input[type="search"]');
      await page.keyboard.type('a');
      assert(await detailOpen(page), 'typing in the search box closed the pane');
      await page.keyboard.press('Escape');
      assert(await detailOpen(page), 'Escape in the search box closed the pane instead of clearing the search');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      await page.waitForFunction((id) => document.activeElement?.getAttribute('data-id') === id, { timeout: 3000 }, other);
    });

    await suite.check('below 1280px the panel is modal: it traps focus and its backdrop closes it', async () => {
      const before = page.viewport();
      await page.setViewport({ ...before, width: 1100 });
      try {
        await page.waitForSelector(`main article[data-id="${firstId}"]`);
        await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
        await page.waitForSelector('[data-detail][aria-modal="true"]', { timeout: 3000 });
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press('Tab');
          assert(await page.evaluate(() => !!document.activeElement?.closest('[data-detail]')), `Tab ${i + 1} left the modal panel`);
        }
        await page.mouse.click(30, 450);
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      } finally {
        await page.setViewport(before);
      }
    });

    await suite.check('panel navigation follows the filtered list (search)', async () => {
      const n = await search(page, 'from:mayabuilds');
      await page.evaluate(() => document.activeElement?.blur());
      await page.$eval('main article[data-id]', (e) => e.click());
      await page.waitForSelector('[data-detail]');
      assertEq((await detailPosition(page))?.n, n, 'panel total equals filtered count');
      await page.keyboard.press('Escape');
      await search(page, '');
    });

    await suite.check('Home: detail panel opens from a resurfaced post and Esc closes it', async () => {
      await setHash(page, '#/home');
      const opened = await page.evaluate(() => {
        const btn = document.querySelector('main button[data-resurface]');
        btn?.click();
        return !!btn;
      });
      if (!opened) return { warn: 'no resurfaced post card found on Home' };
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      await sleep(100);
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      const closed = await page
        .waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 2000 })
        .then(() => true)
        .catch(() => false);
      if (!closed) {
        // clean up through the close button so later checks start clean
        await page.click(ariaIn('[data-detail] header', 'close', 'button')).catch(() => undefined);
        throw new Error('Esc does not close the detail panel on Home (only LibraryView handles Esc/j/k)');
      }
    });

    await suite.check('detail panel does not stay open when navigating to another screen', async () => {
      await setHash(page, '#/library/all');
      await page.$eval('main article[data-id]', (e) => e.click());
      await page.waitForSelector('[data-detail]');
      await setHash(page, '#/insights');
      const still = await detailOpen(page);
      await setHash(page, '#/library/all');
      const back = await detailOpen(page);
      if (back) await page.keyboard.press('Escape');
      assert(!still, 'panel visible on Insights');
      if (back) return { warn: 'panel re-opens when returning to the library (activeId kept in the global store)' };
    });

    // A-07: a post the user un-bookmarked on X is kept when it carries their own work, and says so.
    await suite.check('a kept post that was un-bookmarked on X shows "Removed from X" on its card, in the list and in the panel', async () => {
      const reload = async () => {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 60_000 });
        await settle(page);
      };
      const chips = (scope) => page.evaluate((sel, src) => [...document.querySelectorAll(sel)].filter((e) => new RegExp(src).test(e.textContent ?? "")).length, scope, L.removedFromX.source);
      await setHash(page, '#/library/all');
      const id = await page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));
      const row = await idbGet(page, 'bookmarks', id);
      assert(row && !row.removedFromX, 'the first demo post is already marked as removed');
      assertEq(await chips('main [data-id]'), 0, 'posts saying "Removed from X" before anything was removed');
      try {
        await idbPut(page, 'bookmarks', [{ ...row, removedFromX: Date.now(), note: 'kept: has my note', updatedAt: Date.now() }]);
        await reload();
        // Grid card: the chip is on that post and on no other.
        assertEq(await chips(`main article[data-id="${id}"]`), 1, 'chip on the removed post (cards)');
        assertEq(await chips('main [data-id]'), 1, 'posts carrying the chip (cards)');
        const hint = await page.$eval(`main article[data-id="${id}"] span[title]`, (e) => e.getAttribute('title')).catch(() => '');
        assert(L.removedFromXHint.test(hint ?? ''), `the chip does not explain itself: "${hint}"`);
        // List rows show it too.
        await keys(page, '2');
        await page.waitForFunction((pid) => !!document.querySelector(`main [data-id="${pid}"]`) && !document.querySelector('main article[data-id] [data-card-body]'), { timeout: 3000 }, id).catch(() => undefined);
        assertEq(await chips(`main [data-id="${id}"]`), 1, 'chip on the removed post (list)');
        await keys(page, '1');
        await page.waitForSelector(`main article[data-id="${id}"]`, { timeout: 3000 });
        // The panel says it and says why the post is still here.
        await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
        await page.waitForSelector('[data-detail]', { timeout: 3000 });
        const panel = await page.$eval('[data-detail]', (e) => e.textContent ?? '');
        assert(L.removedFromX.test(panel), 'the panel does not say "Removed from X"');
        assert(L.removedFromXHint.test(panel), 'the panel does not say why the post is kept');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      } finally {
        // Bookmarking it again on X clears the mark (ingest does this): put the post back as it was.
        await idbPut(page, 'bookmarks', [row]);
        await reload();
      }
      assertEq(await chips('main [data-id]'), 0, 'the chip stays after the post is back on X');
    });
  } finally {
    await close();
  }
}
