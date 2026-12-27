/**
 * Every route × theme (dark, light) × viewport (1440×900, 768×1024, 360×740):
 * renders without errors, follows the theme, no horizontal overflow, and
 * library scopes show the count the data says they should.
 */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq, countScope } from '../lib/oracle.mjs';
import { ctrlK, idbAll, openApp, overflowReport, readCount, screenSanity, setHash, waitMark } from '../lib/ui.mjs';
import { enrichDemo, scopeValues } from './shared.mjs';

export const name = 'routes';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function routeList(v) {
  return [
    { hash: '#/home', kind: 'home' },
    { hash: '#/library/all', scope: ['all'] },
    { hash: '#/library/unread', scope: ['unread'] },
    { hash: '#/library/starred', scope: ['starred'] },
    { hash: '#/library/archived', scope: ['archived'] },
    { hash: '#/library/likes', scope: ['likes'] },
    v.category && { hash: `#/library/category/${encodeURIComponent(v.category)}`, scope: ['category', v.category] },
    v.collection && { hash: `#/library/collection/${encodeURIComponent(v.collection)}`, scope: ['collection', v.collection] },
    v.tag && { hash: `#/library/tag/${encodeURIComponent(v.tag)}`, scope: ['tag', v.tag] },
    v.author && { hash: `#/library/author/${encodeURIComponent(v.author)}`, scope: ['author', v.author] },
    v.facet && { hash: `#/library/facet/${encodeURIComponent(v.facet)}`, scope: ['facet', v.facet] },
    { hash: '#/insights', kind: 'insights' },
    ...['general', 'categories', 'ai', 'sync', 'data', 'plan', 'about'].map((s) => ({ hash: `#/settings/${s}`, kind: 'settings' })),
    { hash: '#/recall', kind: 'new' },
    { hash: '#/shelf', kind: 'new' },
    { hash: '#/ask', kind: 'new' },
    { hash: '#/wrapped', kind: 'new' },
    { hash: '#/welcome', kind: 'welcome' },
    { hash: '#/does-not-exist', kind: 'fallback' },
  ].filter(Boolean);
}

export async function run({ base, suite, opts = {} }) {
  const themes = opts.themes ?? ['dark', 'light'];
  const viewports = opts.viewports ?? ['desktop', 'tablet', 'mobile'];
  const { browser, close } = await launch('routes');
  try {
    const seed = suite.track(await newPage(browser, { label: 'routes:seed' }));
    let values;
    await suite.check('seed demo library with collection, archive and likes', async () => {
      await openApp(seed.page, base, { query: 'demo', hash: '#/home' });
      await enrichDemo(seed.page);
      values = await scopeValues(seed.page);
      return { data: { category: values.category, tag: values.tag, author: values.author, facet: values.facet, collection: values.collection } };
    });
    await seed.page.close();
    suite.untrack(seed);
    if (!values) return;
    const routes = routeList(values);

    // The frame around every screen: sidebar and page bar.
    const frame = suite.track(await newPage(browser, { label: 'routes:frame' }));
    await suite.check('sidebar: More is in reach and no row is sliced at the edge (D5)', async () => {
      const { page } = frame;
      await openApp(page, base, { hash: '#/home' });
      const read = () =>
        page.$eval('aside nav', (nav) => {
          const more = [...nav.querySelectorAll('button[data-nav-item][aria-expanded]')].find((b) => b.textContent.trim() === 'More');
          const edge = nav.getBoundingClientRect().bottom;
          return { scrolls: nav.scrollHeight - nav.clientHeight > 1, mask: getComputedStyle(nav).maskImage, maskAbove: /to bottom|^linear-gradient\(rgba?\(0, 0, 0, 0\)/.test(getComputedStyle(nav).maskImage), moreVisible: !!more && more.getBoundingClientRect().bottom < edge, last: edge - nav.lastElementChild.getBoundingClientRect().bottom };
        });
      const top = await read();
      assert(!top.maskAbove, 'the first row is faded at the top of the list');
      assert(top.scrolls, 'the list should be longer than the sidebar here');
      assert(top.moreVisible, 'More is below the fold');
      assert(top.mask !== 'none', 'the list ends without a sign that it goes on');
      await page.$eval('aside nav', (nav) => nav.scrollTo(0, nav.scrollHeight));
      await page.waitForFunction(() => !document.querySelector('aside nav').dataset.moreBelow, { timeout: 3000 });
      const end = await read();
      assert(end.maskAbove, 'a row is cut at the top, with no sign that the list goes on there');
      assert(end.last >= 0, `the last row is cut by ${-end.last}px`);
    });
    await suite.check('sidebar: More is a row, its screens are rows under it, and it stays as it was left', async () => {
      const { page } = frame;
      const read = () =>
        page.$eval('aside nav', (nav) => {
          const more = [...nav.querySelectorAll('button[data-nav-item][aria-expanded]')].find((b) => b.textContent.trim() === 'More');
          const group = [...more.closest('[role="group"]').querySelectorAll('[data-nav-item]')];
          return { open: more.getAttribute('aria-expanded'), h: more.getBoundingClientRect().height, ask: group[0].getBoundingClientRect().height, after: group.slice(group.indexOf(more) + 1).map((b) => b.textContent.trim()) };
        });
      const press = () => page.evaluate(() => [...document.querySelectorAll('aside nav button[aria-expanded]')].find((b) => b.textContent.trim() === 'More').click());
      await setHash(page, '#/home');
      let s = await read();
      assertEq(s.open, 'false', 'folded to begin with');
      assertEq(s.h, s.ask, 'as tall as the rows above it');
      assertEq(s.after.length, 0, 'rows under a folded More');
      await press();
      s = await read();
      assert(s.open === 'true' && s.after.join() === 'Insights,Wrapped', `opened: ${JSON.stringify(s)}`);
      // Arrow keys walk from More into its rows: one group.
      await page.evaluate(() => [...document.querySelectorAll('aside nav button[aria-expanded]')].find((b) => b.textContent.trim() === 'More').focus());
      await page.keyboard.press('ArrowDown');
      assertEq(await page.evaluate(() => document.activeElement.textContent.trim()), 'Insights', 'ArrowDown from More');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitMark(page, 'data:complete');
      assertEq((await read()).open, 'true', 'the choice after a reload');
      await press();
      await setHash(page, '#/insights');
      assertEq((await read()).open, 'false', 'folded stays folded on one of its screens');
      const current = () => page.$$eval('aside nav [aria-current="page"]', (l) => l.map((b) => b.textContent.trim()).join());
      assertEq(await current(), 'More', 'and is itself the current row there');
      await press();
      assertEq(await current(), 'Insights', 'opened, its screen is');
      await setHash(page, '#/home');
      assertEq((await read()).open, 'true', 'open stays open elsewhere');
      await press();
    });
    await suite.check('sidebar: archiving the first post moves no row, and the current row changes at once', async () => {
      const { page } = frame;
      await openApp(page, base, { hash: '#/home' });
      const store = (archived) =>
        page.evaluate(
          (to) =>
            new Promise((done, fail) => {
              const open = indexedDB.open('twtdash');
              open.onsuccess = () => {
                const tx = open.result.transaction('bookmarks', 'readwrite');
                const s = tx.objectStore('bookmarks');
                const all = s.getAll();
                all.onsuccess = () => {
                  const was = all.result.filter((b) => (to ? to.includes(b.id) : b.archived));
                  for (const b of was) s.put({ ...b, archived: to ? 1 : 0 });
                  tx.oncomplete = () => (open.result.close(), done(was.map((b) => b.id)));
                };
              };
              open.onerror = () => fail(open.error);
            }),
          archived,
        );
      const rows = () => page.$$eval('aside nav [data-nav-item]', (l) => l.slice(0, 11).map((b) => `${b.querySelector('.truncate')?.textContent} ${Math.round(b.getBoundingClientRect().top)}`));
      const reload = async () => {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitMark(page, 'data:complete');
        await sleep(400);
      };
      const was = await store(null);
      assert(was.length, 'nothing archived in the seeded library');
      try {
        await reload();
        const empty = await rows();
        const text = await page.$$eval('aside nav [data-nav-item]', (l) => l.find((b) => b.textContent.includes('Archive'))?.textContent);
        assertEq(text, 'Archive', 'an empty Archive is listed, without a number');
        await store(was);
        await reload();
        assertEq((await rows()).join(), empty.join(), 'rows');
      } finally {
        await store(was);
        await reload();
      }
      const fill = await page.evaluate(async () => {
        const row = (n) => [...document.querySelectorAll('aside nav [data-nav-item]')].find((b) => b.textContent.startsWith(n));
        const [home, unread] = [row('Home'), row('Unread')];
        const on = getComputedStyle(home).backgroundColor;
        unread.click();
        while (!unread.hasAttribute('aria-current')) await new Promise((r) => requestAnimationFrame(r));
        return { on, unread: getComputedStyle(unread).backgroundColor, home: getComputedStyle(home).backgroundColor };
      });
      assert(fill.unread === fill.on && /, 0\)$/.test(fill.home), `fills right after the click: ${JSON.stringify(fill)}`);
    });
    await suite.check('page bar: a hairline only while something scrolls under it, one per screen', async () => {
      const { page } = frame;
      const lines = () => page.$$eval('main :is([data-page-bar], .top-under-bar.sticky)', (l) => l.map((e) => getComputedStyle(e, '::after')).filter((s) => s.content !== 'none').map((s) => s.opacity).join());
      for (const h of ['home', 'library/all', 'shelf', 'insights', 'settings/general']) {
        await setHash(page, `#/${h}`);
        await page.evaluate(() => scrollTo(0, 0));
        await page.waitForFunction(() => !document.documentElement.hasAttribute('data-scrolled'));
        await sleep(300);
        assertEq(await lines(), '0', `${h}, at its top`);
        if (!(await page.evaluate(() => (scrollTo(0, 40), scrollY)))) continue;
        await page.waitForFunction(() => document.documentElement.hasAttribute('data-scrolled'));
        // It fades in: on a busy machine the first frame of that can be late.
        for (let i = 0; i < 10 && (await lines()) !== '1'; i++) await sleep(150);
        assertEq(await lines(), '1', `${h}, scrolled`);
      }
    });
    await suite.check('focus scrolls clear of the page bar, and a control in the bar does not move the page', async () => {
      const { page } = frame;
      await setHash(page, '#/settings/general');
      const r = await page.evaluate(async () => {
        const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        scrollTo(0, document.documentElement.scrollHeight);
        await frame();
        const bar = document.querySelector('[data-page-bar]').getBoundingClientRect().bottom;
        const under = [];
        // Shift+Tab, from the end to the start.
        for (const e of [...document.querySelectorAll('main section :is(button, input, select, a[href]), main .max-w-\\[680px\\] :is(button, input, select, a[href])')].reverse()) {
          if (!e.checkVisibility() || e.disabled || e.tabIndex < 0) continue;
          e.focus();
          await frame();
          if (e.getBoundingClientRect().top < bar) under.push(`${e.getAttribute('aria-label') || e.textContent.trim() || e.tagName} at ${Math.round(e.getBoundingClientRect().top)}, bar ends at ${bar}`);
        }
        return under;
      });
      assert(!r.length, r.slice(0, 3).join('; '));
      for (const h of ['#/library/all', '#/shelf']) {
        await setHash(page, h);
        const moved = await page.evaluate(async () => {
          scrollTo(0, 500);
          await new Promise((r) => setTimeout(r, 200));
          const y = scrollY;
          for (const e of document.querySelectorAll('[data-page-bar] button, .top-under-bar :is(a, button)')) if (e.checkVisibility()) e.focus();
          return scrollY - y;
        });
        assertEq(moved, 0, `${h}: focus in the bar scrolled the page`);
        // The search field by Tab, as people get there: Chrome scrolls to its cursor on its own.
        const field = await page.evaluate(async () => {
          const stops = [...document.querySelectorAll('a[href], button, input')].filter((e) => e.checkVisibility() && e.tabIndex >= 0 && !e.disabled);
          stops[stops.findIndex((e) => e.type === 'search' && e.closest('[data-page-bar], .top-under-bar')) + 1].focus({ preventScroll: true });
          return scrollY;
        });
        await page.keyboard.down('Shift');
        await page.keyboard.press('Tab');
        await page.keyboard.up('Shift');
        await page.waitForFunction(() => document.activeElement?.type === 'search', { timeout: 3000 });
        assertEq(await page.evaluate(() => scrollY), field, `${h}: Tab to the search field scrolled the page`);
      }
    });
    await suite.check('page bar: the same title line and search field on every screen (D8)', async () => {
      const { page } = frame;
      const tops = {};
      for (const h of ['home', 'library/all', 'shelf', 'recall', 'insights', 'wrapped']) {
        await setHash(page, `#/${h}`);
        await page.waitForSelector('main [data-page-bar] h1');
        tops[h] = Math.round(await page.$eval('main [data-page-bar] h1', (e) => e.getBoundingClientRect().top));
      }
      assertEq(new Set(Object.values(tops)).size, 1, `title top per screen ${JSON.stringify(tops)}`);
      const field = async (h) => {
        await setHash(page, h);
        const el = await page.waitForSelector('main input[type="search"]');
        return el.evaluate((e) => { const c = getComputedStyle(e); return `${e.getBoundingClientRect().height} ${c.backgroundColor} ${c.borderTopColor}`; });
      };
      assertEq(await field('#/shelf'), await field('#/library/all'), 'search field height, fill and border');
    });
    await suite.check('page bar: title and sample-data line at one x on every screen, whatever its column (1920, 1440, 1024, 768)', async () => {
      const { page } = frame;
      try {
        for (const width of [1920, 1440, 1024, 768]) {
          await page.setViewport({ width, height: 900 });
          const seen = {};
          for (const h of ['home', 'library/all', 'shelf', 'recall', 'ask', 'insights', 'wrapped', 'settings/general']) {
            await setHash(page, `#/${h}`);
            await page.waitForSelector('main [data-page-bar] h1');
            seen[h] = await page.evaluate(() => {
              const x = (s) => Math.round(document.querySelector(s).getBoundingClientRect().left);
              return `${x('main [data-page-bar] h1')} ${x('main [data-demo-banner]')}`;
            });
          }
          assertEq(new Set(Object.values(seen)).size, 1, `${width}px, title and line left: ${JSON.stringify(seen)}`);
          // The columns of Recall and Ask are still in the middle of the sheet.
          for (const h of width >= 1024 ? ['#/recall', '#/ask'] : []) {
            await setHash(page, h);
            const off = await page.evaluate(() => {
              const mid = (e) => e.getBoundingClientRect().left + e.getBoundingClientRect().width / 2;
              return Math.abs(mid(document.querySelector('[data-page-bar]').parentElement) - mid(document.getElementById('main')));
            });
            assert(off <= 1, `${h} is ${off}px off the middle at ${width}px`);
          }
          if (width === 1440) assert(await page.$eval('[data-demo-banner] p', (e) => e.scrollWidth <= e.clientWidth), 'the sample-data line is cut on Ask');
        }
      } finally {
        await page.setViewport({ width: 1440, height: 900 });
      }
    });
    await suite.check('a screen visited for the first time: its title at once and focused, no grey blocks once it was fetched ahead', async () => {
      const { page } = frame;
      // Cold: gone to right after the page has come up.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitMark(page, 'data:complete');
      const title = await page.evaluate(async () => {
        location.hash = '#/recall';
        await new Promise((r) => addEventListener('hashchange', r, { once: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return document.querySelector('main h1')?.textContent;
      });
      assertEq(title, 'Recall', 'title in the first frames');
      await sleep(1000);
      assert(await page.evaluate(() => document.activeElement === document.querySelector('main h1')), 'focus is not on the title of the screen that came');
      // Warm: after a quiet while the chunks are here.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitMark(page, 'data:complete');
      await page.waitForFunction(() => ['RecallView', 'AskView', 'ShelfView', 'InsightsView'].every((n) => performance.getEntriesByType('resource').some((e) => e.name.includes(n))), { timeout: 15_000 });
      await sleep(300);
      await page.evaluate(() => {
        window.__placeholders = 0;
        new MutationObserver(() => { if (document.querySelector('main [data-placeholder]')) window.__placeholders++; }).observe(document.body, { childList: true, subtree: true });
      });
      for (const h of ['#/home', '#/recall', '#/ask', '#/shelf', '#/insights']) await setHash(page, h);
      assertEq(await page.evaluate(() => window.__placeholders), 0, 'placeholders after the screens were fetched ahead');
    });
    await suite.check('a screen that cannot be fetched says so, and Try again brings it', async () => {
      const ctx = suite.track(await newPage(browser, { label: 'routes:chunk', intercept: false }));
      const { page } = ctx;
      try {
        await openApp(page, base, { hash: '#/home' });
        let block = true;
        await page.setRequestInterception(true);
        page.on('request', (r) => void (block && /WrappedView/.test(r.url()) ? r.abort() : r.continue()).catch(() => undefined));
        await page.evaluate(() => { location.hash = '#/wrapped'; });
        const again = await page.waitForSelector('main [role=alert] button', { timeout: 8000 });
        block = false;
        await again.click();
        await page.waitForFunction(() => !document.querySelector('main [role=alert]') && !document.querySelector('main [data-placeholder]') && document.querySelector('main h1'), { timeout: 8000 });
      } finally {
        await page.close();
        suite.untrack(ctx);
      }
    }, { ignoreErrors: true });
    await suite.check('nothing moves while the library is read (CLS under 0.01), after the first visit', async () => {
      const seen = {};
      for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        const ctx = suite.track(await newPage(browser, { viewport, label: 'routes:cls' }));
        const { page } = ctx;
        try {
          await page.evaluateOnNewDocument(() => {
            window.__shifts = [];
            new PerformanceObserver((l) => {
              for (const e of l.getEntries()) if (!e.hadRecentInput) window.__shifts.push({ v: e.value, at: Math.round(e.startTime), what: e.sources.map((s) => `${s.node?.nodeName}.${String(s.node?.className?.baseVal ?? s.node?.className ?? '').slice(0, 50)} ${Math.round(s.previousRect.top)}→${Math.round(s.currentRect.top)}`).slice(0, 3) });
            }).observe({ type: 'layout-shift', buffered: true });
          });
          for (const hash of ['#/home', '#/library/all', '#/recall']) {
            await openApp(page, base, { query: 'demo', hash });
            await page.reload({ waitUntil: 'domcontentloaded' });
            await waitMark(page, 'data:complete');
            await sleep(2000);
            seen[`${viewport.width} ${hash}`] = await page.evaluate(() => window.__shifts);
          }
        } finally {
          await page.close();
          suite.untrack(ctx);
        }
      }
      const sums = Object.fromEntries(Object.entries(seen).map(([k, l]) => [k, Math.round(l.reduce((n, s) => n + s.v, 0) * 1e4) / 1e4]));
      const bad = Object.entries(sums).filter(([, v]) => v >= 0.01);
      assert(!bad.length, bad.map(([k, v]) => `${k}: ${v} ${JSON.stringify(seen[k].filter((s) => s.v > 0.002).slice(0, 3))}`).join(' || '));
      return { data: sums };
    });
    await suite.check('one icon, one meaning: sliders for filters only, no "translate" icon for the language', async () => {
      const { page } = frame;
      await setHash(page, '#/library/all');
      const n = await page.evaluate(() => ({ sliders: document.querySelectorAll('main svg.lucide-sliders-horizontal').length, side: document.querySelectorAll('aside svg:is(.lucide-sliders-horizontal, .lucide-languages)').length }));
      assert(n.sliders <= 1 && !n.side, JSON.stringify(n));
    });
    await suite.check('one name per place: Library and Ask in the title, the palette and the shortcuts', async () => {
      const { page } = frame;
      await setHash(page, '#/library/all');
      assertEq(await page.$eval('main h1', (e) => e.textContent), 'Library', 'title');
      await page.keyboard.press('?');
      await page.waitForSelector('[role=dialog] table');
      const rows = await page.$$eval('[role=dialog] th', (l) => l.map((e) => e.textContent));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role=dialog]'));
      await ctrlK(page);
      await page.waitForSelector('[cmdk-item]');
      const items = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.innerText.split('\n')[0]));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role=dialog]'));
      for (const list of [rows, items]) {
        assert(list.includes('Library') && list.includes('Ask'), `names: ${list.join()}`);
        assert(!list.some((n) => /all bookmarks|ask your/i.test(n)), `a second name: ${list.join()}`);
      }
    });
    await suite.check('Hindi: the sidebar says how long ago the sync was, in full (H5, H10)', async () => {
      const { page } = frame;
      const KEY = '__twtdash_preview_storage';
      const before = await page.evaluate((k) => localStorage.getItem(k), KEY);
      await page.evaluate((k) => {
        const v = JSON.parse(localStorage.getItem(k) ?? '{}');
        localStorage.setItem(k, JSON.stringify({ ...v, settings: { ...v.settings, language: 'hi' } }));
      }, KEY);
      try {
        await openApp(page, base, { query: 'sync=synced', hash: '#/home' });
        const inLanguage = (l) => page.waitForFunction((l) => document.documentElement.lang === l, { polling: 50, timeout: 10_000 }, l).catch(async () => { throw new Error(`the page is not in ${l}: ${await page.evaluate((k) => `${document.documentElement.lang}, saved ${JSON.parse(localStorage.getItem(k) ?? '{}').settings?.language}, ${location.href}`, KEY)}`); });
        await inLanguage('hi');
        const s = await page.$eval('aside [data-sync-status]', (e) => ({ text: e.textContent, cut: e.scrollWidth > e.clientWidth }));
        assertEq(s.text, '2 घंटे पहले', 'sidebar status');
        assert(!s.cut, 'the status is cut off');
        // H10: the notice on Home ends its sentences the Hindi way, not with a full stop here and a danda there.
        await openApp(page, base, { query: 'sync=failed', hash: '#/home' });
        const notice = await page.$eval('main [data-sync-notice] > span', (e) => e.textContent);
        assert(notice.includes('कहा। ') && !notice.includes('.'), `mixed sentence endings: "${notice}"`);
        // The longest ones go on a second line instead of losing their end.
        for (const lang of ['ta', 'ml']) {
          await page.evaluate((k, l) => {
            const v = JSON.parse(localStorage.getItem(k) ?? '{}');
            localStorage.setItem(k, JSON.stringify({ ...v, settings: { ...v.settings, language: l } }));
          }, KEY, lang);
          await openApp(page, base, { query: `sync=synced&${lang}`, hash: '#/home' });
          await inLanguage(lang);
          const w = await page.waitForSelector('aside [data-sync-status=synced]').then((h) => h.evaluate((e) => ({ text: e.textContent, w: e.scrollWidth - e.clientWidth, h: e.scrollHeight - e.clientHeight })));
          assert(w.w <= 0 && w.h <= 1, `${lang}: the status is cut off: ${JSON.stringify(w)}`);
        }
      } finally {
        // The checks below share this profile and expect English and no sync.
        await page.evaluate((k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)), KEY, before);
      }
    });
    await frame.page.close();
    suite.untrack(frame);

    for (const theme of themes) {
      for (const vp of viewports) {
        const ctx = suite.track(await newPage(browser, { viewport: vp, theme, label: `routes:${theme}/${vp}` }));
        const { page } = ctx;
        await openApp(page, base, { hash: '#/home' });
        const fresh = await idbAll(page, 'bookmarks');
        for (const r of routes) {
          await suite.check(`${theme}/${vp} ${r.hash}`, async () => {
            const t0 = await page.evaluate(() => performance.now());
            await setHash(page, r.hash);
            if (r.kind === 'insights') await waitMark(page, 'route:insights:painted', { after: t0, timeout: 15000 }).catch(() => undefined);
            const s = await screenSanity(page);
            assert(s.rootChildren > 0 && s.mainText > 20, `blank or near-empty screen (text=${s.mainText})`);
            assertEq(s.dark, theme === 'dark', 'theme class');
            if (r.scope) {
              const expected = countScope(fresh, r.scope[0], r.scope[1]);
              const shown = await readCount(page);
              assertEq(shown, expected, `count pill for ${r.scope.join(':')}`);
              if (expected > 0) await page.waitForSelector('main [data-id], main [data-vkey]', { timeout: 5000 });
            }
            if (r.kind === 'settings') {
              assert(await page.$('main h2'), 'settings section heading missing');
            }
            if (r.kind === 'fallback') {
              assert(await page.$('main h1'), 'unknown route did not fall back to a screen');
            }
            const o = await overflowReport(page);
            assert(!o.overflow, `horizontal overflow: scrollWidth ${o.sw} > ${o.vw}; offenders ${JSON.stringify(o.offenders)}`);
            if (vp === 'mobile' && r.kind !== 'welcome') {
              const bar = await page.evaluate(() => {
                const nav = document.querySelector('[data-tab-bar]');
                const menu = nav?.querySelector('[aria-haspopup="dialog"]')?.getBoundingClientRect();
                return !!menu && menu.width > 0 && menu.height > 0 && nav.getBoundingClientRect().bottom === innerHeight;
              });
              assert(bar, 'tab bar / menu button not visible');
            }
            if (!s.h1 && r.kind !== 'new') return { warn: 'no <h1> on this screen' };
          });
        }
        await page.close();
        suite.untrack(ctx);
      }
    }
  } finally {
    await close();
  }
}
