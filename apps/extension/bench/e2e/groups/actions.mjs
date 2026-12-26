/** Star / read / archive (buttons, keyboard, card menu) and their undo paths, delete + undo. */
import { launch } from '../lib/browser.mjs';
import { sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { L, aria, ariaIn, clickToastAction, dismissToasts, icon, idbAll, idbGet, idbPut, keys, readCount, setHash, settle, waitIdb } from '../lib/ui.mjs';
import { demoPage, stableCount } from './shared.mjs';

export const name = 'actions';

const strip = (b) => {
  const { updatedAt, editedAt, ...rest } = b;
  void [updatedAt, editedAt];
  return JSON.stringify(rest);
};

export async function run({ base, suite }) {
  const { browser, close } = await launch('actions');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/library/all' });
    const { page } = ctx;
    const firstId = () => page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));

    await suite.check('card star button toggles starred (and back)', async () => {
      const id = await firstId();
      const before = (await idbGet(page, 'bookmarks', id)).starred;
      await page.$eval(`main article[data-id="${id}"] footer button:has(${icon('star')})`, (b) => b.click());
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.starred === (before ? 0 : 1));
      await page.waitForFunction((i, s) => !!document.querySelector(`main article[data-id="${i}"] .fill-star`) === s, { timeout: 3000 }, id, !before);
      await page.$eval(`main article[data-id="${id}"] footer button:has(${icon('star')})`, (b) => b.click());
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.starred === before);
    });

    await suite.check('keyboard: j focuses, s stars, r toggles read (and back)', async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, 'j');
      const focusId = await page.waitForFunction(() => document.querySelector('main [data-id].border-accent\\/50, main [data-id][class*="border-accent"]')?.getAttribute('data-id'), { timeout: 3000 }).then((h) => h.jsonValue());
      const b0 = await idbGet(page, 'bookmarks', focusId);
      await keys(page, 's');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === focusId)?.starred === (b0.starred ? 0 : 1));
      await keys(page, 's');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === focusId)?.starred === b0.starred);
      await keys(page, 'r');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === focusId)?.read === (b0.read ? 0 : 1));
      await keys(page, 'r');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === focusId)?.read === b0.read);
    });

    await suite.check('keyboard: e archives the focused post; archived scope can restore it', async () => {
      const total = await readCount(page);
      const focusId = await page.evaluate(() => document.querySelector('main [data-id][class*="border-accent"]')?.getAttribute('data-id'));
      assert(focusId, 'no focused post');
      await keys(page, 'e');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === focusId)?.archived === 1);
      assertEq(await stableCount(page), total - 1, 'count after archive');
      await setHash(page, '#/library/archived');
      await page.waitForSelector(`main [data-id="${focusId}"]`, { timeout: 5000 });
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, 'j', 'e');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === focusId)?.archived === 0);
      await setHash(page, '#/library/all');
      assertEq(await stableCount(page), total, 'count after unarchive');
    });

    await suite.check('archive and undo move one column: no post changes column, the ones below slide', async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => {
        window.__moves = [];
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (frames, opts) {
          window.__moves.push({ key: this.dataset?.vkey, icon: this.matches('svg.lucide-star'), slide: !!frames[0].translate, ms: opts.duration });
          return animate.call(this, frames, opts);
        };
      });
      const wall = () => page.$$eval('main article[data-id]', (l) => Object.fromEntries(l.map((e) => [e.dataset.id, e.getBoundingClientRect()]).filter(([, r]) => r.top < innerHeight).map(([id, r]) => [id, [Math.round(r.left), Math.round(r.top)]])));
      const before = await wall();
      const id = await firstId();
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.focus());
      await keys(page, 'e');
      await page.waitForFunction((i) => !document.querySelector(`main article[data-id="${i}"]`), { timeout: 3000 }, id);
      await sleep(400);
      const after = await wall();
      for (const [k, [left, top]] of Object.entries(before)) {
        if (!after[k]) continue;
        assertEq(after[k][0], left, `${k}: column`);
        if (left !== before[id][0]) assertEq(after[k][1], top, `${k}: top, in another column`);
      }
      assert((await page.evaluate(() => window.__moves)).some((m) => m.slide && m.ms === 160), 'nothing slid');
      await clickToastAction(page);
      await page.waitForSelector(`main article[data-id="${id}"]`, { timeout: 3000 });
      await sleep(400);
      assertEq(JSON.stringify(await wall()), JSON.stringify(before), 'the wall after undo');
      await dismissToasts(page);
    });

    await suite.check('the star pops when it fills, by S as by click, and not when it empties', async () => {
      const id = await firstId();
      const was = (await idbGet(page, 'bookmarks', id)).starred;
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.focus());
      const press = async (to) => {
        await page.evaluate(() => (window.__moves = []));
        await keys(page, 's');
        await page.waitForFunction((i, s) => !!document.querySelector(`main article[data-id="${i}"] .fill-star`) === s, { timeout: 3000 }, id, to);
        return page.evaluate(() => window.__moves.filter((m) => m.icon).length);
      };
      if (was) await press(false);
      assertEq(await press(true), 1, 'pops on starring');
      assertEq(await press(false), 0, 'pops on unstarring');
      if (was) await press(true);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.starred === was);
      await dismissToasts(page);
    });

    await suite.check('card menu: Star / Mark as read / Archive items work', async () => {
      const id = await firstId();
      const b0 = await idbGet(page, 'bookmarks', id);
      const openMenu = async () => {
        await page.click(ariaIn(`main article[data-id="${id}"]`, 'moreActions', 'button'));
        await page.waitForSelector('[role="menu"] [role="menuitem"]', { timeout: 3000 });
      };
      const pick = async (iconName) => {
        await openMenu();
        await page.$eval(`[role="menu"] [role="menuitem"]:has(${icon(iconName)})`, (e) => e.click());
        await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
      };
      await pick('star');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.starred === (b0.starred ? 0 : 1));
      await pick('star');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.starred === b0.starred);
      await pick('circle-dot, svg.lucide-circle-check');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.read === (b0.read ? 0 : 1));
      await pick('archive');
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.archived === 1);
      await page.waitForFunction((i) => !document.querySelector(`main [data-id="${i}"]`), { timeout: 3000 }, id);
      // restore through the archived view's menu (Unarchive)
      await setHash(page, '#/library/archived');
      await page.waitForSelector(`main article[data-id="${id}"]`, { timeout: 5000 });
      await page.click(ariaIn(`main article[data-id="${id}"]`, 'moreActions', 'button'));
      await page.waitForSelector('[role="menu"]', { timeout: 3000 });
      await page.$eval(`[role="menu"] [role="menuitem"]:has(${icon('archive-restore')})`, (e) => e.click());
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.archived === 0);
      await page.$eval(`[role="menu"]`, () => undefined).catch(() => undefined);
      await setHash(page, '#/library/all');
      // put read state back
      const now = await idbGet(page, 'bookmarks', id);
      if (now.read !== b0.read) {
        await page.click(ariaIn(`main article[data-id="${id}"]`, 'moreActions', 'button'));
        await page.waitForSelector('[role="menu"]', { timeout: 3000 });
        await page.$eval(`[role="menu"] [role="menuitem"]:has(${icon('circle-dot, svg.lucide-circle-check')})`, (e) => e.click());
        await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.read === b0.read);
      }
    });

    await suite.check('remove from twtdash → toast Undo restores the exact post', async () => {
      await dismissToasts(page);
      const id = await firstId();
      const before = await idbGet(page, 'bookmarks', id);
      const total = await readCount(page);
      await page.click(ariaIn(`main article[data-id="${id}"]`, 'moreActions', 'button'));
      await page.waitForSelector('[role="menu"]', { timeout: 3000 });
      await page.$eval(`[role="menu"] [role="menuitem"]:has(${icon('trash')})`, (e) => e.click());
      await waitIdb(page, 'bookmarks', (r) => !r.some((b) => b.id === id));
      assertEq(await stableCount(page), total - 1, 'count after delete');
      await clickToastAction(page, L.undo);
      await waitIdb(page, 'bookmarks', (r) => r.some((b) => b.id === id));
      const after = await idbGet(page, 'bookmarks', id);
      assertEq(strip(after), strip(before), 'restored post differs');
      assertEq(await stableCount(page), total, 'count after undo');
      await page.waitForSelector(`main [data-id="${id}"]`, { timeout: 5000 });
    });

    await suite.check('bulk archive → toast Undo unarchives every post', async () => {
      await dismissToasts(page);
      const total = await readCount(page);
      const ids = await page.$$eval('main article[data-id]', (l) => l.slice(0, 3).map((e) => e.getAttribute('data-id')));
      for (const id of ids) await page.$eval(`main article[data-id="${id}"] button[role="checkbox"]`, (b) => b.click());
      await page.waitForSelector(aria('clearSelection', 'button'), { timeout: 3000 });
      await page.$eval(`${aria('archive', 'button')}`, (b) => b.click());
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.archived === 1));
      assertEq(await stableCount(page), total - 3, 'count after bulk archive');
      await clickToastAction(page, L.undo);
      await waitIdb(page, 'bookmarks', (r) => ids.every((id) => r.find((b) => b.id === id)?.archived === 0));
      assertEq(await stableCount(page), total, 'count after undo');
    });

    await suite.check('a search shows why a tile is here: a tag as a line of its own, a late word inside the clamped text', async () => {
      const [a, b] = await page.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.dataset.id));
      const before = [await idbGet(page, 'bookmarks', a), await idbGet(page, 'bookmarks', b)];
      await idbPut(page, 'bookmarks', [{ ...before[0], tags: ['qazebra'], updatedAt: Date.now() }, { ...before[1], text: `${'Some words that come first. '.repeat(20)}then qagiraffe at last.`, updatedAt: Date.now() }]);
      const find = async (q, id) => {
        await setHash(page, `#/library/all?q=${q}`);
        await page.waitForFunction((id) => { const l = document.querySelectorAll('main article[data-id]'); return l.length === 1 && l[0].dataset.id === id; }, { timeout: 5000 }, id);
        await settle(page);
      };
      await page.reload({ waitUntil: 'domcontentloaded' });
      await find('qazebra', a);
      assertEq(await page.$eval('main article [data-match="tag"] mark', (e) => e.textContent.toLowerCase()), 'qazebra', 'the tag line');
      await find('qagiraffe', b);
      const seen = await page.$eval('main article mark', (m) => {
        const r = m.getBoundingClientRect();
        const box = m.closest('[class*="line-clamp"]')?.getBoundingClientRect() ?? m.closest('article').getBoundingClientRect();
        return r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
      });
      assert(seen, 'the late word is cut off');
      await idbPut(page, 'bookmarks', before.map((x) => ({ ...x, updatedAt: Date.now() + 1 })));
      await setHash(page, '#/library/all');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main article[data-id]');
    });

    await suite.check('opening a post marks it read after a moment', async () => {
      const rows = await idbAll(page, 'bookmarks');
      await setHash(page, '#/library/unread');
      await settle(page);
      const id = await page.$eval('main article[data-id]', (e) => e.getAttribute('data-id'));
      assertEq(rows.find((b) => b.id === id).read, 0, 'precondition: unread');
      await page.$eval(`main article[data-id="${id}"]`, (e) => e.click());
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      await sleep(1100);
      await waitIdb(page, 'bookmarks', (r) => r.find((b) => b.id === id)?.read === 1, { timeout: 3000 });
      await page.keyboard.press('Escape');
      await setHash(page, '#/library/all');
    });

  } finally {
    await close();
  }
}
