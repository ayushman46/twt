/** Tab goes all the way round every dialog and the reading pane, at four widths: nothing in them pulls the focus back. */
import { launch } from '../lib/browser.mjs';
import { sleep } from '../lib/env.mjs';
import { assert } from '../lib/oracle.mjs';
import { ctrlK, idbAll, idbPut, setHash, settle } from '../lib/ui.mjs';
import { demoPage } from './shared.mjs';

export const name = 'focus';

const WIDTHS = [1440, 1024, 720, 390];

/** Marks what Tab should stop at inside `box`, in the page. A radio group and a toolbar are one stop each, which their tabindex says. */
const markStops = (page, box) =>
  page.evaluate((sel) => {
    const root = [...document.querySelectorAll(sel)].at(-1);
    document.querySelectorAll('[data-stop]').forEach((e) => e.removeAttribute('data-stop'));
    let n = 0;
    for (const el of root.querySelectorAll('a[href], button, input, textarea, select, summary, [tabindex]')) {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (el.tabIndex < 0 || el.disabled || el.type === 'file' || !r.width || !r.height || s.visibility === 'hidden' || el.closest('[aria-hidden="true"], [hidden], [inert]')) continue;
      el.setAttribute('data-stop', String(n++));
    }
    return n;
  }, box);

const at = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return { stop: el?.getAttribute('data-stop') ?? null, dialog: !!el?.closest('[role="dialog"]'), body: el === document.body, what: `${el?.tagName} ${el?.getAttribute('aria-label') ?? el?.textContent?.trim().slice(0, 30) ?? ''}` };
  });

/** Press Tab, or Shift+Tab, until every stop has been visited. Says where it hangs. */
async function around(page, box, { back = false, dialog = true } = {}) {
  const n = await markStops(page, box);
  assert(n > 0, `nothing to stop at in ${box}`);
  const seen = new Set();
  const trail = [];
  for (let i = 0; i < n * 2 + 6 && seen.size < n; i++) {
    if (back) await page.keyboard.down('Shift');
    await page.keyboard.press('Tab');
    if (back) await page.keyboard.up('Shift');
    await sleep(35);
    const a = await at(page);
    if (dialog) assert(a.dialog, `Tab ${i + 1} left the dialog: ${a.what}`);
    if (a.stop !== null) seen.add(a.stop);
    trail.push(a.what);
  }
  if (seen.size < n) {
    const missed = await page.evaluate((s) => [...document.querySelectorAll('[data-stop]')].filter((e) => !s.includes(e.getAttribute('data-stop'))).map((e) => `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent.trim().slice(0, 30)}`), [...seen]);
    throw new Error(`${back ? 'Shift+Tab' : 'Tab'} never reached ${missed.length} of ${n}: ${missed.slice(0, 4).join(' | ')}; last: ${trail.slice(-4).join(' > ')}`);
  }
  return n;
}

const DIALOG = '[role="dialog"]';
const gone = (page, box) => page.waitForFunction((s) => !document.querySelector(s), { timeout: 4000 }, box);

async function command(page, words) {
  await page.evaluate(() => document.activeElement?.blur());
  await ctrlK(page);
  await page.waitForSelector('[cmdk-input]', { timeout: 4000 });
  await page.keyboard.type(words, { delay: 8 });
  await sleep(250);
  await page.keyboard.press('Enter');
  await gone(page, '[cmdk-input]');
}

async function closeDialog(page, box = DIALOG) {
  for (let i = 0; i < 4 && (await page.$(box)); i++) {
    await page.keyboard.press('Escape');
    await sleep(250);
  }
  await gone(page, box);
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('focus');
  try {
    const c = await demoPage(browser, suite, base, { hash: '#/library/all', theme: 'light', label: 'focus' });
    const { page } = c;
    const [first] = await idbAll(page, 'bookmarks');
    await idbPut(page, 'bookmarks', [{ ...first, tags: ['one', 'two'], note: 'a note' }]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await settle(page);

    for (const width of WIDTHS) {
      const label = `${width}px`;
      await page.setViewport({ width, height: 900, isMobile: false, hasTouch: false });
      await setHash(page, '#/home');
      await setHash(page, '#/library/all');
      await page.waitForSelector('main [data-id]', { timeout: 8000 });

      await suite.check(`${label}: Tab and Shift+Tab pass through every control of an opened post, the tag field too`, async () => {
        // As someone new to tags: the line under the field is there while it has the focus.
        await page.evaluate(() => localStorage.removeItem('twtdash:tag-enter'));
        await page.evaluate(() => document.querySelector('main [data-id]').focus());
        await page.keyboard.press('Enter');
        await page.waitForSelector('[data-detail] input[role="combobox"]', { timeout: 5000 });
        await sleep(500);
        // From the page's side the docked pane is not a dialog: Tab may leave it and come round.
        const modal = await page.$('[data-detail][aria-modal="true"]');
        if (modal) {
          await around(page, '[data-detail]', { dialog: false });
          await around(page, '[data-detail]', { dialog: false, back: true });
        }
        // With the field in use: a half-typed word, then on.
        for (const back of [false, true]) {
          await page.focus('[data-detail] input[role="combobox"]');
          await page.keyboard.type('zz');
          await sleep(150);
          if (back) await page.keyboard.down('Shift');
          await page.keyboard.press('Tab');
          if (back) await page.keyboard.up('Shift');
          await sleep(150);
          const now = await page.evaluate(() => {
            const input = document.querySelector('[data-detail] input[role="combobox"]');
            const el = document.activeElement;
            return { inPane: !!el.closest('[data-detail]'), root: el.matches('[data-detail]'), after: !!(input.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING), same: el === input, draft: input.value };
          });
          assert(now.inPane && !now.root && !now.same && now.after === !back, `${back ? 'Shift+Tab' : 'Tab'} from the tag field: ${JSON.stringify(now)}`);
          assert(now.draft === 'zz', 'the half-typed tag is gone');
          await page.focus('[data-detail] input[role="combobox"]');
          await page.keyboard.press('Backspace');
          await page.keyboard.press('Backspace');
        }
        await closeDialog(page, '[data-detail]');
      });

      const dialogs = [
        ['keyboard shortcuts', () => command(page, 'keyboard short')],
        ['new collection', () => command(page, 'new collection')],
        ['a file for an AI app', () => command(page, 'save file for ai')],
      ];
      for (const [what, open] of dialogs) {
        await suite.check(`${label}: Tab goes round "${what}"`, async () => {
          await open();
          await page.waitForSelector(`${DIALOG} button`, { timeout: 5000 });
          await sleep(350);
          await around(page, DIALOG);
          await around(page, DIALOG, { back: true });
          await closeDialog(page);
        });
      }

      await suite.check(`${label}: Tab passes the tag field of the selection bar and comes round`, async () => {
        await page.evaluate(() => document.querySelector('main [data-id]').focus());
        await page.keyboard.press('x');
        await page.waitForSelector('[data-bulk]', { timeout: 4000 });
        await page.keyboard.press('t');
        await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox', { timeout: 4000 });
        await page.keyboard.type('zz');
        // The field is the last thing on the page: one Tab may go to the browser's own bar, and the next ones come round.
        const places = [];
        for (let i = 0; i < 6; i++) {
          await page.keyboard.press('Tab');
          await sleep(60);
          places.push(await at(page));
        }
        assert(places.filter((a) => a.body).length <= 1 && new Set(places.map((a) => a.what)).size > 1, `Tab hangs: ${places.map((a) => a.what).join(' > ')}`);
        await page.keyboard.press('Escape');
        await sleep(200);
        for (let i = 0; i < 4 && (await page.$('[data-bulk]')); i++) {
          await page.keyboard.press('Escape');
          await sleep(200);
        }
      });

      await suite.check(`${label}: Tab goes round "delete everything"`, async () => {
        await setHash(page, '#/settings/data');
        await (await page.waitForSelector('[data-setting="delete-all"] button')).click();
        await page.waitForSelector(`${DIALOG} button`, { timeout: 5000 });
        await sleep(300);
        await around(page, DIALOG);
        await around(page, DIALOG, { back: true });
        await closeDialog(page);
      });
    }
    await suite.finalStrayErrors();
  } finally {
    await close();
  }
}
