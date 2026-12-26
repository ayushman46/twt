#!/usr/bin/env node
/**
 * Keyboard journeys: what a keyboard-only or screen-reader user actually does, asserted on
 * real focus (document.activeElement), not on handlers having run.
 *
 *   node bench/qa/keyboard.mjs [--build] [--shots] [--port=5380] [--out=file.json]
 *
 * Covers the skip link, the roving Tab stop and j/k, opening a post (focus in, trap, Escape back
 * to the card), buttons keeping Enter, select 5 → toolbar → archive → Ctrl+Z, the palette handing
 * focus back, the tag combobox, single-key shortcuts off, page titles and the status region, the
 * drawer at 720×450 (1440×900 at 200% zoom) and dialogs that fit at that size.
 * Writes bench/results/keyboard.json; exits 1 on any failure.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, newPage } from '../e2e/lib/browser.mjs';
import { PREVIEW_DIST, RESULTS_DIR, SCRATCH, arg, sleep } from '../e2e/lib/env.mjs';
import { Suite, printTable, summarize } from '../e2e/lib/harness.mjs';
import { buildPreview, serveStatic } from '../e2e/lib/server.mjs';
import { ctrlK, openApp, readCount, setHash, settle } from '../e2e/lib/ui.mjs';

const SHOTS = process.argv.includes('--shots');
const shots = join(SCRATCH, 'keyboard-shots');
mkdirSync(shots, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Post `b` sits under post `a` in the grid: lower, and in the same column. */
const isBelow = (page, a, b) =>
  page.evaluate(
    (a, b) => {
      const rect = (id) => id && document.querySelector(`main [data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      const [p, q] = [rect(a), rect(b)];
      return !!p && !!q && q.top >= p.bottom - 1 && Math.abs(q.left - p.left) < 2;
    },
    a,
    b,
  );

/** What has focus, in words a failure message can use. */
const active = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { tag: 'BODY', body: true };
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      id: el.id || null,
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      text: (el.textContent ?? '').trim().slice(0, 40),
      post: el.getAttribute('data-id'),
      author: el.getAttribute('data-author'),
      inPost: el.closest('[data-id]')?.getAttribute('data-id') ?? null,
      inPanel: !!el.closest('[data-detail]'),
      inDialog: !!el.closest('[role="dialog"]'),
      inToolbar: !!el.closest('[data-bulk]'),
      inDrawer: !!el.closest('#app-drawer'),
      inMain: !!el.closest('main'),
      cmdk: el.hasAttribute('cmdk-input'),
      href: el.getAttribute('href'),
      visible: r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
      rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) },
    };
  });

const show = (a) => JSON.stringify(a);

async function press(page, key, { shift = false, ctrl = false, times = 1, gap = 45 } = {}) {
  for (let i = 0; i < times; i++) {
    if (shift) await page.keyboard.down('Shift');
    if (ctrl) await page.keyboard.down('Control');
    await page.keyboard.press(key);
    if (ctrl) await page.keyboard.up('Control');
    if (shift) await page.keyboard.up('Shift');
    await sleep(gap);
  }
}

/** Press Tab (or Shift+Tab) until `test(active)` passes; returns how many presses it took, or -1. */
async function tabUntil(page, test, { max = 30, shift = false } = {}) {
  for (let i = 1; i <= max; i++) {
    await press(page, 'Tab', { shift });
    if (test(await active(page))) return i;
  }
  return -1;
}

const waitFor = (page, fn, arg, timeout = 4000) => page.waitForFunction(fn, { timeout, polling: 50 }, arg);
const blur = (page) => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
const postIds = (page) => page.evaluate(() => [...document.querySelectorAll('main article[data-id]')].sort((a, b) => Number(a.parentElement.getAttribute('aria-posinset')) - Number(b.parentElement.getAttribute('aria-posinset'))).map((e) => e.getAttribute('data-id')));
const status = (page) => page.evaluate(() => [...document.querySelectorAll('body > #root [role="status"].sr-only, #root [role="status"].sr-only')].map((e) => e.textContent.trim()).filter(Boolean)[0] ?? '');
const shot = async (page, name) => SHOTS && page.screenshot({ path: join(shots, `${name}.png`) });

/** Test setup: start from the first post (the journeys themselves only use the keyboard). */
async function focusFirstPost(page) {
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(150);
  await page.evaluate(() => document.querySelector('main [role="list"] [aria-posinset="1"] [data-id]')?.focus());
  await waitFor(page, () => !!document.activeElement?.closest?.('main [data-id]'));
  return (await active(page)).inPost;
}

buildPreview({ skip: !process.argv.includes('--build') });
const server = await serveStatic(PREVIEW_DIST, Number(arg('port', 5380)));
const { browser, close } = await launch('keyboard');
const suite = new Suite('keyboard');

try {
  /* ---------------------------------------------------------------- Desktop, 1440×900 */
  const ctx = suite.track(await newPage(browser, { viewport: 'desktop', theme: 'light', label: 'kbd:desktop' }));
  const { page } = ctx;
  await openApp(page, server.url, { query: 'demo', hash: '#/library/all' });

  await suite.check('skip link is the first Tab stop, is visible when focused, and moves focus into main', async () => {
    await press(page, 'Tab');
    const a = await active(page);
    assert(a.tag === 'A' && a.href === '#main', `first Tab stop is not the skip link: ${show(a)}`);
    assert(a.visible, `skip link is not visible when focused: ${show(a.rect)}`);
    await shot(page, 'skip-link');
    await press(page, 'Enter');
    const b = await active(page);
    assert(b.inMain && (b.tag === 'H1' || b.id === 'main'), `skip link did not move focus to the page heading: ${show(b)}`);
    assert((await page.evaluate(() => location.hash)) === '#/library/all', 'skip link changed the route');
  });

  await suite.check('page title and a single status region', async () => {
    const title = await page.title();
    assert(/^Library · twtdash$/.test(title), `document.title is "${title}"`);
    const regions = await page.evaluate(() => document.querySelectorAll('#root [role="status"][aria-live="polite"].sr-only').length);
    assert(regions === 1, `expected one app status region, found ${regions}`);
    const mains = await page.evaluate(() => document.querySelectorAll('main#main').length);
    assert(mains === 1, 'no <main id="main">');
  });

  await suite.check('results are one Tab stop (roving tabindex); j and k move real focus', async () => {
    const stops = await page.evaluate(() => document.querySelectorAll('main [data-id][tabindex="0"]').length);
    assert(stops === 1, `expected exactly one post Tab stop, found ${stops}`);
    const n = await tabUntil(page, (a) => !!a.post, { max: 30 });
    assert(n > 0 && n <= 14, `the first post is ${n} Tabs after the heading (max 14)`);
    const ids = await postIds(page);
    const first = (await active(page)).post;
    assert(first === ids[0], `Tab landed on ${first}, expected the first post ${ids[0]}`);
    const focusRing = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    assert(focusRing.style !== 'none' && focusRing.width >= 2, `focused card has no 2px focus ring: ${show(focusRing)}`);
    await shot(page, 'card-focus');
    await press(page, 'j');
    assert((await active(page)).post === ids[1], `j did not move focus to the second post: ${show(await active(page))}`);
    await press(page, 'ArrowDown');
    assert(await isBelow(page, ids[1], (await active(page)).post), 'ArrowDown did not move focus to the post below');
    await press(page, 'ArrowUp');
    assert((await active(page)).post === ids[1], 'ArrowUp did not go back to the post above');
    await press(page, 'k');
    assert((await active(page)).post === ids[0], 'k did not move focus back to the first post');
    const stopNow = await page.evaluate(() => [...document.querySelectorAll('main [data-id][tabindex="0"]')].map((e) => e.getAttribute('data-id')));
    assert(stopNow.length === 1 && stopNow[0] === ids[0], `Tab stop did not follow focus: ${stopNow}`);
  });

  await suite.check('open a post: focus moves into the docked panel, Escape returns to the card', async () => {
    const id = await focusFirstPost(page);
    await press(page, 'Enter');
    await page.waitForSelector('[data-detail]', { timeout: 3000 });
    await waitFor(page, () => !!document.activeElement?.closest?.('[data-detail]'));
    const a = await active(page);
    assert(a.inPanel && a.tag === 'H2', `focus is not on the panel heading: ${show(a)}`);
    const named = await page.evaluate(() => {
      const d = document.querySelector('[data-detail]');
      const by = d.getAttribute('aria-labelledby');
      return { modal: d.getAttribute('aria-modal'), name: by ? document.getElementById(by)?.textContent?.trim() : null };
    });
    assert(named.modal === null && named.name, `the docked panel must be named and not modal: ${show(named)}`);
    await shot(page, 'detail-panel');
    // j keeps working inside the panel and Escape returns to the post that was on screen last.
    await page.evaluate(() => document.querySelector('[data-detail] h2')?.focus());
    await press(page, 'j');
    await waitFor(page, () => /\b2\s*\/\s*\d/.test(document.querySelector('[data-detail] header')?.textContent ?? ''));
    await shot(page, 'detail-panel-2');
    assert((await active(page)).inPanel, 'j moved focus out of the panel');
    const ids = await postIds(page);
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[data-detail]'));
    await sleep(120);
    const back = await active(page);
    assert(back.post === ids[1], `Escape did not return focus to the card of the post last shown (${ids[1]}); first was ${id}: ${show(back)}`);
  });

  await suite.check('below 1280 px the panel is a modal that keeps Tab inside', async () => {
    const wide = page.viewport();
    await page.setViewport({ ...wide, width: 1100 });
    await sleep(300);
    await focusFirstPost(page);
    await press(page, 'Enter');
    await page.waitForSelector('[data-detail][aria-modal="true"]', { timeout: 3000 });
    await waitFor(page, () => !!document.activeElement?.closest?.('[data-detail]'));
    for (let i = 0; i < 40; i++) {
      await press(page, 'Tab', { gap: 15 });
      const t = await active(page);
      assert(t.inPanel, `Tab ${i + 1} left the panel: ${show(t)}`);
    }
    await page.evaluate(() => document.querySelector('[data-detail] h2')?.focus());
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[data-detail]'));
    await page.setViewport(wide);
    await sleep(300);
  });

  await suite.check('Enter on a button inside a card activates the button, not the post', async () => {
    await focusFirstPost(page);
    const n = await tabUntil(page, (x) => x.tag === 'BUTTON' && !!x.author, { max: 4 }); // the author button in the focused tile's footer
    const a = await active(page);
    assert(n > 0 && a.inPost, `expected the author button inside the card: ${show(a)}`);
    await press(page, 'Enter');
    await sleep(250);
    assert(!(await page.$('[data-detail]')), 'Enter on a card button opened the post');
    const q = await page.$eval('main input[type="search"]', (i) => i.value);
    assert(/^from:/.test(q), `the author button did not run its own action (search is "${q}")`);
    const f = await active(page);
    assert(f.tag === 'INPUT', `focus did not move to the search box: ${show(f)}`);
    await press(page, 'Escape');
    await waitFor(page, () => document.querySelector('main input[type="search"]').value === '');
  });

  await suite.check('select 5 → toolbar within a few Tabs → archive → Ctrl+Z restores them and focus', async () => {
    await settle(page);
    const before = await readCount(page);
    await focusFirstPost(page);
    const ids = (await postIds(page)).slice(0, 5);
    await press(page, 'x');
    await press(page, 'j', { shift: true, times: 4 });
    const bar = await page.waitForSelector('[data-bulk]', { timeout: 3000 });
    assert(bar, 'no toolbar');
    const count = await page.$eval('[data-bulk-count]', (e) => e.textContent.trim());
    assert(/^5\b/.test(count), `toolbar status says "${count}", expected 5 selected`);
    await sleep(400);
    assert(/5/.test(await status(page)), `status region did not announce the selection: "${await status(page)}"`);
    const order = await page.evaluate(() => {
      const bar = document.querySelector('[data-bulk]');
      const first = document.querySelector('main [data-id]');
      return !!(bar.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    assert(order, 'the toolbar is not before the results in DOM order');
    await shot(page, 'select-mode');
    const tabs = await tabUntil(page, (a) => a.inToolbar, { max: 6, shift: true });
    assert(tabs > 0 && tabs <= 3, `toolbar not reached within 3 Shift+Tabs (${tabs})`);
    // Leaving the list was one step, not a crawl through every card: Tab goes straight back to the post.
    await press(page, 'Tab');
    assert(!!(await active(page)).inPost, `Tab from the toolbar did not return to the current post: ${show(await active(page))}`);
    await press(page, 'Tab', { shift: true });
    assert((await active(page)).inToolbar, 'Shift+Tab did not go back to the toolbar');
    // One Tab stop; arrows move inside the toolbar.
    let found = false;
    for (let i = 0; i < 14 && !found; i++) {
      const a = await active(page);
      assert(a.inToolbar, `arrow keys left the toolbar: ${show(a)}`);
      if (a.label === 'Archive') found = true;
      else await press(page, 'ArrowRight');
    }
    assert(found, 'Archive button not reachable with arrow keys');
    await shot(page, 'toolbar-focus');
    await press(page, 'Enter');
    await waitFor(page, (n) => {
      const el = document.querySelector('main h1 + span');
      return Number((el?.textContent ?? '').replace(/[^\d]/g, '')) === n;
    }, before - 5);
    await sleep(250);
    const after = await active(page);
    assert(!after.body && after.inMain, `focus was lost after archiving: ${show(after)}`);
    const toast = await page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast]')].some((t) => /undo/i.test(t.textContent)));
    assert(toast, 'no "Archived · Undo" toast');
    await press(page, 'z', { ctrl: true });
    await waitFor(page, (n) => {
      const el = document.querySelector('main h1 + span');
      return Number((el?.textContent ?? '').replace(/[^\d]/g, '')) === n;
    }, before);
    await sleep(300);
    const visible = await postIds(page);
    assert(ids.every((id) => visible.includes(id)), 'archived posts did not come back');
    const end = await active(page);
    assert(!end.body && end.inMain, `focus was lost after undo: ${show(end)}`);
  });

  await suite.check('palette: highlighted row is visible; a command returns focus to where it was', async () => {
    const id = await focusFirstPost(page);
    await ctrlK(page);
    await page.waitForSelector('[cmdk-input]', { timeout: 3000 });
    assert((await active(page)).cmdk, 'palette input not focused');
    const named = await page.evaluate(() => ({ input: document.querySelector('[cmdk-input]').getAttribute('aria-label'), dialog: !!document.querySelector('[role="dialog"] [cmdk-root]') }));
    assert(named.input && named.dialog, `palette has no accessible name: ${show(named)}`);
    await page.keyboard.type('compact', { delay: 15 });
    await sleep(200);
    const row = await page.evaluate(() => {
      const el = document.querySelector('[cmdk-item][data-selected="true"]');
      const before = el ? getComputedStyle(el, '::before') : null;
      return el ? { value: el.getAttribute('data-value'), bg: getComputedStyle(el).backgroundColor, bar: before.opacity, first: el === document.querySelector('[cmdk-item]') } : null;
    });
    assert(row && row.first && /density compact/.test(row.value), `"compact" does not rank the density command first: ${show(row)}`);
    assert(row.bg !== 'rgba(0, 0, 0, 0)' && row.bar === '1', `active palette row has no visible highlight: ${show(row)}`);
    const last = await page.$$eval('[cmdk-item]', (l) => l[l.length - 1].getAttribute('data-value'));
    assert(/^search:/.test(last), `"Search for…" is not the last row (${last})`);
    const posts = await page.$$eval('[cmdk-item][data-value^="post:"]', (l) => l.length);
    assert(posts <= 5, `${posts} posts listed, max is 5`);
    await shot(page, 'palette');
    await press(page, 'Enter');
    await waitFor(page, () => !document.querySelector('[cmdk-input]'));
    await sleep(200);
    const a = await active(page);
    assert(a.post === id, `focus did not return to the post after the palette command: ${show(a)}`);
    // Put the setting back, and check a command that opens a dialog hands focus on and back.
    await ctrlK(page);
    await page.waitForSelector('[cmdk-input]');
    await page.keyboard.type('comfortable', { delay: 15 });
    await sleep(150);
    await press(page, 'Enter');
    await waitFor(page, () => !document.querySelector('[cmdk-input]'));
    await ctrlK(page);
    await page.waitForSelector('[cmdk-input]');
    await page.keyboard.type('keyboard short', { delay: 15 });
    await sleep(150);
    await press(page, 'Enter');
    await waitFor(page, () => [...document.querySelectorAll('[role="dialog"]')].some((d) => d.querySelectorAll('kbd').length > 10));
    await sleep(150);
    assert((await active(page)).inDialog, 'focus is not inside the shortcuts dialog');
    await shot(page, 'shortcuts-dialog');
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[role="dialog"]'));
    await sleep(150);
    const b = await active(page);
    assert(b.post === id, `focus did not return to the post after the dialog closed: ${show(b)}`);
  });

  await suite.check('t opens the tag field; the first suggestion is highlighted; Enter picks; Esc steps out, then closes', async () => {
    const id = await focusFirstPost(page);
    await press(page, 't');
    await page.waitForSelector('[data-detail]', { timeout: 3000 });
    await waitFor(page, () => document.activeElement?.getAttribute('role') === 'combobox');
    await page.keyboard.type('zz-kbd', { delay: 20 });
    await sleep(150);
    const combo = await page.evaluate(() => {
      const el = document.activeElement;
      const opt = document.getElementById(el.getAttribute('aria-activedescendant') ?? '');
      return { expanded: el.getAttribute('aria-expanded'), option: opt?.textContent?.trim() ?? null, selected: opt?.getAttribute('aria-selected') };
    });
    assert(combo.expanded === 'true' && combo.option && combo.selected === 'true', `combobox has no highlighted suggestion: ${show(combo)}`);
    await shot(page, 'tag-combobox');
    await press(page, 'Enter');
    await waitFor(page, () => /#zz-kbd/.test(document.querySelector('[data-detail]')?.textContent ?? ''));
    await sleep(500);
    const said = await page.evaluate(() => document.querySelector('#root [role="status"].sr-only')?.textContent?.trim());
    assert(said, 'adding a tag was not announced');
    assert((await active(page)).role === 'combobox', 'focus left the tag field after adding a tag');
    await press(page, 'Escape');
    await sleep(120);
    assert(await page.$('[data-detail]'), 'Escape in the tag field closed the whole panel');
    await press(page, 'Escape');
    await sleep(60);
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[data-detail]'));
    await sleep(150);
    assert((await active(page)).post === id, `focus did not return to the card: ${show(await active(page))}`);
    // Clean up: undo the tag.
    await press(page, 'z', { ctrl: true });
    await sleep(300);
  });

  await suite.check('the post panel opens without a ring on the author name; j / k do not draw one either', async () => {
    await focusFirstPost(page);
    await press(page, 'Enter');
    await page.waitForSelector('[data-detail]', { timeout: 3000 });
    await waitFor(page, () => document.activeElement?.tagName === 'H2' && !!document.activeElement.closest('[data-detail]'));
    const ring = () =>
      page.evaluate(() => {
        const s = getComputedStyle(document.activeElement);
        return { tag: document.activeElement.tagName, outline: s.outlineStyle === 'none' ? 0 : parseFloat(s.outlineWidth), shadow: s.boxShadow };
      });
    let r = await ring();
    assert(r.tag === 'H2' && r.outline === 0 && r.shadow === 'none', `the author name is drawn as focused on open: ${show(r)}`);
    await press(page, 'j');
    await waitFor(page, () => /\b2\s*\/\s*\d/.test(document.querySelector('[data-detail] header')?.textContent ?? ''));
    r = await ring();
    assert(r.outline === 0 && r.shadow === 'none', `the author name is drawn as focused after j: ${show(r)}`);
    // Real controls still show focus when tabbed to.
    await press(page, 'Tab');
    const next = await page.evaluate(() => ({ inPanel: !!document.activeElement?.closest('[data-detail]'), visible: document.activeElement?.matches(':focus-visible'), outline: getComputedStyle(document.activeElement).outlineStyle }));
    assert(next.inPanel && next.visible && next.outline !== 'none', `Tab inside the panel shows no focus ring: ${show(next)}`);
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[data-detail]'));
    await sleep(150);
  });

  await suite.check('m opens the collection menu on its first item; "New collection" starts in the Name field', async () => {
    const id = await focusFirstPost(page);
    await press(page, 'm');
    await page.waitForSelector('[role="menu"]', { timeout: 3000 });
    await waitFor(page, () => document.activeElement?.getAttribute('role') === 'menuitem').catch(async () => {
      throw new Error(`m left focus on ${show(await active(page))}, not on a menu item`);
    });
    const item = await page.evaluate(() => ({ first: document.activeElement === document.querySelector('[role="menu"] [role="menuitem"]'), highlighted: document.activeElement.hasAttribute('data-highlighted') }));
    assert(item.first && item.highlighted, `the first menu item is not the highlighted one: ${show(item)}`);
    // The last item is always "New collection…": Enter on it must act, and the dialog must open on its Name field.
    await press(page, 'End');
    await press(page, 'Enter');
    await waitFor(page, () => !!document.querySelector('[role="dialog"] form input'));
    await waitFor(page, () => document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('[role="dialog"] form')).catch(async () => {
      throw new Error(`the New collection dialog opened with focus on ${show(await active(page))}`);
    });
    const field = await page.evaluate(() => ({ first: document.activeElement === document.querySelector('[role="dialog"] form input'), label: document.querySelector(`label[for="${document.activeElement.id}"]`)?.textContent?.trim() }));
    assert(field.first && field.label, `focus is not in the labelled Name field: ${show(field)}`);
    await sleep(250);
    assert((await active(page)).tag === 'INPUT', `focus moved off the Name field after the dialog settled: ${show(await active(page))}`);
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[role="dialog"] form'));
    await press(page, 'Escape');
    await sleep(80);
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[data-detail]'));
    await sleep(150);
    assert((await active(page)).post === id, `focus did not return to the card: ${show(await active(page))}`);
  });

  await suite.check('tag field: Enter adds what was typed, never a tag that merely contains it ("ag" on a post with #agents)', async () => {
    // A post that already has one tag, and another tag in the library that contains a fragment of it without starting with it.
    const pick = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('twtdash');
          req.onsuccess = () => {
            const all = req.result.transaction('bookmarks').objectStore('bookmarks').getAll();
            all.onsuccess = () => {
              const live = all.result.filter((b) => !b.archived);
              const tags = [...new Set(live.flatMap((b) => b.tags ?? []))];
              for (const b of live) {
                for (const own of b.tags ?? []) {
                  for (let n = 2; n <= Math.min(4, own.length - 1); n++) {
                    const frag = own.slice(0, n);
                    const starts = tags.filter((t) => t !== own && t.startsWith(frag));
                    const inside = tags.filter((t) => t !== own && !t.startsWith(frag) && t.includes(frag));
                    if (!starts.length && inside.length && !tags.includes(frag)) return resolve({ id: b.id, own, frag, inside });
                  }
                }
              }
              resolve(null);
            };
          };
        }),
    );
    assert(pick, 'no post in the demo library sets up the case (a tag fragment that only appears inside other tags)');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.focus('main input[type=search]');
    await page.keyboard.type(`tag:"${pick.own}"`, { delay: 5 });
    await waitFor(page, (id) => !!document.querySelector(`main [data-id="${id}"]`), pick.id);
    await sleep(300);
    await page.evaluate((id) => document.querySelector(`main [data-id="${id}"]`).focus(), pick.id);
    await press(page, 't');
    await page.waitForSelector('[data-detail]', { timeout: 3000 });
    await waitFor(page, () => document.activeElement?.getAttribute('role') === 'combobox');
    await page.keyboard.type(pick.frag, { delay: 20 });
    await sleep(150);
    const combo = await page.evaluate(() => {
      const el = document.activeElement;
      const opt = document.getElementById(el.getAttribute('aria-activedescendant') ?? '');
      return { options: [...document.querySelectorAll('[data-detail] [role="option"]')].map((o) => o.textContent.trim()), active: opt?.textContent?.trim() ?? null };
    });
    assert(combo.options.some((o) => pick.inside.some((t) => o.startsWith(`#${t}`))), `the other tag is not even offered, the case is not set up: ${show(combo)}`);
    assert(combo.active && !pick.inside.some((t) => combo.active.startsWith(`#${t}`)), `the highlighted row is a tag that only contains "${pick.frag}": ${show(combo)}`);
    await press(page, 'Enter');
    await sleep(400);
    const tags = await page.evaluate(
      (id) =>
        new Promise((resolve) => {
          const req = indexedDB.open('twtdash');
          req.onsuccess = () => {
            const get = req.result.transaction('bookmarks').objectStore('bookmarks').get(id);
            get.onsuccess = () => resolve(get.result.tags);
          };
        }),
      pick.id,
    );
    assert(tags.includes(pick.frag), `"${pick.frag}" + Enter did not add #${pick.frag}: ${tags.join(', ')}`);
    assert(!pick.inside.some((t) => tags.includes(t)), `"${pick.frag}" + Enter added a tag that only contains it: ${tags.join(', ')}`);
    // Clean up: undo the tag, close the panel, clear the search.
    await press(page, 'Escape');
    await sleep(80);
    await press(page, 'Escape');
    await sleep(80);
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[data-detail]'));
    await press(page, 'z', { ctrl: true });
    await sleep(300);
    await page.focus('main input[type=search]');
    await press(page, 'Escape');
    await sleep(300);
    await blur(page);
  });

  await suite.check('Ctrl+Z takes the "Archived · Undo" toast away with it (no Undo left that says "Nothing to undo")', async () => {
    await settle(page);
    const before = await readCount(page);
    await focusFirstPost(page);
    await press(page, 'x');
    await press(page, 'j', { shift: true, times: 2 });
    await page.waitForSelector('[data-bulk]', { timeout: 3000 });
    await press(page, 'e');
    await waitFor(page, (n) => Number(document.querySelector('main h1 + span')?.getAttribute('data-count')) === n, before - 3);
    const undoToasts = () => page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].filter((t) => t.querySelector('[data-button]')).map((t) => t.textContent.trim()));
    await waitFor(page, () => [...document.querySelectorAll('[data-sonner-toast]')].some((t) => t.querySelector('[data-button]')));
    assert((await undoToasts()).length === 1, `expected one toast with Undo after archiving: ${show(await undoToasts())}`);
    await press(page, 'z', { ctrl: true });
    await waitFor(page, (n) => Number(document.querySelector('main h1 + span')?.getAttribute('data-count')) === n, before);
    await waitFor(page, () => ![...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].some((t) => t.querySelector('[data-button]'))).catch(async () => {
      throw new Error(`a toast still offers Undo after Ctrl+Z: ${show(await undoToasts())}`);
    });
    const left = await page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].map((t) => t.textContent.trim()));
    assert(left.length >= 1, 'Ctrl+Z gave no confirmation that the action was undone');
    await sleep(300);
  });

  await suite.check('changing screen moves focus to the new heading and renames the tab', async () => {
    await blur(page);
    await press(page, 'g');
    await press(page, 'i');
    await waitFor(page, () => location.hash === '#/insights');
    await waitFor(page, () => document.activeElement?.tagName === 'H1', undefined, 6000);
    assert(/^Insights · twtdash$/.test(await page.title()), `title is "${await page.title()}"`);
    await press(page, 'g');
    await press(page, 'u');
    await waitFor(page, () => location.hash === '#/library/unread');
    await waitFor(page, () => document.activeElement?.tagName === 'H1', undefined, 6000);
    assert(/^Unread · twtdash$/.test(await page.title()), `title is "${await page.title()}"`);
    // g s goes to Starred and must not also star a post.
    await press(page, 'g');
    await press(page, 's');
    await waitFor(page, () => location.hash === '#/library/starred');
    await setHash(page, '#/library/all');
  });

  await suite.check('checkbox tick is drawn only when checked; cards expose list semantics', async () => {
    await focusFirstPost(page);
    await press(page, 'x');
    await sleep(200);
    const boxes = await page.evaluate(() => {
      const all = [...document.querySelectorAll('main [role="checkbox"]')];
      return {
        total: all.length,
        uncheckedWithTick: all.filter((b) => b.getAttribute('aria-checked') === 'false' && b.querySelector('svg')).length,
        checkedWithTick: all.filter((b) => b.getAttribute('aria-checked') === 'true' && b.querySelector('svg')).length,
        names: new Set(all.map((b) => b.getAttribute('aria-label'))).size,
      };
    });
    assert(boxes.total > 3 && boxes.uncheckedWithTick === 0 && boxes.checkedWithTick === 1, `checkbox ticks: ${show(boxes)}`);
    const sem = await page.evaluate(() => {
      const card = document.querySelector('main article[data-id]');
      return {
        list: !!card.closest('[role="list"]'),
        item: card.parentElement.getAttribute('role'),
        heading: card.querySelector('h2')?.textContent?.trim(),
        time: !!card.querySelector('time[datetime]'),
        star: card.querySelector('button[aria-pressed]')?.getAttribute('aria-label'),
        lang: card.querySelector('[dir="auto"]') ? true : false,
      };
    });
    assert(sem.list && sem.item === 'listitem' && sem.heading && sem.time && sem.star === 'Star' && sem.lang, `card semantics: ${show(sem)}`);
    await page.emulateMediaFeatures([{ name: 'forced-colors', value: 'active' }, { name: 'prefers-color-scheme', value: 'dark' }]);
    await sleep(200);
    await shot(page, 'forced-colors-select');
    await page.emulateMediaFeatures([{ name: 'forced-colors', value: 'none' }, { name: 'prefers-color-scheme', value: 'light' }]);
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[data-bulk]'));
  });

  await suite.check('list, table and gallery keep one Tab stop; the table header box is reachable; compact rows are 36px', async () => {
    await blur(page);
    await press(page, '2');
    await waitFor(page, () => !!document.querySelector('main div[data-id]'));
    let stops = await page.evaluate(() => document.querySelectorAll('main [data-id][tabindex="0"]').length);
    assert(stops === 1, `list has ${stops} Tab stops`);
    await page.evaluate(() => document.querySelector('main div[data-id]').focus());
    const first = (await active(page)).post;
    await press(page, 'j');
    assert((await active(page)).post && (await active(page)).post !== first, 'j did not move focus in the list');
    // Compact density from the palette.
    await ctrlK(page);
    await page.waitForSelector('[cmdk-input]');
    await page.keyboard.type('compact', { delay: 15 });
    await sleep(150);
    await press(page, 'Enter');
    await waitFor(page, () => !document.querySelector('[cmdk-input]'));
    await waitFor(page, () => Math.round(document.querySelector('main div[data-id]')?.getBoundingClientRect().height ?? 0) === 36);
    await shot(page, 'list-compact');
    await ctrlK(page);
    await page.waitForSelector('[cmdk-input]');
    await page.keyboard.type('comfortable', { delay: 15 });
    await sleep(150);
    await press(page, 'Enter');
    await waitFor(page, () => !document.querySelector('[cmdk-input]'));
    await waitFor(page, () => (document.querySelector('main div[data-id]')?.getBoundingClientRect().height ?? 0) > 60);

    await blur(page);
    await press(page, '3');
    await waitFor(page, () => !!document.querySelector('main tr[data-id]'));
    await page.evaluate(() => document.querySelector('main tr[data-id]').focus());
    const row = (await active(page)).post;
    await press(page, 'Tab', { shift: true });
    const head = await active(page);
    assert(head.role === 'checkbox' && !head.inPost, `Shift+Tab from a row did not reach the select-all box: ${show(head)}`);
    await press(page, 'Tab');
    assert((await active(page)).post === row, `Tab from the header did not return to the current row: ${show(await active(page))}`);
    await press(page, 'Tab'); // the row's own checkbox
    await press(page, 'Tab'); // out of the table
    assert(!(await active(page)).inPost, `Tab did not leave the table after the row's own controls: ${show(await active(page))}`);

    await blur(page);
    await press(page, '4');
    await waitFor(page, () => !!document.querySelector('main button[data-id]'));
    stops = await page.evaluate(() => document.querySelectorAll('main [data-vkey] button[tabindex="0"]').length);
    assert(stops === 1, `gallery has ${stops} Tab stops`);
    await page.evaluate(() => document.querySelector('main button[data-id]').focus());
    const tile = (await active(page)).post;
    await press(page, 'j');
    assert((await active(page)).post && (await active(page)).post !== tile, 'j did not move between gallery posts');
    await shot(page, 'gallery-focus');
    await blur(page);
    await press(page, '1');
    await waitFor(page, () => !!document.querySelector('main article[data-id]'));
  });

  await suite.check('single-key shortcuts can be turned off (arrows, Enter and Ctrl shortcuts keep working)', async () => {
    await page.evaluate(() => {
      const KEY = '__twtdash_preview_storage';
      const cur = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      localStorage.setItem(KEY, JSON.stringify({ ...cur, settings: { ...(cur.settings ?? {}), singleKeyShortcuts: false } }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitFor(page, () => performance.getEntriesByName('data:complete').length > 0, undefined, 60_000);
    await settle(page);
    await press(page, 'Tab');
    await press(page, 'Enter'); // skip link
    const n = await tabUntil(page, (a) => !!a.post, { max: 30 });
    assert(n > 0, 'Tab never reached a post');
    const ids = await postIds(page);
    await press(page, 'j');
    assert((await active(page)).post === ids[0], 'j moved focus although single-key shortcuts are off');
    await press(page, 's');
    await press(page, 'g');
    await press(page, 'i');
    await sleep(200);
    assert((await page.evaluate(() => location.hash)) === '#/library/all', 'g i navigated although single-key shortcuts are off');
    await press(page, 'ArrowDown');
    assert(await isBelow(page, ids[0], (await active(page)).post), 'ArrowDown stopped working with single-key shortcuts off');
    await ctrlK(page);
    await page.waitForSelector('[cmdk-input]', { timeout: 3000 });
    await press(page, 'Escape');
    await waitFor(page, () => !document.querySelector('[cmdk-input]'));
    await page.evaluate(() => {
      const KEY = '__twtdash_preview_storage';
      const cur = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      localStorage.setItem(KEY, JSON.stringify({ ...cur, settings: { ...(cur.settings ?? {}), singleKeyShortcuts: true } }));
    });
  });

  await page.close();
  suite.untrack(ctx);

  /* ------------------------------------------- 720×450 = 1440×900 at 200% browser zoom */
  const zoom = suite.track(await newPage(browser, { viewport: { width: 720, height: 450 }, theme: 'dark', label: 'kbd:720x450' }));
  const zp = zoom.page;
  await openApp(zp, server.url, { query: 'demo', hash: '#/library/all' });

  await suite.check('drawer at 720×450: focus moves in, is trapped, everything is reachable, Escape returns to the button', async () => {
    // The menu is the last button of the bottom bar, which follows the page: one Shift+Tab from the top.
    await zp.keyboard.down('Shift');
    const n = await tabUntil(zp, (a) => a.label === 'Open menu', { max: 4 });
    await zp.keyboard.up('Shift');
    assert(n > 0 && n <= 3, `menu button not within 3 Shift+Tabs (${n})`);
    assert((await zp.$eval('button[aria-label="Open menu"]', (b) => b.getAttribute('aria-expanded'))) === 'false', 'aria-expanded should be false');
    await press(zp, 'Enter');
    await zp.waitForSelector('#app-drawer', { timeout: 3000 });
    await waitFor(zp, () => !!document.activeElement?.closest?.('#app-drawer'));
    await sleep(350); // the sheet slides in from below
    const d = await zp.evaluate(() => {
      const el = document.getElementById('app-drawer');
      const r = el.getBoundingClientRect();
      return { role: el.getAttribute('role'), expanded: document.querySelector('button[aria-label="Open menu"]').getAttribute('aria-expanded'), bottom: Math.round(r.bottom), right: Math.round(r.right), vw: innerWidth, vh: innerHeight };
    });
    assert(d.role === 'dialog' && d.expanded === 'true', `drawer is not an expanded dialog: ${show(d)}`);
    assert(d.bottom <= d.vh + 1 && d.right <= d.vw, `drawer does not fit the screen: ${show(d)}`);
    await shot(zp, 'drawer-720x450');
    const seen = new Set();
    for (let i = 0; i < 60; i++) {
      await press(zp, 'Tab', { gap: 15 });
      const a = await active(zp);
      assert(a.inDrawer, `Tab ${i + 1} left the drawer: ${show(a)}`);
      assert(a.visible && a.rect.top >= -1 && a.rect.bottom <= 451, `focused drawer control is off screen: ${show(a)}`);
      seen.add(`${a.tag}|${a.label ?? a.text}`);
    }
    assert(seen.size >= 8, `only ${seen.size} controls reachable in the drawer`);
    await press(zp, 'Escape');
    await waitFor(zp, () => !document.getElementById('app-drawer'));
    await sleep(100);
    const back = await active(zp);
    assert(back.label === 'Open menu', `Escape did not return focus to the menu button: ${show(back)}`);
    assert((await zp.$eval('button[aria-label="Open menu"]', (b) => b.getAttribute('aria-expanded'))) === 'false', 'aria-expanded not reset');
    // Following a link closes the drawer and lands on the new page's heading.
    await press(zp, 'Enter');
    await zp.waitForSelector('#app-drawer');
    const went = await zp.evaluate(() => {
      const btn = [...document.querySelectorAll('#app-drawer nav button, #app-drawer nav a')].find((b) => /insights/i.test(b.textContent ?? ''));
      btn?.focus();
      return !!btn;
    });
    assert(went, 'Insights link not found in the drawer');
    await press(zp, 'Enter');
    await waitFor(zp, () => location.hash === '#/insights' && !document.getElementById('app-drawer'));
    await waitFor(zp, () => document.activeElement?.tagName === 'H1', undefined, 6000);
    await setHash(zp, '#/library/all');
  });

  await suite.check('dialogs fit at 200% zoom: body scrolls, actions stay on screen', async () => {
    for (const [name, query, w, h] of [
      ['collection', 'new collection', 720, 450],
      ['shortcuts', 'keyboard short', 720, 450],
      ['collection', 'new collection', 640, 360],
    ]) {
      await zp.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
      await sleep(150);
      await ctrlK(zp);
      await zp.waitForSelector('[cmdk-input]', { timeout: 3000 });
      const pal = await zp.evaluate(() => {
        const r = document.querySelector('[cmdk-root]').closest('[role="dialog"]').getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight };
      });
      assert(pal.top >= 0 && pal.bottom <= pal.vh, `palette does not fit ${w}×${h}: ${show(pal)}`);
      await zp.keyboard.type(query, { delay: 15 });
      await sleep(150);
      await press(zp, 'Enter');
      await waitFor(zp, () => !document.querySelector('[cmdk-input]') && !!document.querySelector('[role="dialog"]'));
      await sleep(350);
      const m = await zp.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        const r = d.getBoundingClientRect();
        const submit = d.querySelector('button[type="submit"]');
        const sr = submit?.getBoundingClientRect();
        const close = d.querySelector('button[aria-label="Close"]')?.getBoundingClientRect();
        const scroller = [...d.querySelectorAll('*')].find((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY));
        return {
          top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, vh: innerHeight,
          submit: sr ? { top: Math.round(sr.top), bottom: Math.round(sr.bottom) } : null,
          close: close ? Math.round(close.top) : null,
          scrollable: !!scroller, overflowing: scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : false,
        };
      });
      assert(m.top >= 0 && m.bottom <= m.vh && m.left >= 0 && m.right <= m.vw, `${name} dialog does not fit ${w}×${h}: ${show(m)}`);
      assert(m.scrollable, `${name} dialog body cannot scroll`);
      if (m.submit) assert(m.submit.top >= m.top && m.submit.bottom <= m.vh, `${name} dialog: primary action is off screen at ${w}×${h}: ${show(m)}`);
      assert(m.close !== null && m.close >= 0, `${name} dialog: close button is off screen`);
      await shot(zp, `dialog-${name}-${w}x${h}`);
      // Every control can be reached and is scrolled into view when focused.
      for (let i = 0; i < 14; i++) {
        await press(zp, 'Tab', { gap: 15 });
        const a = await active(zp);
        assert(a.inDialog, `Tab left the ${name} dialog: ${show(a)}`);
        assert(a.rect.top >= m.top - 1 && a.rect.bottom <= m.vh + 1, `${name} dialog: focused control is clipped at ${w}×${h}: ${show(a)}`);
      }
      await press(zp, 'Escape');
      await waitFor(zp, () => !document.querySelector('[role="dialog"]'));
    }
    await zp.setViewport({ width: 720, height: 450, deviceScaleFactor: 1 });
  });

  await suite.check('post panel at 720×450 and 360×640: header fits, focus is inside', async () => {
    for (const [w, h] of [[720, 450], [360, 640]]) {
      await zp.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
      await sleep(200);
      await focusFirstPost(zp);
      await press(zp, 'Enter');
      await zp.waitForSelector('[data-detail]', { timeout: 3000 });
      await sleep(350);
      const m = await zp.evaluate(() => {
        const head = document.querySelector('[data-detail] header');
        const kids = [...head.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0);
        return { sw: head.scrollWidth, cw: head.clientWidth, out: kids.filter((b) => b.getBoundingClientRect().right > innerWidth + 1 || b.getBoundingClientRect().left < -1).length, close: !!head.querySelector('button[aria-label="Close"]') };
      });
      assert(m.sw <= m.cw + 1 && m.out === 0 && m.close, `panel header overflows at ${w}px: ${show(m)}`);
      assert((await active(zp)).inPanel, 'focus is not in the panel');
      await shot(zp, `detail-${w}x${h}`);
      await press(zp, 'Escape');
      await waitFor(zp, () => !document.querySelector('[data-detail]'));
    }
  });

  await suite.check('the focused post is never under a bar: 320×256, 390×844 and 1440×900, with and without the bulk bar', async () => {
    const hidden = [];
    for (const [w, h] of [[320, 256], [390, 844], [1440, 900]]) {
      await zp.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
      await sleep(300);
      for (const bulk of [false, true]) {
        await focusFirstPost(zp);
        if (bulk) {
          await press(zp, 'x');
          await zp.waitForSelector('[data-bulk]');
          await sleep(200);
        }
        for (const key of ['j', 'j', 'j', 'j', 'j', 'j', 'k', 'k', 'k']) {
          await press(zp, key, { gap: 120 });
          const r = await zp.evaluate(() => {
            const box = (e) => e?.checkVisibility() && e.getBoundingClientRect();
            const post = document.activeElement.closest?.('main [data-id]')?.getBoundingClientRect();
            // In a very low window the bar has gone up with the page.
            const top = Math.max(0, box(document.querySelector('[data-page-bar]'))?.bottom ?? 0);
            const foot = Math.min(...['[data-tab-bar]', '[data-bulk]'].map((s) => box(document.querySelector(s))?.top ?? innerHeight).filter((y) => y > top), innerHeight);
            return post ? { top: Math.round(post.top), bottom: Math.round(post.bottom), from: Math.round(top), to: Math.round(foot) } : null;
          });
          // Whole, or, when it is taller than the room, from its first line.
          const fits = r && r.top >= r.from - 1 && (r.bottom <= r.to + 1 || (r.bottom - r.top > r.to - r.from - 24 && r.top <= r.from + 24));
          if (!fits) hidden.push(`${w}×${h}${bulk ? ' bulk' : ''} ${key}: ${show(r)}`);
        }
        await press(zp, 'Escape');
        await press(zp, 'Escape');
        await sleep(200);
      }
    }
    assert(!hidden.length, `${hidden.length}: ${hidden.slice(0, 4).join(' | ')}`);
    await zp.setViewport({ width: 720, height: 450, deviceScaleFactor: 1 });
  });

  // Last: it empties the library.
  await suite.check('removing the sample data leaves focus on the page heading, not on nothing', async () => {
    await setHash(zp, '#/library/all');
    await zp.focus('[data-action="remove-demo"]');
    await press(zp, 'Enter');
    await waitFor(zp, () => !document.querySelector('[data-demo-banner]'), undefined, 10_000);
    await waitFor(zp, () => document.activeElement?.tagName === 'H1').catch(async () => {
      throw new Error(`focus is on ${show(await active(zp))}`);
    });
  });

  await suite.finalStrayErrors();
} finally {
  await close();
  await server.close();
}

const summary = summarize(suite.results);
printTable(suite.results, 'Keyboard journeys');
writeFileSync(arg('out') ? String(arg('out')) : join(RESULTS_DIR, 'keyboard.json'), JSON.stringify({ at: new Date().toISOString(), summary, results: suite.results }, null, 2));
process.exit(summary.fail ? 1 : 0);
