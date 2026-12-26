/**
 * Theme handling: the system preference is followed, the sidebar toggle
 * switches and persists across reloads, and core text meets WCAG AA contrast
 * (4.5:1) on its own background in both themes.
 */
import { launch, newPage } from '../lib/browser.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { aria, axeViolations, icon, openApp, setHash, settle } from '../lib/ui.mjs';

export const name = 'theme';

const isDark = (page) => page.evaluate(() => document.documentElement.classList.contains('dark'));

/** Contrast ratios for representative text: body, muted meta, and nav labels against their own backgrounds. */
function contrastReport(page) {
  return page.evaluate(() => {
    const parse = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el) => {
      for (let n = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0.9) return c;
      }
      return parse(getComputedStyle(document.body).backgroundColor);
    };
    const ratio = (el) => {
      const fg = parse(getComputedStyle(el).color);
      const bg = bgOf(el);
      if (!fg || !bg) return null;
      const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
    };
    const pick = (sel) => [...document.querySelectorAll(sel)].find((e) => e.textContent?.trim() && e.getBoundingClientRect().height > 0);
    const out = {};
    const body = pick('main p, main h1, main h2');
    if (body) out.body = ratio(body);
    const nav = pick('aside nav button');
    if (nav) out.nav = ratio(nav);
    const muted = pick('main .text-muted');
    if (muted) out.muted = ratio(muted);
    return out;
  });
}

/**
 * Contrast of every visible run of text and every icon under `root`, with translucent fills laid over each
 * other as the screen does (axe skips those on a positioned layer). `min` ones that fall short are returned.
 */
function lowContrast(page, root, min = 4.5) {
  return page.evaluate(
    (rootSel, floor) => {
      const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      // The canvas reads any colour syntax the browser does (color-mix, oklab …).
      const rgba = (c) => {
        cv.clearRect(0, 0, 1, 1);
        cv.fillStyle = c;
        cv.fillRect(0, 0, 1, 1);
        const d = cv.getImageData(0, 0, 1, 1).data;
        return [d[0], d[1], d[2], d[3] / 255];
      };
      const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
      const lum = (c) => c.slice(0, 3).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const surface = (el) => {
        const layers = [];
        for (let n = el; n; n = n.parentElement) {
          const c = rgba(getComputedStyle(n).backgroundColor);
          if (c[3]) layers.push(c);
          if (c[3] === 1) break;
        }
        return layers.reverse().reduce((under, c) => over(c, under), [255, 255, 255]);
      };
      // A filled icon (the verified badge, with its tick cut out of it) is seen by its fill.
      const filled = (el) => (el.tagName === 'svg' && /(^| )fill-/.test(el.getAttribute('class')) ? getComputedStyle(el).fill : null);
      const out = [];
      let seen = 0;
      for (const el of document.querySelectorAll(`${rootSel} *`)) {
        const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!text && el.tagName !== 'svg') continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        seen++;
        const bg = surface(el);
        const [a, b] = [lum(over(rgba(filled(el) ?? getComputedStyle(el).color), bg)), lum(bg)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        if (ratio < (text ? floor : 3)) out.push(`${text ? el.tagName.toLowerCase() : `svg.${el.getAttribute('class')} in ${el.parentElement.className}`.slice(0, 120)} "${el.textContent.trim().slice(0, 24)}" ${ratio.toFixed(2)}:1`);
      }
      return seen ? out : [`nothing to measure in ${rootSel}`];
    },
    root,
    min,
  );
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('theme');
  try {
    // Before any library is loaded into this profile.
    const bare = suite.track(await newPage(browser, { theme: 'light', label: 'theme:empty' }));
    await suite.check('empty library: a failed sync has one ink button, and it is the page’s', async () => {
      await openApp(bare.page, base, { query: 'sync=failed', hash: '#/home', data: false });
      await bare.page.waitForSelector('aside [data-sync="failed"]');
      const ink = await bare.page.evaluate(() => ({ side: document.querySelectorAll('aside button.btn-brand').length, page: document.querySelectorAll('main button.btn-brand').length }));
      assertEq(ink.side, 0, 'ink buttons in the sidebar');
      assert(ink.page >= 1, 'the page has no ink button');
      await bare.page.evaluate(() => localStorage.clear());
    });
    await bare.page.close();
    suite.untrack(bare);

    for (const system of ['dark', 'light']) {
      const ctx = suite.track(await newPage(browser, { theme: system, label: `theme:${system}` }));
      const { page } = ctx;

      await suite.check(`follows the system preference (${system})`, async () => {
        await openApp(page, base, { query: 'demo', hash: '#/home' });
        assert((await isDark(page)) === (system === 'dark'), `html.dark should be ${system === 'dark'}`);
      });

      await suite.check(`switching the theme: everything has its colours in the first frame (${system})`, async () => {
        const r = await page.evaluate(async () => {
          const look = () => ['body', 'main', 'main h1', 'main button', 'main [data-id]', 'aside', 'aside [data-nav-item]', 'aside [aria-current=page]'].map((s) => { const e = document.querySelector(s); const c = e && getComputedStyle(e); return c ? `${s} ${c.backgroundColor} ${c.color} ${c.borderTopColor}` : `${s} missing`; });
          const root = document.documentElement;
          const was = root.classList.contains('dark');
          const flip = async () => {
            const now = root.classList.contains('dark');
            document.querySelector('aside button:has(svg.lucide-sun, svg.lucide-moon)').click();
            while (root.classList.contains('dark') === now) await new Promise((r) => requestAnimationFrame(r));
            await new Promise((r) => requestAnimationFrame(r));
            const first = look();
            await new Promise((r) => setTimeout(r, 400));
            return look().flatMap((l, i) => (l === first[i] ? [] : [`${first[i]} → ${l}`]));
          };
          const late = [...(await flip()), ...(await flip())];
          return { late, same: root.classList.contains('dark') === was, left: root.hasAttribute('data-theme-switching') };
        });
        // Back to following the system: the pages after this one share the settings.
        await page.evaluate(() => {
          const kept = JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}');
          if (kept.settings) delete kept.settings.theme;
          localStorage.setItem('__twtdash_preview_storage', JSON.stringify(kept));
        });
        assert(!r.late.length, r.late.slice(0, 3).join('; '));
        assert(r.same && !r.left, `after two switches: ${JSON.stringify(r)}`);
      });

      await suite.check(`the focus ring has its colour in the first frame (${system})`, async () => {
        await setHash(page, '#/library/all');
        await page.waitForSelector('main article[data-id]');
        const r = await page.evaluate(async () => {
          const probe = document.createElement('i');
          probe.style.color = 'var(--ring)';
          document.body.append(probe);
          const ring = getComputedStyle(probe).color;
          probe.remove();
          const late = [];
          let seen = 0;
          for (const e of document.querySelectorAll('main [data-page-bar] button, main article[data-id], main [role=toolbar] button, aside button')) {
            if (!e.checkVisibility() || e.disabled) continue;
            e.focus({ focusVisible: true, preventScroll: true });
            await new Promise((r) => requestAnimationFrame(r));
            const s = getComputedStyle(e);
            if (s.outlineStyle === 'none') continue;
            seen++;
            if (s.outlineColor !== ring) late.push(`${e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20)} ${s.outlineColor}`);
          }
          document.activeElement.blur();
          return { seen, late };
        });
        assert(r.seen > 20, `only ${r.seen} rings seen`);
        assert(!r.late.length, r.late.slice(0, 4).join('; '));
        await setHash(page, '#/home');
      });

      await suite.check(`text contrast meets WCAG AA (${system})`, async () => {
        const r = await contrastReport(page);
        const low = Object.entries(r).filter(([, v]) => v !== null && v < 4.5);
        assert(Object.keys(r).length >= 2, 'could not sample text for contrast');
        assert(!low.length, `low contrast: ${low.map(([k, v]) => `${k} ${v}:1`).join(', ')}`);
        return { data: r };
      });

      await suite.check(`a switch that is off stands out 3:1 from its row, and its knob from it (${system})`, async () => {
        await setHash(page, '#/settings/general');
        await page.waitForSelector('main [role=switch][data-state=unchecked]');
        const low = await page.$$eval('main [role=switch][data-state=unchecked]', (l) => {
          const nums = (c) => (c.match(/[\d.]+/g) ?? [0, 0, 0, 0]).map(Number);
          const lum = (c) => c.slice(0, 3).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
          const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          return l
            .map((s) => {
              let on = s.parentElement;
              while (on.parentElement && (nums(getComputedStyle(on).backgroundColor)[3] ?? 1) < 1) on = on.parentElement;
              const [row, track, knob] = [on, s, s.firstElementChild].map((e) => lum(nums(getComputedStyle(e).backgroundColor)));
              return [ratio(track, row), ratio(knob, track)].map((r) => Math.round(r * 100) / 100);
            })
            .filter((r) => Math.min(...r) < 3);
        });
        assert(!low.length, `track and knob contrast: ${JSON.stringify(low)}`);
      });

      await suite.check(`higher contrast: Library and Settings pass axe and AA (${system})`, async () => {
        await setHash(page, '#/settings/general');
        const sw = '[data-setting="contrast"] [role="switch"]';
        await page.waitForSelector(sw);
        await page.click(sw);
        await page.waitForFunction(() => document.documentElement.dataset.contrast === 'more', { timeout: 3000 });
        await new Promise((r) => setTimeout(r, 300));
        try {
          const problems = [];
          for (const h of ['#/settings/general', '#/library/all']) {
            await setHash(page, h);
            problems.push(...(await axeViolations(page, 'main')), ...(await lowContrast(page, 'main')), ...(await lowContrast(page, 'aside')));
          }
          assert(!problems.length, problems.slice(0, 8).join('; '));
        } finally {
          await setHash(page, '#/settings/general');
          await page.click(sw);
          await page.waitForFunction(() => !document.documentElement.dataset.contrast, { timeout: 3000 });
          // The switch saved the whole of the settings, the theme of the check above with them.
          await page.evaluate(() => {
            const kept = JSON.parse(localStorage.getItem('__twtdash_preview_storage') ?? '{}');
            if (kept.settings) delete kept.settings.theme;
            localStorage.setItem('__twtdash_preview_storage', JSON.stringify(kept));
          });
        }
      });

      await suite.check(`toasts are ink: words, icon and button are readable (${system})`, async () => {
        await setHash(page, '#/library/all');
        await page.waitForSelector('main article[data-id]');
        // A post's menu button has focus: E archives that post and offers Undo.
        await page.$eval(`main article[data-id] button:has(${icon('ellipsis')})`, (b) => b.focus());
        await page.keyboard.press('e');
        await page.waitForSelector('[data-sonner-toast] button[data-button]', { timeout: 5000 });
        await page.waitForFunction(() => [...document.querySelectorAll('[data-sonner-toast]')].every((el) => el.dataset.mounted === 'true' && el.getAnimations().length === 0));
        const look = await page.$eval('[data-sonner-toast]', (el) => {
          const probe = document.body.appendChild(document.createElement('i'));
          probe.style.cssText = 'color:var(--ink);background:var(--ink-fg)';
          const [t, p] = [getComputedStyle(el), getComputedStyle(probe)];
          const out = { bg: t.backgroundColor, ink: p.color, fg: t.color, inkFg: p.backgroundColor, button: el.querySelector('[data-button]').getBoundingClientRect().height };
          probe.remove();
          return out;
        });
        assertEq(look.bg, look.ink, 'toast fill');
        assertEq(look.fg, look.inkFg, 'toast text');
        assertEq(look.button, 28, 'button height');
        // Sonner removes a leaving toast after 200ms: a longer transition is cut off.
        assertEq(await page.$eval('[data-sonner-toast]', (el) => getComputedStyle(el).transitionDuration), '0.18s', 'toast transition');
        const low = await lowContrast(page, '[data-sonner-toast]');
        assert(!low.length, low.join('; '));
        const bad = await axeViolations(page, '[data-sonner-toaster]');
        assert(!bad.length, bad.join('; '));
      });

      await page.close();
      suite.untrack(ctx);

      const phone = suite.track(await newPage(browser, { theme: system, viewport: 'mobile', label: `theme:phone-${system}` }));
      await suite.check(`phone: tab bar and menu sheet pass axe and AA contrast (${system})`, async () => {
        await openApp(phone.page, base, { query: 'demo', hash: '#/library/all' });
        const problems = [...(await axeViolations(phone.page, '[data-tab-bar]')), ...(await lowContrast(phone.page, '[data-tab-bar]'))];
        await phone.page.click(aria('openMenu', '[data-tab-bar] button'));
        await phone.page.waitForSelector('#app-drawer nav', { visible: true });
        await phone.page.waitForFunction(() => document.getElementById('app-drawer').getAnimations().length === 0 || document.getElementById('app-drawer').getAnimations().every((a) => a.playState === 'finished'));
        problems.push(...(await axeViolations(phone.page, '#app-drawer')), ...(await lowContrast(phone.page, '#app-drawer')));
        assert(!problems.length, problems.slice(0, 8).join('; '));
      });
      await phone.page.close();
      suite.untrack(phone);
    }

    const ctx = suite.track(await newPage(browser, { theme: 'light', label: 'theme:toggle' }));
    const { page } = ctx;
    await suite.check('sidebar toggle switches the theme and it persists after reload', async () => {
      await openApp(page, base, { query: 'demo', hash: '#/home' });
      const before = await isDark(page);
      const toggle = await page.$(aria('toggleTheme', 'button'));
      assert(toggle, 'theme toggle button not found');
      await toggle.click();
      await page.waitForFunction((b) => document.documentElement.classList.contains('dark') !== b, { timeout: 3000 }, before);
      const after = await isDark(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelector('#root')?.children.length > 0, { timeout: 30_000 });
      await settle(page);
      assert((await isDark(page)) === after, 'theme choice did not persist across reload');
    });

    await suite.check('Hindi labels are as light as the English ones: 500 is Regular, 600 is Bold', async () => {
      // Only where the system has the bold cut we name (Windows, macOS); elsewhere the fallback fonts take over.
      const found = await page.evaluate(async () => {
        await Promise.all([400, 500, 600].map((w) => document.fonts.load(`${w} 40px "Indic UI"`, 'संग्रह')));
        const cv = document.createElement('canvas').getContext('2d');
        const width = (w) => ((cv.font = `${w} 40px "Indic UI", monospace`), cv.measureText('सेटिंग्स और संग्रह').width);
        const faces = [...document.fonts].filter((f) => /Indic UI/.test(f.family));
        return { faces: faces.length, loaded: faces.every((f) => f.status === 'loaded'), w: [400, 500, 600].map(width), first: getComputedStyle(document.body).fontFamily.split(',')[1].trim() };
      });
      assertEq(found.faces, 2, 'Indic faces');
      assert(/Indic UI/.test(found.first), `the Indic face is not right after Geist: ${found.first}`);
      if (!found.loaded) return { data: { ...found, note: 'system font not found' } };
      assertEq(found.w[1], found.w[0], '500 and 400');
      assert(found.w[2] > found.w[1], `600 is as light as 500: ${found.w}`);
      return { data: found };
    });

    await suite.check('the sample-data banner follows the theme (light on light, dark on dark)', async () => {
      // Relative luminance of what the banner's words sit on (it is one line on the sheet, with no fill of its own), in each theme.
      const banner = () =>
        page.evaluate(() => {
          const el = document.querySelector('[data-demo-banner]');
          if (!el) return null;
          let on = el;
          while (on.parentElement && /^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(on).backgroundColor)) on = on.parentElement;
          const [r, g, b] = getComputedStyle(on).backgroundColor.match(/[\d.]+/g).map(Number);
          return { dark: document.documentElement.classList.contains('dark'), lum: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 };
        });
      const seen = [];
      for (let i = 0; i < 2; i++) {
        const now = await banner();
        assert(now, 'no sample-data banner on the demo library');
        assert(now.dark ? now.lum < 0.25 : now.lum > 0.85, `banner background luminance ${now.lum.toFixed(2)} in the ${now.dark ? 'dark' : 'light'} theme`);
        seen.push(now.dark);
        const toggle = await page.$(aria('toggleTheme', 'button'));
        await toggle.click();
        await page.waitForFunction((d) => document.documentElement.classList.contains('dark') !== d, { timeout: 3000 }, now.dark);
        await settle(page);
      }
      assert(seen.includes(true) && seen.includes(false), 'both themes were not exercised');
    });
    await page.close();
    suite.untrack(ctx);
  } finally {
    await close();
  }
}
