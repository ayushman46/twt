/** Command palette (Ctrl+K): open/close, navigation by click and keyboard, search hand-off, post results, commands. */
import { launch } from '../lib/browser.mjs';
import { sleep } from '../lib/env.mjs';
import { assert, assertEq, expectCount } from '../lib/oracle.mjs';
import { ctrlK, hash, idbAll, setHash, settle } from '../lib/ui.mjs';
import { demoPage, stableCount } from './shared.mjs';

export const name = 'palette';

const item = (value) => `[cmdk-item][data-value^="${value}"]`;
const isOpen = (page) => page.evaluate(() => !!document.querySelector('[cmdk-input]'));

async function open(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await ctrlK(page);
  await page.waitForSelector('[cmdk-input]', { timeout: 3000 });
}

async function closed(page) {
  await page.waitForFunction(() => !document.querySelector('[cmdk-input]'), { timeout: 3000 });
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('palette');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/home' });
    const { page } = ctx;
    const rows = await idbAll(page, 'bookmarks');

    await suite.check('Ctrl+K opens, Esc closes, Ctrl+K toggles', async () => {
      await open(page);
      const focused = await page.evaluate(() => document.activeElement?.hasAttribute('cmdk-input'));
      assert(focused, 'palette input not focused');
      await page.keyboard.press('Escape');
      await closed(page);
      await open(page);
      await ctrlK(page);
      await closed(page);
    });

    const nav = [
      ['insights stats analytics', '#/insights'],
      ['all bookmarks library', '#/library/all'],
      ['unread inbox', '#/library/unread'],
      ['starred favorites', '#/library/starred'],
      ['archive', '#/library/archived'],
      ['edit categories', '#/settings/categories'],
      ['settings preferences', '#/settings/general'],
      ['ai categorize settings', '#/settings/ai'],
      ['home', '#/home'],
    ];
    for (const [value, target] of nav) {
      await suite.check(`palette "${value}" → ${target}`, async () => {
        await open(page);
        await page.click(item(value));
        await closed(page);
        await page.waitForFunction((h) => location.hash === h, { timeout: 3000 }, target);
        await settle(page, { quiet: 50 });
      });
    }

    await suite.check('"Sync bookmarks" has the round arrows of every other sync button', async () => {
      await open(page);
      await page.keyboard.type('sync bookmarks');
      await sleep(300);
      const icon = await page.$$eval('[cmdk-item]', (l) => l.find((e) => e.textContent.trim().startsWith('Sync bookmarks'))?.querySelector('svg')?.getAttribute('class'));
      assert(/lucide-refresh-cw/.test(icon ?? ''), `icon: ${icon}`);
      await page.keyboard.press('Escape');
      await closed(page);
    });

    await suite.check('palette keyboard: Enter on the first item, ArrowDown + Enter on the next', async () => {
      await setHash(page, '#/insights');
      await open(page);
      await page.keyboard.press('Enter');
      await closed(page);
      assertEq(await hash(page), '#/home', 'first item (Home)');
      await open(page);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await closed(page);
      assertEq(await hash(page), '#/library/all', 'second item (Library)');
    });

    await suite.check('a command said as a sentence runs with Enter: go to shelf, open settings, export my library', async () => {
      for (const [said, to] of [['go to shelf', '#/shelf'], ['open settings', '#/settings/general'], ['export my library', '#/settings/data']]) {
        await setHash(page, '#/home');
        await open(page);
        await page.keyboard.type(said);
        await page.waitForFunction(() => document.querySelector('[cmdk-item][aria-selected="true"]') && !document.querySelector('[cmdk-item]')?.dataset.value.startsWith('search:'), { timeout: 3000 });
        await page.keyboard.press('Enter');
        await closed(page);
        await page.waitForFunction((h) => location.hash === h, { timeout: 3000 }, to);
      }
      // The posts are still there under it, and "open ai" is a search first.
      await setHash(page, '#/home');
      await open(page);
      await page.keyboard.type('open ai');
      await page.waitForFunction(() => document.querySelector('[cmdk-item]')?.dataset.value === 'search:open ai' && document.querySelector('[cmdk-item][data-value^="post:"]'), { timeout: 3000 });
      await page.keyboard.press('Escape');
      await closed(page);
    });

    await suite.check('palette filters items as you type', async () => {
      await open(page);
      await page.type('[cmdk-input]', 'insig', { delay: 10 });
      await sleep(150);
      const values = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.getAttribute('data-value')));
      assert(values.some((v) => v?.startsWith('insights stats analytics')), 'insights missing');
      assert(!values.some((v) => v?.startsWith('archive ')), 'unrelated items still listed');
      await page.keyboard.press('Escape');
      await closed(page);
    });

    await suite.check('the window keeps its height and the groups their order while typing; the best match is on top', async () => {
      await setHash(page, '#/home');
      await open(page);
      await sleep(300);
      const heights = {};
      const heads = {};
      for (const q of ['', 's', 'star', 'design', 'flashcards', 'zzzz']) {
        await page.$eval('[cmdk-input]', (i) => i.select());
        await page.keyboard.press('Backspace');
        if (q) await page.type('[cmdk-input]', q, { delay: 10 });
        await sleep(150);
        heights[q] = await page.$eval('[role=dialog]:has([cmdk-input])', (d) => Math.round(d.getBoundingClientRect().height));
        heads[q] = await page.$$eval('[cmdk-group-heading]', (l) => l.map((e) => e.textContent));
        const values = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.getAttribute('data-value')));
        assertEq(new Set(values).size, values.length, `a row twice for "${q}"`);
      }
      assertEq(new Set(Object.values(heights)).size, 1, `heights ${JSON.stringify(heights)}`);
      const order = ['Top result', 'Go to', 'Actions', 'Collections', 'Categories', 'People', 'Tags', 'Bookmarks', 'Search'];
      for (const [q, list] of Object.entries(heads)) {
        // "flashcards" is only a hidden word of Recall, "zzzz" is nowhere: no sure match, so Search comes first and Enter searches.
        const sure = !!q && q !== 'zzzz' && q !== 'flashcards';
        assertEq(list[0] === 'Search', !!q && !sure, `Search first for "${q}"`);
        const at = (q && !sure ? list.slice(1) : list).map((h) => order.indexOf(h));
        assert(at.every((n, i) => n >= 0 && (!i || n > at[i - 1])), `"${q}": ${list.join()}`);
        assertEq(list.includes('Top result'), sure, `a top result for "${q}"`);
      }
      await page.keyboard.press('Escape');
      await closed(page);
    });

    await suite.check('a word that is only a hidden word of a page: Enter searches for it', async () => {
      await setHash(page, '#/home');
      await open(page);
      await page.type('[cmdk-input]', 'flashcards', { delay: 10 });
      await sleep(150);
      await page.keyboard.press('Enter');
      await closed(page);
      await page.waitForFunction(() => location.hash.startsWith('#/library/all?') && new URLSearchParams(location.hash.split('?')[1]).get('q') === 'flashcards', { timeout: 3000 });
    });

    await suite.check('layout rows show their number key only in the Library, where it works', async () => {
      const keys = async (at) => {
        await setHash(page, at);
        await open(page);
        const found = await page.$$eval('[cmdk-item][data-value^="layout "]', (l) => l.map((e) => e.querySelector('kbd')?.textContent ?? '-').join(''));
        await page.keyboard.press('Escape');
        await closed(page);
        return found;
      };
      assertEq(await keys('#/library/all'), '1234', 'in the Library');
      assertEq(await keys('#/home'), '----', 'on Home');
    });

    await suite.check('typing text + Enter searches all bookmarks', async () => {
      await setHash(page, '#/home');
      await open(page);
      await page.type('[cmdk-input]', 'from:mayabuilds', { delay: 10 });
      await page.keyboard.press('Enter');
      await closed(page);
      // The search travels in the address (#/library/all?q=…), so Back returns to where the palette was opened.
      await page.waitForFunction(() => location.hash.split('?')[0] === '#/library/all', { timeout: 3000 });
      assertEq(await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('q')), 'from:mayabuilds', 'search in the address');
      const n = await stableCount(page);
      assertEq(n, expectCount(rows, { from: 'mayabuilds' }), 'results');
      const v = await page.$eval('main input:not([type=file])', (i) => i.value);
      assertEq(v, 'from:mayabuilds', 'search box value');
      await page.focus('main input:not([type=file])');
      await page.keyboard.press('Escape');
    });

    await suite.check('people and tags are jump targets ("dan" → Dan Ortiz, "agents" → #agents)', async () => {
      const live = rows.filter((b) => !b.archived);
      const count = (list) => [...list.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map()).entries()].sort((a, b) => b[1] - a[1]);
      // The most-saved author, found by first name; their handle need not start with it.
      const [handle] = count(live.map((b) => b.author.handle)).find(([h]) => /^[A-Za-z]{3,}$/.test(live.find((b) => b.author.handle === h).author.name.split(/\s+/)[0] ?? '')) ?? [];
      assert(handle, 'no author with a plain first name in the demo data');
      const first = live.find((b) => b.author.handle === handle).author.name.split(/\s+/)[0];
      await open(page);
      await page.type('[cmdk-input]', first.toLowerCase(), { delay: 10 });
      await page.waitForSelector(`[cmdk-item][data-value="author:${handle}"]`, { timeout: 3000 });
      const order = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.getAttribute('data-value')));
      const firstPost = order.findIndex((v) => v.startsWith('post:'));
      assert(firstPost < 0 || order.indexOf(`author:${handle}`) < firstPost, `the person is listed below posts: ${order.join(' | ')}`);
      await page.click(`[cmdk-item][data-value="author:${handle}"]`);
      await closed(page);
      await page.waitForFunction((h) => location.hash === h, { timeout: 3000 }, `#/library/author/${encodeURIComponent(handle)}`);
      assertEq(await stableCount(page), rows.filter((b) => b.author.handle.toLowerCase() === handle.toLowerCase()).length, 'posts by that author');

      const [tag] = count(live.flatMap((b) => b.tags ?? [])).find(([t]) => /^[a-z]{4,}$/.test(t)) ?? [];
      assert(tag, 'no one-word tag in the demo data');
      await open(page);
      await page.type('[cmdk-input]', tag, { delay: 10 });
      await page.waitForSelector(`[cmdk-item][data-value="tag:${tag}"]`, { timeout: 3000 });
      const order2 = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.getAttribute('data-value')));
      const firstPost2 = order2.findIndex((v) => v.startsWith('post:'));
      assert(firstPost2 < 0 || order2.indexOf(`tag:${tag}`) < firstPost2, `the tag is listed below posts: ${order2.join(' | ')}`);
      await page.click(`[cmdk-item][data-value="tag:${tag}"]`);
      await closed(page);
      await page.waitForFunction((h) => location.hash === h, { timeout: 3000 }, `#/library/tag/${encodeURIComponent(tag)}`);
      await setHash(page, '#/home');
    });

    await suite.check('"star" puts Starred first; "export" lists every format Settings offers', async () => {
      await open(page);
      await page.type('[cmdk-input]', 'star', { delay: 10 });
      await sleep(200);
      const star = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.getAttribute('data-value')));
      assert(star[0]?.startsWith('starred favorites'), `first row for "star" is ${star[0]}`);
      const posts = star.findIndex((v) => v.startsWith('post:'));
      assert(posts < 0 || posts > star.findIndex((v) => v.startsWith('starred favorites')), 'posts are listed above the Starred page');
      await page.keyboard.press('Escape');
      await closed(page);
      await open(page);
      await page.type('[cmdk-input]', 'export', { delay: 10 });
      await sleep(200);
      const values = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.getAttribute('data-value')));
      for (const format of ['export markdown', 'export csv', 'export obsidian', 'export backup json']) assert(values.some((v) => v.startsWith(format)), `"${format}" is not a palette command (${values.join(' | ')})`);
      await page.keyboard.press('Escape');
      await closed(page);
    });

    await suite.check('"import" offers posts from a file, before the likes; Enter opens its dialog', async () => {
      await open(page);
      await page.type('[cmdk-input]', 'import', { delay: 10 });
      await sleep(200);
      const rows = await page.$$eval('[cmdk-item]', (l) => l.map((e) => e.getAttribute('data-value')));
      const at = rows.findIndex((v) => v.startsWith('import posts from a file'));
      const likes = rows.findIndex((v) => v.startsWith('import likes'));
      assert(at === 0 && (likes < 0 || likes > at), `rows for "import": ${rows.join(' | ')}`);
      await page.keyboard.press('Enter');
      await closed(page);
      await page.waitForFunction(() => /import/i.test(document.querySelector('[role="dialog"]')?.textContent ?? ''), { timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    await suite.check('the row said to be selected exists, after every letter typed (hi and en)', async () => {
      const lang = async (l) => {
        await setHash(page, '#/settings/general');
        await page.waitForSelector('#settings-language');
        await page.select('#settings-language', l);
        await page.waitForFunction((x) => document.documentElement.lang.startsWith(x), { timeout: 8000 }, l);
      };
      const bad = [];
      try {
        for (const l of ['hi', 'en']) {
          await lang(l);
          await open(page);
          for (const c of 'design') {
            await page.type('[cmdk-input]', c);
            await new Promise((r) => setTimeout(r, 150));
            const r = await page.evaluate(() => ({ said: document.querySelector('[cmdk-input]').getAttribute('aria-activedescendant'), is: document.querySelector('[cmdk-item][aria-selected="true"]')?.id }));
            if (!r.is || r.said !== r.is) bad.push(`${l} "${c}": says ${r.said}, is ${r.is}`);
          }
          await page.keyboard.press('Escape');
          await closed(page);
        }
      } finally {
        if (await page.$('[cmdk-input]')) await page.keyboard.press('Escape');
        await lang('en');
        await setHash(page, '#/home');
      }
      assertEq(bad.join('; '), '', 'rows');
    });

    await suite.check('post results show who, when and the words around the match, marked', async () => {
      await open(page);
      await page.type('[cmdk-input]', 'sharding', { delay: 10 });
      await page.waitForSelector('[cmdk-item][data-value^="post:"] mark', { timeout: 3000 });
      const r = await page.$eval('[cmdk-item][data-value^="post:"]', (e) => {
        const m = e.querySelector('mark');
        const box = m.parentElement.getBoundingClientRect();
        const at = m.getBoundingClientRect();
        return { id: e.dataset.value.slice(5), text: e.textContent, mark: m.textContent, visible: at.top >= box.top - 1 && at.bottom <= box.bottom + 1 };
      });
      const b = rows.find((x) => x.id === r.id);
      assertEq(r.mark.toLowerCase(), 'sharding', 'marked words');
      assert(r.visible, 'the match is below the two lines shown');
      assert(r.text.includes(`@${b.author.handle}`), 'no handle');
      await page.keyboard.press('Escape');
      await closed(page);
    });

    await suite.check('post results open the detail panel', async () => {
      await open(page);
      await page.type('[cmdk-input]', 'rust', { delay: 10 });
      await page.waitForSelector('[cmdk-item][data-value^="post:"]', { timeout: 3000 });
      const id = await page.$eval('[cmdk-item][data-value^="post:"]', (e) => e.getAttribute('data-value').slice(5));
      await page.click('[cmdk-item][data-value^="post:"]');
      await closed(page);
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      assert(rows.some((b) => b.id === id), 'unknown post id');
      await page.keyboard.press('Escape');
    });

    await suite.check('a post found from Settings opens there', async () => {
      await setHash(page, '#/settings/general');
      await open(page);
      await page.type('[cmdk-input]', 'rust', { delay: 10 });
      await page.waitForSelector('[cmdk-item][data-value^="post:"]', { timeout: 3000 });
      await page.click('[cmdk-item][data-value^="post:"]');
      await page.waitForSelector('[data-detail]', { timeout: 3000 });
      // The post takes a third of the page: the rows give way, and nothing is cut.
      const cut = await page.$eval('[data-theme-picker]', (g) => {
        const row = g.closest('[data-setting]').getBoundingClientRect();
        return [...g.querySelectorAll('svg')].some((e) => e.getBoundingClientRect().left < row.left - 0.5 || e.getBoundingClientRect().right > row.right + 0.5);
      });
      assertEq(cut, false, 'theme pictures cut off beside the post');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      assertEq(await hash(page), '#/settings/general', 'page after closing the post');
      await setHash(page, '#/home');
    });

    for (const at of ['#/home', '#/library/all', '#/insights', '#/recall', '#/shelf', '#/ask', '#/wrapped', '#/welcome']) {
      await suite.check(`a post found from ${at} opens there, in one panel`, async () => {
        await setHash(page, at);
        await open(page);
        await page.type('[cmdk-input]', 'rust', { delay: 10 });
        await page.waitForSelector('[cmdk-item][data-value^="post:"]', { timeout: 3000 });
        await page.click('[cmdk-item][data-value^="post:"]');
        await page.waitForSelector('[data-detail]', { timeout: 3000 });
        await sleep(250);
        assertEq(await page.$$eval('[data-detail]', (l) => l.length), 1, 'panels');
        assert(await page.evaluate(() => !!document.activeElement?.closest('[data-detail]')), 'the post did not take the focus');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
        assertEq(await hash(page), at, 'page after closing the post');
      });
    }

    await suite.check('category entries navigate to the category scope', async () => {
      const cats = await idbAll(page, 'categories');
      const c = cats.find((x) => x.enabled && x.id !== 'other');
      await open(page);
      await page.click(item(`category:${c.id}`));
      await closed(page);
      await page.waitForFunction((h) => location.hash === h, { timeout: 3000 }, `#/library/category/${c.id}`);
    });

    await suite.check('"Keyboard shortcuts" command opens the help dialog', async () => {
      await open(page);
      await page.click(item('keyboard shortcuts help'));
      await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"]')].some((d) => d.querySelectorAll('kbd').length > 10), { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    await suite.check('"Toggle dark mode" flips the theme', async () => {
      const before = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      await open(page);
      await page.click(item('toggle theme dark light mode'));
      await closed(page);
      await page.waitForFunction((b) => document.documentElement.classList.contains('dark') !== b, { timeout: 3000 }, before);
      await open(page);
      await page.click(item('toggle theme dark light mode'));
      await closed(page);
      await page.waitForFunction((b) => document.documentElement.classList.contains('dark') === b, { timeout: 3000 }, before);
    });

    await suite.check('"New collection" command opens the collection dialog', async () => {
      await open(page);
      await page.click(item('new collection create'));
      await page.waitForSelector('[role="dialog"] form input', { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
    });

    await suite.check('palette does not trigger global shortcuts while typing', async () => {
      await setHash(page, '#/home');
      await open(page);
      await page.type('[cmdk-input]', 'g a 1 ? /', { delay: 20 });
      assertEq(await hash(page), '#/home', 'navigated while typing in the palette');
      assert(await isOpen(page), 'palette closed while typing');
      await page.keyboard.press('Escape');
      await closed(page);
    });
  } finally {
    await close();
  }
}
