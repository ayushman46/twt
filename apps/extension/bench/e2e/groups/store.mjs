/** The builds for the extension stores (WXT_STORE, WXT_STORE_AI): what they leave out is nowhere on screen, and the rest works. */
import { join } from 'node:path';
import { launch, newPage } from '../lib/browser.mjs';
import { SCRATCH, SHOTS_DIR, sleep } from '../lib/env.mjs';
import { assert, assertEq } from '../lib/oracle.mjs';
import { buildPreview, serveStatic } from '../lib/server.mjs';
import { idbAll, openApp, settle } from '../lib/ui.mjs';
import { askFor, waitTurn } from './ask.mjs';

export const name = 'store';

/** Text of the page without the posts: those may be about AI. */
const ownWords = (page) =>
  page.evaluate(() => {
    const copy = document.body.cloneNode(true);
    for (const e of copy.querySelectorAll('[data-id], [data-recent], [data-sample-preview], [data-category], script, style')) e.remove();
    return [copy.textContent, ...[...copy.querySelectorAll('[aria-label], [placeholder], [title]')].flatMap((e) => ['aria-label', 'placeholder', 'title'].map((a) => e.getAttribute(a) ?? ''))].join('\n');
  });
/** A message this build left out shows up as its own name. */
const RAW_KEY = /\b(settings|ask|welcome|consent|deleteAll|sidebar|library|bulk|nav|app|update|translate|export|palette|popup|sync|detail)\.[a-z][A-Za-z]+\b/;
const PAID = /\bPro\b|licen[cs]e key|Upgrade|₹|\$\d|NVIDIA key or/;
const UPDATES = /check for updates|how to update|up to date\b.*version/i;
const AI = /NVIDIA|AI features|written answers?|turn(ed)? (on )?AI|\bAI (service|sort|summar|setup|key)|Needs? AI|need AI/i;

export async function run({ suite, base }) {
  const { browser, close } = await launch('store');
  const port = Number(new URL(base).port) + 1;
  try {
    for (const [kind, env, forbidden, sections] of [
      ['store', { WXT_STORE: '1', WXT_STORE_AI: '' }, [PAID, UPDATES, AI], ['general', 'categories', 'sync', 'data', 'about']],
      ['store with AI', { WXT_STORE: '1', WXT_STORE_AI: '1' }, [PAID, UPDATES], ['general', 'categories', 'ai', 'sync', 'data', 'about']],
    ]) {
      const dir = join(SCRATCH, `preview-${kind.replaceAll(' ', '-')}`);
      buildPreview({ outDir: dir, quiet: true, env });
      const server = await serveStatic(dir, port);
      const url = server.url;
      const clean = async (page, where) => {
        const words = await ownWords(page);
        for (const re of [RAW_KEY, ...forbidden]) assert(!re.test(words), `${where} says "${words.match(new RegExp(`.{0,60}(?:${re.source}).{0,40}`, re.flags))?.[0]}"`);
      };
      try {
        const ctx = suite.track(await newPage(browser, { viewport: 'desktop', theme: 'light', label: `store:${kind}` }));
        const { page } = ctx;
        await suite.check(`${kind}: Welcome and every screen of a library leave out what the build does not have`, async () => {
          // The build before this one was served at the same address.
          await page.goto(`${url}?reset#/home`, { waitUntil: 'domcontentloaded' });
          await page.waitForFunction(() => !location.search.includes('reset'), { timeout: 15_000 });
          await openApp(page, url, { hash: '#/welcome' });
          await clean(page, 'Welcome');
          assertEq(/AI service/.test(await page.$eval('[data-consent-text]', (e) => e.innerText)), kind !== 'store', 'AI in the text to agree to');
          await openApp(page, url, { query: 'demo', hash: '#/home' });
          for (const hash of ['#/home', '#/library/all', '#/insights', '#/recall', '#/shelf', '#/ask', '#/wrapped']) {
            await openApp(page, url, { query: `at=${hash.slice(2)}`, hash });
            await settle(page);
            await clean(page, hash);
          }
        });
        await suite.check(`${kind}: the settings that are left, and none that are not`, async () => {
          for (const s of sections) {
            await openApp(page, url, { query: `s=${s}`, hash: `#/settings/${s}` });
            await settle(page);
            await clean(page, `settings/${s}`);
            await page.screenshot({ path: join(SHOTS_DIR, `${kind.replaceAll(' ', '-')}-settings-${s}.png`) });
          }
          const links = await page.$$eval('main a[href^="#/settings/"], main button[data-section]', (l) => l.map((e) => (e.getAttribute('href') ?? e.dataset.section).split('/').pop()));
          for (const gone of ['ai', 'plan'].filter((x) => !sections.includes(x))) assert(!links.includes(gone), `settings lead to ${gone}`);
          // An old address must not end on an empty page.
          await openApp(page, url, { query: 's=plan', hash: '#/settings/plan' });
          assert((await page.$eval('main', (m) => m.innerText.length)) > 100, '#/settings/plan is an empty page');
          await clean(page, 'settings/plan');
          assertEq(await page.$('[data-setting="update-check"], [data-setting="license"], [data-setting="plans"]'), null, 'rows');
        });
        await suite.check(`${kind}: Ask finds posts without AI, search and local sorting work, the popup is clean`, async () => {
          await openApp(page, url, { query: 'ask', hash: '#/ask' });
          await page.waitForSelector('main textarea');
          await askFor(page, 'Summarize my design bookmarks');
          await waitTurn(page, 'done', 1);
          await askFor(page, 'What did I save about startups?');
          await waitTurn(page, 'done', 2);
          assert((await page.$$('main [data-turn] [data-id]')).length > 0, 'no posts found');
          await settle(page);
          await clean(page, 'Ask with answers');
          await page.screenshot({ path: join(SHOTS_DIR, `${kind.replaceAll(' ', '-')}-ask.png`) });
          const rows = await idbAll(page, 'bookmarks');
          assert(rows.filter((b) => b.category && b.category !== 'other').length > rows.length / 2, 'posts are not sorted');
          await openApp(page, url, { query: 'open', hash: `#/library/all?id=${rows[0].id}` });
          await page.click('main [data-id]');
          await sleep(500);
          await clean(page, 'an open post');
          await page.goto(`${url}?popup`, { waitUntil: 'domcontentloaded' });
          await page.waitForSelector('#root nav');
          await sleep(500);
          await clean(page, 'the popup');
        });
        await page.close();
        suite.untrack(ctx);
      } finally {
        await server.close();
      }
    }
  } finally {
    await close();
  }
}
