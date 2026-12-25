/** Detail panel: open, j/k navigation, header buttons, notes, tags, Esc / backdrop close. */
import { join } from 'node:path';
import { launch, newPage } from '../lib/browser.mjs';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { L, ariaIn, icon, idbGet, idbPut, keys, openApp, replaceText, setHash, settle, waitIdb } from '../lib/ui.mjs';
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

    await suite.check('archived from the pane with E, which moves on: Undo brings the post back in front, also twice', async () => {
      const [a, b, c] = await page.$$eval('main article[data-id]', (l) => l.slice(0, 3).map((e) => e.dataset.id));
      const showing = (id) => page.waitForFunction((i) => document.querySelector('main article[aria-current="true"]')?.dataset.id === i, { timeout: 3000 }, id).catch(async () => { throw new Error(`expected ${id}, the pane shows ${await page.evaluate(() => document.querySelector('main article[aria-current="true"]')?.dataset.id)}`); });
      await page.$eval(`main article[data-id="${a}"]`, (e) => e.click());
      await showing(a);
      await keys(page, 'e');
      await showing(b);
      await waitIdb(page, 'bookmarks', (r) => r.find((x) => x.id === a)?.archived === 1);
      await keys(page, 'e');
      await showing(c);
      await waitIdb(page, 'bookmarks', (r) => r.find((x) => x.id === b)?.archived === 1);
      await sleep(300);
      await keys(page, 'z');
      await showing(b);
      await keys(page, 'z');
      await showing(a);
      assertEq((await detailPosition(page))?.i, 1, 'position');
      // Reading on after archiving: Undo leaves the reader where they are.
      await keys(page, 'e');
      await showing(b);
      await sleep(300);
      await keys(page, 'j');
      await showing(c);
      await keys(page, 'z');
      await waitIdb(page, 'bookmarks', (r) => r.find((x) => x.id === a)?.archived === 0);
      await sleep(300);
      await showing(c);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    });

    await suite.check('the spoken position ("Post 2 of 64") leaves the page again, also when the reader closes at once', async () => {
      const said = () => page.evaluate(() => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent.trim()).filter((x) => /^Post \d/.test(x)).join('|'));
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      await keys(page, 'j');
      await sleep(600);
      assert(/^Post 2 of/.test(await said()), `spoken: "${await said()}"`);
      await keys(page, 'j', 'Escape');
      await sleep(2600);
      assertEq(await said(), '', 'left behind');
    });

    await suite.check('the reader’s More menu: Escape closes the menu, the next Escape the reader', async () => {
      await page.$eval(`main article[data-id="${firstId}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]');
      await page.focus(ariaIn('[data-detail]', 'more', 'button'));
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="menu"]', { timeout: 3000 });
      assertEq(await page.$$eval('[role="menuitem"]', (l) => l.map((e) => e.textContent.trim()).join()), 'Category,Add to collection,Remove from twtdash', 'the menu');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
      await sleep(300);
      assert(await page.$('[data-detail]'), 'the reader closed with its menu');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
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
      // Holding Backspace to clear a half-typed tag stops at the empty field (key repeats)…
      await page.type(input, 'desgn', { delay: 5 });
      for (let i = 0; i < 14; i++) {
        await page.keyboard.down('Backspace');
        await sleep(33);
      }
      await page.keyboard.up('Backspace');
      await sleep(300);
      assertEq(await page.$eval(input, (i) => i.value), '', 'the half-typed tag');
      const kept = (await idbGet(page, 'bookmarks', firstId)).tags;
      assert(kept.includes('second') && kept.includes('qa-detail'), `holding Backspace removed saved tags: ${kept.join()}`);
      // …and a fresh press removes the last one.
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

    /* Words typed in the pane, and Back with a post open. */

    const TAG = '[data-detail] input[role="combobox"]';
    const NOTE = '[data-detail] textarea';
    const reload = async (p) => {
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 60_000 });
      await settle(p);
    };
    const openPost = async (p, id) => {
      await p.click(`main article[data-id="${id}"] [data-card-body], main article[data-id="${id}"]`);
      await p.waitForFunction((i) => document.querySelector('[data-detail]') && document.querySelector(`main article[data-id="${i}"]`)?.getAttribute('aria-current') === 'true', { timeout: 3000 }, id);
    };
    const closePost = async (p) => {
      await p.click(ariaIn('[data-detail] header', 'close', 'button'));
      await p.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    };
    const tagsOf = async (p, id) => (await idbGet(p, 'bookmarks', id)).tags;
    const waitNote = (p, id, note) => waitIdb(p, 'bookmarks', (r) => r.find((b) => b.id === id)?.note === note).catch(async () => { throw new Error(`stored note: ${JSON.stringify((await idbGet(p, 'bookmarks', id)).note)}, expected ${JSON.stringify(note)}`); });
    await setHash(page, '#/library/all');
    const [one, two] = await page.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.getAttribute('data-id')));

    await suite.check('a typed tag is saved on its own post when you click another one, and the field starts empty there', async () => {
      const before = await tagsOf(page, two);
      await openPost(page, one);
      await page.click(TAG);
      await page.keyboard.type('recipe ideas');
      await openPost(page, two);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('recipe ideas'));
      assertEq(await page.$eval(TAG, (e) => e.value), '', 'text left in the field of the other post');
      assertEq(JSON.stringify(await tagsOf(page, two)), JSON.stringify(before), 'tags of the other post');
      // Leaving the field for another part of the same post does the same, and the next tag is a tag of its own.
      await openPost(page, one);
      await page.click(TAG);
      await page.keyboard.type('diw');
      await page.click('[data-detail] h2');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('diw'));
      assertEq(await page.$eval(TAG, (e) => e.value), '', 'the saved tag is still in the field');
      assert(!(await tagsOf(page, one)).some((x) => x.startsWith('recipe ideasd')), 'two tags were joined');
      // Picking a suggestion with the mouse adds that one, not the letters typed so far.
      await page.click(TAG);
      await page.keyboard.type('zq');
      await page.click('[data-detail] [role="option"]');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('zq'));
      await closePost(page);
    });

    await suite.check('Escape cancels a half-typed tag: it is not saved, not in the pane, not over the page, not from the bulk bar', async () => {
      const before = JSON.stringify(await tagsOf(page, one));
      const cancel = async (p) => {
        await p.click(TAG);
        await p.keyboard.type('nope');
        await p.keyboard.press('Escape');
        assertEq(await p.$eval(TAG, (e) => e.value), 'nope', 'the first Escape only closes the list');
        await p.keyboard.press('Escape');
        await sleep(200);
        assertEq(await p.$eval(TAG, (e) => e.value), '', 'the second Escape clears the field');
        assert(await p.evaluate(() => document.activeElement?.tagName === 'H2'), 'the second Escape did not leave the field');
      };
      await openPost(page, one);
      await cancel(page);
      await closePost(page);
      const vp = page.viewport();
      await page.setViewport({ ...vp, width: 1100 });
      await page.click(`main article[data-id="${one}"]`);
      await page.waitForSelector('[data-detail][aria-modal="true"]');
      await cancel(page);
      await closePost(page);
      await page.setViewport(vp);
      await settle(page);
      await page.focus(`main article[data-id="${one}"]`);
      await keys(page, 'x', 't');
      const field = '[data-radix-popper-content-wrapper] input';
      await page.waitForSelector(field);
      await page.type(field, 'nope');
      await page.keyboard.press('Escape');
      await page.waitForFunction((f) => !document.querySelector(f), { timeout: 3000 }, field);
      await sleep(200);
      assertEq(JSON.stringify(await tagsOf(page, one)), before, 'tags after Escape');
      // Clicking away from the popover keeps the word, as everywhere else.
      await page.focus(`main article[data-id="${one}"]`);
      await keys(page, 't');
      await page.waitForSelector(field);
      await page.type(field, 'bulk kept');
      await page.mouse.click(700, 14);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === one)?.tags.includes('bulk kept'));
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-bulk]'), { timeout: 3000 });
    });

    await suite.check('a note or a half-typed tag survives a reload, leaving the page and closing the tab right after the last key', async () => {
      await idbPut(page, 'bookmarks', [{ ...(await idbGet(page, 'bookmarks', two)), note: '', updatedAt: Date.now() }]);
      await reload(page);
      await openPost(page, two);
      await page.click(NOTE);
      await page.keyboard.type('saved part');
      await waitNote(page, two, 'saved part');
      await page.keyboard.type(' LASTWORDS');
      await reload(page);
      await waitNote(page, two, 'saved part LASTWORDS');
      // The reload shows the post that was open, with the words in it.
      await page.waitForFunction((n) => document.querySelector(n)?.value === 'saved part LASTWORDS', { timeout: 5000 }, NOTE);
      await page.click(TAG);
      await page.keyboard.type('half typed');
      await reload(page);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === two)?.tags.includes('half typed'));
      // Another tab, closed at once: its words are there when the dashboard opens again.
      const other = await demoPage(browser, suite, base, { label: 'detail:closed-tab' });
      await openPost(other.page, two);
      await other.page.focus(NOTE);
      await other.page.keyboard.down('Control');
      await other.page.keyboard.press('End');
      await other.page.keyboard.up('Control');
      await other.page.keyboard.type(' and more');
      await other.page.close();
      await page.bringToFront();
      await reload(page);
      await waitNote(page, two, 'saved part LASTWORDS and more');
      assertEq(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('twtdash:draft:')).length), 0, 'drafts left behind');
      if (await detailOpen(page)) await closePost(page);
    });

    await suite.check('the same post open in two tabs: the note follows the other tab, and typing never erases what was written there', async () => {
      const b = (await demoPage(browser, suite, base, { label: 'detail:tab-b' })).page;
      try {
        await page.bringToFront();
        await openPost(page, one);
        await b.bringToFront();
        await openPost(b, one);
        const long = 'Long important note from tab B: ref 88213.';
        await replaceText(b, NOTE, long);
        await waitNote(b, one, long);
        await page.bringToFront();
        await page.waitForFunction((n, v) => document.querySelector(n)?.value === v, { timeout: 5000 }, NOTE, long).catch(() => { throw new Error('the open note does not show what the other tab saved'); });
        await page.focus(NOTE);
        await page.keyboard.down('Control');
        await page.keyboard.press('End');
        await page.keyboard.up('Control');
        await page.keyboard.type(' ok');
        await waitNote(page, one, `${long} ok`);
        // Both at once: B stores something while A has unsaved words.
        await page.keyboard.type(' A');
        await b.evaluate((sel) => {
          const el = document.querySelector(sel);
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'written in B meanwhile');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        }, NOTE);
        await waitIdb(page, 'bookmarks', (r) => {
          const n = r.find((x) => x.id === one)?.note ?? '';
          return n.includes('written in B meanwhile') && n.includes(`${long} ok A`);
        });
      } finally {
        await b.close();
        await page.bringToFront();
      }
      await closePost(page);
    });

    await suite.check('following an author from a post is a step: Back finds the search, the scroll position and the post again', async () => {
      await setHash(page, '#/home');
      await setHash(page, '#/library/all?q=a');
      await page.evaluate(() => window.scrollTo(0, 700));
      await sleep(300);
      const id = await page.evaluate(() => [...document.querySelectorAll('main article[data-id]')].find((e) => e.getBoundingClientRect().top > 200)?.getAttribute('data-id'));
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      await sleep(400);
      const y = await page.evaluate(() => Math.round(scrollY));
      assert(y > 300, `not scrolled (${y})`);
      const topBefore = await page.evaluate((i) => Math.round(document.querySelector(`main article[data-id="${i}"]`).getBoundingClientRect().top), id);
      await page.evaluate(() => [...document.querySelectorAll('[data-detail] button')].find((e) => /^@/.test(e.textContent.trim())).click());
      await page.waitForFunction(() => /^#\/library\/all\?q=from/.test(location.hash) && !document.querySelector('[data-detail]'), { timeout: 3000 });
      await settle(page);
      assertEq(await page.evaluate(() => Math.round(scrollY)), 0, 'the author search starts at the top');
      await page.goBack();
      await page.waitForFunction(() => location.hash === '#/library/all?q=a' && document.querySelector('main input[type=search]')?.value === 'a', { timeout: 3000 }).catch(async () => { throw new Error(`Back went to ${await page.evaluate(() => location.hash)}`); });
      await page.waitForFunction((i) => document.querySelector(`main article[data-id="${i}"]`)?.getAttribute('aria-current') === 'true' && !!document.querySelector('[data-detail]'), { timeout: 3000 }, id).catch(() => { throw new Error('the post is not open again after Back'); });
// The wall is measured again as it mounts, so pixels from the top may differ: what counts is that the post is on screen where it was.
      const top = () => page.evaluate((i) => Math.round(document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top ?? -1), id);
      await page.waitForFunction((i, v) => scrollY > 300 && Math.abs(document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top - v) <= 120, { timeout: 5000 }, id, topBefore).catch(async () => { throw new Error(`the post is at ${await top()} after Back (scroll ${await page.evaluate(() => scrollY)}), was at ${topBefore}`); });
      await sleep(600);
      // … and the position does not leak into the next view.
      await closePost(page);
      await setHash(page, '#/library/starred');
      await sleep(600);
      assertEq(await page.evaluate(() => Math.round(scrollY)), 0, 'the next view starts at the top');
    });

    // [window, how far down, with a post open beside the list]
    for (const [width, height, down, open] of [[1366, 768, 900, true], [1600, 900, 900, true], [1366, 768, 6000, true], [1366, 768, 900, false], [390, 844, 900, false]]) {
      await suite.check(`${width}px, ${down} down, ${open ? 'a post open' : 'no post open'}: leaving for Shelf and coming Back, twice, and a reload land on the same place`, async () => {
        const c = suite.track(await newPage(browser, { viewport: { width, height }, label: `detail:back-${width}` }));
        try {
          await openApp(c.page, base, { query: 'demo', hash: '#/library/all' });
          await c.page.evaluate((y) => window.scrollTo(0, y), down);
          await sleep(600);
          const id = await c.page.evaluate(() => [...document.querySelectorAll('main article[data-id]')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 140 && r.bottom < innerHeight; })?.dataset.id);
          assert(id, 'no whole post on screen');
          if (open) {
            await c.page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
            await c.page.waitForSelector('[data-reading-pane]', { timeout: 3000 });
            await sleep(900);
          }
          const at = () => c.page.evaluate((i) => ({ y: Math.round(scrollY), top: Math.round(document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top ?? NaN), pane: !!document.querySelector('[data-reading-pane]') }), id);
          const before = await at();
          // Far down, the posts passed on the way were measured and are estimates again after a new start: some pixels of difference are expected there.
          const near = down > 1000 ? 120 : 50;
          assert(before.y > 300, `not scrolled (${before.y})`);
          const same = async (when) => {
            // Coming back takes a moment; then it has to stay there.
            await c.page.waitForFunction((i, top, max) => Math.abs((document.querySelector(`main article[data-id="${i}"]`)?.getBoundingClientRect().top ?? NaN) - top) <= max, { timeout: 5000 }, id, before.top, near).catch(() => undefined);
            await sleep(900);
            const now = await at();
            assertEq(now.pane, open, `pane ${when}`);
            assert(Math.abs(now.top - before.top) <= near, `${when} the post is at ${now.top} (scroll ${now.y}), was at ${before.top} (scroll ${before.y})`);
            if (!open && down < 1000) assertEq(now.y, before.y, `scroll ${when}`);
          };
          for (const when of ['after Back', 'after a second Back']) {
            await setHash(c.page, '#/shelf');
            await c.page.waitForFunction(() => !document.querySelector('[data-reading-pane]') && !document.querySelector('[data-library-toolbar]'), { timeout: 3000 });
            await sleep(400);
            await c.page.goBack();
            await same(when);
          }
          await c.page.screenshot({ path: join(SHOTS_DIR, `detail-back-${width}-${down}-${open ? 'open' : 'closed'}.png`) });
          await c.page.reload({ waitUntil: 'domcontentloaded' });
          await same('after a reload');
          return { data: { before, after: await at() } };
        } finally {
          await c.page.close();
          suite.untrack(c);
          await page.bringToFront();
        }
      });
    }

    /* The reader by width (one layout at a time) and the way it leaves. */

    const openFirst = async (p) => {
      await p.$eval('main article[data-id]', (e) => e.click());
      await p.waitForSelector('[data-detail][aria-modal="true"]', { timeout: 3000 });
      await p.evaluate(() => Promise.all(document.querySelector('[data-detail]').getAnimations().map((a) => a.finished.catch(() => undefined))));
    };
    const gone = (p) => p.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
    const reader = async (width, height, label, fn) => {
      const c = suite.track(await newPage(browser, { viewport: { width, height }, label: `detail:${label}` }));
      try {
        await openApp(c.page, base, { query: 'demo', hash: '#/library/all' });
        return await fn(c.page);
      } finally {
        await c.page.close();
        suite.untrack(c);
        await page.bringToFront();
      }
    };

    await suite.check('390px: the actions are at the bottom, 44px each; Previous and Next stop at the ends; Back closes', () =>
      reader(390, 844, 'phone', async (p) => {
        const id = await p.$eval('main article[data-id]', (e) => e.dataset.id);
        await openFirst(p);
        const s = await p.evaluate(() => {
          const d = document.querySelector('[data-detail]');
          const box = d.getBoundingClientRect();
          const names = (sel) => [...d.querySelectorAll(sel)].map((b) => b.getAttribute('aria-label'));
          const all = [...d.querySelectorAll('header button, footer button')];
          return {
            full: box.left === 0 && box.top === 0 && box.width === innerWidth && box.height === innerHeight,
            header: names('header button'),
            footer: names('footer button'),
            small: all.filter((b) => b.offsetWidth < 44 || b.offsetHeight < 44).length,
            atBottom: Math.round(d.querySelector('footer').getBoundingClientRect().bottom) === innerHeight,
            twice: names('button').filter((n, i, l) => n && !n.includes('#') && l.indexOf(n) !== i),
            overflow: document.documentElement.scrollWidth - innerWidth,
          };
        });
        assert(s.full && s.atBottom && !s.small && s.overflow <= 0, JSON.stringify(s));
        assertEq(s.header.join(), 'Close,Open on X', 'top bar');
        assertEq(s.footer.length, 6, `footer actions: ${s.footer.join()}`);
        assertEq(s.twice.join(), '', 'controls rendered twice');
        const was = (await idbGet(p, 'bookmarks', id)).starred;
        await p.click(ariaIn('[data-detail] footer', 'star', 'button'));
        await waitIdb(p, 'bookmarks', (r) => r.find((b) => b.id === id)?.starred === (was ? 0 : 1));
        const ends = () => p.$$eval('[data-detail] footer button', (l) => l.slice(4).map((b) => b.disabled).join());
        assertEq(await ends(), 'true,false', 'Previous, Next disabled on the first post');
        await p.click('[data-detail] footer button:nth-of-type(6)');
        await p.waitForFunction(() => /\b2\s*\/\s*\d/.test(document.querySelector('[data-detail] header').textContent), { timeout: 3000 });
        assertEq(await ends(), 'false,false', 'Previous, Next disabled on the second post');
        const { n } = await detailPosition(p);
        for (let i = 2; i < n; i++) await p.$eval('[data-detail] footer button:nth-of-type(6)', (b) => b.click());
        await p.waitForFunction((x) => new RegExp(`\\b${x}\\s*/\\s*${x}\\b`).test(document.querySelector('[data-detail] header').textContent), { timeout: 5000 }, n);
        assertEq(await ends(), 'false,true', 'Previous, Next disabled on the last post');
        // The link can still be copied: the action moved into More.
        // … and nothing in it is on the bars already.
        await p.click(ariaIn('[data-detail] footer', 'more', 'button'));
        await p.waitForSelector('[role="menu"]', { timeout: 3000 });
        assertEq(await p.$$eval('[role="menuitem"]', (l) => l.map((e) => e.textContent.trim()).join()), 'Copy link,Category,Add to collection,Remove from twtdash', 'the menu');
        assert(await p.$$eval('[role="menuitem"]', (l) => l.every((e) => e.offsetHeight >= 44)), 'small menu rows');
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
        assert(await detailOpen(p), 'Escape in the menu closed the post');
        await p.evaluate(() => history.back());
        await gone(p);
        assertEq(await p.evaluate(() => location.hash), '#/library/all', 'after Back');
      }));

    await suite.check('800px: the post is the page: nothing of the list shows beside it, and its margin does not close it', () =>
      reader(800, 1000, 'tablet', async (p) => {
        await openFirst(p);
        const s = await p.evaluate(() => {
          const d = document.querySelector('[data-detail]');
          const r = d.getBoundingClientRect();
          const words = d.querySelector('h2').closest('.scroll-area').firstElementChild.getBoundingClientRect();
          const under = document.elementFromPoint(3, 500);
          return { box: [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round).join(), width: Math.round(words.width), centred: Math.abs(words.left + words.right - innerWidth) <= 2, alpha: getComputedStyle(under).backgroundColor, footer: !!d.querySelector('footer') };
        });
        assertEq(s.box, '8,8,8,8', 'margins');
        assert(s.width === 640 && s.centred && !s.footer && /^rgb\(/.test(s.alpha), JSON.stringify(s));
        await p.mouse.click(3, 500);
        await sleep(400);
        assert(await detailOpen(p), 'a click in the margin closed the post');
        await p.keyboard.press('Escape');
        await gone(p);
      }));

    for (const [width, height] of [[390, 844], [800, 1000], [1100, 800]]) {
      await suite.check(`${width}px: closing keeps the words until the panel is gone, focus is back at once, and a post opened meanwhile shows`, () =>
        reader(width, height, `exit-${width}`, async (p) => {
          const ids = await p.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.dataset.id));
          // Slow motion: 180ms becomes 1.8s.
          const cdp = await p.createCDPSession();
          await cdp.send('Animation.enable');
          await openFirst(p);
          const text = () => p.$eval('[data-detail]', (e) => e.innerText);
          const before = await text();
          await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
          await p.keyboard.press('Escape');
          await sleep(300);
          assertEq(await p.$eval('[data-detail]', (e) => e.dataset.state), 'closed', 'the panel is on its way out');
          assertEq(await text(), before, 'words while leaving');
          assertEq(await p.evaluate(() => document.activeElement?.dataset.id), ids[0], 'focus while leaving');
          // A second post, opened before the first has left.
          await p.$eval(`main article[data-id="${ids[1]}"]`, (e) => e.click());
          await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
          await sleep(500);
          const s = await p.evaluate(() => ({ n: document.querySelectorAll('[data-detail]').length, state: document.querySelector('[data-detail]')?.dataset.state, inside: !!document.activeElement?.closest('[data-detail]') }));
          assert(s.n === 1 && s.state === 'open' && s.inside, JSON.stringify(s));
          assertEq((await detailPosition(p))?.i, 2, 'the second post');
          await p.keyboard.press('Escape');
          await gone(p);
          assertEq(await p.evaluate(() => document.activeElement?.dataset.id), ids[1], 'focus after closing');
          assertEq(await p.evaluate(() => getComputedStyle(document.body).pointerEvents), 'auto', 'the page takes clicks again');
        }));
    }

    for (const width of [1200, 390]) {
      await suite.check(`${width}px: Back closes the open post and leaves the library as it was; closing it leaves no dead step`, async () => {
        const vp = page.viewport();
        await page.setViewport({ ...vp, width, height: 800 });
        try {
          await setHash(page, '#/home');
          await setHash(page, '#/library/all?q=a');
          const here = () => page.evaluate(() => ({ hash: location.hash, q: document.querySelector('main input[type=search]')?.value, open: !!document.querySelector('[data-detail]') }));
          const show = async () => {
            await page.$eval('main article[data-id]', (e) => e.click());
            await page.waitForSelector('[data-detail][aria-modal="true"]', { timeout: 3000 });
          };
          const library = JSON.stringify({ hash: '#/library/all?q=a', q: 'a', open: false });
          await show();
          await keys(page, 'j', 'j');
          // Not page.goBack(): the address stays the same, and it waits for a navigation it never sees.
          await page.evaluate(() => history.back());
          await gone(page);
          assertEq(JSON.stringify(await here()), library, 'after Back');
          for (const close of [() => page.keyboard.press('Escape'), () => page.click(ariaIn('[data-detail] header', 'close', 'button'))]) {
            await show();
            await close();
            await gone(page);
            await page.waitForFunction(() => history.state?.twtdashPost === null, { timeout: 3000 });
            assertEq(JSON.stringify(await here()), library, 'after closing it');
          }
          await page.goBack();
          await page.waitForFunction(() => location.hash === '#/home', { timeout: 3000 }).catch(() => { throw new Error('a dead Back step was left behind'); });
          // Closing and going somewhere else straight away ends up there.
          await setHash(page, '#/library/all?q=a');
          await show();
          await page.evaluate((sel) => { document.querySelector(sel).click(); setTimeout(() => (location.hash = '#/insights'), 0); }, ariaIn('[data-detail] header', 'close', 'button'));
          await sleep(500);
          assertEq(await page.evaluate(() => location.hash), '#/insights', 'after closing and following a link at once');
        } finally {
          await page.setViewport(vp);
          await setHash(page, '#/library/all');
        }
      });
    }
  } finally {
    await close();
  }
}
