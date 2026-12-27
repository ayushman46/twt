/** Ask: matches without AI, and (with a stand-in for NVIDIA) streaming, citations, stop, a dropped connection, errors and retry. */
import { launch, newPage } from '../lib/browser.mjs';
import { join } from 'node:path';
import { SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { clickText, idbAll, idbPut, keys, openApp, overflowReport, setHash, settle } from '../lib/ui.mjs';
import { demoPage } from './shared.mjs';

export const name = 'ask';

const FIELD = 'main textarea';
const HISTORY = () => Object.entries(localStorage).filter(([k]) => /ask/i.test(k)).map(([, v]) => v).join('');

/**
 * A page with "my own key" set up and NVIDIA answered locally. window.__ai.mode:
 * ok | hang (streams, never ends) | silent (accepted, no text ever) | drop (breaks part-way) | busy (429). Requests are kept in window.__ai.sent.
 */
export async function aiPage(browser, suite, base, opts = {}) {
  const ctx = suite.track(await newPage(browser, { label: 'ask:ai', ...opts }));
  await ctx.page.evaluateOnNewDocument((language) => {
    const KEY = '__twtdash_preview_storage';
    const cur = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    localStorage.setItem(KEY, JSON.stringify({ ...cur, settings: { ...(cur.settings ?? {}), ...(language ? { language } : {}), ai: { ...(cur.settings?.ai ?? {}), provider: 'byok', apiKey: 'test-key-for-the-stand-in', autoRun: false } } }));
    const ai = (window.__ai = { mode: 'ok', sent: [] });
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input?.url ?? input);
      if (!url.includes('integrate.api.nvidia.com')) return real(input, init);
      ai.sent.push(String(init?.body ?? ''));
      if (ai.mode === 'busy') return new Response('{"error":"secret server words"}', { status: 429, headers: { 'content-type': 'application/json' } });
      const enc = new TextEncoder();
      const signal = init?.signal;
      const body = new ReadableStream({
        async start(c) {
          const say = (content, finish_reason = null) => c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`));
          let over = false;
          signal?.addEventListener('abort', () => {
            if (!over) c.error(new DOMException('Aborted', 'AbortError'));
            over = true;
          });
          const mode = ai.mode;
          if (mode === 'silent') return;
          for (const part of ['You saved a few posts on this. ', 'The clearest one explains the idea step by step [1]. ', 'Another adds a worked example [2].']) {
            if (over) return;
            say(part);
            await new Promise((r) => setTimeout(r, 60));
          }
          if (over || mode === 'hang') return;
          over = true;
          if (mode === 'drop') return c.error(new TypeError('network error'));
          say('\n\n- Start with the first [1]\n- Then try the second [2]', 'stop');
          c.enqueue(enc.encode('data: [DONE]\n\n'));
          c.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
  }, opts.language ?? null);
  await openApp(ctx.page, base, { query: 'demo', hash: '#/ask' });
  await ctx.page.waitForSelector(FIELD);
  return ctx;
}

export const mode = (page, m) => page.evaluate((x) => void (window.__ai.mode = x), m);
export async function askFor(page, q) {
  await page.click(FIELD);
  await page.keyboard.type(q);
  await page.keyboard.press('Enter');
}
export const waitTurn = (page, status, n) => page.waitForFunction((s, k) => { const a = [...document.querySelectorAll('main [data-turn]')]; return a.length === k && a[a.length - 1].dataset.turn === s; }, { timeout: 15_000 }, status, n);

export async function run({ base, suite }) {
  const { browser, close } = await launch('ask');
  try {
    const off = await demoPage(browser, suite, base, { hash: '#/ask' });
    await suite.check('without AI, before a question: promises matching posts, not answers; only suggests what search can do', async () => {
      await off.page.waitForSelector(FIELD);
      const text = await off.page.$eval('main', (m) => m.innerText);
      assert(/see the saved posts that fit best/.test(text) && /runs in your browser/.test(text), text.slice(0, 400));
      assert(!/Answers are written|links to the posts they used/.test(text), 'promises written answers');
      const asks = await off.page.$$eval('main ul button', (l) => l.map((b) => b.innerText.trim()));
      assert(asks.length >= 4, `suggestions: ${asks.join(' | ')}`);
      for (const q of asks) assert(/^(What did I save (about .+|this week)\?|Posts from @\w+)$/.test(q), `suggests: ${q}`);
      return { note: asks.join(' | ') };
    });
    await suite.check('without AI: the cursor is in the question field on opening; the posts are those the Library lists, in its order', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/library/all?q=design%20system&sort=relevance', label: 'ask:library' });
      const { page: p } = c;
      const ids = () => p.$$eval('main [data-id]', (l) => [...new Set(l.map((e) => e.dataset.id))]);
      await p.waitForSelector('main [data-id]');
      await keys(p, '2');
      await settle(p);
      const listed = await ids();
      await setHash(p, '#/ask');
      await p.waitForSelector(FIELD);
      await p.waitForFunction((s) => document.activeElement === document.querySelector(s), { timeout: 5000 }, FIELD);
      await p.keyboard.type('What did I save about design system?');
      await p.keyboard.press('Enter');
      await waitTurn(p, 'done', 1);
      const asked = await ids();
      const same = Math.min(listed.length, asked.length, 8);
      assertEq(asked.slice(0, same).join(), listed.slice(0, same).join(), 'the first posts');
      assert(same > 0, 'no posts');
      await p.close();
      suite.untrack(c);
      return { note: `${same} posts compared` };
    });
    await suite.check('without AI: a summary request shows the posts and says why; the offer comes once; no disclaimer', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask', theme: 'light', label: 'ask:summary' });
      const { page: p } = c;
      await p.waitForSelector(FIELD);
      const turn = (i) => p.$$eval('main [data-turn]', (a, k) => ({ text: a[k].innerText, ids: [...a[k].querySelectorAll('[data-id]')].map((e) => e.dataset.id), link: [...a[k].querySelectorAll('button')].some((b) => b.textContent.trim() === 'Get written answers') }), i);
      await askFor(p, 'zzqqxx');
      await waitTurn(p, 'done', 1);
      assert(!/Want a written answer/.test((await turn(0)).text), 'offers to write about nothing');
      await askFor(p, 'What did I save about AI?');
      await waitTurn(p, 'done', 2);
      assert(/Want a written answer/.test((await turn(1)).text) && !(await turn(1)).link, 'no offer under the first posts');
      await askFor(p, 'Summarize my design bookmarks');
      await waitTurn(p, 'done', 3);
      const s = await turn(2);
      assert(s.ids.length > 0 && /These are the posts to read\. Written summaries need AI\./.test(s.text) && s.link, s.text.slice(0, 300));
      assert(!/Want a written answer/.test(s.text), 'the offer is repeated');
      assert(!/can still be wrong/.test(await p.$eval('main', (m) => m.innerText)), 'a disclaimer without an answer');
      await settle(p);
      await p.screenshot({ path: join(SHOTS_DIR, 'ask-summary-light.png') });
      await p.close();
      suite.untrack(c);
    });
    await suite.check('without AI: a named person’s posts only; nothing on the topic, or nothing saved, is said', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask', theme: 'light', label: 'ask:person' });
      const { page: p } = c;
      await p.waitForSelector(FIELD);
      const rows = await idbAll(p, 'bookmarks');
      const by = (h) => rows.filter((b) => b.author.handle === h).map((b) => b.id).sort().join();
      let n = 0;
      const answer = async (q) => {
        await askFor(p, q);
        await waitTurn(p, 'done', ++n);
        // All of them, not the first eight.
        await p.$$eval('main [data-turn]', (a) => [...a.at(-1).querySelectorAll('button')].find((b) => /^Show all/.test(b.textContent.trim()))?.click());
        await sleep(60);
        return p.$$eval('main [data-turn]', (a) => ({ text: a.at(-1).innerText, ids: [...a.at(-1).querySelectorAll('[data-id]')].map((e) => e.dataset.id).sort().join() }));
      };
      assert(by('mayabuilds').length > 0, 'the demo has nobody to ask for');
      for (const q of ['Posts from @mayabuilds', 'What did Maya Chen say?', 'माया चेन की पोस्ट']) assertEq((await answer(q)).ids, by('mayabuilds'), q);
      const off = await answer('what does @mayabuilds say about cricket');
      assert(/Nothing from @mayabuilds about that\. Their other saved posts:/.test(off.text), off.text.slice(0, 200));
      assertEq(off.ids, by('mayabuilds'), 'their other posts');
      await settle(p);
      await p.screenshot({ path: join(SHOTS_DIR, 'ask-person-light.png') });
      const quiet = rows.map((b) => b.author.handle).find((h) => rows.every((b) => b.author.handle !== h || b.savedAt < Date.now() - 3 * 86_400_000));
      const then = await answer(`posts from @${quiet} yesterday`);
      assert(then.text.includes(`You saved nothing from @${quiet} in that time. Their other saved posts:`), then.text.slice(0, 200));
      assertEq(then.ids, by(quiet), 'their posts from other times');
      const both = await answer('posts from @mayabuilds and @nobody_saved');
      assert(/You haven’t saved anything from @nobody_saved\./.test(both.text), both.text.slice(0, 200));
      assertEq(both.ids, by('mayabuilds'), 'the one who is saved');
      const none = await answer('posts from @nobody_saved');
      assert(/You haven’t saved anything from @nobody_saved\./.test(none.text), none.text.slice(0, 200));
      assertEq(none.ids, '', 'someone else’s posts');
      await p.close();
      suite.untrack(c);
    });
    await suite.check('360, keyboard only: a post that gets the focus is never behind the field or the bar', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask', label: 'ask:keys', viewport: { width: 360, height: 740 } });
      const { page: p } = c;
      await p.waitForSelector(FIELD);
      await askFor(p, 'Posts from @mayabuilds');
      await waitTurn(p, 'done', 1);
      await p.focus(FIELD);
      let rows = 0;
      let worst = Infinity;
      await p.keyboard.down('Shift');
      for (let i = 0; i < 14; i++) {
        await p.keyboard.press('Tab');
        const room = await p.evaluate((f) => {
          const e = document.activeElement;
          if (!e.closest('[data-turn]')) return null;
          const box = e.getBoundingClientRect();
          return Math.min(box.top - document.querySelector('[data-page-bar]').getBoundingClientRect().bottom, document.querySelector(f).closest('.sticky').getBoundingClientRect().top - box.bottom);
        }, FIELD);
        if (room !== null) (rows++, (worst = Math.min(worst, room)));
      }
      await p.keyboard.up('Shift');
      assert(rows >= 6 && worst >= 0, `${rows} rows, the worst ${-worst}px hidden`);
      await p.close();
      suite.untrack(c);
      return { note: `${Math.round(worst)}px at the closest` };
    });
    await suite.check('reduced motion: a new question is under the bar at once', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask', label: 'ask:still' });
      const { page: p } = c;
      await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await p.waitForSelector(FIELD);
      await askFor(p, 'What did I save about AI?');
      await waitTurn(p, 'done', 1);
      await p.evaluate(() => {
        window.__tops = new Set();
        addEventListener('scroll', () => window.__tops.add(Math.round(scrollY)));
      });
      await askFor(p, 'What did I save about design?');
      await waitTurn(p, 'done', 2);
      await sleep(600);
      const r = await p.evaluate(() => ({ stops: [...window.__tops], gap: [...document.querySelectorAll('main [data-turn]')].at(-1).getBoundingClientRect().top - document.querySelector('[data-page-bar]').getBoundingClientRect().bottom }));
      assert(r.stops.length >= 1 && r.stops.length <= 2, `scrolled through ${r.stops.join()}`);
      assert(Math.abs(r.gap - 24) <= 2, `the question is ${r.gap}px under the bar`);
      await p.close();
      suite.untrack(c);
    });
    await suite.check('a search ends in words for a screen reader: how many posts, or none; archived posts are named', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask' });
      await c.page.waitForSelector(FIELD);
      assert(!/archived/.test(await c.page.$eval('main', (m) => m.innerText)), 'archived posts named when there are none');
      const said = (re) => c.page.waitForFunction((s) => [...document.querySelectorAll('[role="status"][aria-live]')].some((e) => new RegExp(s).test(e.textContent)), { timeout: 5000 }, re);
      await askFor(c.page, 'habits');
      await waitTurn(c.page, 'done', 1);
      const n = await c.page.$$eval('main [data-turn] [data-id]', (e) => e.length);
      await said(`^${n} matching posts? found`);
      await askFor(c.page, 'zzqqxx');
      await waitTurn(c.page, 'done', 2);
      await said('^No matching posts found');
      const rows = await idbAll(c.page, 'bookmarks');
      await idbPut(c.page, 'bookmarks', rows.slice(0, 2).map((b) => ({ ...b, archived: 1 })));
      await c.page.evaluate(() => sessionStorage.clear());
      await c.page.goto('about:blank');
      await openApp(c.page, base, { hash: '#/ask' });
      await c.page.waitForFunction((t) => document.querySelector('main').innerText.includes(`Ask your ${t} saved posts`) && /Includes 2 archived posts/.test(document.querySelector('main').innerText), { timeout: 5000 }, rows.length);
      await idbPut(c.page, 'bookmarks', rows.slice(0, 2));
      await c.page.close();
      suite.untrack(c);
      return { note: `${n} found` };
    });
    await suite.check('without AI: matching posts, one opens in the reading pane, New chat starts over', async () => {
      // A check above that failed leaves its page in front, and a page behind another gets no frames.
      await off.page.bringToFront();
      await askFor(off.page, 'postgres index');
      await waitTurn(off.page, 'done', 1);
      const ids = await off.page.$$eval('main [data-turn] [data-id]', (e) => e.map((x) => x.dataset.id));
      assert(ids.length > 0, 'no matches');
      await off.page.click(`main [data-id="${ids[0]}"]`);
      await off.page.waitForFunction(() => !!document.querySelector('[data-detail]'), { timeout: 5000 });
      await off.page.keyboard.press('Escape');
      await off.page.waitForFunction(() => !document.querySelector('[data-detail]'), { timeout: 5000 });
      await askFor(off.page, 'tell me more');
      await waitTurn(off.page, 'done', 2);
      const more = await off.page.$$eval('main [data-turn]', (a) => [...a[1].querySelectorAll('[data-id]')].map((x) => x.dataset.id));
      assertEq(more[0], ids[0], '"tell me more" left the topic');
      await clickText(off.page, 'main header button', /^New chat$/);
      await off.page.waitForFunction(() => !document.querySelector('main [data-turn]'), { timeout: 4000 });
    });
    await suite.check('without AI: matched words are marked; unread only can be taken off', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask', theme: 'light', label: 'ask:marks' });
      const { page: p } = c;
      await p.waitForSelector(FIELD);
      await askFor(p, 'postgres index');
      await waitTurn(p, 'done', 1);
      const marks = await p.$$eval('main [data-turn] [data-hit]', (e) => e.map((x) => ({ t: x.textContent.toLowerCase(), w: getComputedStyle(x).fontWeight })));
      assert(marks.length && marks.every((m) => /postgres|ind(ex|ic)/.test(m.t) && m.w === '500'), JSON.stringify(marks));
      await askFor(p, 'postgres posts I haven’t read');
      await waitTurn(p, 'done', 2);
      const chip = 'main [data-turn] button[aria-label^="Unread only"]';
      const read = new Set((await idbAll(p, 'bookmarks')).filter((b) => b.read && !b.imported).map((b) => b.id));
      const shown = await p.$$eval('main [data-turn]', (a) => [...a.at(-1).querySelectorAll('[data-id]')].map((x) => x.dataset.id));
      assert(shown.every((id) => !read.has(id)), 'a read post is listed');
      await p.click(chip);
      await p.waitForFunction((s) => !document.querySelector(s), { timeout: 5000 }, chip);
      await waitTurn(p, 'done', 2);
      await p.close();
      suite.untrack(c);
    });
    await suite.check('1440x700: a line over the question field only while the conversation goes on under it', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask', theme: 'light', label: 'ask:line' });
      const { page: p } = c;
      await p.setViewport({ width: 1440, height: 700 });
      await p.waitForSelector(FIELD);
      for (const [i, q] of ['What did I save about AI?', 'postgres index'].entries()) {
        await askFor(p, q);
        await waitTurn(p, 'done', i + 1);
      }
      const over = (want) => p.waitForFunction((w) => !!document.querySelector('main .sticky[data-over]') === w, { timeout: 3000 }, want);
      await p.evaluate(() => window.scrollTo(0, 0));
      await over(true);
      await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await over(false);
      await p.close();
      suite.untrack(c);
    });
    await suite.check('without AI: "Show all" opens the rest of the matches in place, as many as it says', async () => {
      // More matches than the first eight open right here, exactly as many as the button says; no trip to a stricter search.
      // (A question no post has all the words of shows what the Library shows for it, which may be fewer than nine.)
      await askFor(off.page, 'What did I save about startups?');
      await waitTurn(off.page, 'done', 1);
      const rowsOf = () => off.page.$$eval('main [data-turn]', (l) => l.at(-1).querySelectorAll('[data-id]').length);
      assertEq(await rowsOf(), 8, 'first matches');
      const label = await off.page.$$eval('main [data-turn]', (l) => {
        const more = [...l.at(-1).querySelectorAll('button')].find((b) => /^Show all \d+$/.test(b.textContent.trim()));
        more?.click();
        return more?.textContent;
      });
      assert(label, 'no way to the rest of the matches');
      await off.page.waitForFunction((n) => [...document.querySelectorAll('main [data-turn]')].at(-1).querySelectorAll('[data-id]').length === n, { timeout: 3000 }, Number(label.match(/\d+/)[0]));
      assert(/#\/ask/.test(await off.page.evaluate(() => location.hash)), 'left the conversation');
      await clickText(off.page, 'main header button', /^New chat$/);
      await off.page.waitForFunction(() => !document.querySelector('main [data-turn]'), { timeout: 4000 });
    });
    await suite.check('without AI: a question about nothing asks for a topic; "gym diet tips" finds health posts', async () => {
      await askFor(off.page, 'kya hai?');
      await waitTurn(off.page, 'done', 1);
      const turn = () => off.page.$$eval('main [data-turn]', (a) => ({ text: a.at(-1).innerText, posts: a.at(-1).querySelectorAll('[data-id]').length }));
      const none = await turn();
      assertEq(none.posts, 0, 'posts shown for a question about nothing');
      assert(/topic/i.test(none.text), none.text.slice(0, 200));
      await askFor(off.page, 'gym diet tips');
      await waitTurn(off.page, 'done', 2);
      assert(/protein/i.test((await turn()).text), 'no health post');
      await askFor(off.page, 'quantum knitting tips');
      await waitTurn(off.page, 'done', 3);
      assert(/^No post contains all of these words, so these match some of them/m.test((await turn()).text), `a poor match is called a match: ${(await turn()).text.slice(0, 200)}`);
      await off.page.screenshot({ path: join(SHOTS_DIR, 'ask-nokey-dark.png'), fullPage: true });
    });
    await suite.check('without AI: "IT" after another topic does not list that topic; yesterday and last week work as typed', async () => {
      await clickText(off.page, 'main header button', /^New chat$/);
      await off.page.waitForFunction(() => !document.querySelector('main [data-turn]'), { timeout: 4000 });
      const saved = new Map((await idbAll(off.page, 'bookmarks')).map((b) => [b.id, b]));
      const d = new Date();
      const monday = (weeks) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + 7 * weeks).getTime();
      let n = 0;
      const answer = async (q) => {
        await askFor(off.page, q);
        await waitTurn(off.page, 'done', ++n);
        return off.page.$$eval('main [data-turn]', (a) => ({ text: a.at(-1).innerText, ids: [...a.at(-1).querySelectorAll('[data-id]')].map((x) => x.dataset.id) }));
      };
      const first = await answer('telescope');
      assert(first.ids.length > 0, 'no telescope post');
      const it = await answer('IT');
      for (const id of it.ids) assert(/\bIT\b/.test(saved.get(id).text), `"IT" lists: ${saved.get(id).text.slice(0, 80)}`);
      if (!it.ids.length) assert(/Nothing in your saved posts/.test(it.text), it.text.slice(0, 200));
      const expected = [...saved.values()].filter((b) => b.savedAt >= monday(-1) && b.savedAt < monday(0)).length;
      assert(expected > 0, 'the demo has nothing from last week');
      for (const q of ['last week', 'पिछला हफ्ता', 'pichla hafta']) {
        const r = await answer(q);
        assert(r.ids.length > 0, `${q}: ${r.text.slice(0, 200)}`);
        for (const id of r.ids) assert(saved.get(id).savedAt >= monday(-1) && saved.get(id).savedAt < monday(0), `${q}: a post saved on ${new Date(saved.get(id).savedAt)}`);
        if (q === 'last week') await off.page.screenshot({ path: join(SHOTS_DIR, 'ask-last-week.png') });
      }
      const kal = await answer('कल क्या सेव किया');
      assert(kal.ids.length > 0 && !/“पिछला हफ्ता”|for example/.test(kal.text), `asks for a time it was given: ${kal.text.slice(0, 200)}`);
      return { note: `${expected} posts last week, IT: ${it.ids.length}` };
    });
    await off.page.close();
    suite.untrack(off);

    const ctx = await aiPage(browser, suite, base);
    const { page } = ctx;
    const rows = await idbAll(page, 'bookmarks');
    await idbPut(page, 'bookmarks', rows.map((b) => ({ ...b, note: 'PRIVATENOTE', tags: ['privatetag'], collections: ['col_private'] })));
    await idbPut(page, 'collections', [{ id: 'col_private', name: 'PRIVATECOLLECTION', emoji: '', color: '#3B82F6', createdAt: 1, order: 0 }]);
    await page.goto('about:blank'); // a real reload, so the page reads what was just written
    await openApp(page, base, { query: 'demo', hash: '#/ask' });
    await page.waitForSelector(FIELD);

    await suite.check('the first question: the cursor moves to the field below, and Esc stops it from there or anywhere on the page', async () => {
      await mode(page, 'silent');
      await askFor(page, 'What did I save about AI?');
      await waitTurn(page, 'thinking', 1);
      await page.waitForFunction(() => document.activeElement?.id === 'ask-input', { timeout: 2000 }).catch(async () => { throw new Error(`focus is on ${await page.evaluate(() => document.activeElement?.tagName)}`); });
      await page.keyboard.press('Escape');
      await waitTurn(page, 'stopped', 1);
      const sent = () => page.evaluate(() => window.__ai.sent.length);
      let n = await sent();
      await askFor(page, 'What did I save about design?');
      await waitTurn(page, 'thinking', 2);
      await page.waitForFunction((k) => window.__ai.sent.length > k, { timeout: 5000 }, n);
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press('Escape');
      await waitTurn(page, 'stopped', 2);
      // With the pointer resting on Stop, its tooltip ("Stop Esc") is open: Esc does what it says.
      await page.type(FIELD, 'What did I save about startups?');
      await page.click('main form button[type="submit"]');
      await waitTurn(page, 'thinking', 3);
      await page.mouse.move(5, 5);
      await page.hover('main button[aria-label="Stop generating"]');
      await page.waitForSelector('[role="tooltip"]', { timeout: 3000 });
      await page.keyboard.press('Escape');
      await waitTurn(page, 'stopped', 3);
      // An open palette keeps its own Esc.
      await askFor(page, 'What did I save about AI?');
      await waitTurn(page, 'thinking', 4);
      await page.keyboard.down('Control');
      await page.keyboard.press('k');
      await page.keyboard.up('Control');
      await page.waitForSelector('[cmdk-root]');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[cmdk-root]'), { timeout: 3000 });
      await waitTurn(page, 'thinking', 4);
      await mode(page, 'ok');
      await clickText(page, 'main header button', /^New chat$/);
      await page.waitForFunction(() => !document.querySelector('main [data-turn]'), { timeout: 4000 });
      await page.evaluate(() => (window.__ai.sent.length = 0));
    });

    await suite.check('with AI, before a question: what is never sent', async () => {
      const text = await page.$eval('main', (m) => m.innerText);
      assert(/private notes, tags and collection names are never added to what is sent/i.test(text), 'privacy line missing');
      assert(/numbered links to the posts they used\. They can be wrong/.test(text) && !/every claim/.test(text), 'start text');
    });

    await suite.check('an answer streams in, with citations that open the post; the field moves to the bottom', async () => {
      await askFor(page, 'What did I save about AI?');
      await waitTurn(page, 'done', 1);
      const cites = await page.$$('main [data-turn] button[aria-label^="Source 1"]');
      assert(cites.length > 0, 'no citation');
      await cites[0].click();
      await page.waitForFunction(() => !!document.querySelector('[data-detail]'), { timeout: 5000 });
      await page.keyboard.press('Escape');
      const gap = await page.$eval(FIELD, (f) => innerHeight - f.getBoundingClientRect().bottom);
      assert(gap < 160, `field ends ${gap}px above the bottom`);
      assert((await page.evaluate(HISTORY)).includes('clearest one'), 'finished answer not kept');
      assert(/can still be wrong/.test(await page.$eval('main', (m) => m.innerText)), 'no disclaimer under a written answer');
    });

    await suite.check('notes, tags and collection names are not in the request', async () => {
      const sent = await page.evaluate(() => window.__ai.sent.join('\n'));
      assert(sent.length > 200, 'nothing was sent');
      assert((await idbAll(page, 'bookmarks')).every((b) => b.note === 'PRIVATENOTE'), 'the library has no private notes: this check proves nothing');
      assert(!/PRIVATENOTE|privatetag|PRIVATECOLLECTION/.test(sent), 'private words were sent');
    });

    await suite.check('"translate that to Hindi" is sent, with the same posts', async () => {
      const posts = () => page.evaluate(() => (window.__ai.sent.at(-1).match(/<post n=.*?<\/post>/g) ?? []).join());
      const before = [await posts(), await page.evaluate(() => window.__ai.sent.length)];
      assert(before[0].length > 0, 'no posts in the first request');
      await askFor(page, 'thanks, translate that answer to Hindi');
      await waitTurn(page, 'done', 2);
      assertEq(await page.evaluate(() => window.__ai.sent.length), before[1] + 1, 'requests');
      assertEq(await posts(), before[0], 'posts sent');
    });

    await suite.check('Retry while NVIDIA is busy keeps the answer and says why; a good retry takes its place', async () => {
      const first = () => page.$eval('main [data-turn]', (e) => ({ text: e.innerText, status: e.dataset.turn, sources: e.querySelectorAll('[data-id]').length }));
      const before = await first();
      const retry = () => page.$eval('main [data-turn]', (e) => [...e.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry').click());
      await mode(page, 'busy');
      await retry();
      await page.waitForFunction(() => /Couldn’t get a new answer/.test(document.querySelector('main [data-turn]').innerText), { timeout: 40_000 });
      const kept = await first();
      assert(/clearest one explains/.test(kept.text) && /rate limit/i.test(kept.text), kept.text.slice(0, 300));
      assertEq(`${kept.status} ${kept.sources}`, `done ${before.sources}`, 'answer or sources lost');
      await page.$eval('main [data-turn]', (e) => e.scrollIntoView({ block: 'start' }));
      await page.screenshot({ path: join(SHOTS_DIR, 'ask-retry-dark.png') });
      await mode(page, 'ok');
      await retry();
      await page.waitForFunction(() => { const e = document.querySelector('main [data-turn]'); return e.dataset.turn === 'done' && !/Couldn’t get/.test(e.innerText); }, { timeout: 15_000 });
      assertEq(await page.$$eval('main [data-turn]', (a) => a.length), 2, 'turns');
    });

    await suite.check('Stop on a Retry brings the answer back without calling it a failure', async () => {
      const first = () => page.$eval('main [data-turn]', (e) => ({ text: e.innerText, status: e.dataset.turn }));
      const before = await first();
      await mode(page, 'silent');
      const n = await page.evaluate(() => window.__ai.sent.length);
      await page.$eval('main [data-turn]', (e) => [...e.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry').click());
      await page.waitForFunction((k) => window.__ai.sent.length > k, { timeout: 5000 }, n);
      await page.click('main button[aria-label="Stop generating"]');
      await waitTurn(page, 'done', 2);
      await page.waitForFunction(() => document.querySelector('main [data-turn]').dataset.turn === 'done', { timeout: 3000 });
      await sleep(200);
      const after = await first();
      await page.$eval('main [data-turn]', (e) => e.scrollIntoView({ block: 'start' }));
      await page.screenshot({ path: join(SHOTS_DIR, 'ask-retry-stopped-dark.png') });
      assertEq(after.text, before.text, 'the answer after Stop');
      assertEq(await page.$$eval('main [role="alert"]', (l) => l.length), 0, 'alerts');
      await mode(page, 'ok');
    });

    await suite.check('Esc stops an answer and keeps what arrived', async () => {
      await mode(page, 'hang');
      await askFor(page, 'What about design?');
      await waitTurn(page, 'streaming', 3);
      await page.focus('main textarea');
      await page.keyboard.press('Escape');
      await waitTurn(page, 'stopped', 3);
      const text = await page.$$eval('main [data-turn]', (a) => a[a.length - 1].innerText);
      assert(/You saved a few posts/.test(text) && /Stopped/.test(text), text.slice(0, 200));
    });

    await suite.check('a dropped connection keeps the text, is not saved, and Try again finishes it', async () => {
      await mode(page, 'drop');
      await askFor(page, 'Dropped question about startups');
      await page.waitForFunction(() => /connection dropped/i.test(document.querySelector('main').innerText), { timeout: 15_000 });
      const text = await page.$$eval('main [data-turn]', (a) => a[a.length - 1].innerText);
      assert(/You saved a few posts/.test(text), 'partial text lost');
      const kept = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => /ask/i.test(k)).map(([, v]) => v).join(''));
      assert(!kept.includes('Dropped question'), 'partial answer went into history');
      await mode(page, 'ok');
      await clickText(page, 'main [data-turn] button', /^Try again$/);
      await page.waitForFunction(() => !/connection dropped/i.test(document.querySelector('main').innerText) && [...document.querySelectorAll('main [data-turn]')].at(-1)?.dataset.turn === 'done', { timeout: 15_000 });
    });

    await suite.check('a busy service gives a plain sentence and Try again, never server text', async () => {
      await mode(page, 'busy');
      await askFor(page, 'What about productivity?');
      await page.waitForFunction(() => [...document.querySelectorAll('main [data-turn]')].at(-1)?.dataset.turn === 'error', { timeout: 40_000 });
      const text = await page.$$eval('main [data-turn]', (a) => a[a.length - 1].innerText);
      assert(/rate limit/i.test(text) && /Try again/.test(text), text.slice(0, 200));
      assert(!/secret server words/.test(text), 'raw server text shown');
    });

    await suite.check('someone nothing was saved from: said at once, nothing is sent; someone who was: only their posts are', async () => {
      const sent = () => page.evaluate(() => window.__ai.sent.length);
      const n = await sent();
      const turns = await page.$$eval('main [data-turn]', (a) => a.length);
      await mode(page, 'ok');
      await askFor(page, 'What does @nobody_saved think about pricing?');
      await waitTurn(page, 'done', turns + 1);
      assert(/You haven’t saved anything from @nobody_saved\./.test(await page.$$eval('main [data-turn]', (a) => a.at(-1).innerText)), 'no plain answer');
      assertEq(await sent(), n, 'requests');
      await askFor(page, 'What are the main ideas from @mayabuilds?');
      await waitTurn(page, 'done', turns + 2);
      const posts = await page.evaluate(() => JSON.parse(window.__ai.sent.at(-1)).messages.at(-1).content.match(/^author: .*$/gm));
      assert(posts.length > 0 && posts.every((a) => a.startsWith('author: @mayabuilds ')), posts.join(' | '));
    });

    await suite.check('the conversation is still there after visiting another page', async () => {
      const n = await page.$$eval('main [data-turn]', (a) => a.length);
      await page.evaluate(() => (location.hash = '#/shelf'));
      await sleep(400);
      await page.evaluate(() => (location.hash = '#/ask'));
      await page.waitForFunction((k) => document.querySelectorAll('main [data-turn]').length === k, { timeout: 8000 }, n);
    });
    await page.evaluate(() => localStorage.clear()); // back to no AI for the next page
    await page.close();
    suite.untrack(ctx);

    await suite.check(
      '10,000 posts: a question asked before warm-up is answered',
      async () => {
        const c = suite.track(await newPage(browser, { label: 'ask:10k' }));
        await openApp(c.page, base, { query: 'bench=10000', hash: '#/ask' });
        await c.page.waitForSelector(FIELD, { timeout: 60_000 });
        await askFor(c.page, 'What did I save about design?');
        await waitTurn(c.page, 'done', 1);
        // Someone with more posts than a list here holds: the way to all of them is under it.
        const count = new Map();
        for (const b of await idbAll(c.page, 'bookmarks')) count.set(b.author.handle, (count.get(b.author.handle) ?? 0) + 1);
        const [handle, n] = [...count].sort((x, y) => y[1] - x[1])[0];
        assert(n > 50, `the most from one person: ${n}`);
        await askFor(c.page, `Posts from @${handle}`);
        await waitTurn(c.page, 'done', 2);
        assert(!/50 found/.test(await c.page.$$eval('main [data-turn]', (a) => a.at(-1).innerText)), `says 50 of ${n} is all there is`);
        // It is under a long list, behind the field at the bottom of the window: brought out from there first, as a reader does.
        await c.page.waitForFunction((label) => {
          const el = [...document.querySelectorAll('main [data-turn] button')].find((x) => x.textContent.trim() === label);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const clear = window.__y === r.top && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          if (!clear) el.scrollIntoView({ block: 'center', behavior: 'instant' });
          window.__y = el.getBoundingClientRect().top;
          return clear;
        }, { polling: 300 }, `More from @${handle}`);
        await clickText(c.page, 'main [data-turn] button', new RegExp(`^More from @${handle}$`));
        await c.page.waitForFunction((h) => location.hash.startsWith('#/library') && decodeURIComponent(location.hash).includes(`from:"${h}"`), {}, handle);
        await c.page.close();
        suite.untrack(c);
      },
      { timeout: 180_000 },
    );

    await suite.check('390: conversation and field fit', async () => {
      const c = await aiPage(browser, suite, base, { viewport: { width: 390, height: 844 }, theme: 'light' });
      await askFor(c.page, 'What did I save about AI?');
      await waitTurn(c.page, 'done', 1);
      await settle(c.page);
      await mode(c.page, 'busy');
      await clickText(c.page, 'main [data-turn] button', /^Retry$/);
      await c.page.waitForFunction(() => /Couldn’t get a new answer/.test(document.querySelector('main').innerText), { timeout: 40_000 });
      await settle(c.page);
      await c.page.screenshot({ path: join(SHOTS_DIR, 'ask-retry-390-light.png') });
      const o = await overflowReport(c.page);
      assertEq(o.overflow, false, `overflow ${o.sw}>${o.vw}: ${JSON.stringify(o.offenders)}`);
      const f = await c.page.evaluate(() => {
        const form = document.querySelector('main form');
        const field = form.querySelector('textarea');
        return { height: form.offsetHeight, bottom: form.getBoundingClientRect().bottom, tabs: document.querySelector('[data-tab-bar]').getBoundingClientRect().top, asks: field.placeholder, text: field.scrollHeight - field.clientHeight };
      });
      assert(f.height <= 52, `the empty field is ${f.height}px tall`);
      assert(f.bottom <= f.tabs, `the field ends at ${f.bottom}, the tab bar starts at ${f.tabs}`);
      assertEq(f.asks, 'Ask about your saves', 'placeholder');
      assertEq(f.text, 0, 'placeholder is cut');
      await c.page.evaluate(() => localStorage.clear());
      await c.page.close();
      suite.untrack(c);
    });

    await suite.check('390: matches show a picture and the link’s domain; a picture that fails goes away; a new question starts under the bar', async () => {
      const c = await demoPage(browser, suite, base, { hash: '#/ask', viewport: { width: 390, height: 844 }, theme: 'light', label: 'ask:thumbs' });
      const { page: p } = c;
      await p.waitForSelector(FIELD);
      await askFor(p, 'What did I save about AI?');
      await waitTurn(p, 'done', 1);
      const thumbs = () => p.$$eval('main [data-turn] [data-id] img[width="72"]', (l) => l.map((i) => ({ w: i.offsetWidth, h: i.offsetHeight, alt: i.alt })));
      const had = await thumbs();
      assert(had.length > 0, 'no thumbnail');
      assert(had.every((i) => i.w === 72 && i.h === 54 && i.alt === ''), JSON.stringify(had));
      const domains = new Map((await idbAll(p, 'bookmarks')).map((b) => [b.id, b.card?.domain]));
      const rows = await p.$$eval('main [data-turn] [data-id]', (l) => l.map((e) => [e.dataset.id, e.innerText]));
      const linked = rows.filter(([id]) => domains.get(id));
      assert(linked.length > 0, 'no match has a link: this check proves nothing');
      for (const [id, text] of linked) assert(text.includes(domains.get(id)), `no ${domains.get(id)} in ${text}`);
      await p.$eval('main [data-turn] [data-id] img[width="72"]', (i) => (i.src = 'data:image/png;base64,AAAA'));
      await p.waitForFunction((n) => document.querySelectorAll('main [data-turn] [data-id] img[width="72"]').length === n, { timeout: 3000 }, had.length - 1);
      await askFor(p, 'zzxqv');
      await waitTurn(p, 'done', 2);
      await sleep(900);
      const at = await p.evaluate(() => ({ top: [...document.querySelectorAll('main [data-turn]')].at(-1).getBoundingClientRect().top, bar: document.querySelector('[data-page-bar]').getBoundingClientRect().bottom, left: document.documentElement.scrollHeight - innerHeight - scrollY }));
      assert(Math.abs(at.top - at.bar - 24) <= 2, `the question is ${at.top - at.bar}px under the bar`);
      assert(at.left <= 2, `${at.left}px of nothing to scroll`);
      await p.close();
      suite.untrack(c);
    });
    await suite.finalStrayErrors();
  } finally {
    await close();
  }
}
