/** Layouts 1–4, full-text search, every documented operator (checked against the data), quick filters and sorting. */
import { launch } from '../lib/browser.mjs';
import { assert, assertEq, expectCount, haystack, phraseText } from '../lib/oracle.mjs';
import { currentLayout, icon, idbAll, keys, readCount, renderedIds, setHash, settle } from '../lib/ui.mjs';
import { demoPage, search, stableCount } from './shared.mjs';

export const name = 'library';

/** The layout switcher: the one segmented control (radiogroup) that holds four icon options. */
const LAYOUTS = 'main [role="radiogroup"]:has(svg.lucide-layout-grid)';

const DAY = 86_400_000;

export async function run({ base, suite }) {
  const { browser, close } = await launch('library');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/library/all' });
    const { page } = ctx;
    const rows = await idbAll(page, 'bookmarks');
    const live = rows.filter((b) => !b.archived);

    // ---------------------------------------------------------------- layouts
    const layouts = [
      ['1', 'grid'],
      ['2', 'list'],
      ['3', 'table'],
      ['4', 'gallery'],
    ];
    for (const [key, layout] of layouts) {
      await suite.check(`key ${key} switches to ${layout} layout`, async () => {
        await keys(page, key);
        await page.waitForFunction(
          (l) => {
            const m = document.querySelector('main');
            if (!m) return false;
            if (l === 'table') return !!m.querySelector('tr[data-id]');
            if (l === 'grid') return !!m.querySelector('article[data-id]');
            if (l === 'list') return !!m.querySelector('div[data-id]') && !m.querySelector('article[data-id]');
            return !m.querySelector('article[data-id], div[data-id], tr[data-id]') && m.querySelectorAll('[data-vkey] img').length > 0;
          },
          { timeout: 5000 },
          layout,
        );
        assertEq(await currentLayout(page), layout, 'layout');
        const pressed = await page.$$eval(`${LAYOUTS} [role="radio"][aria-checked="true"]`, (l) => l.length);
        assertEq(pressed, 1, 'exactly one layout option checked');
      });
    }

    await suite.check('layout toggle buttons switch layouts (click)', async () => {
      const toggles = await page.$$(`${LAYOUTS} [role="radio"]`);
      assertEq(toggles.length, 4, 'layout toggle count');
      for (const [i, layout] of ['grid', 'list', 'table', 'gallery'].entries()) {
        await toggles[i].click();
        await page.waitForFunction((sel, n) => document.querySelectorAll(sel)[n]?.getAttribute('aria-checked') === 'true', { timeout: 3000 }, `${LAYOUTS} [role="radio"]`, i);
        await settle(page, { quiet: 50 });
        assertEq(await currentLayout(page), layout, `toggle ${i + 1}`);
      }
      await keys(page, '1');
    });

    await suite.check('gallery shows only posts with media', async () => {
      await keys(page, '4');
      await page.waitForSelector('main [data-vkey] img', { timeout: 5000 });
      const tiles = await page.$$eval('main [data-vkey] img', (l) => l.length);
      const media = live.reduce((n, b) => n + (b.media?.length ?? 0), 0);
      assert(tiles > 0 && tiles <= media, `gallery tiles ${tiles} vs media ${media}`);
      await keys(page, '1');
    });

    // ----------------------------------------------------------------- search
    await suite.check('count pill matches the library', async () => {
      assertEq(await readCount(page), live.length, 'all');
    });

    const word = 'rust';
    const cases = [
      { q: word, parts: { text: word } },
      { q: 'from:mayabuilds', parts: { from: 'mayabuilds' } },
      { q: 'from:@priyadesigns', parts: { from: 'priyadesigns' } },
      { q: '-from:mayabuilds', parts: { notFrom: 'mayabuilds' } },
      { q: 'cat:ai', parts: { cat: 'ai' } },
      { q: 'cat:design', parts: { cat: 'design' } },
      { q: 'has:image', parts: { has: 'image' } },
      { q: 'has:video', parts: { has: 'video' } },
      { q: 'has:link', parts: { has: 'link' } },
      { q: 'has:note', parts: { has: 'note' } },
      { q: 'has:tags', parts: { has: 'tags' } },
      { q: '-has:link', parts: { notHas: 'link' } },
      { q: 'is:starred', parts: { is: 'starred' } },
      { q: 'is:unread', parts: { is: 'unread' } },
      { q: 'is:read', parts: { is: 'read' } },
      { q: 'is:thread', parts: { is: 'thread' } },
      { q: 'is:quote', parts: { is: 'quote' } },
      { q: 'is:long', parts: { is: 'long' } },
      { q: 'after:90d', parts: { after: Date.now() - 90 * DAY } },
      { q: 'before:90d', parts: { before: Date.now() - 90 * DAY } },
      { q: 'min_likes:1k', parts: { minLikes: 1000 } },
      { q: 'lang:en', parts: { lang: 'en' } },
      { q: 'domain:example.com', parts: { domain: 'example.com' } },
      { q: '"small habit"', parts: { phrase: 'small habit' } },
      { q: '-the', parts: { exclude: 'the' } },
      { q: 'has:link from:mayabuilds', parts: { has: 'link', from: 'mayabuilds' } },
      { q: 'cat:ai -has:image', parts: { cat: 'ai', notHas: 'image' } },
    ];
    const tag = live.flatMap((b) => b.tags ?? [])[0];
    if (tag) cases.push({ q: `tag:${tag.includes(' ') ? `"${tag}"` : tag}`, parts: { tag } });

    for (const c of cases) {
      await suite.check(`search ${JSON.stringify(c.q)} → count matches data`, async () => {
        const expected = expectCount(rows, { scope: 'all', ...c.parts });
        // Dates are relative to "now"; posts within a minute of the boundary could flip — none in the demo set.
        const shown = await search(page, c.q);
        assertEq(shown, expected, `results for ${c.q}`);
        if (expected === 0) {
          const empty = await page.$$eval('main [data-id]', (l) => l.length);
          assertEq(empty, 0, 'items shown for an empty result');
        }
        return { data: { expected, shown } };
      });
    }

    await suite.check('free-text results contain the term (rendered cards)', async () => {
      await search(page, word);
      const ids = await renderedIds(page);
      assert(ids.length > 0, 'no rendered results');
      const byId = new Map(rows.map((b) => [b.id, b]));
      const bad = ids.filter((id) => !JSON.stringify(byId.get(id) ?? {}).toLowerCase().includes(word));
      assert(!bad.length, `results without "${word}": ${bad.join(', ')}`);
      const marks = await page.$$eval('main mark', (l) => l.length);
      assert(marks > 0, 'search term is not highlighted');
    });

    await suite.check('exclusion "-word" hides every post containing that word (not words it is part of)', async () => {
      await search(page, '-ai');
      const ids = await renderedIds(page);
      const byId = new Map(rows.map((b) => [b.id, b]));
      const bad = ids.filter((id) => /(^|[^\p{L}\p{N}])ai([^\p{L}\p{N}]|$)/u.test(phraseText(byId.get(id))));
      assert(!bad.length, `excluded word present in ${bad.join(', ')}`);
    });

    await suite.check('unknown operator is treated as text (no crash)', async () => {
      const n = await search(page, 'http://example.com');
      assert(n !== null, 'count missing');
      const n2 = await search(page, 'nonsense:operator zzzzqqq');
      assertEq(n2, 0, 'nonsense query');
    });

    await suite.check('no-match search shows the empty state with a clear action', async () => {
      const n = await search(page, 'qqqqzzzzxxxx');
      assertEq(n, 0, 'count');
      assertEq(await page.$$eval('main [data-id]', (l) => l.length), 0, 'items');
      const hasClear = await page.evaluate(() => [...document.querySelectorAll('main button')].some((b) => b.offsetParent && /clear/i.test(b.textContent)));
      assert(hasClear, 'no clear-search button in the empty state');
    });

    await suite.check('a mistyped filter says so quietly, and its suggestion fixes the search with one click', async () => {
      await search(page, 'has:vidoe rust');
      await page.waitForSelector('[data-search-notes] button', { timeout: 3000 });
      const note = await page.$eval('[data-search-notes]', (e) => e.textContent);
      assert(/has:vidoe/.test(note) && /has:video/.test(note), `note: "${note}"`);
      await page.click('[data-search-notes] button');
      await page.waitForFunction(() => document.querySelector('main input[type=search]')?.value === 'has:video rust', { timeout: 3000 });
      await page.waitForFunction(() => !document.querySelector('[data-search-notes]')?.textContent.includes('vidoe'), { timeout: 3000 });
      await search(page, '');
      assert(!(await page.$('[data-search-notes]')), 'a note is shown without a search');
    });

    await suite.check('the first post starts near the top: title, search, filters and layouts share one row at 1440', async () => {
      const g = await page.evaluate(() => {
        const y = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return Math.round(r.top + r.height / 2); };
        return { first: Math.round(document.querySelector('main [data-id]').getBoundingClientRect().top), h1: y('main h1'), search: y('main input[type=search]'), layouts: y('main [role="radiogroup"]') };
      });
      assert(g.first <= 145, `first post at y=${g.first}`);
      assert(Math.abs(g.h1 - g.search) <= 2 && Math.abs(g.h1 - g.layouts) <= 2, `not one row: ${JSON.stringify(g)}`);
    });

    await suite.check('saved: filters by the date a post was saved (7d, 30d, 1y, a date), not the date it was posted', async () => {
      const now = Date.now();
      for (const [value, days] of [['7d', 7], ['30d', 30], ['3m', 90], ['1y', 365]]) {
        const n = await search(page, `saved:${value}`);
        const want = live.filter((b) => b.savedAt >= now - days * DAY).length;
        // The cut-off moves with the clock: allow a post saved exactly on the boundary.
        assert(Math.abs(n - want) <= 1, `saved:${value} shows ${n}, the data has ${want}`);
      }
      const since = new Date(now - 45 * DAY).toISOString().slice(0, 10);
      const byDate = await search(page, `saved:${since}`);
      assertEq(byDate, live.filter((b) => b.savedAt >= new Date(`${since}T00:00`).getTime()).length, `saved:${since}`);
      const all = await search(page, '');
      assert((await search(page, 'saved:7d')) < all, 'saved:7d did not narrow the library');
      await search(page, '');
    });

    await suite.check('the Filters "Saved" picker writes the saved: operator into the search box and removes it again', async () => {
      const all = await search(page, '');
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      const box = () => page.$eval('main input[type="search"]', (e) => e.value);
      // The Filters button sits inside the search field.
      await page.$eval('main [role="search"] button:has(svg.lucide-sliders-horizontal)', (b) => b.click());
      await page.waitForSelector('[data-radix-popper-content-wrapper] select', { timeout: 3000 });
      const saved = await page.evaluateHandle(() => [...document.querySelectorAll('[data-radix-popper-content-wrapper] select')].find((sel) => [...sel.options].some((o) => o.value === '7d')));
      assert(await saved.evaluate((el) => !!el), 'no "Saved" picker in the Filters popover');
      assertEq(await saved.evaluate((el) => el.value), '', 'picker value before choosing');
      await saved.select('30d');
      await page.waitForFunction(() => /(^|\s)saved:30d(\s|$)/.test(document.querySelector('main input[type="search"]')?.value ?? ''), { timeout: 3000 });
      const month = await stableCount(page);
      assert(month <= all, `Last 30 days shows ${month} of ${all}`);
      assertEq(month, live.filter((b) => b.savedAt >= Date.now() - 30 * DAY).length, 'posts saved in the last 30 days');
      assertEq(await saved.evaluate((el) => el.value), '30d', 'picker value after choosing');
      // Choosing another period replaces the operator, never stacks a second one.
      await saved.select('7d');
      await page.waitForFunction(() => /saved:7d/.test(document.querySelector('main input[type="search"]')?.value ?? ''), { timeout: 3000 });
      assertEq((await box()).match(/saved:/g)?.length, 1, `one saved: operator in "${await box()}"`);
      // A typed value the picker does not list is still shown as the current choice.
      await page.keyboard.press('Escape');
      await search(page, 'saved:2w');
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await page.$eval('main [role="search"] button:has(svg.lucide-sliders-horizontal)', (b) => b.click());
      await page.waitForSelector('[data-radix-popper-content-wrapper] select', { timeout: 3000 });
      const again = await page.evaluateHandle(() => [...document.querySelectorAll('[data-radix-popper-content-wrapper] select')].find((sel) => [...sel.options].some((o) => o.value === '7d')));
      assertEq(await again.evaluate((el) => el.value), '2w', 'picker value for a typed saved:2w');
      await again.select('');
      await page.waitForFunction(() => !/saved:/.test(document.querySelector('main input[type="search"]')?.value ?? ''), { timeout: 3000 });
      await page.keyboard.press('Escape');
      assertEq(await stableCount(page), all, 'count after choosing "Any time"');
      await search(page, '');
    });

    await suite.check('Escape clears the search and restores the full list', async () => {
      await search(page, 'rust');
      await page.keyboard.press('Escape');
      const n = await stableCount(page);
      assertEq(n, live.length, 'count after Escape');
      const value = await page.$eval('main input:not([type=file])', (i) => i.value);
      assertEq(value, '', 'search input value');
    });

    await suite.check('deep link #/library/all?q=… applies the query', async () => {
      await setHash(page, '#/library/all?q=from%3Amayabuilds');
      const n = await stableCount(page);
      assertEq(n, expectCount(rows, { from: 'mayabuilds' }), 'deep-link count');
      await setHash(page, '#/library/all');
      await search(page, '');
    });

    await suite.check('quick filter chip toggles has:image', async () => {
      await search(page, '');
      await page.evaluate(() => document.activeElement?.blur());
      const chip = await page.evaluateHandle(() => document.querySelector('main button[data-op="has:image"]'));
      assert(chip.asElement(), 'image chip not found');
      await chip.asElement().click();
      const n = await stableCount(page);
      assertEq(n, expectCount(rows, { has: 'image' }), 'chip on');
      const value = await page.$eval('main input:not([type=file])', (i) => i.value);
      assert(/has:image/.test(value), `query is "${value}"`);
      await chip.asElement().click();
      assertEq(await stableCount(page), live.length, 'chip off');
    });

    // ------------------------------------------- OR, from:, the address, table header
    const handleOf = (b) => b.author.handle.toLowerCase();
    const nameWords = (b) => b.author.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const topAuthors = [...new Map(live.map((b) => [handleOf(b), 0])).keys()]
      .map((h) => [h, live.filter((b) => handleOf(b) === h).length])
      .sort((a, b) => b[1] - a[1])
      .map(([h]) => h);

    await suite.check('OR between operators is the union of both sides; the joiner is never searched for or highlighted', async () => {
      const [a, b] = topAuthors;
      const from = (h) => live.filter((x) => handleOf(x).startsWith(h));
      const na = await search(page, `from:${a}`);
      const nb = await search(page, `from:${b}`);
      assertEq(na, from(a).length, `from:${a}`);
      assertEq(nb, from(b).length, `from:${b}`);
      const union = new Set([...from(a), ...from(b)].map((x) => x.id)).size;
      assert(union > Math.max(na, nb), 'the two authors overlap completely; pick others');
      assertEq(await search(page, `from:${a} OR from:${b}`), union, 'from:a OR from:b');
      const marks = await page.$$eval('main mark', (l) => l.map((m) => m.textContent.toLowerCase()));
      assert(!marks.includes('or'), `the joiner is highlighted (${marks.length} marks)`);
      // A different operator on each side, and a plain word on one side.
      if (tag) {
        const tagged = live.filter((x) => (x.tags ?? []).some((t) => t.toLowerCase().startsWith(tag.toLowerCase())));
        const expected = new Set([...tagged, ...from(a)].map((x) => x.id)).size;
        assertEq(await search(page, `tag:${tag.includes(' ') ? `"${tag}"` : tag} OR from:${a}`), expected, 'tag:x OR from:a');
      }
      const withWord = new Set([...from(a), ...live.filter((x) => !x.archived && haystack(x).includes(word))].map((x) => x.id)).size;
      const shown = await search(page, `from:${a} OR ${word}`);
      assert(shown >= from(a).length && shown <= withWord, `from:a OR ${word}: ${shown} (author ${from(a).length}, with the word at most ${withWord})`);
      // Still typing: an OR with nothing after it changes nothing.
      assertEq(await search(page, `from:${a} OR`), na, 'dangling OR');
      await search(page, '');
    });

    await suite.check('from: finds an author by the start of their name or handle; the quoted form is exact; a miss explains itself', async () => {
      // Someone whose handle does not start with their first name ("Dan Ortiz", @devdan_codes).
      const post = live.find((b) => {
        const first = nameWords(b)[0] ?? '';
        return /^[a-z]{3,}$/.test(first) && !handleOf(b).startsWith(first);
      });
      assert(post, 'no author whose handle differs from their name in the demo data');
      const first = nameWords(post)[0];
      const expected = live.filter((b) => handleOf(b).startsWith(first) || nameWords(b).some((w) => w.startsWith(first))).length;
      assert(expected > 0, 'oracle found nobody');
      assertEq(await search(page, `from:${first}`), expected, `from:${first}`);
      assertEq(await search(page, `from:"${post.author.handle}"`), live.filter((b) => handleOf(b) === handleOf(post)).length, 'quoted handle');
      assertEq(await search(page, `from:"${post.author.name}"`), live.filter((b) => b.author.name === post.author.name).length, 'quoted name');
      assertEq(await search(page, `from:@${first}`), live.filter((b) => handleOf(b).startsWith(first)).length, '@ is the handle only');
      assertEq(await search(page, 'from:zzzqqq'), 0, 'unknown author');
      const text = await page.$eval('main', (m) => m.innerText);
      assert(/“zzzqqq”/.test(text), 'the empty state does not name the author that was asked for');
      assert(!/“from:zzzqqq”/.test(text), 'the empty state quotes the operator back as a word posts "do not contain"');
      // Filters that match nothing are described as filters.
      assertEq(await search(page, 'has:video min_likes:999m'), 0, 'impossible filters');
      const text2 = await page.$eval('main', (m) => m.innerText);
      assert(!/“has:video/.test(text2) && /filters/i.test(text2), `operator miss copy: ${text2.match(/No [^\n]*/)?.[0]}`);
      await search(page, '');
    });

    await suite.check('search and sort live in the address; typing adds no history; Back restores the search and the scroll position', async () => {
      await search(page, '');
      assertEq(await page.evaluate(() => location.hash), '#/library/all', 'clean address without a search');
      const entries = await page.evaluate(() => history.length);
      const n = await search(page, 'a');
      assert(n > 12, `need a long result list to scroll (${n})`);
      assertEq(await page.evaluate(() => location.hash), '#/library/all?q=a', 'address while searching');
      assertEq(await page.evaluate(() => history.length), entries, 'typing must not add history entries');
      await page.evaluate(() => document.activeElement?.blur());
      await page.evaluate(() => window.scrollTo(0, 640));
      await page.waitForFunction(() => history.state?.twtdash?.y === 640, { timeout: 3000 });
      await setHash(page, '#/insights');
      await page.goBack();
      await page.waitForFunction(() => location.hash === '#/library/all?q=a' && document.querySelector('main input[type=search]')?.value === 'a', { timeout: 5000 });
      await page.waitForFunction(() => Math.abs(window.scrollY - 640) <= 2, { timeout: 5000 }).catch(async () => {
        throw new Error(`scroll position not restored: ${await page.evaluate(() => Math.round(window.scrollY))} (was 640)`);
      });
      assertEq(await stableCount(page), n, 'results after Back');
      // A link to another view starts unfiltered, and Back returns to the search.
      await setHash(page, '#/library/unread');
      assertEq(await page.$eval('main input[type=search]', (i) => i.value), '', 'search carried into another view');
      await page.goBack();
      await page.waitForFunction(() => document.querySelector('main input[type=search]')?.value === 'a', { timeout: 5000 });
      await search(page, '');
      assertEq(await page.evaluate(() => location.hash), '#/library/all', 'address after clearing');
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await suite.check('table: the header stays under the toolbar while scrolling, and Author / Likes / Views / Saved sort on click (aria-sort)', async () => {
      await search(page, '');
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, '3');
      await page.waitForSelector('main tr[data-id]', { timeout: 3000 });
      const sorts = () => page.$$eval('main thead th[data-sort]', (l) => Object.fromEntries(l.map((th) => [th.dataset.sort, th.getAttribute('aria-sort')])));
      const click = async (col, dir) => {
        await page.click(`main thead th[data-sort="${col}"] button`);
        await page.waitForFunction((c, d) => document.querySelector(`main thead th[data-sort="${c}"]`)?.getAttribute('aria-sort') === d, { timeout: 3000 }, col, dir);
        await settle(page);
        const state = await sorts();
        for (const [c, d] of Object.entries(state)) assertEq(d, c === col ? dir : 'none', `aria-sort of ${c} after sorting by ${col}`);
        const shown = await page.$eval(`main thead th[data-sort="${col}"] svg`, (s) => Number(getComputedStyle(s).opacity) > 0.5 && s.getBoundingClientRect().width > 0);
        assert(shown, `no visible sort indicator on ${col}`);
        return (await renderedIds(page)).slice(0, 10);
      };
      const byId = new Map(rows.map((b) => [b.id, b]));
      const ordered = (ids, key, dir, what) => {
        for (let i = 1; i < ids.length; i++) {
          const [x, y] = [key(byId.get(ids[i - 1])), key(byId.get(ids[i]))];
          assert(dir === 'descending' ? x >= y : x <= y, `${what}: row ${i} out of order (${x} then ${y})`);
        }
      };
      assertEq((await sorts()).saved, 'descending', 'default order is shown on the Saved column');
      ordered(await click('likes', 'descending'), (b) => b.metrics.likes, 'descending', 'likes');
      assert(/[?&]sort=likes(&|$)/.test(await page.evaluate(() => location.hash)), 'the sort is not in the address');
      ordered(await click('likes', 'ascending'), (b) => b.metrics.likes, 'ascending', 'likes asc');
      ordered(await click('views', 'descending'), (b) => b.metrics.views, 'descending', 'views');
      ordered(await click('author', 'ascending'), (b) => b.author.handle.toLowerCase(), 'ascending', 'author');
      ordered(await click('author', 'descending'), (b) => b.author.handle.toLowerCase(), 'descending', 'author desc');
      ordered(await click('saved', 'descending'), (b) => b.savedAt, 'descending', 'saved');
      ordered(await click('saved', 'ascending'), (b) => b.savedAt, 'ascending', 'saved asc');
      await click('saved', 'descending');
      // Keyboard: the header is one Tab stop (select all); the arrow keys reach the sorting columns and Enter sorts.
      await page.focus('main thead [role="checkbox"]');
      await page.keyboard.press('ArrowRight');
      const onAuthor = await page.evaluate(() => document.activeElement?.closest('th')?.dataset.sort);
      assertEq(onAuthor, 'author', 'ArrowRight from select-all');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('main thead th[data-sort="author"]')?.getAttribute('aria-sort') === 'ascending', { timeout: 3000 });
      await page.keyboard.press('End');
      assertEq(await page.evaluate(() => document.activeElement?.closest('th')?.dataset.sort), 'saved', 'End in the header');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('main thead th[data-sort="saved"]')?.getAttribute('aria-sort') === 'descending', { timeout: 3000 });
      await page.evaluate(() => document.activeElement?.blur());
      // Scrolled well into the rows, the header is still on screen, right under the toolbar.
      await page.evaluate(() => window.scrollTo(0, 1200));
      await settle(page);
      const pos = await page.evaluate(() => {
        const th = document.querySelector('main thead th[data-sort="likes"]');
        const r = th.getBoundingClientRect();
        const bar = document.querySelector('[data-library-toolbar]').getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { y: Math.round(window.scrollY), th: Math.round(r.top), bar: Math.round(bar.bottom), onTop: !!top?.closest('thead'), opaque: getComputedStyle(th).backgroundColor };
      });
      assert(pos.y > 800, `page did not scroll (${pos.y})`);
      assert(Math.abs(pos.th - pos.bar) <= 1, `header is not pinned under the toolbar: header top ${pos.th}, toolbar bottom ${pos.bar}`);
      assert(pos.onTop, 'rows are drawn over the header');
      assert(/^rgb\(/.test(pos.opaque), `header background is see-through: ${pos.opaque}`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await keys(page, '1');
      assertEq(await page.evaluate(() => location.hash), '#/library/all', 'address back to the default order');
    });

    await suite.check('the sort control keeps its place when its label changes while typing', async () => {
      await search(page, '');
      const box = () =>
        page.$eval(`main button:has(${icon('arrow-up-down')})`, (b) => {
          const r = b.getBoundingClientRect();
          const input = document.querySelector('main input[type=search]').getBoundingClientRect();
          return { left: Math.round(r.left), width: Math.round(r.width), search: Math.round(input.width), label: b.getAttribute('aria-label') };
        });
      const before = await box();
      await search(page, 'ai');
      const after = await box();
      assert(before.label !== after.label, `the sort label did not change (${after.label})`);
      assertEq(after.left, before.left, 'sort control left edge');
      assertEq(after.width, before.width, 'sort control width');
      assertEq(after.search, before.search, 'search box width');
      await search(page, '');
      await page.evaluate(() => document.activeElement?.blur());
    });

    // ------------------------------------------------------------------- sort
    await suite.check('sort "Most liked" orders by likes (list layout)', async () => {
      await keys(page, '2');
      await page.click(`main button:has(${icon('arrow-up-down')})`);
      await page.waitForSelector('[role="menuitemradio"]', { timeout: 3000 });
      const items = await page.$$('[role="menuitemradio"]');
      // Without a text query: Recently saved, Oldest saved, Newest, Oldest, Most liked, Most viewed.
      assert(items.length >= 6, `sort options: ${items.length}`);
      await items[items.length - 2].click();
      await settle(page);
      const ids = (await renderedIds(page)).slice(0, 8);
      const expected = [...live].sort((a, b) => b.metrics.likes - a.metrics.likes).map((b) => b.id);
      const likes = (id) => rows.find((b) => b.id === id).metrics.likes;
      for (let i = 1; i < ids.length; i++) assert(likes(ids[i - 1]) >= likes(ids[i]), `not sorted by likes at ${i}: ${ids.join(',')}`);
      assertEq(ids[0], expected[0], 'most liked first');
    });

    await suite.check('sort "Oldest saved" puts the oldest save first', async () => {
      await page.click(`main button:has(${icon('arrow-up-down')})`);
      await page.waitForSelector('[role="menuitemradio"]', { timeout: 3000 });
      const items = await page.$$('[role="menuitemradio"]');
      await items[1].click();
      await settle(page);
      const first = (await renderedIds(page))[0];
      const oldest = [...live].sort((a, b) => a.savedAt - b.savedAt)[0].id;
      assertEq(first, oldest, 'first item');
      // back to default
      await page.click(`main button:has(${icon('arrow-up-down')})`);
      await page.waitForSelector('[role="menuitemradio"]', { timeout: 3000 });
      await (await page.$$('[role="menuitemradio"]'))[0].click();
      await keys(page, '1');
    });

    // Last: a reload re-seeds the sample library, so nothing after this may compare against `rows`.
    await suite.check('a reload shows the same search, sort order and scroll position', async () => {
      await setHash(page, '#/library/all?q=a&sort=likes');
      const n = await stableCount(page);
      assert(n > 12, `need a long result list to scroll (${n})`);
      await page.evaluate(() => document.activeElement?.blur());
      await page.evaluate(() => window.scrollTo(0, 520));
      await page.waitForFunction(() => history.state?.twtdash?.y === 520, { timeout: 3000 });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0 && document.querySelector('main input[type=search]')?.value === 'a', { timeout: 60_000 });
      assertEq(await page.evaluate(() => location.hash), '#/library/all?q=a&sort=likes', 'address after reload');
      await page.waitForFunction(() => Math.abs(window.scrollY - 520) <= 2, { timeout: 5000 }).catch(async () => {
        throw new Error(`scroll position not restored after reload: ${await page.evaluate(() => Math.round(window.scrollY))} (was 520)`);
      });
      const label = await page.$eval(`main button:has(${icon('arrow-up-down')})`, (b) => b.querySelector('span > span:not([aria-hidden])')?.textContent.trim());
      assertEq(label, 'Most liked', 'sort order after reload');
    });
  } finally {
    await close();
  }
}
