/** Layouts 1–4, full-text search, every documented operator (checked against the data), quick filters and sorting. */
import { launch, newPage } from '../lib/browser.mjs';
import { join } from 'node:path';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq, expectCount, haystack, phraseText } from '../lib/oracle.mjs';
import { axeViolations, clickText, currentLayout, icon, idbAll, idbPut, keys, openApp, readCount, renderedIds, setHash, settle, waitCount } from '../lib/ui.mjs';
import { demoPage, heard, listen, search, stableCount } from './shared.mjs';

export const name = 'library';

/** The layout switcher: the one segmented control (radiogroup) that holds four icon options. */
const LAYOUTS = 'main [role="radiogroup"]:has(svg.lucide-layout-grid)';

const DAY = 86_400_000;

/** Escape out of a search: over an open list of suggestions the first press closes the list and keeps the words, the next one clears them. */
async function escapeSearch(page) {
  const box = () => page.evaluate(() => ({ text: document.querySelector('main input[type=search]').value, list: !!document.querySelector('[data-suggestions]') }));
  const was = await box();
  await page.keyboard.press('Escape');
  if (was.list) {
    await page.waitForFunction(() => !document.querySelector('[data-suggestions]'), { timeout: 3000 });
    assertEq((await box()).text, was.text, 'the words after the Escape that closed the list');
    await page.keyboard.press('Escape');
  }
  await page.waitForFunction(() => document.querySelector('main input[type=search]').value === '', { timeout: 3000 });
}

export async function run({ base, suite }) {
  const { browser, close } = await launch('library');
  try {
    const ctx = await demoPage(browser, suite, base, { hash: '#/library/all' });
    const { page } = ctx;
    const rows = await idbAll(page, 'bookmarks');
    const live = rows.filter((b) => !b.archived);
    const byIdLive = (id) => live.find((b) => b.id === id);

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

    await suite.check('"ki" and "in" change nothing next to other words, and are not highlighted', async () => {
      for (const [q, plain] of [['habits ki guitar', 'habits guitar'], ['jobs in postgres', 'jobs postgres']]) {
        const want = await search(page, plain);
        const ids = (await renderedIds(page)).sort().join();
        assert(want > 0, `nothing for ${plain}`);
        assertEq(await search(page, q), want, `results for ${q}`);
        assertEq((await renderedIds(page)).sort().join(), ids, `posts for ${q}`);
        const marks = await page.$$eval('main mark', (l) => l.map((m) => m.textContent.toLowerCase()));
        assert(!marks.some((m) => m === 'ki' || m === 'in'), `highlighted: ${marks.join(', ')}`);
      }
      assertEq(await search(page, 'habits ki guitar'), 1, 'only the guitar post');
      assert(!(await page.$eval('main', (m) => m.innerText)).includes('No post contains all'), 'called a partial match');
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

    await suite.check('related words: said once by the lasting announcement, with the count; the line itself is no status region', async () => {
      await search(page, '');
      await sleep(900);
      await listen(page);
      await search(page, 'coffee');
      await page.waitForSelector('[data-search-notes]', { timeout: 3000 });
      await sleep(1200);
      const note = await page.$eval('[data-search-notes]', (e) => e.textContent);
      assert(!(await page.$('[data-search-notes][role="status"]')), 'a status region that comes with its text');
      const told = (await heard(page)).filter((x) => x.includes(note));
      assertEq(told.length, 1, `times it was said: ${JSON.stringify(await heard(page))}`);
      assert(/posts? found/.test(told[0]), told[0]);
      await search(page, '');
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
      await escapeSearch(page);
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
        const tagged = live.filter((x) => (x.tags ?? []).some((t) => (tag.includes(' ') ? t.toLowerCase() === tag.toLowerCase() : t.toLowerCase().startsWith(tag.toLowerCase()))));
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

    // -------------------------------------------- selection, keyboard place, dates, tiles
    const blur = () => page.evaluate(() => document.activeElement?.blur());
    const selected = () => page.$$eval('main [data-id] [role="checkbox"][aria-checked="true"]', (l) => l.map((e) => e.closest('[data-id]').dataset.id));
    const focusedPost = () => page.evaluate(() => {
      const el = document.activeElement?.closest?.('main [data-id]');
      return el ? { id: el.dataset.id, top: Math.round(el.getBoundingClientRect().top), bottom: Math.round(el.getBoundingClientRect().bottom), y: Math.round(scrollY) } : null;
    });

    await suite.check('a search can be saved: it opens from Smart views with its words, place and order, and can be renamed, moved and removed with Undo', async () => {
      const rows = () => page.$$eval('[data-saved-row]', (l) => l.map((e) => e.innerText.trim()).join());
      const waitRows = (want) => page.waitForFunction((w) => [...document.querySelectorAll('[data-saved-row]')].map((e) => e.innerText.trim()).join() === w, { timeout: 5000 }, want);
      const save = async (name) => {
        await page.click('[data-save-search]');
        await page.waitForSelector('[role="dialog"] input', { timeout: 3000 });
        await sleep(200);
        const offered = await page.$eval('[role="dialog"] input', (i) => (i.select(), i.value));
        if (name) await page.keyboard.type(name);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
        return offered;
      };
      const menu = async (re) => {
        await page.click('[data-saved-search]');
        await page.waitForSelector('[role="menu"]', { timeout: 3000 });
        await sleep(200);
        await clickText(page, '[role="menuitem"]', re);
        await sleep(300);
      };
      // The page writes its address in its own way, so what is waited for is the page.
      const go = (h) => page.evaluate((x) => void (location.hash = x), h);
      await go('#/library/unread?q=design+-figma&sort=likes');
      await page.waitForSelector('[data-save-search]', { timeout: 5000 });
      await settle(page);
      const listed = (await renderedIds(page)).join();
      assertEq(await save('Design, no Figma'), 'design -figma', 'name offered');
      await waitRows('Design, no Figma');
      assert(await page.$('[data-saved-search]'), 'the bar does not name the search');
      // The name of the search gives way to the title, never the other way round.
      const cutBy = () =>
        page.$eval('main h1', (h) => {
          const words = document.createRange();
          words.selectNodeContents(h);
          // Exact: scrollWidth is rounded, and a tenth of a pixel is enough for "…".
          return Math.round((words.getBoundingClientRect().width - h.getBoundingClientRect().width) * 100) / 100;
        });
      for (const width of [1280, 1024]) {
        await page.setViewport({ width, height: 900 });
        await sleep(300);
        const cut = await cutBy();
        assert(cut <= 0, `the title is cut by ${cut}px at ${width}px`);
      }
      await go('#/library/category/startups?q=team');
      await page.setViewport({ width: 1280, height: 900 });
      await page.waitForFunction(() => /^Startups/.test(document.querySelector('main h1')?.textContent ?? '') && document.querySelector('[data-save-search]'), { timeout: 5000 });
      await sleep(300);
      const cut = await cutBy();
      assert(cut <= 0, `a category's name is cut by ${cut}px at 1280px`);
      await page.setViewport({ width: 1440, height: 900 });
      await go('#/library/all?q=python');
      await page.waitForFunction(() => document.querySelector('[data-library-toolbar] input[type=search]').value === 'python', { timeout: 5000 });
      await page.waitForSelector('[data-save-search]', { timeout: 5000 });
      await save();
      await waitRows('Design, no Figma,python');
      await page.click('[data-saved-row]');
      await page.waitForFunction(() => location.hash.startsWith('#/library/unread?') && document.querySelector('[aria-current="page"] [data-saved-row]'), { timeout: 5000 });
      await settle(page);
      assertEq((await renderedIds(page)).join(), listed, 'posts and their order');
      assertEq(await page.$$eval('aside [aria-current="page"], nav [aria-current="page"]', (l) => l.length), 1, 'rows marked as open');
      await menu(/^Move down$/);
      await waitRows('python,Design, no Figma');
      await menu(/^Rename$/);
      await page.waitForSelector('[role="dialog"] input', { timeout: 3000 });
      await sleep(200);
      await page.$eval('[role="dialog"] input', (i) => i.select());
      await page.keyboard.type('Design');
      await page.keyboard.press('Enter');
      await waitRows('python,Design');
      await page.screenshot({ path: join(SHOTS_DIR, 'library-saved-search.png') });
      await menu(/^Remove from Smart views$/);
      await waitRows('python');
      await page.evaluate(() => document.activeElement?.blur());
      await keys(page, 'z');
      await waitRows('python,Design');
      // Still there after a reload.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitRows('python,Design');
      // The order is a preference: put it back for the checks that follow.
      await go('#/library/all?sort=saved');
      await sleep(300);
      await setHash(page, '#/library/all');
    });

    await suite.check('a new search keeps the selection, says how many are not shown, shows them, lets go of them; D asks first', async () => {
      const unseen = () => page.evaluate(() => Number(document.querySelector('[data-bulk-unseen]')?.textContent.match(/\d+/)?.[0] ?? 0));
      const total = () => page.evaluate(() => Number(document.querySelector('[data-bulk-count]')?.textContent.match(/\d+/)?.[0] ?? 0));
      const menu = async (re) => {
        await page.click('[data-bulk-unseen]');
        await page.waitForSelector('[role="menu"]', { timeout: 3000 });
        await sleep(200);
        await clickText(page, '[role="menuitem"]', re);
        await sleep(300);
      };
      await search(page, 'design');
      await page.keyboard.press('Enter');
      await sleep(120);
      await keys(page, 'x', 'j', 'x');
      await page.waitForFunction(() => document.querySelectorAll('main [data-id] [role="checkbox"][aria-checked="true"]').length === 2, { timeout: 3000 });
      const picked = await selected();
      let now = [];
      for (const word of ['python', 'crypto', 'protein', 'startup']) {
        await search(page, word);
        await sleep(700);
        now = await renderedIds(page);
        if (now.length && !now.some((id) => picked.includes(id))) break;
      }
      assert(now.length && !now.some((id) => picked.includes(id)), 'no word whose results leave out the selected posts');
      assertEq(`${await total()}/${await unseen()}`, '2/2', 'selected / not shown');
      // More can be added from this search.
      await page.keyboard.press('Enter');
      await sleep(120);
      await keys(page, 'x');
      await sleep(150);
      assertEq(`${await total()}/${await unseen()}`, '3/2', 'after adding one');
      // They can be looked at, together and whatever the search was.
      await menu(/only what is selected/i);
      assertEq((await renderedIds(page)).length, 3, 'only the selected posts');
      assert(picked.every((id) => now.length && id), 'ids');
      assertEq(await unseen(), 0, 'all are shown');
      await clickText(page, '[data-only-selected] button', /Back to the list/);
      await sleep(300);
      assertEq((await renderedIds(page)).sort().join(), now.sort().join(), 'the search is back');
      // Removing says that some are not in sight, however few they are.
      await page.keyboard.press('d');
      const said = await page.waitForSelector('[role="dialog"]', { timeout: 3000 }).then((d) => d.evaluate((e) => e.textContent));
      assert(/Remove 3 posts\?/.test(said) && /2 of them are not in the list/.test(said), `the question: ${said}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      assertEq(await total(), 3, 'still selected');
      // Let go of what is not shown.
      await menu(/Unselect the 2 not shown/);
      assertEq(`${await total()}/${await unseen()}`, '1/0', 'after letting go');
      await blur();
      await page.keyboard.press('Escape');
      await sleep(200);
      await search(page, '');
      assertEq(await stableCount(page), live.length, 'nothing was removed');
    });

    await suite.check('another place of the library keeps the selection and says how many it does not show; leaving the library says so, with the way back', async () => {
      const total = () => page.evaluate(() => Number(document.querySelector('[data-bulk-count]')?.textContent.match(/\d+/)?.[0] ?? 0));
      const unseen = () => page.evaluate(() => Number(document.querySelector('[data-bulk-unseen]')?.textContent.match(/\d+/)?.[0] ?? 0));
      await setHash(page, '#/library/all');
      await blur();
      await keys(page, 'j', 'x', 'j', 'x');
      await page.waitForFunction(() => /\b2 selected\b/.test(document.querySelector('main').innerText), { timeout: 3000 });
      const picked = (await selected()).sort().join();
      await setHash(page, '#/library/archived');
      await sleep(500);
      assertEq(`${await total()}/${await unseen()}`, '2/2', 'selected / not shown in the Archive');
      await page.keyboard.press('d');
      const said = await page.waitForSelector('[role="dialog"]', { timeout: 3000 }).then((d) => d.evaluate((e) => e.textContent));
      assert(/2/.test(said), `D asks nothing about posts out of sight: ${said}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
      await setHash(page, '#/library/all');
      await sleep(300);
      assertEq((await selected()).sort().join(), picked, 'selected after coming back');
      await setHash(page, '#/insights');
      await page.waitForFunction(() => /2 posts are no longer selected/.test(document.querySelector('[data-sonner-toaster]')?.textContent ?? ''), { timeout: 5000 });
      await page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast] button')].find((b) => b.textContent.trim() === 'Select again').click());
      await page.waitForFunction(() => location.hash.startsWith('#/library/all') && document.querySelectorAll('main [data-id] [role="checkbox"][aria-checked="true"]').length === 2, { timeout: 5000 });
      assertEq((await selected()).sort().join(), picked, 'selected again');
      await blur();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-bulk-count]'), { timeout: 3000 });
    });

    await suite.check('a search just saved is in view in the sidebar, also when Smart views is folded and the window is low; a second one of its name gets a number', async () => {
      const inView = () =>
        page.evaluate(() => {
          const row = document.querySelector('[aria-current="page"] [data-saved-row]')?.getBoundingClientRect();
          const nav = document.querySelector('aside nav')?.getBoundingClientRect();
          return !!row && !!nav && row.height > 0 && row.top >= nav.top && row.bottom <= nav.bottom;
        });
      const save = async (name) => {
        await page.click('[data-save-search]');
        await page.waitForSelector('[role="dialog"] input', { timeout: 3000 });
        await sleep(200);
        await page.$eval('[role="dialog"] input', (i) => i.select());
        await page.keyboard.type(name);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000 });
        await sleep(900);
      };
      const drop = async () => {
        await page.click('[data-saved-search]');
        await page.waitForSelector('[role="menu"]', { timeout: 3000 });
        await sleep(200);
        await clickText(page, '[role="menuitem"]', /^Remove from Smart views$/);
        await sleep(300);
      };
      await page.setViewport({ width: 1440, height: 620 });
      try {
        await page.$$eval('aside button[aria-expanded="true"]', (l) => l.find((b) => /^Smart views/.test(b.textContent.trim()))?.click());
        await page.evaluate(() => document.querySelector('aside nav').scrollTo(0, 0));
        await search(page, 'startup');
        await page.waitForSelector('[data-save-search]', { timeout: 5000 });
        await save('Same name');
        assert(await inView(), 'the saved row is not in view');
        await search(page, 'coffee');
        await page.waitForSelector('[data-save-search]', { timeout: 5000 });
        await save('same name');
        assert(await inView(), 'the second saved row is not in view');
        const names = await page.$$eval('[data-saved-row]', (l) => l.map((e) => e.innerText.trim()));
        assert(names.includes('Same name') && names.includes('same name 2'), `names: ${names.join()}`);
        // Once: what the person scrolls to afterwards is theirs.
        await page.evaluate(() => document.querySelector('aside nav').scrollTo(0, 0));
        await sleep(600);
        assertEq(await page.evaluate(() => Math.round(document.querySelector('aside nav').scrollTop)), 0, 'scrolled again');
        await drop();
        await search(page, 'startup');
        await page.waitForSelector('[data-saved-search]', { timeout: 5000 });
        await drop();
      } finally {
        await page.setViewport({ width: 1440, height: 900 });
        await search(page, '');
      }
    });

    await suite.check('starring inside Unread does not shrink a selection in use', async () => {
      await setHash(page, '#/library/unread');
      await blur();
      await keys(page, 'j', 'x', 'j', 'x');
      await page.waitForFunction(() => /\b2 selected\b/.test(document.querySelector('main').innerText), { timeout: 3000 });
      await keys(page, 's');
      await sleep(400);
      assertEq((await selected()).length, 2, 'selected after S');
      await keys(page, 's');
      await sleep(300);
      await page.keyboard.press('Escape');
      await setHash(page, '#/library/all');
    });

    await suite.check('with no current post, J starts at the post on screen: after Back and after scrolling, in every layout', async () => {
      await blur();
      await page.evaluate(() => window.scrollTo(0, 0));
      for (const layout of ['1', '2', '3', '4']) {
        await keys(page, layout);
        await settle(page);
        const deep = await page.evaluate(() => Math.min(900, document.documentElement.scrollHeight - innerHeight));
        await page.evaluate((y) => window.scrollTo(0, y), deep);
        await page.waitForFunction((y) => history.state?.twtdash?.y === y, { timeout: 3000 }, deep);
        await setHash(page, '#/insights');
        await page.goBack();
        await page.waitForFunction((y) => location.hash === '#/library/all' && Math.abs(scrollY - y) <= 2, { timeout: 5000 }, deep);
        await settle(page);
        await page.keyboard.press('j');
        await sleep(200);
        const at = await focusedPost();
        assert(at && at.bottom > 60 && at.top < 900, `layout ${layout}: focus at ${JSON.stringify(at)}`);
        assert(deep < 200 || Math.abs(at.y - deep) < 450, `layout ${layout}: J jumped from y=${deep} to y=${at.y}`);
      }
      await keys(page, '1');
      // From the top, the first J is still the first post.
      await setHash(page, '#/library/unread');
      await blur();
      await page.keyboard.press('j');
      await sleep(150);
      assertEq((await focusedPost()).id, (await renderedIds(page))[0], 'first J in a new view');
      await setHash(page, '#/library/all');
    });

    await suite.check('one date per post: tiles, list and table agree, and dates follow the order shown', async () => {
      const dates = () => page.$$eval('main [data-id] time[datetime]:not([data-id] [data-id] time)', (l) => l.filter((e) => e.dataset.date).map((e) => ({ id: e.closest('[data-id]').dataset.id, at: Date.parse(e.dateTime), text: e.textContent, by: e.dataset.date, title: e.title })));
      const seen = {};
      for (const key of ['1', '2', '3']) {
        await keys(page, key);
        await settle(page);
        for (const d of await dates()) {
          assertEq(d.at, byIdLive(d.id).savedAt, `layout ${key}: date of ${d.id}`);
          assertEq(d.text, (seen[d.id] ??= d.text), `layout ${key}: text of ${d.id}`);
          assert(/^Saved .*, posted /.test(d.title), `tooltip "${d.title}"`);
        }
      }
      const sortBy = async (sort) => {
        // The order is a preference: a link without one keeps it, so it is set and put back by name.
        await page.evaluate((s) => { location.hash = `#/library/all?sort=${s}`; }, sort);
        await sleep(300);
        await settle(page);
      };
      await sortBy('newest');
      for (const key of ['3', '1']) {
        await keys(page, key);
        await settle(page);
        const l = await dates();
        assert(l.length > 5, 'no dates');
        assert(l.every((d) => d.by === 'posted' && d.at === byIdLive(d.id).createdAt), `layout ${key}: posted dates`);
        assert(l.every((d, i) => !i || l[i - 1].at >= d.at), `layout ${key}: dates out of order`);
      }
      await sortBy('saved');
      assertEq(await page.evaluate(() => location.hash), '#/library/all', 'address');
    });

    await suite.check('list: date headings over runs of posts in orders by date, none by likes or in compact rows, silent for screen readers', async () => {
      await blur();
      await keys(page, '2');
      await settle(page);
      const heads = () => page.$$eval('main [data-date-group]', (l) => l.map((e) => ({ kind: e.dataset.dateGroup, text: e.textContent, hidden: e.getAttribute('aria-hidden'), item: !!e.closest('[role="listitem"]')?.querySelector('[data-id]'), nested: !!e.closest('[data-id]') })));
      const order = async (sort) => {
        await page.evaluate((s) => { location.hash = `#/library/all?sort=${s}`; }, sort);
        await sleep(300);
        await settle(page);
      };
      const saved = await heads();
      assert(saved.length >= 3, `headings: ${JSON.stringify(saved)}`);
      assert(saved.every((h) => h.hidden === 'true' && h.item && !h.nested && h.text), JSON.stringify(saved));
      assertEq(new Set(saved.map((h) => h.text)).size, saved.length, 'a heading twice');
      const items = await page.$$eval('main [role="list"] > [role="listitem"]', (l) => l.every((e, i) => Number(e.getAttribute('aria-posinset')) === i + 1));
      assert(items, 'list positions');
      await order('oldest');
      const oldest = await heads();
      assert(oldest.length >= 2 && oldest.every((h) => h.kind !== 'unknown'), `oldest: ${JSON.stringify(oldest)}`);
      await order('likes');
      assertEq((await heads()).length, 0, 'headings by likes');
      await order('saved');
      assertEq((await heads()).length, saved.length, 'headings back');
      await keys(page, '1');
    });

    await suite.check('the bar in three widths: one row from 560px, two of 96px in all below; seen order is Tab order; layouts are always in exactly one place', async () => {
      const before = page.viewport();
      for (const [width, fit, height] of [[1440, 'wide', 52], [620, 'tight', 52], [390, 'stack', 96]]) {
        await page.setViewport({ width, height: 844 });
        await sleep(400);
        const g = await page.evaluate(() => {
          const bar = document.querySelector('[data-library-toolbar]');
          const seen = (e) => e.getClientRects().length > 0;
          const stops = [...bar.querySelectorAll('input, button')].filter(seen).map((e) => { const r = e.getBoundingClientRect(); return { row: Math.round((r.top + r.height / 2) / 30), left: r.left, right: r.right }; });
          return { fit: bar.dataset.fit, height: bar.offsetHeight, radios: [...bar.querySelectorAll('[role="radiogroup"]')].filter(seen).length, stops, over: document.documentElement.scrollWidth - innerWidth, title: bar.querySelector('h1').clientWidth, whole: bar.querySelector('h1').scrollWidth <= bar.querySelector('h1').clientWidth, mic: [...bar.querySelectorAll('[role="search"] input ~ div button[aria-label^="Voice"], [role="search"] input ~ div button[aria-label*="voice" i]')].filter(seen).length, language: [...bar.querySelectorAll('button[aria-label^="Speak in"]')].some(seen) };
        });
        assertEq(g.fit, fit, `layout at ${width}`);
        assertEq(g.height, height, `height at ${width}`);
        assert(g.over <= 0, `overflows by ${g.over} at ${width}`);
        assert(g.whole || g.title >= 60, `title ${g.title}px at ${width}`);
        assertEq(g.mic, 1, `microphone inside the field at ${width}`);
        assertEq(g.language, false, `voice language button before anyone speaks at ${width}`);
        for (let i = 1; i < g.stops.length; i++) assert(g.stops[i].row > g.stops[i - 1].row || g.stops[i].left > g.stops[i - 1].left, `${width}px: control ${i} is before the one it follows: ${JSON.stringify(g.stops)}`);
        // The segmented control, one button that names the layout in use, or the More menu.
        const one = await page.$$eval('[data-layout-menu]', (l) => l.map((b) => b.getAttribute('aria-label')).join());
        assertEq(one, fit === 'tight' ? 'Layout: Grid' : '', `layout button at ${width}`);
        await page.click(`[data-library-toolbar] button:has(${icon('ellipsis')})`);
        await page.waitForSelector('[role="menu"]', { timeout: 3000 });
        let inMenu = await page.$$('[role="menu"] [role="menuitemradio"]');
        assertEq(`${g.radios},${inMenu.length}`, { wide: '1,0', tight: '0,0', stack: '0,3' }[fit], `layout control at ${width}: bar, menu`);
        if (fit === 'tight') {
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
          await page.click('[data-layout-menu]');
          await page.waitForSelector('[role="menuitemradio"]', { timeout: 3000 });
          inMenu = await page.$$('[role="menu"] [role="menuitemradio"]');
          assertEq(inMenu.length, 3, 'layouts behind the button: no table in a window this narrow');
        }
        if (inMenu.length) {
          await inMenu[1].click();
          await page.waitForFunction(() => !document.querySelector('[role="menu"]') && document.querySelector('main div[data-id][role="article"]'), { timeout: 3000 });
          await keys(page, '1');
        } else await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
      }
      // Crossing the widths never remounts the search box: what is being typed, and focus, stay.
      await page.focus('main input[type=search]');
      await page.evaluate(() => { window.__box = document.activeElement; });
      for (const width of [620, 1440, 390]) {
        await page.setViewport({ width, height: 844 });
        await sleep(300);
        assert(await page.evaluate(() => document.activeElement === window.__box && window.__box.isConnected), `search lost focus at ${width}`);
      }
      await blur();
      await page.setViewport(before);
      await settle(page);
    });

    await suite.check('table: the star and the checkbox share the first cell, one at a time; the unread dot has a place of its own', async () => {
      await keys(page, '3');
      await settle(page);
      await page.mouse.move(5, 5);
      await sleep(250);
      const rows = await page.$$eval('main tr[data-id]', (l) => l.map((tr) => ({ id: tr.dataset.id, star: !!tr.querySelector('td:first-child svg.lucide-star'), dot: !!tr.querySelector('td:nth-child(2) .bg-accent'), words: Math.round(tr.querySelector('td:nth-child(2) .truncate').getBoundingClientRect().left) })));
      const now = new Map((await idbAll(page, 'bookmarks')).map((b) => [b.id, b]));
      for (const r of rows) assertEq(`${r.star},${r.dot}`, `${!!now.get(r.id).starred},${!now.get(r.id).read}`, `star, dot of ${r.id}`);
      assertEq(new Set(rows.map((r) => r.words)).size, 1, 'the words start on one line');
      const id = rows.find((r) => r.star && r.dot)?.id;
      assert(id, 'no starred unread row on screen');
      const cell = () => page.$eval(`main tr[data-id="${id}"] td`, (td) => ({ w: td.offsetWidth, box: Number(getComputedStyle(td.querySelector('[role="checkbox"]')).opacity), star: Number(getComputedStyle(td.querySelector('[role="checkbox"]').previousElementSibling).opacity) }));
      assertEq(JSON.stringify(await cell()), '{"w":36,"box":0,"star":1}', 'at rest');
      await page.hover(`main tr[data-id="${id}"] td:nth-child(2)`);
      await sleep(250);
      assertEq(JSON.stringify(await cell()), '{"w":36,"box":1,"star":0}', 'pointed at');
      await page.mouse.move(5, 5);
      await keys(page, 'x');
      await sleep(250);
      assertEq((await cell()).box, 1, 'in select mode');
      await page.keyboard.press('Escape');
      await keys(page, '1');
    });

    await suite.check('list: far down, the row that is clicked stays at its height when the post opens and when it closes', async () => {
      await blur();
      await keys(page, '2');
      for (const down of [2200, 900]) {
        await settle(page);
        await page.evaluate((y) => window.scrollTo(0, y), down);
        await sleep(700);
        const id = await page.evaluate(() => [...document.querySelectorAll('main [data-id]')].find((e) => e.getBoundingClientRect().top > 300).dataset.id);
        const top = () => page.$eval(`main [data-id="${id}"]`, (e) => Math.round(e.getBoundingClientRect().top));
        const was = await top();
        await page.click(`main [data-id="${id}"] p`);
        await page.waitForSelector('aside[data-reading-pane]', { timeout: 3000 });
        await sleep(900);
        assert(Math.abs((await top()) - was) <= 2, `opened from ${down}: ${was} became ${await top()}`);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
        await sleep(900);
        assert(Math.abs((await top()) - was) <= 2, `closed at ${down}: ${was} became ${await top()}`);
      }
      await blur();
      await keys(page, '1');
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await suite.check('arrow keys follow the eye on the wall and in the gallery; j and k follow the order', async () => {
      const at = () => page.evaluate(() => { const e = document.activeElement.closest('[data-id]'); const r = e?.getBoundingClientRect(); return r && { id: e.dataset.id, left: Math.round(r.left), top: r.top + scrollY, bottom: r.bottom + scrollY }; });
      for (const layout of ['1', '4']) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await blur();
        await keys(page, layout);
        await settle(page);
        const press = async (key) => { await page.keyboard.press(key); await sleep(150); return at(); };
        const order = await page.$$eval('main [data-id]', (l) => l.map((e) => e.dataset.id));
        await page.focus('main [data-id]');
        const first = await at();
        assertEq((await press('j')).id, order[1], `layout ${layout}: j again`);
        assertEq((await press('k')).id, order[0], `layout ${layout}: k`);
        assertEq((await press('ArrowLeft')).id, first.id, `layout ${layout}: nothing further left`);
        const right = await press('ArrowRight');
        assert(right.left > first.left && right.top < first.bottom, `layout ${layout}: right went from ${JSON.stringify(first)} to ${JSON.stringify(right)}`);
        assert((await press('ArrowLeft')).left === first.left, `layout ${layout}: left does not come back`);
        const from = await at();
        const down = await press('ArrowDown');
        assert(down.left === from.left && down.top >= from.bottom, `layout ${layout}: down went from ${JSON.stringify(from)} to ${JSON.stringify(down)}`);
        assertEq((await press('ArrowUp')).id, from.id, `layout ${layout}: up`);
      }
      await blur();
      await keys(page, '1');
    });

    await suite.check('gallery: every picture of the open post is outlined, and j keeps the first one in view', async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      await blur();
      await keys(page, '4', 'j', 'Enter');
      await page.waitForSelector('[data-reading-pane]', { timeout: 3000 });
      const media = (id) => byIdLive(id).media.length;
      for (let i = 0; i < 8; i++) {
        await sleep(500);
        const s = await page.evaluate(() => [...document.querySelectorAll('main [data-vkey] > button[aria-current="true"]')].map((b) => { const r = b.getBoundingClientRect(); const c = getComputedStyle(b); return { key: b.parentElement.dataset.vkey, top: r.top, bottom: r.bottom, line: `${c.outlineStyle} ${c.outlineWidth}` }; }));
        const head = s.find((x) => x.key.endsWith(':0'));
        assert(head && head.top >= 50 && head.top < 860, `step ${i}: the first picture is out of view: ${JSON.stringify(s)}`);
        assert(s.every((x) => x.line === 'solid 2px' && x.key.slice(0, -2) === head.key.slice(0, -2)), `step ${i}: ${JSON.stringify(s)}`);
        if (media(head.key.slice(0, -2)) > 1 && s.length === 1) throw new Error(`step ${i}: only one picture of several is marked`);
        await keys(page, 'j');
      }
      await page.keyboard.press('Escape');
      await blur();
      await keys(page, '1');
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await suite.check('gallery: a tile keeps its picture’s shape between 0.7 and 2, and its caption stays at two lines', async () => {
      await keys(page, '4');
      await settle(page);
      const off = await page.$$eval('main [data-vkey] > button', (l) => l.map((b) => ({ key: b.parentElement.dataset.vkey, r: b.offsetWidth / b.offsetHeight, item: b.parentElement.offsetHeight - b.offsetHeight, caption: b.querySelector('.line-clamp-2')?.clientHeight ?? 0 })));
      assert(off.length > 4, 'no tiles');
      for (const o of off) {
        const [, id, i] = /^(.*):(\d+)$/.exec(o.key);
        const m = byIdLive(id).media[Number(i)];
        const want = m.width && m.height ? Math.max(0.7, Math.min(2, m.width / m.height)) : 1;
        assert(Math.abs(o.r - want) < 0.03 && o.item === 0, `${o.key}: ${JSON.stringify(o)}, picture ${want}`);
        assert(o.caption <= 36, `caption ${o.caption}px`);
      }
      await keys(page, '1');
    });

    await suite.check('Clear filters keeps the words typed, also the hidden ones', async () => {
      await search(page, 'design -css cat:design');
      await blur();
      await page.$eval('main [role="search"] button:has(svg.lucide-sliders-horizontal)', (b) => b.click());
      await clickText(page, '[data-radix-popper-content-wrapper] button', /^Clear filters$/);
      await page.waitForFunction(() => document.querySelector('main input[type=search]')?.value === 'design -css', { timeout: 3000 });
      await page.keyboard.press('Escape');
      await search(page, '');
    });

    await suite.check('gallery: the title counts the posts it shows, and a line leads to the rest', async () => {
      await blur();
      await keys(page, '4');
      await page.waitForSelector('main [data-gallery-note]', { timeout: 3000 });
      const media = live.filter((b) => b.media?.length).length;
      assertEq(await readCount(page), media, 'count');
      const text = await page.$eval('main [data-count]', (e) => e.textContent);
      assertEq(text, `${media} of ${live.length}`, 'title');
      await page.click('main [data-gallery-note] button');
      await page.waitForFunction(() => document.querySelector('main article[data-id]'), { timeout: 3000 });
      assert(!(await page.$('main [data-gallery-note]')), 'the note stays in the grid');
      assertEq(await readCount(page), live.length, 'count in the grid');
    });

    await suite.check('opening a post from the top of the list keeps its tile in place, and closing brings it back', async () => {
      await setHash(page, '#/library/all');
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page);
      const low = await page.$$eval('main article[data-id]', (l) => l.map((e) => ({ id: e.dataset.id, top: e.getBoundingClientRect().top })).filter((p) => p.top > 300 && p.top < 700));
      assert(low.length > 1, 'no lower tiles on the first screen');
      for (const p of low) {
        const top = () => page.$eval(`main article[data-id="${p.id}"]`, (e) => e.getBoundingClientRect().top);
        await page.$eval(`main article[data-id="${p.id}"]`, (e) => e.click());
        await page.waitForSelector('aside[data-reading-pane]', { timeout: 3000 });
        await sleep(600);
        const open = await top();
        // Where the page would have to scroll above its top to hold the tile, the tile can only move up.
        const y = await page.evaluate(() => scrollY);
        assert(Math.abs(open - p.top) < 50 || (y === 0 && open < p.top), `${p.id} moved from ${Math.round(p.top)} to ${Math.round(open)} (y=${y})`);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
        await sleep(600);
        assert(Math.abs((await top()) - p.top) < 50, `${p.id} is at ${Math.round(await top())} after closing, was ${Math.round(p.top)}`);
      }
      await blur();
      await page.evaluate(() => window.scrollTo(0, 0));
    });

    await suite.check('category names are whole at 1440; in the narrower tiles of 1920 one is cut only where the row is full, and the author keeps room', async () => {
      const before = page.viewport();
      for (const width of [1440, 1920]) {
        await page.setViewport({ width, height: 900 });
        await sleep(400);
        const cut = await page.$$eval('main article footer span.truncate', (l) =>
          l.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => ({ name: e.textContent, room: e.getBoundingClientRect().left - e.closest('footer').querySelector('time').getBoundingClientRect().right })),
        );
        // The author goes first (their name and the date take what they need); 24px is the gaps between.
        const bad = cut.filter((c) => width === 1440 || c.room > 24).map((c) => `${c.name} (${Math.round(c.room)}px free)`);
        assertEq(bad.join(', '), '', `cut at ${width}`);
        const names = await page.$$eval('main article footer button[data-author]', (l) => l.map((e) => e.clientWidth));
        assert(Math.min(...names) >= 40, `author squeezed to ${Math.min(...names)}px at ${width}`);
      }
      await page.setViewport(before);
      await settle(page);
      assertEq(await page.evaluate(() => scrollY), 0, 'resizing the window scrolled a list that was at its top');
    });

    await suite.check('the filter row fades where it goes on, a mouse wheel moves it, and the tiles keep a 16px distance', async () => {
      const row = 'main [role="toolbar"][aria-label="Quick filters"]';
      const state = () => page.$eval(row, (e) => ({ more: e.dataset.more ?? '', masked: getComputedStyle(e).maskImage !== 'none', left: e.scrollLeft, overflow: e.scrollWidth - e.clientWidth, bottom: e.getBoundingClientRect().bottom }));
      const s = await state();
      assert(s.overflow > 0 && s.more === 'right' && s.masked, JSON.stringify(s));
      const first = await page.$eval('main [data-id]', (e) => e.getBoundingClientRect().top);
      assert(Math.abs(first - s.bottom - 16) <= 1, `gap ${first - s.bottom}`);
      const box = await (await page.$(row)).boundingBox();
      await page.mouse.move(box.x + 200, box.y + box.height / 2);
      await page.mouse.wheel({ deltaY: 120 });
      await page.waitForFunction((sel) => document.querySelector(sel).dataset.more === 'left right', { timeout: 3000 }, row);
      assertEq(await page.evaluate(() => scrollY), 0, 'the page scrolled too');
      await page.mouse.wheel({ deltaY: 4000 });
      await page.waitForFunction((sel) => document.querySelector(sel).dataset.more === 'left', { timeout: 3000 }, row);
      await page.mouse.wheel({ deltaY: 300 });
      await page.waitForFunction(() => scrollY > 100, { timeout: 3000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.mouse.move(5, 5);
    });

    await suite.check('a long list of categories shows the ones used most, all of them on request, and remembers it', async () => {
      const rows = () => page.evaluate(() => {
        const box = document.querySelector('[data-all-categories]').parentElement;
        return [...box.querySelectorAll('[data-nav-item]')].map((b) => ({ name: b.querySelector('span:nth-child(2)')?.textContent ?? b.textContent, n: Number(b.querySelector('.tabular')?.textContent ?? 0), on: b.getAttribute('aria-current') }));
      });
      const few = (await rows()).filter((r) => r.n);
      assertEq(few.length, 6, 'categories in sight');
      await page.click('[data-all-categories]');
      const all = (await rows()).filter((r) => r.n);
      assert(all.length > 8, `${all.length} in all`);
      const least = Math.min(...few.map((r) => r.n));
      assert(all.filter((r) => r.n > least).every((r) => few.some((f) => f.name === r.name)), 'a larger one was hidden');
      const hidden = all.find((r) => !few.some((f) => f.name === r.name)).name;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-all-categories][aria-expanded="true"]', { timeout: 15_000 });
      await page.evaluate((n) => [...document.querySelectorAll('aside [data-nav-item]')].find((b) => b.textContent.startsWith(n)).click(), hidden);
      await settle(page);
      await page.click('[data-all-categories]');
      assert((await rows()).some((r) => r.name === hidden && r.on === 'page'), 'the open category was hidden');
      await setHash(page, '#/library/all');
      await settle(page);
      assertEq((await rows()).filter((r) => r.n).length, 6, 'after leaving it');
    });

    await suite.check('an empty Archive says how posts get there, with its own icon and no filters', async () => {
      await setHash(page, '#/library/archived');
      assertEq(await stableCount(page), 0, 'archived posts in the sample');
      const text = await page.$eval('main', (m) => m.innerText);
      assert(/Press E on a post/.test(text), text.slice(0, 300));
      assert(await page.$(`main ${icon('archive')}`), 'no archive icon');
      assert(!(await page.$(`main ${icon('search-x')}`)), 'failed-search icon');
      assert(!(await page.$('main [aria-label="Quick filters"]')), 'filters over nothing');
      await search(page, 'zzzz');
      assert(await page.$(`main ${icon('search-x')}`), 'a search that finds nothing keeps its icon');
      await search(page, '');
      await setHash(page, '#/library/all');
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
    await page.close();

    await place(suite, browser, base);
    await phoneAuthor(suite, browser, base);
    await finding(suite, browser, base);
    await tenThousand(suite, browser, base);
  } finally {
    await close();
  }
}

/** The post drawn highest under the bars, and how far from the top of the window it is. */
const topPost = (page) =>
  page.evaluate(() => {
    const th = document.querySelector('main [data-table-box] thead th');
    const bar = Math.max(document.querySelector('[data-library-toolbar]').getBoundingClientRect().bottom, th?.getBoundingClientRect().bottom ?? 0);
    const all = [...document.querySelectorAll('main [data-id]')].map((e) => ({ id: e.dataset.id, y: e.getBoundingClientRect().top })).filter((p) => p.y >= bar - 1 && p.y < innerHeight);
    return all.sort((a, b) => a.y - b.y)[0] ?? null;
  });
const yOf = (page, id) => page.evaluate((id) => document.querySelector(`main [data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect().top ?? null, id);
const scrollTo = async (page, y) => {
  await page.evaluate((y) => (document.activeElement?.blur?.(), window.scrollTo(0, y)), y);
  // Longer than a layout change holds its post.
  await sleep(700);
};

/** New results start at the top; clearing goes back. A layout change keeps the post in view. What is read in Unread stays there. */
async function place(suite, browser, base) {
  const { page } = await demoPage(browser, suite, base, { hash: '#/library/all', label: 'library:place' });

  await suite.check('a search, a filter and another order start at the top; clearing the search goes back to the same post', async () => {
    await scrollTo(page, 1800);
    const at = await topPost(page);
    // Focus alone (here on every button of the bar) does not move the page.
    const moved = await page.evaluate(async () => {
      const from = scrollY;
      const out = [];
      for (const el of document.querySelectorAll('[data-library-toolbar] button')) {
        el.focus();
        await new Promise((r) => requestAnimationFrame(r));
        if (Math.abs(scrollY - from) > 1) out.push(`${el.getAttribute('aria-label')}: ${scrollY - from}`);
        window.scrollTo(0, from);
      }
      document.activeElement.blur();
      return out;
    });
    assertEq(moved.join(), '', 'the page moved when the bar got focus');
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
    assertEq(await page.evaluate(() => scrollY), field, 'the page moved when Tab reached the search field');
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('/');
    await page.keyboard.type('a', { delay: 8 });
    await stableCount(page);
    assertEq(await page.evaluate(() => scrollY), 0, 'scroll after a search');
    assertEq(await page.$eval('main [aria-posinset="1"]', (e) => e.getBoundingClientRect().top > 0), true, 'first result on screen');
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.keyboard.press('Escape');
    await stableCount(page);
    let y = await yOf(page, at.id);
    assert(y !== null && Math.abs(y - at.y) <= 40, `after Escape ${at.id} is at ${y}, was at ${at.y}`);
    // A quick filter on and off again.
    await page.evaluate(() => document.activeElement?.blur());
    await page.$eval('main button[data-op="has:image"]', (b) => b.click());
    await stableCount(page);
    assertEq(await page.evaluate(() => scrollY), 0, 'scroll after a filter');
    await page.$eval('main button[data-op="has:image"]', (b) => b.click());
    await stableCount(page);
    y = await yOf(page, at.id);
    assert(y !== null && Math.abs(y - at.y) <= 40, `after the filter ${at.id} is at ${y}, was at ${at.y}`);
    // Another order is another list: nothing to go back to.
    await page.click(`main button:has(${icon('arrow-up-down')})`);
    await clickText(page, '[role="menuitemradio"]', /most liked/i);
    await settle(page);
    assertEq(await page.evaluate(() => scrollY), 0, 'scroll after sorting');
    await page.click(`main button:has(${icon('arrow-up-down')})`);
    await clickText(page, '[role="menuitemradio"]', /recently saved/i);
    await settle(page);
  });

  await suite.check('an edit in a filtered list does not move it', async () => {
    await search(page, 'a');
    await scrollTo(page, 700);
    const at = await topPost(page);
    await page.evaluate((id) => document.querySelector(`main [data-id="${id}"] button[aria-label="Star"]`).click(), at.id);
    await sleep(400);
    assert(Math.abs((await yOf(page, at.id)) - at.y) <= 2, 'the list moved');
    await page.evaluate((id) => document.querySelector(`main [data-id="${id}"] button[aria-label="Star"]`).click(), at.id);
    await search(page, '');
  });

  await suite.check('grid → list → table → gallery → grid: the post you were at stays where it was', async () => {
    await scrollTo(page, 1400);
    const at = await topPost(page);
    const seen = {};
    for (const [key, layout] of [['2', 'list'], ['3', 'table'], ['4', 'gallery'], ['1', 'grid']]) {
      await keys(page, key);
      await page.waitForFunction((n) => document.querySelectorAll('main [role="radio"]')[n]?.getAttribute('aria-checked') === 'true', { timeout: 3000 }, Number(key) - 1);
      await settle(page);
      const y = await yOf(page, at.id);
      seen[layout] = y;
      if (layout === 'gallery') assert(await topPost(page), 'the gallery shows nothing here');
      // The table's own header takes a row's height, and a list row may stand under a date.
      else assert(y !== null && Math.abs(y - at.y) <= 48, `${layout}: ${at.id} at ${y}, was at ${at.y}`);
    }
    assert(Math.abs(seen.grid - at.y) <= 2, `back in the grid it is ${seen.grid - at.y}px off`);
    // Scrolling straight after a switch is the reader's own, also without a wheel: the page is not pulled back.
    await keys(page, '2');
    await page.waitForFunction(() => document.querySelectorAll('main [role="radio"]')[1]?.getAttribute('aria-checked') === 'true', { timeout: 3000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(700);
    assertEq(await page.evaluate(() => scrollY), 0, 'scroll right after a layout change');
    // Also when the key comes before the browser has told of the scroll.
    await scrollTo(page, 1400);
    await keys(page, '1');
    await settle(page);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    });
    await settle(page);
    assertEq(await page.evaluate(() => scrollY), 0, 'a layout key right after a scroll');
    // … and the next layout starts from where they went, not from the post before.
    await keys(page, '1');
    await settle(page);
    assertEq(await page.evaluate(() => scrollY), 0, 'the next layout went back to the old post');
    // From the switch itself, focus stays on it.
    await page.focus('main [role="radiogroup"] [role="radio"][aria-checked="true"]');
    await page.keyboard.press('ArrowRight');
    await settle(page);
    assertEq(await page.evaluate(() => document.activeElement.getAttribute('role')), 'radio', 'focus');
    await page.evaluate(() => document.activeElement.blur());
    await keys(page, '1');
    // From a post, the keyboard stays on that post.
    await scrollTo(page, 1400);
    await keys(page, 'j');
    const id = await page.evaluate(() => document.activeElement.dataset.id);
    await keys(page, '3');
    await settle(page);
    assertEq(await page.evaluate(() => document.activeElement.dataset.id), id, 'the post with the keyboard');
    await keys(page, '1');
    await scrollTo(page, 0);
  });

  await suite.check('a post opened right after a layout change or a cleared search stays where it was clicked, and when it is closed', async () => {
    const bad = [];
    for (const how of ['layout', 'search']) {
      if (how === 'layout') await keys(page, '2');
      await scrollTo(page, 1400);
      if (how === 'layout') await keys(page, '1');
      else {
        await search(page, 'a');
        await page.keyboard.press('Escape');
        await stableCount(page);
      }
      await sleep(500);
      const at = await page.evaluate(() => {
        const all = [...document.querySelectorAll('main article[data-id]')].map((e) => ({ id: e.dataset.id, r: e.getBoundingClientRect() }));
        const low = all.filter(({ r }) => r.top > 380 && r.top < innerHeight - 120).sort((a, b) => b.r.left - a.r.left || a.r.top - b.r.top)[0];
        return { id: low.id, y: low.r.top };
      });
      await page.$eval(`main [data-id="${at.id}"]`, (e) => e.click());
      await page.waitForSelector('aside[data-reading-pane]', { timeout: 3000 });
      await sleep(700);
      const opened = await yOf(page, at.id);
      if (opened === null || Math.abs(opened - at.y) > 2) bad.push(`${how}: opened at ${at.y}, now ${opened}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 3000 });
      await sleep(700);
      const closed = await yOf(page, at.id);
      if (closed === null || Math.abs(closed - at.y) > 2) bad.push(`${how}: closed, was at ${at.y}, now ${closed}`);
    }
    await scrollTo(page, 0);
    assert(!bad.length, bad.join(' | '));
  });

  await suite.check('ticking the first post with the mouse does not move the page: at the table’s header, under the bulk bar, on a cut tile', async () => {
    const bad = [];
    const tick = async (what, id) => {
      await page.hover(`main [data-id="${id}"]`).catch(() => undefined);
      const from = await page.evaluate(() => scrollY);
      const p = await page.$eval(`main [data-id="${id}"] [role="checkbox"]`, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await page.mouse.click(p.x, p.y);
      await page.waitForSelector('[data-bulk]', { timeout: 3000 });
      await sleep(500);
      const by = (await page.evaluate(() => scrollY)) - from;
      if (by) bad.push(`${what}: ${by}px`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-bulk]'), { timeout: 3000 });
    };
    await keys(page, '3');
    await settle(page);
    await scrollTo(page, 600);
    // A row 4px under the pinned header.
    const top = await page.evaluate(() => {
      const bar = document.querySelector('main [data-table-box] thead th').getBoundingClientRect().bottom;
      const row = [...document.querySelectorAll('main tr[data-id]')].find((e) => e.getBoundingClientRect().top > bar + 60);
      window.scrollBy(0, row.getBoundingClientRect().top - bar - 4);
      return row.dataset.id;
    });
    await sleep(300);
    await tick('table, at the header', top);
    const low = await page.evaluate(() => [...document.querySelectorAll('main tr[data-id]')].filter((e) => e.getBoundingClientRect().bottom < innerHeight - 4).at(-1).dataset.id);
    await tick('table, at the bottom', low);
    await keys(page, '1');
    await scrollTo(page, 1400);
    await page.keyboard.press('Escape');
    const cut = await page.evaluate(() => {
      const bar = document.querySelector('[data-library-toolbar]').getBoundingClientRect().bottom;
      const card = [...document.querySelectorAll('main article[data-id]')].find((e) => e.getBoundingClientRect().top > bar + 60);
      const box = card.querySelector('[role="checkbox"]').getBoundingClientRect();
      window.scrollBy(0, box.top - bar - 2);
      return card.dataset.id;
    });
    await sleep(300);
    await tick('grid, a cut tile', cut);
    await scrollTo(page, 0);
    assert(!bad.length, bad.join(' | '));
  });

  await suite.check('a post read in Unread keeps its place in the list, its position and Next, until you leave', async () => {
    await setHash(page, '#/library/unread');
    const before = await readCount(page);
    const ids = await page.evaluate(() => [...document.querySelectorAll('main [role="listitem"]')].sort((a, b) => a.ariaPosInSet - b.ariaPosInSet).map((e) => e.querySelector('[data-id]').dataset.id));
    const position = () => page.$eval('[data-detail] header', (h) => h.textContent.replace(/\s/g, ''));
    await page.click(`main [data-id="${ids[2]}"] footer time`);
    await page.waitForFunction(() => document.querySelector('[data-detail]'), { timeout: 3000 });
    await page.waitForFunction((n) => Number(document.querySelector('main h1 + span').dataset.count) === n, { timeout: 5000 }, before - 1);
    await settle(page);
    assert((await position()).includes(`3/${before}`), `position is ${await position()}`);
    assert(await page.$('[data-detail] button[aria-label="Next"]:not([disabled])'), 'Next is off');
    assert(await page.$(`main [data-id="${ids[2]}"]`), 'the post left the list');
    await keys(page, 'j', 'k');
    await page.waitForFunction((p) => document.querySelector('[data-detail] header').textContent.replace(/\s/g, '').includes(p), { timeout: 3000 }, `3/${before}`);
    // Archived, it goes, and the reader goes on; Undo puts it back in its place.
    await keys(page, 'e');
    await page.waitForFunction((id) => !document.querySelector(`main [data-id="${id}"]`), { timeout: 3000 }, ids[2]);
    assert((await position()).includes(`3/${before - 1}`), `after E: ${await position()}`);
    await page.keyboard.down('Control');
    await page.keyboard.press('z');
    await page.keyboard.up('Control');
    await page.waitForFunction((id) => document.querySelector(`main [data-id="${id}"]`), { timeout: 3000 }, ids[2]);
    await page.waitForFunction((p) => document.querySelector('[data-detail] header').textContent.replace(/\s/g, '').includes(p), { timeout: 3000 }, `3/${before}`);
    await page.keyboard.press('Escape');
    // Another view and back: now it is read.
    await setHash(page, '#/library/all');
    await setHash(page, '#/library/unread');
    assert(!(await page.$(`main [data-id="${ids[2]}"]`)), 'still in Unread after coming back');
  });

  await suite.check('R in Unread takes the post out at once, and the keys go on from there', async () => {
    const before = await stableCount(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await keys(page, 'j', 'r');
    await waitCount(page, (n) => n === before - 1);
    assert(await page.evaluate(() => document.activeElement.dataset.id), 'the keyboard is not on a post');
    await setHash(page, '#/library/all');
  });

  await suite.check('is:unread keeps a post you open as well, and its count is still out of the whole library', async () => {
    const all = await readCount(page);
    await setHash(page, '#/library/all?q=is%3Aunread');
    const before = await stableCount(page);
    const id = (await renderedIds(page))[0];
    await page.click(`main [data-id="${id}"] footer time`);
    await waitCount(page, (n) => n === before - 1);
    assert(await page.$(`main [data-id="${id}"]`), 'the post left the list');
    assertEq(await page.$eval('main h1 + span', (e) => e.textContent), `${before - 1} of ${all}`, 'the count');
    await page.keyboard.press('Escape');
    await setHash(page, '#/library/all');
  });

  await suite.check('the post the keyboard is on is never under a bar (320×256, 390×844, 1440×900, also with the bulk bar)', async () => {
    const bad = [];
    for (const [width, height] of [[320, 256], [390, 844], [1440, 900]]) {
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      // The list and the gallery scroll as the grid does: the smallest window is enough for them.
      for (const layout of height < 300 ? ['1', '2', '3', '4'] : ['1', '3']) {
        await keys(page, layout);
        for (const bulk of [false, true]) {
          await scrollTo(page, 600);
          await keys(page, 'j');
          if (bulk) await keys(page, 'x');
          for (let i = 0; i < 7; i++) {
            await keys(page, i < 5 ? 'j' : 'k');
            await sleep(120);
            const s = await page.evaluate(() => {
              const el = document.activeElement.closest('main [data-id]');
              if (!el) return null;
              const r = el.getBoundingClientRect();
              const th = document.querySelector('main [data-table-box] thead th');
              const bar = Math.max(document.querySelector('[data-library-toolbar]').getBoundingClientRect().bottom, th?.getBoundingClientRect().bottom ?? 0);
              const floor = Math.min(innerHeight, ...[...document.querySelectorAll('[data-tab-bar], [data-bulk]')].map((e) => e.getBoundingClientRect()).filter((b) => b.height && b.top > innerHeight / 2).map((b) => b.top)); // In a very short window they scroll away with the page.
              return { top: r.top, bottom: r.bottom, bar, floor };
            });
            const fits = s && s.bottom - s.top <= s.floor - s.bar;
            if (!s || s.top < s.bar - 1 || s.top > s.floor - 8 || (fits && s.bottom > s.floor + 1)) bad.push(`${width}x${height} layout ${layout}${bulk ? ' bulk' : ''} step ${i}: ${JSON.stringify(s)}`);
          }
          if (bulk) await page.keyboard.press('Escape');
        }
      }
    }
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await keys(page, '1');
    assert(!bad.length, bad.slice(0, 4).join(' | '));
  }, { timeout: 120_000 });

  await suite.check('every heading of the table has one weight', async () => {
    await keys(page, '3');
    await page.waitForSelector('main thead th');
    const weights = await page.$$eval('main thead th, main thead th button', (l) => [...new Set(l.map((e) => getComputedStyle(e).fontWeight))]);
    assertEq(weights.join(), '500', 'weights');
    await keys(page, '1');
  });
  await page.close();
}

/** On a phone, "posts by this person" is a chip under the field, and nothing brings up the keyboard. */
async function phoneAuthor(suite, browser, base) {
  const { page } = await demoPage(browser, suite, base, { viewport: 'mobile', hash: '#/library/all', label: 'library:phone' });
  await suite.check('phone: following a person shows a chip with their name, not a filter in the search field, and no keyboard', async () => {
    const all = await stableCount(page);
    const post = (await idbAll(page, 'bookmarks')).find((b) => b.author.handle === 'mayabuilds' && !b.archived);
    await page.evaluate((id) => document.querySelector(`main [data-id="${id}"]`)?.click(), (await renderedIds(page))[0]);
    await page.waitForSelector('[data-detail]');
    await page.evaluate(() => [...document.querySelectorAll('[data-detail] button')].find((b) => /^@/.test(b.textContent.trim())).click());
    await page.waitForFunction(() => /from%3A/.test(location.hash) && !document.querySelector('[data-detail]'), { timeout: 5000 });
    await settle(page);
    const s = await page.evaluate(() => {
      const chip = document.querySelector('main button[data-op="from"]');
      return { tag: document.activeElement.tagName, value: document.querySelector('main input[type=search]').value, chip: chip?.textContent, label: chip?.getAttribute('aria-label'), h: chip?.getBoundingClientRect().height, pill: chip?.firstElementChild.getBoundingClientRect().height };
    });
    assert(s.tag !== 'INPUT', 'the search field has focus');
    assertEq(s.value, '', 'the field');
    assert(s.chip && !s.chip.includes('@') && s.label === `Remove filter: ${s.chip}` && s.h >= 44 && s.pill === 32, JSON.stringify(s));
    // Words typed now search within that person's posts.
    const theirs = await stableCount(page);
    await setHash(page, '#/library/all?q=from%3A%22mayabuilds%22');
    await page.tap('main input[type=search]');
    await page.keyboard.type('the ', { delay: 8 });
    assertEq(await page.$eval('main input[type=search]', (i) => i.value), 'the ', 'typed text');
    await stableCount(page);
    assert(/from%3A%22mayabuilds%22/.test(await page.evaluate(() => location.hash)), 'the person was lost');
    await page.tap('main button[data-op="from"]');
    await stableCount(page);
    assert(!(await page.$('main button[data-op="from"]')), 'the chip stayed');
    assertEq(await page.$eval('main input[type=search]', (i) => i.value.trim()), 'the', 'the words stay');
    await setHash(page, '#/library/all');
    assert(theirs < all && !!post, 'nothing was filtered');
  });
  await page.close();
}

/** The same places in a big library, where nothing far away is mounted or measured. */
async function tenThousand(suite, browser, base) {
  const { page } = suite.track(await newPage(browser, { label: 'library:10k' }));
  await suite.check('10,000 posts: a search from far down starts at the top and clearing goes back; layouts keep the post', async () => {
    await openApp(page, base, { query: 'bench=10000', hash: '#/library/all', timeout: 240_000 });
    await page.waitForFunction(() => window.__benchReady === true, { timeout: 240_000 });
    await settle(page);
    await scrollTo(page, 40_000);
    const at = await topPost(page);
    await page.keyboard.press('/');
    await page.keyboard.type('football', { delay: 20 });
    await stableCount(page);
    assertEq(await page.evaluate(() => scrollY), 0, 'scroll after a search');
    assert(await page.$('main [aria-posinset="1"]'), 'the first result is not drawn');
    await escapeSearch(page);
    await stableCount(page);
    let y = await yOf(page, at.id);
    assert(y !== null && Math.abs(y - at.y) <= 40, `after clearing ${at.id} is at ${y}, was at ${at.y}`);
    await page.evaluate(() => document.activeElement.blur());
    await sleep(700);
    const from = await topPost(page);
    // Also on a slow computer, where the real heights come long after the layout.
    await page.emulateCPUThrottling(4);
    for (const key of ['2', '3', '1']) {
      await keys(page, key);
      await settle(page, { quiet: 1500, timeout: 30_000 });
      y = await yOf(page, from.id);
      assert(y !== null && Math.abs(y - from.y) <= 48, `layout ${key}: ${from.id} at ${y}, was at ${from.y}`);
    }
    await page.emulateCPUThrottling(null);
  }, { timeout: 300_000 });
  await page.close();
}

/** Finding things (1.2.5): pills, unfinished filters, rows that show the match, suggestions, the Filters popover, narrow windows. */
export async function finding(suite, browser, base) {
  const c5 = suite.track(await newPage(browser, { viewport: { width: 1440, height: 900 }, label: 'library:finding' }));
  const p = c5.page;
  await openApp(p, base, { query: 'demo', hash: '#/library/all' });
  // The checks before this one leave their layout and row height behind.
  await p.evaluate(() => {
    const KEY = '__twtdash_preview_storage';
    localStorage.setItem(KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(KEY) ?? '{}'), settings: {} }));
    localStorage.removeItem('twtdash:recent-searches');
  });
  await p.goto('about:blank');
  await openApp(p, base, { query: 'demo', hash: '#/library/all' });
  const all = (await idbAll(p, 'bookmarks')).filter((b) => !b.archived);
  const field = 'main input[type=search]';
  const value = () => p.$eval(field, (i) => i.value);
  const leaveField = async () => {
    await p.evaluate(() => document.activeElement.blur());
    await p.waitForFunction(() => !document.querySelector('[data-suggestions]'), { timeout: 3000 });
  };
  /** Search, then leave the field, so the list of suggestions is not over the first posts. */
  const find = async (q) => {
    const n = await search(p, q);
    await leaveField();
    return n;
  };
  const options = () => p.$$eval('[data-suggestions] [role="option"]', (l) => l.map((o) => ({ kind: o.dataset.kind, text: o.textContent, on: o.getAttribute('aria-selected') === 'true' })));
  /** Changes one post in the database and reads the page again. */
  const change = async (id, x) => {
    const b = (await idbAll(p, 'bookmarks')).find((r) => r.id === id);
    await idbPut(p, 'bookmarks', [{ ...b, ...x, updatedAt: Date.now() }]);
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => performance.getEntriesByName('data:complete').length > 0, { timeout: 60_000 });
    await p.waitForSelector('main [data-id]');
    await settle(p);
  };
  /** Another language, and the page read again. */
  const speak = async (language) => {
    await p.evaluate((l) => {
      const KEY = '__twtdash_preview_storage';
      const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      localStorage.setItem(KEY, JSON.stringify({ ...s, settings: { ...(s.settings ?? {}), language: l } }));
    }, language);
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForFunction((l) => document.documentElement.lang === l && document.querySelector('main [data-id]'), { timeout: 20_000 }, language);
    await settle(p);
  };

  await suite.check('category pills: one is chosen and the others stay, with their counts and places; two mean either', async () => {
    const pills = () => p.$$eval('main [data-op^="cat:"]', (l) => l.map((b) => ({ text: b.textContent, on: b.getAttribute('aria-pressed') === 'true', n: Number(b.textContent.match(/\d+$/)[0]) })));
    const press = (i) => p.evaluate((i) => document.querySelectorAll('main [data-op^="cat:"]')[i].click(), i);
    const before = await pills();
    assert(before.length >= 3, `${before.length} pills`);
    await press(0);
    assertEq(await stableCount(p), before[0].n, 'posts with the first');
    await press(1);
    assertEq(await stableCount(p), before[0].n + before[1].n, 'posts with either');
    const now = await pills();
    assertEq(now.map((b) => b.text).join('|'), before.map((b) => b.text).join('|'), 'the pills moved or changed');
    assertEq(now.filter((b) => b.on).length, 2, 'pressed');
    await press(1);
    await press(0);
    await stableCount(p);
    assertEq(await value(), '', 'the field after both are off');
  });

  await suite.check('a filter that is still being typed hides nothing', async () => {
    const rust = await find('rust');
    assertEq(await search(p, 'rust from:'), rust, 'rust from:');
    assertEq(await search(p, 'from:'), all.length, 'from: alone');
    assertEq(await search(p, 'tag:"zz unfinished'), all.length, 'a tag whose quote is still open');
    assertEq(await search(p, 'in:"zz unfinished'), 0, 'a collection is read from its beginning, also in an open quote');
    await find('');
  });

  await suite.check('list, compact list and table: a match late in a post is on screen, and list rows are described', async () => {
    const LATE = 'zzlateword';
    const id = all.find((b) => !b.media.length && !b.card && !b.quoted).id;
    await change(id, { text: `${'Plain words that say nothing of note, one after the other. '.repeat(6)}${LATE} and a little more.` });
    for (const [key, compact] of [['2', false], ['2', true], ['3', false]]) {
      await keys(p, key);
      await p.evaluate(() => document.activeElement.blur());
      if (compact) {
        await p.click(`[data-library-toolbar] button:has(${icon('ellipsis')})`);
        await clickText(p, '[role="menuitemcheckbox"]', /^Compact rows/);
        // Keys pressed while the menu is still closing go to the menu.
          await p.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
      }
      assertEq(await find(LATE), 1, 'found');
      await settle(p);
      const r = await p.$eval(`main [data-id="${id}"]`, (row) => {
        const m = row.querySelector('mark');
        if (!m) return null;
        const box = m.getBoundingClientRect();
        let cell = m.parentElement;
        while (cell !== row && !/hidden|clip/.test(getComputedStyle(cell).overflow)) cell = cell.parentElement;
        const c = cell.getBoundingClientRect();
        return { inside: box.top >= c.top - 1 && box.bottom <= c.bottom + 1 && box.left >= c.left - 1 && box.right <= c.right + 1, height: row.offsetHeight };
      });
      assert(r?.inside, `layout ${key}${compact ? ' compact' : ''}: ${JSON.stringify(r)}`);
      await find('');
      if (key === '2') {
        const lost = await p.$$eval('main div[data-id]', (l) => l.filter((e) => !(e.getAttribute('aria-describedby') ?? '').split(' ').some((x) => x && document.getElementById(x)?.textContent.trim())).length);
        assertEq(lost, 0, 'rows without a description');
      }
      if (compact) {
        await p.click(`[data-library-toolbar] button:has(${icon('ellipsis')})`);
        await clickText(p, '[role="menuitemcheckbox"]', /^Compact rows/);
        // Keys pressed while the menu is still closing go to the menu.
          await p.waitForFunction(() => !document.querySelector('[role="menu"]'), { timeout: 3000 });
      }
    }
    await keys(p, '1');
  });

  await suite.check('list: found by its tag, a row says so in one line, and the rows do not overlap', async () => {
    const id = all[1].id;
    const tags = all[1].tags;
    await change(id, { tags: [...tags, 'zzmatch'] });
    await keys(p, '2');
    assertEq(await find('zzmatch'), 1, 'found');
    assertEq(await p.$eval(`main [data-id="${id}"] [data-match="tag"]`, (e) => e.querySelector('mark')?.textContent.replace('#', '')), 'zzmatch', 'the line');
    await find('zzmatch OR the');
    await sleep(600);
    const over = await p.$$eval('main div[data-id][role="article"]', (l) => {
      const r = l.map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top);
      return r.filter((x, i) => r[i + 1] && x.bottom > r[i + 1].top + 1).length;
    });
    assertEq(over, 0, 'rows that overlap');
    await find('');
    await keys(p, '1');
    await change(id, { tags });
  });

  await suite.check('the field suggests people by name; the arrows choose, Enter takes, Escape closes the list, then clears; nothing is chosen for you', async () => {
    const top = Object.entries(Object.groupBy(all, (b) => b.author.handle)).sort((a, b) => b[1].length - a[1].length)[0];
    const [handle, posts] = top;
    const start = posts[0].author.name.slice(0, 3);
    await search(p, start);
    await p.waitForSelector('[data-suggestions]', { timeout: 3000 });
    let list = await options();
    const at = list.findIndex((o) => o.kind === 'person' && o.text.includes(posts[0].author.name));
    assert(at >= 0, `${posts[0].author.name} is not offered: ${JSON.stringify(list)}`);
    assert(!list.some((o) => o.on), 'an option is chosen before a key says so');
    assertEq(await value(), start, 'the field');
    assertEq((await axeViolations(p, '[data-library-toolbar]')).join(), '', 'axe');
    for (let i = 0; i <= at; i++) await p.keyboard.press('ArrowDown');
    assert((await options())[at].on, 'the arrow did not choose');
    assert(await p.$eval(field, (i) => !!document.getElementById(i.getAttribute('aria-activedescendant'))), 'the chosen one is not named to a screen reader');
    await p.keyboard.press('Enter');
    assertEq(await stableCount(p), posts.length, 'posts of that person');
    assertEq((await value()).trim(), `from:"${handle}"`, 'the field after Enter');
    // Down, then up again: the field itself is current.
    await search(p, start);
    await p.waitForSelector('[data-suggestions]');
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('ArrowUp');
    assertEq(await p.$eval(field, (i) => i.getAttribute('aria-activedescendant')), null, 'after Down and Up');
    assert(await p.$('[data-suggestions]'), 'the list is not open before Escape');
    await escapeSearch(p);
    assert(!(await p.$('[data-suggestions]')), 'the list is back after the search was cleared');
    // An input method that is still composing keeps its Enter.
    await search(p, 'rust');
    await p.$eval(field, (i) => i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
    assert(await p.evaluate((f) => document.activeElement === document.querySelector(f), field), 'Enter while composing left the field');
    await find('');
  });

  await suite.check('an empty field offers the last searches; one that found nothing is not kept; Clear empties the list', async () => {
    await p.evaluate(() => localStorage.removeItem('twtdash:recent-searches'));
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('main article[data-id]');
    await settle(p);
    await search(p, 'design');
    await p.keyboard.press('Enter');
    await find('zzzzqq');
    await search(p, '');
    await leaveField();
    await p.keyboard.press('/');
    await p.waitForSelector('[data-suggestions]', { timeout: 3000 });
    assertEq((await options()).map((o) => `${o.kind}:${o.text}`).join(), 'recent:design', 'offered');
    assertEq((await axeViolations(p, '[data-library-toolbar]')).join(), '', 'axe');
    await p.click('[data-suggestions] button');
    await p.waitForFunction(() => !document.querySelector('[data-suggestions]'), { timeout: 3000 });
    assert(await p.evaluate((f) => document.activeElement === document.querySelector(f), field), 'the focus after Clear');
    assertEq(await p.evaluate(() => localStorage.getItem('twtdash:recent-searches')), null, 'what is stored');
    await leaveField();
  });

  await suite.check('Filters: add a tag, then another; chips go one at a time; Escape closes the list first; what the rows cannot say is a chip too', async () => {
    await p.click('main [role="search"] button:has(svg.lucide-sliders-horizontal)');
    const dialog = '[role="dialog"]';
    await p.waitForSelector(dialog);
    const add = `${dialog} button[aria-label="Add: Tag"]`;
    assert(await p.$(add), `no Add for tags: ${await p.$$eval(`${dialog} button[aria-label]`, (l) => l.map((b) => b.getAttribute('aria-label')).join())}`);
    await p.click(add);
    await p.waitForSelector('[data-checklist] [role="option"]');
    await p.keyboard.press('Enter');
    const first = (await value()).match(/^tag:"(.+)"$/)?.[1];
    assert(first, `the field says ${await value()}`);
    const having = (...t) => all.filter((b) => t.every((x) => b.tags.includes(x))).length;
    assertEq(await stableCount(p), having(first), `posts with exactly ${first}`);
    assert(await p.$('[data-checklist] [role="option"][aria-selected="true"]'), 'the row is not ticked, or the list is gone');
    for (const theme of ['light', 'dark']) {
      await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
      await sleep(300);
      assertEq((await axeViolations(p, dialog)).join(), '', `axe, ${theme}`);
    }
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    const both = [...(await value()).matchAll(/tag:"([^"]+)"/g)].map((m) => m[1]);
    assertEq(both.length, 2, await value());
    assertEq(await stableCount(p), having(...both), 'posts with both');
    assert(/all of these/i.test(await p.$eval(dialog, (d) => d.innerText)), 'the row does not say that both are needed');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('[data-checklist]'), { timeout: 3000 });
    assert(await p.$(dialog), 'Escape in the list closed the whole popover');
    await p.click(`${dialog} [data-chip]`);
    assertEq(await p.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Add: Tag', 'the focus after a chip');
    await p.click(`${dialog} [data-chip]`);
    assertEq(await value(), '', 'the field after both chips');
    await clickText(p, `${dialog} button`, /^No tags$/);
    assertEq(await stableCount(p), having() - all.filter((b) => b.tags.length).length, 'posts without tags');
    await clickText(p, `${dialog} button`, /^No tags$/);
    await p.keyboard.press('Escape');
    await p.waitForFunction((d) => !document.querySelector(d), { timeout: 3000 }, dialog);
    await find('after:2025-01-01 rust');
    await p.click('main [role="search"] button:has(svg.lucide-sliders-horizontal)');
    await p.waitForSelector(`${dialog} [data-chip]`);
    assertEq(await p.$$eval(`${dialog} [data-chip]`, (l) => l.map((e) => e.textContent).join()), 'after:2025-01-01', 'chips');
    await p.click(`${dialog} [data-chip]`);
    assertEq((await value()).trim(), 'rust', 'the words stay');
    assertEq(await p.evaluate(() => document.activeElement.textContent), 'Advanced search', 'the focus after the last chip of its row');
    await p.keyboard.press('Escape');
    await p.waitForFunction((d) => !document.querySelector(d), { timeout: 3000 }, dialog);
    await find('');
  });

  await suite.check('an operator picked in the help closes the filters and goes on in the field, also from the sheet on a phone', async () => {
    const was = p.viewport();
    const filters = '[role="dialog"]';
    try {
      for (const size of [was, { ...was, width: 360, height: 780 }]) {
        await p.setViewport(size);
        await find('');
        await p.click('main [role="search"] button:has(svg.lucide-sliders-horizontal)');
        await p.waitForSelector(filters);
        // On a phone it slides in: a click aimed at a moving sheet misses.
        await p.waitForFunction((d) => document.querySelector(d)?.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'), {}, filters);
        // It stays unfolded from the time before.
        if (!(await p.$(`${filters} button[aria-expanded="true"]`))) await clickText(p, `${filters} button`, /^Advanced search$/);
        await clickText(p, `${filters} button`, /^"system design"/);
        await p.waitForFunction((d) => !document.querySelector(d) && document.activeElement?.matches('main input[type=search]'), { timeout: 3000 }, filters);
        assertEq(await p.evaluate(() => [document.activeElement.value, document.activeElement.selectionStart].join()), '"",1', `the field and its caret at ${size.width}px`);
      }
    } finally {
      await p.setViewport(was);
      await find('');
    }
  });

  await suite.check('scrolled away from the current post, J shows it again first, then goes on', async () => {
    const order = await p.$$eval('main article[data-id]', (l) => l.slice(0, 2).map((e) => e.dataset.id));
    await p.focus(`main article[data-id="${order[0]}"]`);
    await keys(p, 'j', 'k');
    const here = () => p.evaluate(() => ({ id: document.activeElement.dataset?.id ?? null, top: document.activeElement.getBoundingClientRect().top }));
    assertEq((await here()).id, order[0], 'before');
    await p.evaluate(() => window.scrollTo(0, innerHeight * 3));
    await sleep(500);
    await keys(p, 'j');
    await sleep(300);
    const back = await here();
    assertEq(back.id, order[0], 'after the first J');
    assert(back.top >= 0 && back.top < 900, `it is at ${back.top}`);
    await keys(p, 'j');
    await sleep(200);
    assertEq((await here()).id, order[1], 'after the second J');
    await p.evaluate(() => (document.activeElement.blur(), window.scrollTo(0, 0)));
  });

  await suite.check('table: Tags and Collections where there is room, folded away beside an open post; whole dates on one line, in English and Hindi', async () => {
    const vp = p.viewport();
    try {
      const old = all[2].id;
      await change(old, { savedAt: Date.UTC(2023, 8, 24, 12), createdAt: Date.UTC(2023, 8, 24, 12) });
      await p.setViewport({ width: 1920, height: 1000 });
      await keys(p, '3');
      await p.waitForSelector('main thead');
      const heads = () => p.$$eval('main thead th', (l) => l.filter((e) => e.getClientRects().length && e.offsetWidth > 1).map((e) => e.textContent.trim()));
      const wide = await heads();
      assert(wide.includes('Tags') && wide.includes('Collections'), wide.join());
      await p.setViewport({ width: 1280, height: 900 });
      await p.$eval('main tr[data-id]', (e) => e.click());
      await p.waitForSelector('[data-reading-pane]');
      await sleep(500);
      const slim = await heads();
      assert(!slim.includes('Tags') && !slim.includes('Collections'), slim.join());
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('[data-reading-pane]'), { timeout: 3000 });
      for (const language of ['en', 'hi']) {
        await speak(language);
        await keys(p, '3');
        await find('is:read OR is:unread');
        await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await sleep(500);
        await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await sleep(300);
        const dates = await p.$$eval('main tr[data-id] time', (l) => l.map((e) => ({ s: e.textContent, cut: e.closest('td').scrollWidth > e.closest('td').clientWidth, lines: e.getClientRects().length, year: /2023/.test(e.textContent) })));
        assert(dates.some((d) => d.year), `${language}: the old post is not on screen: ${dates.map((d) => d.s).join()}`);
        assertEq(dates.filter((d) => d.cut || d.lines > 1).map((d) => d.s).join(), '', `${language}: dates cut or wrapped`);
        await find('');
      }
    } finally {
      await speak('en');
      await p.setViewport(vp);
      await keys(p, '1');
      await settle(p);
    }
  });

  await suite.check('list at 1920: rows end where reading ends', async () => {
    const vp = p.viewport();
    await p.setViewport({ width: 1920, height: 1000 });
    await keys(p, '2');
    await settle(p);
    const w = await p.$$eval('main div[data-id][role="article"]', (l) => Math.max(...l.map((e) => e.offsetWidth)));
    assert(w <= 1064, `${w}px wide`);
    await p.setViewport(vp);
    await keys(p, '1');
  });

  await suite.check('no result and an old sync: a line says so and offers Sync now; not after a fresh sync', async () => {
    for (const [ago, there] of [[2 * DAY, true], [60_000, false]]) {
      await p.evaluate(
        (at) => {
          const KEY = '__twtdash_preview_storage';
          const s = JSON.parse(localStorage.getItem(KEY));
          s.lastSync = { ...(s.lastSync ?? {}), bookmark: at };
          localStorage.setItem(KEY, JSON.stringify(s));
        },
        Date.now() - ago,
      );
      // One post of the reader's own: the line is never shown for samples alone.
      const [b] = await idbAll(p, 'bookmarks');
      await idbPut(p, 'bookmarks', [{ ...b, id: '1999999999999999999' }]);
      await p.reload({ waitUntil: 'domcontentloaded' });
      await p.waitForSelector('main [data-id]');
      await settle(p);
      assertEq(await find('zzzzqq'), 0, 'posts');
      await sleep(300);
      assertEq(!!(await p.$('[data-stale-hint]')), there, `synced ${ago} ms ago`);
      if (there) assertEq((await axeViolations(p, 'main')).join(), '', 'axe');
      await find('');
    }
  });
  await p.close();
  suite.untrack(c5);

  await suite.check('a note of 100,000 characters in Hindi does not hold up the page, and a match at its end is named and marked', async () => {
    const c = suite.track(await newPage(browser, { label: 'library:long-note' }));
    const { page } = c;
    await openApp(page, base, { query: 'demo', hash: '#/library/all' });
    const row = (await idbAll(page, 'bookmarks')).sort((a, b) => b.savedAt - a.savedAt)[0];
    await idbPut(page, 'bookmarks', [{ ...row, note: `${'क्या यह नोट बहुत लंबा है? '.repeat(3900)} zarda` }]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const from = Date.now();
    await page.waitForSelector(`main article[data-id="${row.id}"]`, { timeout: 60_000 });
    await settle(page);
    const took = Date.now() - from;
    const inCard = await page.$eval(`main article[data-id="${row.id}"]`, (e) => e.textContent.length);
    assert(inCard < 4000, `${inCard} characters in the card (${took} ms)`);
    assertEq(await search(page, 'zarda'), 1, 'posts');
    const reason = await page.$eval(`main article[data-id="${row.id}"] [data-match="note"]`, (e) => [...e.querySelectorAll('mark')].map((m) => m.textContent).join());
    assertEq(reason, 'zarda', 'the marked word');
    await page.screenshot({ path: join(SHOTS_DIR, 'library-long-note.png') });
    await page.close();
    suite.untrack(c);
    return { data: { took, inCard } };
  });

  await suite.check('phone: a saved Table is a compact list there and a table again on a wide window; the gallery has two columns; no suggestions', async () => {
    const c = suite.track(await newPage(browser, { viewport: { width: 390, height: 844 }, label: 'library:phone-table' }));
    const { page } = c;
    await page.evaluateOnNewDocument(() => {
      const KEY = '__twtdash_preview_storage';
      const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      if (sessionStorage.getItem('qa-table')) return;
      sessionStorage.setItem('qa-table', '1');
      localStorage.setItem(KEY, JSON.stringify({ ...s, settings: { ...(s.settings ?? {}), defaultView: 'table' } }));
    });
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('__twtdash_preview_storage')).settings.defaultView);
    await openApp(page, base, { query: 'demo', hash: '#/library/all' });
    await page.waitForSelector('main div[data-id][role="article"]');
    assert(!(await page.$('main table')), 'a table on a phone');
    assertEq(await saved(), 'table', 'the choice');
    await search(page, 'ma');
    assert(!(await page.$('[data-suggestions]')), 'suggestions on a phone');
    await search(page, '');
    await page.setViewport({ width: 1440, height: 900 });
    await page.waitForSelector('main table', { timeout: 5000 });
    await page.evaluate(() => document.activeElement.blur());
    await keys(page, '4');
    for (const width of [390, 320]) {
      await page.setViewport({ width, height: 844 });
      await page.waitForFunction(() => document.querySelectorAll('main [data-vkey] img').length > 1, { timeout: 5000 });
      await settle(page);
      const tops = await page.$$eval('main [data-vkey]', (l) => l.slice(0, 2).map((e) => Math.round(e.getBoundingClientRect().top)));
      assertEq(tops[0], tops[1], `the first two pictures at ${width}`);
    }
    await page.close();
    suite.untrack(c);
  });
}
