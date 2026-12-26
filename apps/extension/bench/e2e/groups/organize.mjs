/** Collections (create / rename / add posts / delete) and categories (create / edit / toggle / delete). */
import { launch } from '../lib/browser.mjs';
import { join } from 'node:path';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { L, aria, ariaIn, clickText, clickToastAction, dismissToasts, icon, idbAll, openNewCollection, readCount, replaceText, setHash, settle, waitIdb } from '../lib/ui.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { demoPage, stableCount } from './shared.mjs';

export const name = 'organize';

async function fillDialogName(page, value) {
  await page.waitForSelector('[role="dialog"] form input', { timeout: 3000 });
  await replaceText(page, '[role="dialog"] form input', value);
}

async function ctrlZ(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('organize');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/library/all' });
    const { page } = ctx;
    let col;

    // ------------------------------------------------------------ collections
    await suite.check('create a collection from the sidebar → navigates to it', async () => {
      assertEq(await openNewCollection(page), 'row', 'with no collection, New collection is one labelled row and there is no plus');
      await fillDialogName(page, 'QA 🧪 Reading — पढ़ना');
      const submit = await page.$('[role="dialog"] button[type="submit"]');
      assert(!(await submit.evaluate((b) => b.disabled)), 'submit disabled with a name');
      await page.keyboard.press('Enter');
      col = await waitIdb(page, 'collections', (r) => r.find((c) => c.name === 'QA 🧪 Reading — पढ़ना'));
      await page.waitForFunction((id) => location.hash === `#/library/collection/${id}`, { timeout: 3000 }, col.id);
      await page.waitForFunction((n) => document.querySelector('main h1')?.textContent.includes(n), { timeout: 3000 }, 'QA 🧪 Reading');
      assertEq(await readCount(page), 0, 'new collection count');
      assert(await page.evaluate(() => /Add to collection/.test(document.querySelector('main').textContent)), 'an empty collection does not say how to fill it');
      const inSidebar = await page.evaluate((n) => [...document.querySelectorAll('aside nav button')].some((b) => b.textContent.includes(n)), 'QA 🧪 Reading');
      assert(inSidebar, 'collection not listed in the sidebar');
    });

    await suite.check('collection dialog: empty name cannot be submitted', async () => {
      assertEq(await openNewCollection(page), 'plus', 'with a collection, New collection is the plus and there is no row');
      await page.waitForSelector('[role="dialog"] form input');
      const disabled = await page.$eval('[role="dialog"] button[type="submit"]', (b) => b.disabled);
      assert(disabled, 'submit enabled with an empty name');
      await page.type('[role="dialog"] form input', '   ');
      assert(await page.$eval('[role="dialog"] button[type="submit"]', (b) => b.disabled), 'whitespace-only name accepted');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    await suite.check('add posts to the collection from the card menu', async () => {
      await setHash(page, '#/library/all');
      const ids = await page.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.getAttribute('data-id')));
      for (const id of ids) {
        await page.click(ariaIn(`main article[data-id="${id}"]`, 'moreActions', 'button'));
        await page.waitForSelector('[role="menu"]', { timeout: 3000 });
        // open the "Collections" submenu (folder-plus icon) with the keyboard-friendly path
        await page.hover(`[role="menu"] [role="menuitem"]:has(${icon('folder-plus')})`);
        await page.waitForFunction((n) => [...document.querySelectorAll('[role="menu"]')].some((m) => m.textContent.includes(n)), { timeout: 3000 }, 'QA 🧪 Reading');
        await clickText(page, '[role="menu"] [role="menuitem"]', /QA 🧪 Reading/);
        await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.collections.includes(col.id));
        await page.keyboard.press('Escape').catch(() => undefined);
        await sleep(150);
      }
      await setHash(page, `#/library/collection/${col.id}`);
      assertEq(await stableCount(page), 2, 'collection count');
    });

    await suite.check('rename the collection (Edit dialog)', async () => {
      await page.$eval('main header:has(h1) button', (b) => b.click());
      await fillDialogName(page, 'QA renamed');
      await page.keyboard.press('Enter');
      await waitIdb(page, 'collections', (r) => r.find((c) => c.id === col.id)?.name === 'QA renamed');
      await page.waitForFunction(() => document.querySelector('main h1')?.textContent.includes('QA renamed'), { timeout: 3000 });
    });

    await suite.check('Edit dialog: a collection made in another tab does not wipe what is being typed', async () => {
      await page.$eval('main header:has(h1) button', (b) => b.click());
      await fillDialogName(page, 'QA half typed');
      const fields = () => page.$$eval('[role="dialog"] form input, [role="dialog"] form textarea', (l) => l.map((e) => e.value));
      const count = (await fields()).length;
      assert(count >= 2, `the dialog has ${count} fields`);
      await page.keyboard.press('Tab');
      await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] form input, [role="dialog"] form textarea')].at(-1).focus());
      await page.keyboard.type('A long description');
      const typed = JSON.stringify(await fields());
      assert(typed.includes('QA half typed') && typed.includes('A long description'), `not typed: ${typed}`);
      const other = await demoPage(browser, suite, base, { hash: '#/library/all', label: 'organize:second-tab' });
      await openNewCollection(other.page);
      await fillDialogName(other.page, 'QA other tab');
      await other.page.keyboard.press('Enter');
      const made = await waitIdb(other.page, 'collections', (r) => r.find((c) => c.name === 'QA other tab'));
      await other.page.close();
      suite.untrack(other);
      await page.bringToFront();
      // The first tab has the new list by now.
      await page.waitForFunction(() => [...document.querySelectorAll('aside nav button')].some((b) => b.textContent.includes('QA other tab')), { timeout: 8000 });
      await sleep(200);
      assertEq(JSON.stringify(await fields()), typed, 'fields after the other tab’s change');
      assert(made, 'no second collection');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      // Opened again: what is stored, not what was abandoned.
      await page.$eval('main header:has(h1) button', (b) => b.click());
      await page.waitForSelector('[role="dialog"] form');
      assertEq((await fields())[0], 'QA renamed', 'name when opened again');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    await suite.check('delete the collection keeps its posts', async () => {
      const before = (await idbAll(page, 'bookmarks')).length;
      await page.$eval('main header:has(h1) button', (b) => b.click());
      await page.waitForSelector('[role="dialog"] form');
      await clickText(page, '[role="dialog"] button[type="button"]', L.deleteText);
      await waitIdb(page, 'collections', (r) => !r.some((c) => c.id === col.id));
      await page.waitForFunction(() => location.hash === '#/library/all', { timeout: 3000 });
      const rows = await idbAll(page, 'bookmarks');
      assertEq(rows.length, before, 'posts deleted with the collection');
      assert(!rows.some((b) => b.collections.includes(col.id)), 'posts still reference the deleted collection');
    });

    await suite.check('Undo brings the deleted collection back with its posts; so does Ctrl+Z', async () => {
      await clickToastAction(page, L.undo);
      await waitIdb(page, 'collections', (r) => r.some((c) => c.id === col.id && c.name === 'QA renamed'));
      await setHash(page, `#/library/collection/${col.id}`);
      assertEq(await stableCount(page), 2, 'posts after the toast Undo');
      await page.$eval('main header:has(h1) button', (b) => b.click());
      await page.waitForSelector('[role="dialog"] form');
      await clickText(page, '[role="dialog"] button[type="button"]', L.deleteText);
      await waitIdb(page, 'collections', (r) => !r.some((c) => c.id === col.id));
      await page.waitForFunction(() => location.hash === '#/library/all' && !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      const undo = async () => {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.down('Control');
        await page.keyboard.press('z');
        await page.keyboard.up('Control');
      };
      await undo();
      await waitIdb(page, 'collections', (r) => r.some((c) => c.id === col.id));
      await waitIdb(page, 'bookmarks', (r) => r.filter((b) => b.collections.includes(col.id)).length === 2);
      // Gone again for the check below.
      await setHash(page, `#/library/collection/${col.id}`);
      await page.$eval('main header:has(h1) button', (b) => b.click());
      await page.waitForSelector('[role="dialog"] form');
      await clickText(page, '[role="dialog"] button[type="button"]', L.deleteText);
      await waitIdb(page, 'collections', (r) => !r.some((c) => c.id === col.id));
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    await suite.check('renaming a tag to an existing one says it merges, and Undo separates them', async () => {
      const count = (r, tag) => r.filter((b) => b.tags.includes(tag)).map((b) => b.id).sort();
      const tags = [...new Set((await idbAll(page, 'bookmarks')).filter((b) => !b.archived).flatMap((b) => b.tags))];
      const [a, b] = tags;
      assert(a && b, 'the demo library has fewer than two tags');
      const before = await idbAll(page, 'bookmarks');
      await setHash(page, `#/library/tag/${encodeURIComponent(a)}`);
      await page.click(`main header button[aria-haspopup="menu"]:has(${icon('chevron-down')}), main header:has(h1) button[aria-haspopup="menu"]`);
      await clickText(page, '[role="menu"] [role="menuitem"]', /rename tag/i);
      await fillDialogName(page, b);
      await page.waitForFunction((t) => document.querySelector('[role="dialog"]')?.textContent.includes(`You already have #${t}`), { timeout: 3000 }, b);
      assertEq((await page.$eval('[role="dialog"] button[type="submit"]', (e) => e.textContent)).trim(), 'Merge', 'button');
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => !r.some((x) => x.tags.includes(a)));
      await page.waitForFunction((label) => [...document.querySelectorAll('[data-sonner-toast]')].some((el) => el.textContent.includes(label)), { timeout: 3000 }, `Merged #${a} into #${b}`);
      await clickToastAction(page, L.undo);
      await waitIdb(page, 'bookmarks', (r) => r.some((x) => x.tags.includes(a)));
      const after = await idbAll(page, 'bookmarks');
      for (const tag of [a, b]) assertEq(String(count(after, tag)), String(count(before, tag)), `posts tagged ${tag}`);
    });

    await suite.check('visiting a deleted collection URL shows an empty, non-crashing view', async () => {
      await setHash(page, `#/library/collection/${col.id}`);
      assertEq(await readCount(page), 0, 'count');
      await setHash(page, '#/library/all');
    });

    // ------------------------------------------------------------- categories
    let cat;
    await suite.check('create a custom category in Settings → Categories', async () => {
      await setHash(page, '#/settings/categories');
      const form = 'main form';
      await page.waitForSelector(`${form} input`);
      const inputs = await page.$$(`${form} input`);
      await inputs[0].type('QA Climbing', { delay: 5 });
      await inputs[1].type('bouldering, crag, belay', { delay: 2 });
      await page.$eval(`${form} button[type="submit"]`, (b) => b.click());
      cat = await waitIdb(page, 'categories', (r) => r.find((c) => c.name === 'QA Climbing'));
      assertEq(cat.builtin, false, 'builtin');
      assertEq(cat.keywords, 'bouldering, crag, belay', 'keywords');
      const cats = await idbAll(page, 'categories');
      const other = cats.find((c) => c.id === 'other');
      assert(other.order > cat.order, '"Other" is no longer last');
      await page.waitForFunction(() => [...document.querySelectorAll('main input')].some((i) => i.value === 'QA Climbing'), { timeout: 3000 });
    });

    // Settings → Categories: each category is a 44px row that opens for editing (`data-cat-row="<id>"`).
    const catRow = (id) => `main [data-cat-row="${id}"]`;
    const openCat = async (id) => {
      const toggle = `${catRow(id)} button[aria-expanded]`;
      await page.waitForSelector(toggle);
      const open = await page.$eval(toggle, (b) => b.getAttribute('aria-expanded') === 'true');
      if (!open) await page.$eval(toggle, (b) => b.click());
      await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-expanded') === 'true', { timeout: 3000 }, toggle);
    };

    await suite.check('rename the category and move it up (inline editing)', async () => {
      const nameInput = await page.$(`${catRow(cat.id)} [data-cat-name]`);
      assert(nameInput, 'the new category did not open for editing');
      await replaceText(page, nameInput, 'QA Bouldering');
      await page.keyboard.press('Tab');
      await waitIdb(page, 'categories', (r) => r.find((c) => c.id === cat.id)?.name === 'QA Bouldering');
      assertEq(await page.$$eval(`${catRow(cat.id)} button[aria-label^="Color"]`, (l) => l.length), 0, 'colour swatches');
      const before = (await idbAll(page, 'categories')).find((c) => c.id === cat.id).order;
      await page.$eval(`${catRow(cat.id)} [role="group"] button`, (b) => b.click());
      await waitIdb(page, 'categories', (r) => r.find((c) => c.id === cat.id)?.order === before - 1);
      const cats = await idbAll(page, 'categories');
      assertEq(Math.max(...cats.map((c) => c.order)), cats.find((c) => c.id === 'other').order, '"Other" stays last');
      assertEq(new Set(cats.map((c) => c.order)).size, cats.length, 'unique order values');
    });

    await suite.check('disable / enable the category with its switch', async () => {
      // The Undo toasts of the checks before stay 10 seconds, in the corner this row scrolls into.
      await dismissToasts(page);
      const sw = await page.$(`${catRow(cat.id)} button[role="switch"]`);
      assert(sw, 'switch not found');
      await sw.click();
      await waitIdb(page, 'categories', (r) => r.find((c) => c.id === cat.id)?.enabled === false);
      await sw.click();
      await waitIdb(page, 'categories', (r) => r.find((c) => c.id === cat.id)?.enabled === true);
    });

    await suite.check('rename, Tab, type keywords: every letter is kept, whatever else on the row is saved meanwhile', async () => {
      await openCat(cat.id);
      const keywords = `${catRow(cat.id)} [data-cat-keywords]`;
      await replaceText(page, `${catRow(cat.id)} [data-cat-name]`, 'QA Boulders');
      await page.keyboard.press('Tab');
      await page.waitForFunction((s) => document.activeElement === document.querySelector(s), { timeout: 3000 }, keywords);
      await page.keyboard.down('Control');
      await page.keyboard.press('a');
      await page.keyboard.up('Control');
      await page.keyboard.type('cricket, ', { delay: 60 });
      // The row is stored again while the field is half typed.
      const sw = `${catRow(cat.id)} button[role="switch"]`;
      for (const on of [false, true]) {
        await page.$eval(sw, (b) => b.click());
        await page.waitForFunction((s, v) => document.querySelector(s)?.getAttribute('aria-checked') === v, { timeout: 3000 }, sw, String(on));
        await sleep(100);
      }
      await page.focus(keywords);
      await page.keyboard.press('End');
      await page.keyboard.type('ipl', { delay: 60 });
      await page.keyboard.press('Enter');
      const saved = await waitIdb(page, 'categories', (r) => r.find((c) => c.id === cat.id && /ipl/.test(c.keywords)));
      assertEq(saved.keywords, 'cricket, ipl', 'stored keywords');
      await replaceText(page, `${catRow(cat.id)} [data-cat-name]`, 'QA Bouldering');
      await page.keyboard.press('Enter');
      await waitIdb(page, 'categories', (r) => r.some((c) => c.id === cat.id && c.name === 'QA Bouldering'));
    });

    await suite.check('Ctrl+Z reverses the switch, a move and an added category, not the action before them', async () => {
      const name = async () => (await idbAll(page, 'categories')).find((c) => c.id === cat.id).name;
      const order = async () => (await idbAll(page, 'categories')).sort((a, b) => a.order - b.order).map((c) => c.id).join();
      await dismissToasts(page);
      await page.click(`${catRow(cat.id)} button[role="switch"]`);
      await waitIdb(page, 'categories', (r) => r.some((c) => c.id === cat.id && !c.enabled));
      await ctrlZ(page);
      await waitIdb(page, 'categories', (r) => r.some((c) => c.id === cat.id && c.enabled));
      const was = await order();
      await page.$eval(`${catRow(cat.id)} [role="group"] button`, (b) => b.click());
      for (let i = 0; i < 40 && (await order()) === was; i++) await sleep(50);
      assert((await order()) !== was, 'the arrow did not move it');
      await ctrlZ(page);
      for (let i = 0; i < 40 && (await order()) !== was; i++) await sleep(50);
      assertEq(await order(), was, 'order after Ctrl+Z');
      const inputs = await page.$$('main form input');
      await inputs[0].type('QA Oops', { delay: 5 });
      await page.$eval('main form button[type="submit"]', (b) => b.click());
      await waitIdb(page, 'categories', (r) => r.some((c) => c.name === 'QA Oops'));
      await page.waitForFunction(() => [...document.querySelectorAll('[data-sonner-toast]')].some((x) => /Added QA Oops/.test(x.textContent) && /Undo/.test(x.textContent)), { timeout: 3000 });
      await page.screenshot({ path: join(SHOTS_DIR, 'category-added-undo.png') });
      await ctrlZ(page);
      await waitIdb(page, 'categories', (r) => !r.some((c) => c.name === 'QA Oops'));
      assertEq(await name(), 'QA Bouldering', 'the rename before them');
      await dismissToasts(page);
    });

    await suite.check('built-in categories cannot be deleted', async () => {
      await openCat('ai');
      assertEq(await page.$eval(`${catRow('ai')} [data-cat-name]`, (i) => i.value), 'AI & ML', 'built-in name');
      assert(!(await page.$(`${catRow('ai')} [data-cat-delete]`)), 'built-in row has a delete button');
      assert(!(await page.$(`${catRow('other')} button[role="switch"]`)), '"Other" can be switched off');
    });

    await suite.check('move a post into the category, then deleting it moves posts to Other', async () => {
      await setHash(page, '#/library/all');
      const id = await page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));
      await page.click(ariaIn(`main article[data-id="${id}"]`, 'moreActions', 'button'));
      await page.waitForSelector('[role="menu"]');
      await page.hover(`[role="menu"] [role="menuitem"]:has(${icon('layers')})`);
      await page.waitForFunction(() => [...document.querySelectorAll('[role="menu"]')].some((m) => m.textContent.includes('QA Bouldering')), { timeout: 3000 });
      await clickText(page, '[role="menu"] [role="menuitem"]', /QA Bouldering/);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.category === cat.id);
      await page.keyboard.press('Escape').catch(() => undefined);
      await setHash(page, `#/library/category/${cat.id}`);
      assertEq(await stableCount(page), 1, 'category count');
      await setHash(page, '#/settings/categories');
      await openCat(cat.id);
      await page.$eval(`${catRow(cat.id)} [data-cat-delete]`, (b) => b.click());
      // An in-app dialog asks first (never the browser's confirm box).
      await page.waitForSelector('[role="dialog"] [data-confirm]', { timeout: 3000 });
      assert(!ctx.log.dialogs.some((d) => d.type === 'confirm'), 'a native confirm() was used');
      await page.$eval('[role="dialog"] [data-confirm]', (b) => b.click());
      await waitIdb(page, 'categories', (r) => !r.some((c) => c.id === cat.id));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.category === 'other');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      await clickToastAction(page, L.undo);
      await waitIdb(page, 'categories', (r) => r.some((c) => c.id === cat.id));
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.category === cat.id && r.find((b) => b.id === id)?.categorySource === 'user');
    });

    await suite.check('dismissing the delete confirmation keeps the category', async () => {
      await page.keyboard.press('Escape').catch(() => undefined);
      await setHash(page, '#/settings/categories');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      await page.waitForSelector('main form input');
      const inputs = await page.$$('main form input');
      await inputs[0].type('QA Keep', { delay: 5 });
      await page.$eval('main form button[type="submit"]', (b) => b.click());
      const keep = await waitIdb(page, 'categories', (r) => r.find((c) => c.name === 'QA Keep'));
      await page.waitForSelector(`${catRow(keep.id)} [data-cat-delete]`, { timeout: 3000 });
      await page.$eval(`${catRow(keep.id)} [data-cat-delete]`, (b) => b.click());
      await page.waitForSelector('[role="dialog"] [data-confirm]', { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      await sleep(300);
      const still = (await idbAll(page, 'categories')).some((c) => c.id === keep.id);
      assert(still, 'category deleted although the confirmation was dismissed');
    });

    await suite.check('category scope for a deleted category id renders safely', async () => {
      await setHash(page, '#/library/category/cat_does_not_exist');
      assertEq(await readCount(page), 0, 'count');
      await settle(page);
    });
  } finally {
    await close();
  }
}
