/**
 * Small screens (360×740): every main screen fits without horizontal scroll,
 * the tab bar and its menu sheet navigate, nothing hides behind the bar, and primary controls are
 * large enough to tap.
 */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { aria, ctrlK, dismissToasts, icon, openApp, overflowReport, readCount, setHash, waitCount } from '../lib/ui.mjs';

export const name = 'mobile';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SCREENS = ['#/home', '#/library/all', '#/insights', '#/settings/general', '#/settings/ai', '#/recall', '#/shelf', '#/ask', '#/wrapped'];

/** Buttons named "Open menu" that can be seen: exactly one at any width below 1024px. */
const visibleMenuButtons = (page) => page.$$eval(aria('openMenu', 'button'), (l) => l.filter((b) => b.checkVisibility()).length);

export async function run({ base, suite, opts = {} }) {
  const themes = opts.themes ?? ['dark', 'light'];
  const { browser, close } = await launch('mobile');
  try {
    for (const theme of themes) {
      const ctx = suite.track(await newPage(browser, { viewport: 'mobile', theme, label: `mobile:${theme}` }));
      const { page } = ctx;
      if (theme === themes[0]) {
        await suite.check('Welcome before the first import has the screen to itself: no tab bar', async () => {
          await openApp(page, base, { hash: '#/welcome', data: false });
          await page.waitForSelector('main h1');
          assertEq(await page.$('[data-tab-bar]'), null, 'tab bar on Welcome');
        });
      }
      await openApp(page, base, { query: 'demo', hash: '#/home' });

      for (const h of SCREENS) {
        await suite.check(`${h} fits 360px without horizontal scroll (${theme})`, async () => {
          await setHash(page, h);
          await sleep(300);
          const r = await overflowReport(page);
          assert(!r.overflow, `scrollWidth ${r.sw} > ${r.vw}: ${r.offenders.map((o) => `${o.sel} (${o.right}px)`).join('; ')}`);
        });
      }

      await suite.check(`tab bar: five tabs, the current one marked, one menu button (${theme})`, async () => {
        for (const [h, current] of [['#/home', 'Home'], ['#/library/starred', 'Library'], ['#/recall', 'Recall'], ['#/ask', 'Ask'], ['#/shelf', null], ['#/settings/general', null]]) {
          await setHash(page, h);
          const bar = await page.$eval('[data-tab-bar]', (nav) => ({
            tabs: nav.querySelectorAll('button').length,
            current: [...nav.querySelectorAll('[aria-current="page"]')].map((b) => b.textContent.trim()),
            bottom: innerHeight - nav.getBoundingClientRect().bottom,
            small: [...nav.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44).length,
            cut: [...nav.querySelectorAll('span')].filter((s) => s.scrollWidth > s.clientWidth).map((s) => s.textContent),
          }));
          assertEq(bar.tabs, 5, 'tabs');
          assertEq(bar.current.join(), current ?? '', `current tab on ${h}`);
          assertEq(bar.bottom, 0, 'gap under the bar');
          assertEq(bar.small, 0, 'tabs under 44px');
          assertEq(bar.cut.join(), '', 'labels cut');
          assertEq(await visibleMenuButtons(page), 1, `menu buttons on ${h}`);
        }
      });

      await suite.check(`nothing is hidden behind the tab bar at the end of a page (${theme})`, async () => {
        const hidden = [];
        for (const h of SCREENS) {
          await setHash(page, h);
          // A virtual list grows as it is measured, and a post in Recall as its picture gets its room: go to the end until it stays there.
          for (let last = -1, same = 0, i = 0; i < 20; i++) {
            const y = await page.evaluate(() => (window.scrollTo(0, document.documentElement.scrollHeight), window.scrollY));
            await sleep(120);
            same = y === last ? same + 1 : 0;
            if (same === 3) break;
            last = y;
          }
          const under = await page.evaluate(() => {
            const top = document.querySelector('[data-tab-bar]').getBoundingClientRect().top;
            const boxed = (el) => {
              // Inside its own scroll box: it can be scrolled up.
              for (let p = el.parentElement; p && p.id !== 'main'; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) return true;
              return false;
            };
            return [...document.querySelectorAll('main button, main a, main input, main textarea, main p, main span, main h2, main h3')]
              .filter((e) => {
                const r = e.getBoundingClientRect();
                return e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && r.width > 2 && r.height > 2 && r.bottom > top + 1 && (e.textContent.trim() || e.getAttribute('aria-label')) && !e.closest('.sr-only') && !boxed(e);
              })
              .map((e) => `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent.trim()).slice(0, 30)}" +${Math.round(e.getBoundingClientRect().bottom - top)}px`)
              .slice(0, 2);
          });
          if (under.length) hidden.push(`${h}: ${under.join(', ')}`);
        }
        assert(!hidden.length, hidden.join(' | '));
      });

      await suite.check(`the tab bar gives way to the bulk bar, and the page does not jump (${theme})`, async () => {
        await setHash(page, '#/library/all');
        const height = () => page.evaluate(() => document.querySelector('#root > div').getBoundingClientRect().height);
        const before = await height();
        await page.$eval(`main article[data-id] button:has(${icon('ellipsis')})`, (b) => b.focus());
        await page.keyboard.press('x');
        await page.waitForSelector('[data-bulk]');
        assertEq(await page.$('[data-tab-bar]'), null, 'tab bar while posts are selected');
        assert(Math.abs((await height()) - before) < 1, `page height ${before} → ${await height()}`);
        await page.keyboard.press('Escape');
        await page.waitForSelector('[data-tab-bar]');
      });

      await suite.check(`menu sheet: opens from the tab bar, navigates and closes (${theme})`, async () => {
        await setHash(page, '#/home');
        const open = await page.$(aria('openMenu', '[data-tab-bar] button'));
        assert(open, 'menu button not found in the tab bar');
        await open.click();
        // The desktop sidebar stays in the DOM (hidden); the sheet is the one inside the fixed overlay.
        await page.waitForSelector('.fixed aside nav', { visible: true, timeout: 3000 });
        await sleep(300);
        const sheet = await page.$eval('#app-drawer', (d) => {
          const rows = [...d.querySelectorAll('nav [data-nav-item]')];
          const r = d.getBoundingClientRect();
          return {
            bottom: innerHeight - r.bottom,
            tall: r.height / innerHeight,
            names: rows.slice(0, 6).map((b) => b.firstChild.nextSibling.textContent.trim()),
            columns: new Set(rows.slice(0, 6).map((b) => Math.round(b.getBoundingClientRect().left))).size,
            small: [...d.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.getAttribute('aria-label') || b.textContent.trim()),
            settings: d.querySelector('[aria-label="Settings"]').getBoundingClientRect().bottom <= innerHeight,
          };
        });
        assertEq(sheet.bottom, 0, 'gap under the sheet');
        assert(sheet.tall <= 0.861, `sheet takes ${Math.round(sheet.tall * 100)}% of the screen`);
        assertEq(sheet.names.join(), 'Unread,Starred,Shelf,Archive,Insights,Wrapped', 'first entries');
        assertEq(sheet.columns, 2, 'columns');
        assertEq(sheet.small.join(), '', 'targets under 44px');
        assert(sheet.settings, 'Settings is not in sight');
        // Arrow keys: both axes, in the order of the page.
        await page.$eval('#app-drawer nav [data-nav-item]', (b) => b.focus());
        for (const [key, name] of [['ArrowRight', 'Starred'], ['ArrowDown', 'Shelf'], ['ArrowLeft', 'Starred']]) {
          await page.keyboard.press(key);
          const now = await page.evaluate(() => document.activeElement.textContent.trim());
          assert(now.startsWith(name), `${key} went to ${now}, not ${name}`);
        }
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('app-drawer'), { timeout: 3000 });
        assert(await page.evaluate((sel) => document.activeElement?.matches(sel), aria('openMenu', '[data-tab-bar] button')), 'focus did not return to the menu button');
        await page.click(aria('openMenu', '[data-tab-bar] button'));
        await page.waitForSelector('.fixed aside nav', { visible: true, timeout: 3000 });
        await sleep(300);
        const went = await page.evaluate(() => {
          const btn = [...document.querySelectorAll('.fixed aside nav button')].find((b) => /insights/i.test(b.textContent ?? ''));
          btn?.click();
          return !!btn;
        });
        assert(went, 'Insights link not found in the sheet');
        await page.waitForFunction(() => location.hash === '#/insights', { timeout: 3000 });
        await sleep(300);
        const stillOpen = await page.evaluate(() => [...document.querySelectorAll('aside')].some((a) => a.getBoundingClientRect().width > 0 && getComputedStyle(a).visibility !== 'hidden' && a.closest('.fixed')));
        assert(!stillOpen, 'sheet stayed open after navigating');
        assert(await page.evaluate(() => !!document.activeElement?.closest('main')), 'focus did not go to the new page');
      });

      await suite.check(`Back closes the menu sheet and nothing else; a link in it is one step (${theme})`, async () => {
        const at = () => page.evaluate(() => `${location.hash} ${document.getElementById('app-drawer') ? 'open' : 'closed'}`);
        const openSheet = async () => {
          await page.click(aria('openMenu', '[data-tab-bar] button'));
          await page.waitForSelector('#app-drawer nav', { visible: true });
          await sleep(250);
        };
        const closed = () => page.waitForFunction(() => !document.getElementById('app-drawer'), { timeout: 3000 });
        await setHash(page, '#/home');
        await setHash(page, '#/library/all');
        await openSheet();
        await page.goBack();
        await closed();
        assertEq(await at(), '#/library/all closed', 'after Back');
        // Closed by hand: the step is taken back, so the next Back leaves the page.
        await openSheet();
        await page.keyboard.press('Escape');
        await closed();
        await sleep(200);
        assertEq(await at(), '#/library/all closed', 'after Escape');
        await openSheet();
        await page.evaluate(() => [...document.querySelectorAll('#app-drawer [data-nav-item]')].find((b) => /^Shelf/.test(b.textContent)).click());
        await page.waitForFunction(() => location.hash === '#/shelf');
        await closed();
        await page.goBack();
        await sleep(400);
        assertEq(await at(), '#/library/all closed', 'Back from a page opened in the menu');
        await page.goBack();
        await sleep(400);
        assertEq(await at(), '#/home closed', 'and the page before that');
        // Search from the sheet: the palette replaces it.
        await openSheet();
        await page.evaluate(() => document.querySelector('#app-drawer button').click());
        await page.waitForSelector('[cmdk-input]');
        await closed();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 3000 });
        assertEq(await at(), '#/home closed', 'after the palette');
      });

      await suite.check(`Back closes what is open, the topmost only, and never leaves a dead step behind (${theme})`, async () => {
        const at = () => page.evaluate(() => `${location.hash} ${document.querySelectorAll('[role=menu], [role=dialog]:not([data-detail])').length} ${document.querySelector('[data-detail]') ? 'post' : ''}`.trim());
        const focus = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);
        const back = async () => {
          await page.evaluate(() => history.back());
          await sleep(450);
        };
        const open = async (sel) => {
          // Found and scrolled to in one go: between two calls the list may have drawn it anew.
          const hit = await page.evaluateHandle((s) => {
            const e = [...document.querySelectorAll(s)].find((x) => x.checkVisibility() && x.offsetWidth > 0);
            e?.scrollIntoView({ block: 'nearest' });
            return e ?? null;
          }, sel);
          if (!hit.asElement()) throw new Error(`nothing to press: ${sel}`);
          await hit.asElement().click();
          await sleep(350);
        };
        const pick = (re) => page.evaluate((src) => [...document.querySelectorAll('[role^=menuitem]')].filter((e) => new RegExp(src).test(e.textContent)).at(-1).click(), re);
        await setHash(page, '#/home');
        await setHash(page, '#/library/all');
        await page.evaluate(() => scrollTo(0, 0));
        const all = await readCount(page);
        for (const [what, sel, name] of [['Filters', 'main button[aria-label="Filters"]', 'Filters'], ['Sort', 'main button[aria-label^="Sort by"]', 'Sort by: Recently saved']]) {
          await open(sel);
          assertEq(await at(), '#/library/all 1', `${what} open`);
          await back();
          assertEq(await at(), '#/library/all 0', `${what} after Back`);
          assertEq(await focus(), name, `focus after ${what}`);
        }
        // What was chosen in it stays.
        await open('main button[aria-label="Filters"]');
        await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Images').click());
        await page.waitForFunction(() => location.hash.includes('has%3Aimage'));
        await back();
        assertEq(await at(), '#/library/all?q=has%3Aimage 0', 'a filter chosen, then Back');
        assertEq(await page.$eval('main input[type=search]', (e) => e.value.trim()), 'has:image', 'the search');
        await page.evaluate(() => { const e = document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); });
        await page.waitForFunction(() => location.hash === '#/library/all');
        // The address is first, the posts follow.
        await waitCount(page, (n) => n === all);
        // The post's menu, then a dialog from it: one Back for the dialog, and the menu is gone too.
        await open(`main article[data-id] button:has(${icon('ellipsis')})`);
        await back();
        assertEq(await at(), '#/library/all 0', 'the menu of a post');
        await open(`main article[data-id] button:has(${icon('ellipsis')})`);
        await page.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].find((e) => /Add to collection/.test(e.textContent)).click());
        await sleep(300);
        await pick('New collection');
        await page.waitForSelector('[role=dialog] form input');
        await sleep(400);
        await back();
        assertEq(await at(), '#/library/all 0', 'a dialog from a menu');
        await ctrlK(page);
        await page.waitForSelector('[cmdk-input]');
        await sleep(200);
        await back();
        assertEq(await at(), '#/library/all 0', 'the palette');
        // Over an open post: first the menu, then the post.
        await page.evaluate(() => document.querySelector('main article[data-id]').click());
        await page.waitForSelector('[data-detail]');
        await sleep(400);
        await open(aria('more', '[data-detail] button'));
        assertEq(await at(), '#/library/all 1 post', 'the menu over a post');
        await back();
        assertEq(await at(), '#/library/all 0 post', 'Back leaves the post');
        // Closed by hand right after its menu: the post goes for good.
        await open(aria('more', '[data-detail] button'));
        await page.keyboard.press('Escape');
        await sleep(60);
        await page.keyboard.press('Escape');
        await sleep(700);
        assertEq(await at(), '#/library/all 0', 'menu and post closed by hand');
        // Ten times open and closed by hand, some faster than the step is taken back: the next Back is the page's.
        for (let i = 0; i < 10; i++) {
          await open('main button[aria-label^="Sort by"]');
          await page.keyboard.press('Escape');
          await sleep(i % 2 ? 40 : 400);
        }
        await back();
        assertEq(await at(), '#/home 0', 'one Back after ten menus');
        // Reloaded right after closing something: the page does come back, and the step left behind is no page of its own.
        await setHash(page, '#/library/all');
        await open('main button[aria-label^="Sort by"]');
        await page.keyboard.press('Escape');
        await page.reload({ waitUntil: 'load' });
        await page.waitForSelector('[data-tab-bar]');
        await sleep(500);
        await back();
        assertEq(await at(), '#/home 0', 'one Back after a reload');
        // Two layers, and a link from the upper one.
        await page.click(aria('openMenu', '[data-tab-bar] button'));
        await sleep(350);
        const lang = `#app-drawer button:has(${icon('languages')})`;
        await page.click(lang);
        await sleep(300);
        await back();
        assert((await page.$('#app-drawer')) && !(await page.$('[role=menu]')), 'Back closed more than the menu in the sheet');
        await page.click(lang);
        await sleep(300);
        await pick('languages');
        await page.waitForFunction(() => location.hash === '#/settings/general');
        await sleep(400);
        await back();
        assertEq(await at(), '#/home 0', 'Back from a page opened out of two layers');
      });

      await suite.check(`each tab keeps its place; its own tab goes to the top (${theme})`, async () => {
        const tab = async (name) => {
          await page.evaluate((n) => [...document.querySelectorAll('[data-tab-bar] button')].find((b) => b.textContent.trim() === n).click(), name);
          await sleep(900);
        };
        const y = () => page.evaluate(() => Math.round(scrollY));
        const scroll = async (to) => {
          await page.evaluate((n) => scrollTo(0, n), to);
          await sleep(400);
          return y();
        };
        await setHash(page, '#/library/starred');
        const list = await scroll(1500);
        assert(list > 800, `the list is too short to scroll: ${list}`);
        await tab('Home');
        const home = await scroll(500);
        assert(home > 300, `Home is too short to scroll: ${home}`);
        await tab('Library');
        assertEq(await page.evaluate(() => location.hash), '#/library/starred', 'the view it was left in');
        assert(Math.abs((await y()) - list) <= 4, `Library came back at ${await y()}, left at ${list}`);
        await tab('Home');
        assert(Math.abs((await y()) - home) <= 4, `Home came back at ${await y()}, left at ${home}`);
        await tab('Recall');
        await tab('Library');
        await tab('Library');
        assertEq(await y(), 0, 'after its own tab');
        await tab('Library');
        assertEq(await page.evaluate(() => location.hash), '#/library/all', 'and again, at the top: the whole library');
        // Reached by a link, a screen starts at its top.
        await scroll(1500);
        await setHash(page, '#/home');
        await sleep(300);
        assertEq(await y(), 0, 'Home by a link');
      });

      await suite.check(`Undo never covers Recall’s answers or Ask’s field (${theme})`, async () => {
        const archive = async () => {
          await setHash(page, '#/library/all');
          await page.$eval(`main article[data-id] button:has(${icon('ellipsis')})`, (b) => b.focus());
          await page.keyboard.press('e');
          await page.waitForSelector('[data-sonner-toast] button[data-button]');
        };
        const check = async (name, control) => {
          await page.evaluate((n) => [...document.querySelectorAll('[data-tab-bar] button')].find((b) => b.textContent.trim() === n).click(), name);
          await page.waitForSelector(control);
          await sleep(700);
          const r = await page.evaluate((sel) => {
            const toast = [...document.querySelectorAll('[data-sonner-toast]')].filter((e) => e.style.visibility !== 'hidden').at(-1);
            const t = toast.getBoundingClientRect();
            const undo = toast.querySelector('button[data-button]').getBoundingClientRect();
            const c = document.querySelector(sel).getBoundingClientRect();
            return { toast: [t.top, t.bottom], control: [c.top, c.bottom], undo: toast.contains(document.elementFromPoint(undo.left + undo.width / 2, undo.top + undo.height / 2)) };
          }, control);
          assert(r.toast[1] <= r.control[0] || r.toast[0] >= r.control[1], `${name}: ${JSON.stringify(r)}`);
          assert(r.undo && r.toast[0] >= 0, `Undo cannot be pressed on ${name}: ${JSON.stringify(r)}`);
          await dismissToasts(page);
        };
        await archive();
        await check('Recall', '[data-recall-dock]');
        await archive();
        await check('Ask', 'main textarea');
        // With a conversation, the field is docked at the bottom.
        await page.type('main textarea', 'agents');
        await page.keyboard.press('Enter');
        await page.waitForSelector('main .sticky.bottom-page textarea');
        await archive();
        await check('Ask', 'main .sticky.bottom-page');
        assert(await page.$('main .sticky.bottom-page textarea'), 'the conversation is gone: the docked field was not checked');
        await setHash(page, '#/home');
        assertEq(await page.evaluate(() => document.documentElement.style.getPropertyValue('--toast-bottom')), '', 'the lift is left behind');
      });

      await suite.check(`every menu of the library’s bar: 44px rows, no shortcut letters (${theme})`, async () => {
        await setHash(page, '#/library/all');
        await page.evaluate(() => scrollTo(0, 0));
        const buttons = [];
        for (const b of await page.$$('main [data-page-bar] button[aria-haspopup=menu]')) if (await b.evaluate((e) => e.checkVisibility() && e.offsetWidth > 0)) buttons.push(b);
        assert(buttons.length >= 2, `menus in the bar: ${buttons.length}`);
        for (const button of buttons) {
          await button.tap();
          await page.waitForSelector('[role=menu]');
          await sleep(200);
          const bad = await page.$$eval('[role^=menuitem]', (l) => l.filter((e) => e.offsetHeight < 44 || [...e.querySelectorAll('.kbd-hint')].some((k) => k.offsetWidth)).map((e) => `${e.textContent} ${e.offsetHeight}px`));
          assert(!bad.length, bad.join('; '));
          // A tap beside it, as on a phone: after Escape its button would show its tooltip, over the next button.
          await page.touchscreen.tap(4, 4);
          await page.waitForFunction(() => !document.querySelector('[role=menu]'), { timeout: 3000 });
        }
        // The keys are what this window is about: shown even where hints are not.
        await page.keyboard.press('?');
        await page.waitForSelector('[role=dialog] kbd');
        assertEq(await page.$$eval('[role=dialog] kbd', (l) => l.filter((k) => !k.offsetWidth).length), 0, 'key caps hidden in the shortcuts window');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 3000 });
      });

      await suite.check(`768px: the menu button is in the page bar and opens a drawer with every screen (${theme})`, async () => {
        const wide = suite.track(await newPage(browser, { viewport: 'tablet', theme, label: `mobile:768-${theme}` }));
        try {
          await openApp(wide.page, base, { query: 'demo', hash: '#/home' });
          assertEq(await wide.page.$('[data-tab-bar]'), null, 'tab bar at 768px');
          assertEq(await visibleMenuButtons(wide.page), 1, 'menu buttons');
          await wide.page.click(aria('openMenu', 'main button'));
          await wide.page.waitForSelector('.fixed aside nav', { visible: true, timeout: 3000 });
          await sleep(250);
          const d = await wide.page.$eval('#app-drawer', (e) => ({ w: e.getBoundingClientRect().width, left: e.getBoundingClientRect().left, names: [...e.querySelectorAll('[data-nav-item]')].map((b) => b.textContent.replace(/[\d,]+$/, '').trim()) }));
          assertEq(`${d.left} ${d.w}`, '0 304', 'drawer left and width');
          for (const n of ['Home', 'Library', 'Unread', 'Starred', 'Recall', 'Shelf', 'Ask', 'Archive', 'Insights', 'Wrapped']) assert(d.names.includes(n), `${n} is not in the drawer: ${d.names.slice(0, 12).join()}`);
        } finally {
          await wide.page.close();
          suite.untrack(wide);
        }
      });

      await suite.check(`primary controls are at least 32px tall (${theme})`, async () => {
        await setHash(page, '#/library/all');
        const small = await page.evaluate(() =>
          [...document.querySelectorAll('main button, main input, main [role="button"]')]
            .filter((e) => {
              const r = e.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && r.top < innerHeight && r.height < 32 && r.width < 32;
            })
            .map((e) => e.getAttribute('aria-label') || e.textContent?.trim().slice(0, 20) || e.tagName)
            .slice(0, 8),
        );
        if (small.length) return { warn: `small tap targets: ${small.join(', ')}` };
      }, { soft: true });

      await page.close();
      suite.untrack(ctx);
    }

    const ctx = suite.track(await newPage(browser, { viewport: 'mobile', theme: 'light', label: 'mobile:languages' }));
    const { page } = ctx;
    for (const lang of ['hi', 'mr', 'bn', 'gu', 'pa', 'ta', 'te', 'kn', 'ml']) {
      await suite.check(`${lang}: no name is cut in the tab bar or the menu’s grid at 360px`, async () => {
        await openApp(page, base, { query: 'demo', hash: '#/library/all' });
        // Written until it stays: the page may be saving its own settings at the same moment.
        for (let i = 0; i < 4 && (await page.evaluate(() => document.documentElement.lang)) !== lang; i++) {
          await page.evaluate((l) => {
            const k = '__twtdash_preview_storage';
            const v = JSON.parse(localStorage.getItem(k) ?? '{}');
            localStorage.setItem(k, JSON.stringify({ ...v, settings: { ...v.settings, language: l } }));
          }, lang);
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.waitForSelector('main h1');
          await sleep(400);
        }
        assertEq(await page.evaluate(() => document.documentElement.lang), lang, 'language');
        await page.waitForSelector('[data-tab-bar]');
        const wide = await overflowReport(page);
        assert(!wide.overflow, `the library is wider than the screen: ${wide.sw}px`);
        await page.evaluate(() => document.fonts.ready);
        await page.click('[data-tab-bar] [aria-haspopup="dialog"]');
        await page.waitForSelector('#app-drawer nav', { visible: true });
        await sleep(350);
        // Wider than its box, or (vowel signs) taller than it.
        const cut = await page.evaluate(() => [...document.querySelectorAll('[data-tab-bar] .truncate, #app-drawer nav [role="group"] .truncate, #app-drawer nav > div:first-child .truncate')].filter((s) => s.scrollWidth > s.clientWidth || s.scrollHeight > s.clientHeight + 1).map((s) => `${s.textContent} ${s.scrollWidth}x${s.scrollHeight} in ${s.clientWidth}x${s.clientHeight}`));
        assert(!cut.length, cut.join('; '));
        // The current one is bolder, and wider.
        await page.evaluate(() => [...document.querySelectorAll('#app-drawer [data-nav-item]')].find((b) => b.querySelector('svg.lucide-inbox')).click());
        await page.waitForFunction(() => location.hash === '#/library/unread' && !document.getElementById('app-drawer'));
        await page.click('[data-tab-bar] [aria-haspopup="dialog"]');
        await page.waitForSelector('#app-drawer nav', { visible: true });
        await sleep(350);
        const bold = await page.evaluate(() => [...document.querySelectorAll('#app-drawer nav > div:first-child .truncate')].filter((s) => s.scrollWidth > s.clientWidth).map((s) => `${s.textContent} ${s.scrollWidth} in ${s.clientWidth}`));
        const sheet = await page.$eval('#app-drawer', (d) => d.scrollWidth - d.clientWidth);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('app-drawer'), { timeout: 3000 });
        assert(!bold.length && sheet <= 0, `Unread open: ${bold.join('; ')}, sheet ${sheet}px too wide`);
      });

      await suite.check(`${lang}: the sync button, its arrow, its status and the search box’s hint are whole`, async () => {
        await setHash(page, '#/home');
        const sync = await page.$$eval('main [data-page-bar] [data-sync] button', (l) => l.map((b) => ({ right: b.getBoundingClientRect().right, cut: [...b.querySelectorAll('span')].some((s) => s.offsetWidth && s.scrollWidth > s.clientWidth) })));
        assert(sync.length === 2 && sync.every((b) => b.right <= 360 && !b.cut), `sync button: ${JSON.stringify(sync)}`);
        const title = await page.$eval('main h1', (e) => e.scrollWidth - e.clientWidth);
        assert(title <= 0, `the title is cut by ${title}px`);
        const who = await page.$eval('[data-demo-banner] p', (e) => e.scrollWidth - e.clientWidth);
        assert(who <= 0, `"sample data" is cut by ${who}px`);
        await ctrlK(page);
        const hint = await page.waitForSelector('[cmdk-input]').then((h) =>
          h.evaluate((e) => {
            const cv = document.createElement('canvas').getContext('2d');
            cv.font = getComputedStyle(e).font;
            return { needs: Math.ceil(cv.measureText(e.placeholder).width), has: e.clientWidth, overflow: getComputedStyle(e).textOverflow };
          }),
        );
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[role=dialog]'), { timeout: 3000 });
        assert(hint.needs <= hint.has && hint.overflow === 'ellipsis', `placeholder: ${JSON.stringify(hint)}`);
        await page.setViewport({ width: 1280, height: 800 });
        try {
          const status = await page.waitForSelector('aside [data-sync-status]', { visible: true }).then((h) => h.evaluate((e) => `${e.textContent} ${e.scrollWidth > e.clientWidth ? `needs ${e.scrollWidth}, has ${e.clientWidth}` : ''}`.trim()));
          assert(!/needs/.test(status), `sidebar status: ${status}`);
        } finally {
          await page.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
        }
      });

      await suite.check(`${lang}: Insights and the sample-data line fit 360px`, async () => {
        await setHash(page, '#/insights');
        await page.waitForSelector('[data-insight=when] [role=grid]');
        const wide = await overflowReport(page);
        assert(!wide.overflow, `Insights is wider than the screen: ${wide.sw}px`);
        const banner = await page.$eval('[data-demo-banner]', (e) => ({ over: e.scrollWidth - e.clientWidth, h: e.offsetHeight }));
        assert(banner.over <= 0 && banner.h < 50, `sample-data line: ${JSON.stringify(banner)}`);
        // The hours over the week: each ends before the next one starts.
        const hit = await page.$$eval('[data-insight=when] thead th span:not(.sr-only)', (l) =>
          l
            .filter((e) => getComputedStyle(e).position !== 'absolute')
            .map((e) => ({ s: e.textContent, from: e.getBoundingClientRect().left, to: e.getBoundingClientRect().left + e.scrollWidth }))
            .filter((e, i, all) => all[i + 1] && e.to > all[i + 1].from)
            .map((e) => e.s),
        );
        assert(!hit.length, `hours run into each other: ${hit.join('; ')}`);
      });
    }

    await suite.check('the More menu of an open post: 44px rows, no "Open details", no tooltip left after Escape', async () => {
      await setHash(page, '#/library/all');
      await page.waitForSelector('main [data-id]');
      await page.tap('main [data-id]');
      await page.waitForSelector('[data-detail]');
      await sleep(400);
      // The page is in the last language of the loop: the button is found by its icon.
      const more = await page.evaluateHandle(() => document.querySelector('[data-detail] svg.lucide-ellipsis').closest('button'));
      await more.tap();
      await page.waitForSelector('[role=menu]');
      const rows = await page.$$eval('[role=menuitem]', (l) => l.map((e) => ({ h: e.offsetHeight, open: !!e.querySelector('svg.lucide-panel-right') })));
      assert(rows.length >= 4 && rows.every((r) => r.h >= 44), `row heights: ${rows.map((r) => r.h).join()}`);
      assert(!rows.some((r) => r.open), '"Open details" is offered for the post that is open');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role=menu]'), { timeout: 3000 });
      await sleep(500);
      assertEq(await page.$$eval('[role=tooltip]', (l) => l.length), 0, 'tooltips after Escape');
    });
    await page.close();
    suite.untrack(ctx);
  } finally {
    await close();
  }
}
