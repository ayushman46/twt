/** Bulk selection (select mode, checkboxes, x, modifier-click, select all) and every bulk-bar action. */
import { launch } from '../lib/browser.mjs';
import { sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { L, aria, clickText, clickToastAction, dismissToasts, icon, idbAll, idbPut, keys, readCount, settle, waitIdb } from '../lib/ui.mjs';
import { demoPage, stableCount } from './shared.mjs';

export const name = 'bulk';

const BAR = '[data-bulk]'; // the bulk bar: floating on a desktop, docked on a phone

async function selectedCount(page) {
  return page.evaluate(() => document.querySelectorAll('main [data-id] button[role="checkbox"][aria-checked="true"]').length);
}

/** The bar slides in. A click aimed at a button that still moves can miss it, so wait for it to stand. */
const barStill = (page) =>
  page.waitForFunction((sel) => {
    const bar = document.querySelector(sel);
    return !!bar && ![bar, bar.parentElement].some((e) => e.getAnimations().some((a) => a.playState !== 'finished'));
  }, { timeout: 5000 }, BAR);

async function barButton(page, iconName) {
  await barStill(page);
  const h = await page.evaluateHandle((bar, sel) => [...(document.querySelector(bar)?.querySelectorAll('button') ?? [])].find((b) => b.querySelector(sel)), BAR, icon(iconName));
  const el = h.asElement();
  if (!el) throw new Error(`bulk bar button with ${iconName} not found`);
  return el;
}

async function ctrlZ(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
}

/** Buttons of the bulk bar whose centre is under something else. */
const covered = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-bulk] button')]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !b.contains(hit);
      })
      .map((b) => b.getAttribute('aria-label') || b.textContent),
  );
const toastsAtRest = (page) =>
  page.waitForFunction(() => {
    const l = [...document.querySelectorAll('[data-sonner-toast]')];
    return l.length > 0 && l.every((el) => el.dataset.mounted === 'true' && el.getAnimations().length === 0);
  }, { timeout: 5000 });

export async function run({ base, suite }) {
  const { browser, close } = await launch('bulk');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/library/all' });
    const { page } = ctx;
    let ids = [];

    await suite.check('select mode + clicking cards selects them; bulk bar appears', async () => {
      await page.click(`main button:has(${icon('list-checks')})`);
      ids = await page.$$eval('main article[data-id]', (l) => l.slice(0, 3).map((e) => e.getAttribute('data-id')));
      for (const id of ids) await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
      await page.waitForSelector(aria('clearSelection', 'button'), { timeout: 3000 });
      assertEq(await selectedCount(page), 3, 'selected checkboxes');
      assert(!(await page.$('[data-detail]')), 'detail panel opened in select mode');
      const barText = await page.$eval(BAR, (e) => e.textContent);
      assert(/3/.test(barText), `bar text "${barText.slice(0, 60)}"`);
    });

    await suite.check('the Undo toast sits above the bulk bar and covers none of its buttons (desktop, laptop, phone)', async () => {
      const problems = [];
      for (const [width, height] of [[1440, 900], [1366, 768], [390, 844]]) {
        await page.setViewport({ width, height });
        // The phone's bar is another element: wait for the swap before taking hold of a button.
        await page.waitForFunction((bar, phone) => (getComputedStyle(document.querySelector(bar)).display === 'grid') === phone, { timeout: 3000 }, BAR, width < 640);
        await sleep(200);
        await (await barButton(page, 'star')).click();
        await toastsAtRest(page);
        await sleep(200);
        // A toast whose time is up slides out over the bar for a moment. Only a button that stays covered counts.
        const first = await covered(page);
        if (first.length) await sleep(400);
        const later = first.length ? await covered(page) : [];
        const hidden = first.filter((x) => later.includes(x));
        if (hidden.length) problems.push(`${width}px: ${hidden.join(', ')}`);
        await (await barButton(page, 'star')).click();
        await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.starred === 0));
      }
      await page.setViewport({ width: 1440, height: 900 });
      assertEq(problems.join(' | '), '', 'covered buttons');
      await dismissToasts(page);
    });

    await suite.check('phone: the bar is docked paper in two rows, eight full-size actions in place of the tab bar; desktop floats on ink', async () => {
      const look = () => page.$eval(BAR, (bar) => {
        const box = bar.parentElement.getBoundingClientRect();
        const rows = {};
        for (const b of bar.querySelectorAll('button')) {
          const r = b.getBoundingClientRect();
          (rows[Math.round(r.top + r.height / 2)] ??= []).push({ w: r.width, h: r.height, name: b.getAttribute('aria-label') || b.textContent });
        }
        const px = (c) => Object.assign(document.createElement('canvas').getContext('2d'), { fillStyle: c }).fillStyle;
        return { left: box.left, right: innerWidth - box.right, bottom: innerHeight - box.bottom, rows: Object.values(rows), ink: px(getComputedStyle(bar).backgroundColor) === px(getComputedStyle(document.documentElement).getPropertyValue('--ink')) };
      });
      const desk = await look();
      assertEq(desk.rows.length, 1, 'rows on a desktop');
      assert(desk.ink, 'the floating bar is not ink');
      await page.setViewport({ width: 390, height: 844 });
      await page.waitForFunction((sel) => document.querySelector(sel)?.parentElement.getBoundingClientRect().left === 0, { timeout: 5000 }, BAR);
      await barStill(page);
      const phone = await look();
      assert(phone.left === 0 && phone.right === 0 && Math.abs(phone.bottom) < 0.5, `not docked: ${JSON.stringify(phone)}`);
      assert(!phone.ink, 'the docked bar is ink');
      assertEq(phone.rows.map((r) => r.length).join(), '2,8', 'buttons per row');
      const small = phone.rows.flat().filter((b) => b.h < 44 || b.w < 44 || !b.name);
      assertEq(JSON.stringify(small), '[]', 'small or unnamed targets');
      assert(!(await page.$('[data-tab-bar]')), 'the tab bar is still there');
      // Taller than the tab bar it replaces: toasts, the focused post and the end of the list all stay clear of it.
      const bar = await page.$eval(BAR, (b) => b.parentElement.offsetHeight);
      const root = await page.evaluate(() => ({ toast: getComputedStyle(document.documentElement).getPropertyValue('--toast-bottom'), pad: getComputedStyle(document.documentElement).scrollPaddingBottom }));
      assertEq(root.toast, `${bar + 12}px`, 'where toasts sit');
      assertEq(root.pad, `${bar}px`, 'scroll padding');
      for (let i = 0; i < 6; i++) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await sleep(120);
      }
      const gap = await page.$eval(BAR, (b) => b.parentElement.getBoundingClientRect().top - Math.max(...[...document.querySelectorAll('main article[data-id]')].map((e) => e.getBoundingClientRect().bottom)));
      assert(gap >= 12, `the last post ends ${gap}px above the bar`);
      await page.evaluate(() => window.scrollTo(0, 0));
      // A tag needs no Enter key here: a full-size button adds it.
      await (await barButton(page, 'tag')).click();
      const field = '[data-radix-popper-content-wrapper] input';
      await page.waitForSelector(field, { timeout: 3000 });
      await page.type(field, 'from-phone');
      const add = await page.waitForSelector(`${field} + button`, { timeout: 3000 });
      const size = await add.boundingBox();
      assert(size.width >= 44 && size.height >= 44, `Add is ${size.width} x ${size.height}`);
      await add.click();
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.tags.includes('from-phone')));
      assertEq(await page.$eval(field, (e) => e.value), '', 'the field after adding');
      await page.keyboard.press('Enter');
      await page.waitForFunction((f) => !document.querySelector(f), { timeout: 3000 }, field);
      await page.setViewport({ width: 1440, height: 900 });
      await sleep(300);
    });

    await suite.check('bulk star / unstar', async () => {
      await (await barButton(page, 'star')).click();
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.starred === 1));
      await (await barButton(page, 'star')).click();
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.starred === 0));
    });

    await suite.check('bulk mark read / unread', async () => {
      const rows = await idbAll(page, 'bookmarks');
      const allRead = ids.every((id) => rows.find((b) => b.id === id).read === 1);
      await (await barButton(page, allRead ? 'circle-dot' : 'circle-check')).click();
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.read === (allRead ? 0 : 1)));
      await (await barButton(page, allRead ? 'circle-check' : 'circle-dot')).click();
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.read === (allRead ? 1 : 0)));
    });

    await suite.check('bulk tag adds comma-separated tags (normalized)', async () => {
      await (await barButton(page, 'tag')).click();
      await page.waitForSelector('[data-radix-popper-content-wrapper] input', { timeout: 3000 });
      await page.type('[data-radix-popper-content-wrapper] input', 'QA-Bulk, #Second Tag ', { delay: 5 });
      await page.keyboard.press('Enter');
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => ['qa-bulk', 'second tag'].every((t) => r.find((b) => b.id === id)?.tags.includes(t))));
      await page.keyboard.press('Escape');
      await sleep(150);
    });

    await suite.check('bulk category moves posts and marks them user-sorted', async () => {
      const cats = await idbAll(page, 'categories');
      await (await barButton(page, 'layers')).click();
      await page.waitForSelector('[role="menu"] [role="menuitem"]', { timeout: 3000 });
      const items = await page.$$('[role="menu"] [role="menuitem"]');
      const label = await items[2].evaluate((e) => e.textContent.trim());
      const cat = cats.find((c) => label.includes(c.name));
      assert(cat, `menu item "${label}" is not a category`);
      await items[2].click();
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.category === cat.id && r.find((b) => b.id === id)?.categorySource === 'user'));
    });

    await suite.check('Ctrl+Z after a bulk category change puts every category back, not the action before it', async () => {
      const pick = (r) => ids.map((id) => r.find((b) => b.id === id)).map((b) => [b.id, b.category, b.categorySource, b.starred]);
      await (await barButton(page, 'star')).click();
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.starred === 1));
      const before = pick(await idbAll(page, 'bookmarks'));
      await (await barButton(page, 'layers')).click();
      await page.waitForSelector('[role="menu"] [role="menuitem"]', { timeout: 3000 });
      const items = await page.$$('[role="menu"] [role="menuitem"]');
      await items[5].click();
      await waitIdb(page, 'bookmarks', (r) => JSON.stringify(pick(r)) !== JSON.stringify(before));
      await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
      await ctrlZ(page);
      await page.waitForFunction(() => [...document.querySelectorAll('[data-sonner-toast]')].some((el) => /Undone: Moved/.test(el.textContent)), { timeout: 3000 });
      assertEq(JSON.stringify(pick(await idbAll(page, 'bookmarks'))), JSON.stringify(before), 'categories after Ctrl+Z');
      await ctrlZ(page);
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.starred === 0));
      await dismissToasts(page);
    });

    await suite.check('bulk collection → "New collection…" creates it with the posts', async () => {
      await dismissToasts(page);
      await (await barButton(page, 'folder-plus')).click();
      await page.waitForSelector('[role="menu"] [role="menuitem"]', { timeout: 3000 });
      await page.$eval(`[role="menu"] [role="menuitem"]:has(${icon('plus')})`, (e) => e.click());
      await page.waitForSelector('[role="dialog"] form input', { timeout: 3000 });
      await page.type('[role="dialog"] form input', 'QA bulk collection', { delay: 5 });
      await page.keyboard.press('Enter');
      const col = await waitIdb(page, 'collections', (r) => r.find((c) => c.name === 'QA bulk collection'));
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.collections.includes(col.id)));
      // The selection is kept after creating the collection from the bar.
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    await suite.check('JSON export: with notes in the selection it says whether they go along, and the file holds to it; without, one plain row', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/library/all', label: 'bulk:json' });
      const p = c.page;
      try {
        const [first, second] = await p.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.dataset.id));
        await idbPut(p, 'bookmarks', (await idbAll(p, 'bookmarks')).filter((b) => b.id === first || b.id === second).map((b) => ({ ...b, note: b.id === first ? 'MY OWN NOTE' : '', updatedAt: Date.now() })));
        await p.reload({ waitUntil: 'domcontentloaded' });
        await p.waitForSelector(`main article[data-id="${second}"]`);
        await settle(p);
        await p.evaluate(() => {
          const make = URL.createObjectURL;
          URL.createObjectURL = (blob) => (void blob.text().then((x) => (window.__file = x)), make.call(URL, blob));
        });
        const rows = async () => {
          await (await barButton(p, 'download')).click();
          await p.waitForSelector('[role="menu"] [role="menuitem"]', { timeout: 3000 });
          return p.$$eval('[role="menuitem"]', (l) => l.map((e) => e.textContent.trim()).filter((x) => /json/.test(x)).join());
        };
        await p.focus(`main article[data-id="${second}"]`);
        await keys(p, 'x');
        await p.waitForSelector(BAR);
        assertEq(await rows(), 'Backup (.json)', 'no notes');
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
        await p.$eval(`main article[data-id="${first}"]`, (e) => e.click());
        for (const [label, has] of [['Backup with your notes (.json)', true], ['Backup without your notes (.json)', false]]) {
          assertEq(await rows(), 'Backup with your notes (.json),Backup without your notes (.json)', 'the choice');
          await p.evaluate(() => void (window.__file = ''));
          await clickText(p, '[role="menuitem"]', new RegExp(`^${label.replace(/[().]/g, '\\$&')}$`));
          await p.waitForFunction(() => !!window.__file, { timeout: 5000 });
          await p.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
          const file = await p.evaluate(() => window.__file);
          assertEq(JSON.parse(file).bookmarks.length, 2, 'posts in the file');
          assertEq(file.includes('MY OWN NOTE'), has, `${label}: the note is in the file`);
          // "Exported" slides up over the bar on its way to its place.
          await toastsAtRest(p);
        }
        assertEq((await idbAll(p, 'bookmarks')).find((b) => b.id === first).note, 'MY OWN NOTE', 'the note itself');
      } finally {
        await p.close();
        suite.untrack(c);
        await page.bringToFront();
      }
    });

    await suite.check('select all selects every post in view', async () => {
      const total = await readCount(page);
      const ok = await page.evaluate((bar) => {
        const btn = [...(document.querySelector(bar)?.querySelectorAll('button') ?? [])].find((b) => !b.querySelector('svg') && /\d/.test(b.textContent));
        btn?.click();
        return !!btn;
      }, BAR);
      assert(ok, 'select-all button not found');
      await page.waitForFunction((bar, n) => new RegExp(`\\b${n}\\b`).test(document.querySelector(bar)?.textContent ?? ''), { timeout: 3000 }, BAR, String(total));
    });

    await suite.check('Escape clears the selection and hides the bar', async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction((bar) => !document.querySelector(bar), { timeout: 3000 }, BAR);
    });

    await suite.check('phone: Back ends the selection first and leaves the library after that; ending it by hand leaves no dead step', async () => {
      const vp = page.viewport();
      await page.setViewport({ width: 390, height: 844 });
      try {
        await page.evaluate(() => { location.hash = '#/home'; });
        await sleep(400);
        await page.evaluate(() => { location.hash = '#/library/all'; });
        await sleep(500);
        const select = async () => {
          await page.click(`main button:has(${icon('list-checks')})`);
          await page.$$eval('main article[data-id]', (l) => l.slice(0, 2).forEach((e) => e.click()));
          await page.waitForSelector(BAR, { timeout: 3000 });
        };
        const back = async () => { await page.evaluate(() => history.back()); await sleep(400); };
        const here = () => page.evaluate((bar) => `${location.hash} ${document.querySelector(bar) ? 'selecting' : 'plain'}`, BAR);
        await select();
        await page.evaluate(() => window.scrollTo(0, 900));
        await sleep(300);
        await back();
        assertEq(await here(), '#/library/all plain', 'the first Back');
        assertEq(await page.evaluate(() => scrollY), 900, 'the place in the list');
        await back();
        assertEq(await here(), '#/home plain', 'the second Back');
        await page.evaluate(() => { location.hash = '#/library/all'; });
        await sleep(500);
        // Ended with the toolbar's button: one Back leaves.
        await select();
        await page.click(`main button:has(${icon('list-checks')})`);
        await sleep(300);
        await back();
        assertEq(await here(), '#/home plain', 'Back after ending it by hand');
        // Followed a link meanwhile: Back is the library, without a step that does nothing.
        await page.evaluate(() => { location.hash = '#/library/all'; });
        await sleep(500);
        await select();
        await page.evaluate(() => { location.hash = '#/shelf'; });
        await sleep(500);
        await back();
        assertEq(await here(), '#/library/all plain', 'Back from another screen');
        await back();
        assertEq(await here(), '#/home plain', 'and on');
        // A search typed while selecting is not lost when the selection ends.
        await page.evaluate(() => { location.hash = '#/library/all'; });
        await sleep(500);
        await select();
        await page.focus('main input[type=search]');
        await page.keyboard.type('design');
        await sleep(400);
        const button = await page.$(`main button:has(${icon('list-checks')})`);
        if ((await button.evaluate((b) => b.getAttribute('aria-pressed'))) === 'true') await button.click();
        await sleep(400);
        assertEq(await here(), '#/library/all?q=design plain', 'the search after the selection');
      } finally {
        await page.setViewport(vp);
        await page.evaluate(() => { location.hash = '#/library/all'; });
        await settle(page);
        const sm = await page.$(`main button:has(${icon('list-checks')})[aria-pressed="false"]`);
        await sm?.click();
      }
    });

    await suite.check('an empty checkbox is at least 3:1 against its tile, light and dark', async () => {
      const was = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      if (!(await page.$('main button[role="checkbox"][aria-checked="false"]'))) throw new Error('no empty checkbox');
      for (const dark of [false, true]) {
        await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
        await sleep(400);
        const ratio = await page.evaluate(() => {
          const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
          const box = document.querySelector('main article button[role="checkbox"][aria-checked="false"] span');
          const paint = (...layers) => { c.clearRect(0, 0, 1, 1); for (const l of layers) { c.fillStyle = l; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
          const lum = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
          const s = getComputedStyle(box);
          const edge = lum(paint(s.backgroundColor, s.borderTopColor));
          return [getComputedStyle(box.closest('article')).backgroundColor, s.backgroundColor].map((bg) => { const l = lum(paint(bg)); return (Math.max(edge, l) + 0.05) / (Math.min(edge, l) + 0.05); });
        });
        assert(Math.min(...ratio) >= 3, `${dark ? 'dark' : 'light'}: ${ratio.map((r) => r.toFixed(2)).join(' on the tile, inside ')}`);
      }
      await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), was);
    });

    await suite.check('x toggles selection of the focused post; ctrl-click toggles a card', async () => {
      // leave select mode first
      const sm = await page.$(`main button:has(${icon('list-checks')})`);
      await sm.click();
      await settle(page, { quiet: 50 });
      await keys(page, 'j', 'x');
      await page.waitForSelector(aria('clearSelection', 'button'), { timeout: 3000 });
      assertEq(await selectedCount(page), 1, 'after x');
      const second = await page.$$eval('main article[data-id]', (l) => l[1].getAttribute('data-id'));
      await page.keyboard.down('Control');
      await page.click(`main article[data-id="${second}"] footer`);
      await page.keyboard.up('Control');
      await page.waitForFunction(() => document.querySelectorAll('main [data-id] button[role="checkbox"][aria-checked="true"]').length === 2, { timeout: 3000 });
      assert(!(await page.$('[data-detail]')), 'ctrl-click opened the detail panel');
      await page.keyboard.press('Escape');
    });

    await suite.check('bulk delete → Undo restores all posts', async () => {
      await dismissToasts(page);
      const total = await readCount(page);
      const del = await page.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.getAttribute('data-id')));
      for (const id of del) await page.$eval(`main article[data-id="${id}"] button[role="checkbox"]`, (b) => b.click());
      await (await barButton(page, 'trash')).click();
      await waitIdb(page, 'bookmarks', (r) => del.every((id) => !r.some((b) => b.id === id)));
      assertEq(await stableCount(page), total - 2, 'count after delete');
      await clickToastAction(page, L.undo);
      await waitIdb(page, 'bookmarks', (r) => del.every((id) => r.some((b) => b.id === id)));
      assertEq(await stableCount(page), total, 'count after undo');
    });

    await suite.check('removing a large selection asks once; Escape keeps posts and selection, Ctrl+Z brings all back', async () => {
      await dismissToasts(page);
      const total = await readCount(page);
      assert(total > 25, `demo library too small: ${total}`);
      await keys(page, 'j');
      await page.keyboard.down('Control');
      await page.keyboard.press('a');
      await page.keyboard.up('Control');
      await page.waitForSelector(BAR, { timeout: 3000 });
      await keys(page, 'd');
      await page.waitForSelector('[role="dialog"] [data-confirm]', { timeout: 3000 });
      assert(new RegExp(`\\b${total}\\b`).test(await page.$eval('[role="dialog"]', (e) => e.textContent)), 'the question does not say how many');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      assertEq(await readCount(page), total, 'count after Escape');
      assert(await page.$(BAR), 'selection lost although nothing was removed');
      await (await barButton(page, 'trash')).click();
      await page.waitForSelector('[role="dialog"] [data-confirm]', { timeout: 3000 });
      await page.click('[role="dialog"] [data-confirm]');
      await waitIdb(page, 'bookmarks', (r) => r.filter((b) => !b.archived).length === 0);
      await page.waitForFunction((bar) => !document.querySelector(bar) && !document.querySelector('[role="dialog"]'), { timeout: 3000 }, BAR);
      await ctrlZ(page);
      await waitIdb(page, 'bookmarks', (r) => r.filter((b) => !b.archived).length === total);
      assertEq(await stableCount(page), total, 'count after undo');
    });

    await suite.check('in Archive the bar moves posts back to the library', async () => {
      await dismissToasts(page);
      const two = await page.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.getAttribute('data-id')));
      for (const id of two) await page.$eval(`main article[data-id="${id}"] button[role="checkbox"]`, (b) => b.click());
      await (await barButton(page, 'archive')).click();
      await waitIdb(page, 'bookmarks', (r) => two.every((id) => r.find((b) => b.id === id)?.archived === 1));
      // It says where they went, and that place is in the sidebar.
      await page.waitForFunction(() => [...document.querySelectorAll('[data-sonner-toast]')].some((el) => /Find it under Archive/.test(el.textContent)), { timeout: 3000 });
      await page.waitForFunction((sel) => !!document.querySelector(`aside nav button:has(${sel})`), { timeout: 3000 }, icon('archive'));
      await page.$eval(`aside nav button:has(${icon('archive')})`, (b) => b.click());
      await page.waitForFunction(() => location.hash === '#/library/archived', { timeout: 3000 });
      await page.waitForSelector(`main article[data-id="${two[0]}"]`, { timeout: 3000 });
      for (const id of two) await page.$eval(`main article[data-id="${id}"] button[role="checkbox"]`, (b) => b.click());
      await (await barButton(page, 'archive-restore')).click();
      await waitIdb(page, 'bookmarks', (r) => two.every((id) => r.find((b) => b.id === id)?.archived === 0));
      await page.evaluate(() => (location.hash = '#/library/all'));
      await page.waitForSelector(`main article[data-id="${two[0]}"]`, { timeout: 3000 });
      await dismissToasts(page);
    });

    await suite.check('table header checkbox selects all rows', async () => {
      await keys(page, '3');
      await page.waitForSelector('main thead button[role="checkbox"]', { timeout: 3000 });
      await page.click('main thead button[role="checkbox"]');
      const total = await readCount(page);
      await page.waitForFunction((bar, n) => new RegExp(`\\b${n}\\b`).test(document.querySelector(bar)?.textContent ?? ''), { timeout: 3000 }, BAR, String(total));
      await page.click('main thead button[role="checkbox"]');
      await page.waitForFunction((bar) => !document.querySelector(bar), { timeout: 3000 }, BAR);
      await keys(page, '1');
    });
  } finally {
    await close();
  }
}
