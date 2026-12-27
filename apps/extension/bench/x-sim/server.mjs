/**
 * A local stand-in for x.com, used to test the real extension end to end.
 *
 * Chrome is started with `--host-resolver-rules=MAP x.com 127.0.0.1:<port>`, so
 * the extension's real content scripts run on these pages. The pages call
 * GraphQL endpoints the way X's web app does (fetch and XHR, alternating) and
 * the responses use X's shapes: legacy and current user objects, visibility
 * wrappers, long "note" posts, link cards, photos, quotes and deleted posts.
 *
 * Scenario switches (GET /__sim/state?...): loggedout=1|0, extra=<n new posts
 * at the top>, ratelimit=<page index that fails once with 429>, delay=<ms each
 * Bookmarks page takes, to leave time to interrupt or pause a sync>. Set on
 * `sim.state` only: retryLabel (X's button is in the user's language) and
 * retryAfter=<seconds until x-rate-limit-reset>.
 *
 * Besides the bookmarks there are the user's likes (/simuser/likes) and one
 * bookmark folder (/i/bookmarks/77).
 *
 * `state.rough` makes X misbehave (./run-rough.mjs), on the list of bookmarks: late {page, ms}, twice, blank (this page
 * comes empty first), fail {page, status, times, code}, silentAfter (pages), replace [[from, to]] in the answers, cover {page, ms} (a dialog),
 * captcha (page), lang, special (posts of every odd kind on top), badVideo (a "Retry" button inside a post).
 *
 * `state.variant = 'rebuilt'` serves the site X rebuilt in 2026 instead, with the
 * same library (./server-new.mjs; its switches are described there and below).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { NEW_FOLDERS, NEW_HOME, NEW_LOCKED, NEW_LOGIN, newList, newListPage, newPost } from './server-new.mjs';

const TWITTER_EPOCH = 1288834974657n;
const BASE_ID = 1810000000000000000n;
const PAGE = 20;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 20, 12, 0, 0);

const xDate = (ms) => {
  const d = new Date(ms);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  return `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000 ${d.getUTCFullYear()}`;
};
/** Snowflake for a time — X's sortIndex encodes when the post was bookmarked. */
const snowflake = (ms) => String((BigInt(ms) - TWITTER_EPOCH) << 22n);

const legacyUser = (id, handle, name) => ({
  __typename: 'User',
  rest_id: id,
  is_blue_verified: true,
  legacy: { name, screen_name: handle, profile_image_url_https: `https://pbs.twimg.com/profile_images/${id}/a_normal.jpg`, followers_count: 12000 },
});
const newUser = (id, handle, name) => ({
  __typename: 'User',
  rest_id: id,
  is_blue_verified: false,
  core: { name, screen_name: handle, created_at: 'Mon Jan 01 00:00:00 +0000 2018' },
  avatar: { image_url: `https://pbs.twimg.com/profile_images/${id}/b_normal.png` },
  verification: { verified: false },
  relationship_counts: { followers: 50, following: 10 },
});

/** Eight kinds of post, cycled; `expect` is the category the classifier should pick. */
const KINDS = [
  { expect: 'ai', text: (i) => `Fine-tuning small LLMs beats prompting for structured extraction, run ${i}. Evals and code: https://t.co/r${i}`, link: (i) => `https://github.com/sim/llm-extract-${i}` },
  { expect: 'dev', text: (i) => `TypeScript tip ${i}: use satisfies to keep literal types while checking against an interface. Works great with React props.` },
  { expect: 'startups', wrap: true, text: (i) => `Bootstrapped SaaS update ${i}: we crossed $20k MRR by talking to customers every week and pricing for value.` },
  { expect: 'startups', note: true, text: (i) => `How we went from zero to $1M ARR as a bootstrapped startup, part ${i} 🧵\n\n1/ Talk to customers every week.\n2/ Charge from day one.\n3/ Hire slowly.\n\nMore: https://t.co/n${i}` },
  { expect: 'design', card: true, text: (i) => `Bookmark this: a field guide to variable fonts and typography in UI design, chapter ${i} https://t.co/c${i}` },
  { expect: 'sports', photo: true, text: (i) => `IPL ${i}: आज रात का मैच शानदार रहा, विराट ने शतक लगाया और टीम ने फाइनल में जगह बनाई! क्रिकेट का असली मज़ा 🏏` },
  { expect: 'dev', quote: true, text: (i) => `This is the cleanest Rust + TypeScript monorepo setup I have seen, build ${i}. The CI config alone is worth it.` },
  { expect: 'finance', text: (i) => `Bhai SIP mat roko market girne pe. Nifty index fund mein har mahine invest karo, ${i} saal baad compounding ka magic dikhega. Mutual fund > FD` },
];

function makePost(i, savedAt) {
  const kind = KINDS[i % KINDS.length];
  const id = String(BASE_ID + BigInt(i));
  const handle = `simauthor${i % 9}`;
  const user = i % 2 ? newUser(String(1000 + (i % 9)), handle, `Sim Author ${i % 9}`) : legacyUser(String(1000 + (i % 9)), handle, `Sim Author ${i % 9}`);
  const text = kind.text(i);
  const legacy = {
    id_str: id,
    created_at: xDate(savedAt - 3 * DAY),
    full_text: kind.note ? `${text.slice(0, 120)}…` : text,
    lang: kind.expect === 'sports' ? 'hi' : 'en',
    favorite_count: 100 + i * 7,
    retweet_count: 10 + i,
    reply_count: i % 13,
    quote_count: i % 5,
    bookmark_count: 30 + i,
    conversation_id_str: id,
    entities: { hashtags: [], user_mentions: [], urls: kind.link ? [{ url: `https://t.co/r${i}`, expanded_url: kind.link(i), display_url: kind.link(i).replace('https://', '') }] : [] },
  };
  const tweet = { __typename: 'Tweet', rest_id: id, core: { user_results: { result: user } }, views: { count: String(5000 + i * 31), state: 'EnabledWithCount' }, legacy };
  if (kind.note) {
    tweet.note_tweet = { note_tweet_results: { result: { text, entity_set: { urls: [], hashtags: [], user_mentions: [] } } } };
  }
  if (kind.card) {
    legacy.entities.urls = [{ url: `https://t.co/c${i}`, expanded_url: `https://fonts.example.com/guide/${i}`, display_url: `fonts.example.com/guide/${i}` }];
    tweet.card = {
      legacy: {
        name: 'summary_large_image',
        url: `https://t.co/c${i}`,
        binding_values: [
          { key: 'title', value: { string_value: `A field guide to variable fonts, chapter ${i}`, type: 'STRING' } },
          { key: 'description', value: { string_value: 'Typography for interfaces', type: 'STRING' } },
          { key: 'vanity_url', value: { string_value: 'fonts.example.com', type: 'STRING' } },
        ],
      },
    };
  }
  if (kind.photo) {
    legacy.extended_entities = { media: [{ url: `https://t.co/m${i}`, type: 'photo', media_url_https: `https://pbs.twimg.com/media/sim${i}.jpg`, original_info: { width: 1200, height: 675 }, ext_alt_text: 'Stadium at night' }] };
    legacy.entities.media = [{ url: `https://t.co/m${i}` }];
  }
  if (kind.quote) {
    const qid = String(BASE_ID - 1000n - BigInt(i));
    tweet.quoted_status_result = { result: { __typename: 'Tweet', rest_id: qid, core: { user_results: { result: newUser('77', 'devdan', 'Dan Ortiz') } }, legacy: { created_at: xDate(savedAt - 9 * DAY), full_text: 'Shipped a tiny CLI in Rust today', entities: { urls: [], hashtags: [], user_mentions: [] } } } };
    legacy.quoted_status_id_str = qid;
  }
  const result = kind.wrap ? { __typename: 'TweetWithVisibilityResults', tweet } : tweet;
  return { id, kind: i % KINDS.length, expect: kind.expect, result, savedAt };
}

const entry = (p) => ({
  entryId: `tweet-${p.id}`,
  sortIndex: snowflake(p.savedAt),
  content: { entryType: 'TimelineTimelineItem', __typename: 'TimelineTimelineItem', itemContent: { itemType: 'TimelineTweet', __typename: 'TimelineTweet', tweet_results: { result: p.result } } },
});
const cursor = (value, type) => ({ entryId: `cursor-${type.toLowerCase()}-${value}`, sortIndex: '0', content: { entryType: 'TimelineTimelineCursor', __typename: 'TimelineTimelineCursor', value, cursorType: type } });

/** Posts of every odd kind; `kept`: whether there is anything of them to save. */
export const SPECIAL = [
  { name: 'deleted', kept: false, result: { __typename: 'TweetTombstone', tombstone: { text: { text: 'This Post was deleted by the Post author.' } } } },
  { name: 'protected', kept: false, result: { __typename: 'TweetUnavailable', reason: 'Protected' } },
  { name: 'nothing', kept: false, result: undefined },
  { name: 'withheld', kept: true, legacy: { full_text: '@simauthor0’s account has been withheld in India in response to a legal demand.', withheld_in_countries: ['IN'] } },
  { name: 'very long', kept: true, tweet: { note_tweet: { note_tweet_results: { result: { text: 'A very long post. '.repeat(1500).trim(), entity_set: { urls: [], hashtags: [], user_mentions: [] } } } } } },
  { name: 'article', kept: true, legacy: { full_text: 'https://t.co/art' }, tweet: { article: { article_results: { result: { rest_id: '55', title: 'An article about bees', preview_text: 'Bees are busy.' } } } } },
  { name: 'poll', kept: true, legacy: { full_text: 'Tabs or spaces?' }, tweet: { card: { legacy: { name: 'poll2choice_text_only', binding_values: [{ key: 'choice1_label', value: { string_value: 'Tabs', type: 'STRING' } }, { key: 'choice1_count', value: { string_value: '10', type: 'STRING' } }, { key: 'choice2_label', value: { string_value: 'Spaces', type: 'STRING' } }, { key: 'choice2_count', value: { string_value: '20', type: 'STRING' } }] } } } },
  { name: 'quotes a deleted post', kept: true, legacy: { full_text: 'What did they say?' }, tweet: { quoted_status_result: { result: { __typename: 'TweetTombstone' } } } },
  { name: 'community', kept: true, legacy: { full_text: 'Posted in a community' }, tweet: { community_results: { result: { __typename: 'Community', id_str: '88', name: 'Bee keepers' } } } },
  { name: 'no words at all', kept: true, legacy: { full_text: 'https://t.co/m1', extended_entities: { media: [{ url: 'https://t.co/m1', type: 'photo', media_url_https: 'https://pbs.twimg.com/media/odd.jpg', original_info: { width: 10, height: 10 } }] } } },
];
function special({ name, result, legacy, tweet }, i) {
  const p = makePost(700 + i * 8, NOW + 30 * DAY - i * 60_000);
  if (!legacy && !tweet) return { ...p, name, result };
  return { ...p, name, result: { ...p.result, ...tweet, legacy: { ...p.result.legacy, ...legacy, entities: { urls: [], hashtags: [], user_mentions: [] } } } };
}

export function createSim({ posts = 90, tombstoneEvery = 23 } = {}) {
  const state = { loggedout: false, extra: 0, ratelimit: -1, rateLimited: false, delay: 0, retryLabel: 'Retry', retryAfter: 0, refuse: false, empty: false, requests: [], posts };
  /** The rebuilt site only. opName: X's name for the bookmarks request. end: how a list ends after a full page (cursors, none, repeat).
   *  exposed: the page may read api.x.com's headers. lockedError: X answers every request with "this account is locked". */
  Object.assign(state, { variant: 'classic', form: 'a', opName: 'BookmarkTimeline', end: 'cursors', change: '', softRedirect: false, exposed: false, firstDelay: 0, lockedPage: false, lockedError: false, stallAfter: 1e9, rough: {} });
  let failed = 0;
  /** Newest first. Extra posts are newer than everything else. */
  const library = () => {
    const out = [];
    if (state.empty) return out;
    if (state.rough.special) out.push(...SPECIAL.map((change, i) => special(change, i)));
    for (let k = state.extra - 1; k >= 0; k--) out.push(makePost(posts + 100 + k, NOW + (k + 1) * 3_600_000));
    for (let i = 0; i < state.posts; i++) out.push(makePost(i, NOW - i * 7_200_000));
    return out;
  };
  // Deleted posts are fixed per post (not per position), so adding new posts doesn't change which ones are gone.
  const isTomb = (p) => BigInt(p.id) - BASE_ID < BigInt(state.posts) && Number(BigInt(p.id) - BASE_ID) % tombstoneEvery === tombstoneEvery - 1;
  const expected = () => library().filter((p) => !isTomb(p));

  /** Liked long ago: three bookmarked posts, and 27 that are only liked. */
  const likes = () => [...library().filter((p) => !isTomb(p)).slice(0, 3), ...Array.from({ length: 27 }, (_, i) => makePost(600 + i, NOW))].map((p, i) => ({ ...p, savedAt: NOW - 200 * DAY - i * 3_600_000 }));
  const folder = () => expected().slice(10, 14);

  /** Each list under the key X gives it. */
  function bookmarksPage(cursorValue, all = library(), op = 'Bookmarks') {
    const offset = cursorValue ? Number(String(cursorValue).replace(/^[ce]/, '')) || 0 : 0;
    const blank = op === 'Bookmarks' && state.rough.blank === offset / PAGE && !String(cursorValue).startsWith('e');
    const slice = blank ? [] : all.slice(offset, offset + PAGE);
    const entries = slice.map((p) => {
      const e = entry(p);
      if (!isTomb(p)) return e;
      return { ...e, content: { ...e.content, itemContent: { ...e.content.itemContent, tweet_results: { result: { __typename: 'TweetTombstone', tombstone: {} } } } } };
    });
    entries.push(cursor(`t${offset}`, 'Top'), cursor(blank ? `e${offset}` : `c${offset + PAGE}`, 'Bottom'));
    const list = { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } };
    return { data: op === 'Likes' ? { user: { result: { __typename: 'User', timeline_v2: list } } } : { [op === 'Bookmarks' ? 'bookmark_timeline_v2' : 'bookmark_collection_timeline']: list } };
  }

  const homePosts = () => [makePost(500, NOW - DAY), makePost(501, NOW - DAY - 1000), makePost(505, NOW - DAY - 2000)];
  function homeTimeline() {
    const entries = homePosts().map(entry);
    entries.push(cursor('h0', 'Bottom'));
    return { data: { home: { home_timeline_urt: { instructions: [{ type: 'TimelineAddEntries', entries }] } } } };
  }

  const json = (res, status, body, extra = {}) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...extra });
    res.end(JSON.stringify(body));
  };
  const html = (res, body) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'twid=u%3D900; Path=/; Secure' });
    res.end(body);
  };

  /** The rebuilt site. False for what both sites share. */
  function rebuilt(req, res, url) {
    const own = (kind) => (kind === 'like' ? (state.empty ? [] : likes()) : kind === 'folder' ? folder() : library().map((p) => ({ ...p, gone: isTomb(p) })));
    const page = (body) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': `twid=u%3D900; Path=/; Domain=x.com; Secure${state.loggedout ? '; Max-Age=0' : ''}` });
      const parts = [body].flat();
      const next = () => (parts.length > 1 ? (res.write(parts.shift()), setTimeout(next, 150)) : res.end(parts[0]));
      next();
    };
    const go = (to) => (res.writeHead(302, { location: to }), res.end());
    if (req.headers.host?.startsWith('api.')) {
      const cors = { 'access-control-allow-origin': 'https://x.com', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST', ...(state.exposed ? { 'access-control-expose-headers': 'x-rate-limit-reset' } : {}) };
      if (req.method === 'OPTIONS') return (res.writeHead(204, cors), res.end());
      const op = url.pathname.match(/^\/graphql\/[^/]+\/(\w+)$/)?.[1];
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const send = (status, text, extra) => (res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...cors, ...extra }), res.end(typeof text === 'string' ? text : JSON.stringify(text)));
        const vars = JSON.parse(body || '{}').variables ?? {};
        if (state.lockedError) return send(403, { errors: [{ message: 'To protect our users from spam and other malicious activity, this account is temporarily locked.', code: 326 }] });
        const kind = { [state.opName]: 'bookmark', likesQuery: 'like', bookmarkCollectionQuery: 'folder' }[op];
        if (kind) {
          state.requests.push(`list ${kind} ${vars.cursor ?? ''}`);
          const index = vars.cursor ? Number(vars.cursor.slice(1)) / PAGE : 0;
          if (index === state.ratelimit && !state.rateLimited) {
            state.rateLimited = true;
            return send(429, { errors: [{ message: 'Rate limit exceeded', code: 88 }] }, state.retryAfter ? { 'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + state.retryAfter) } : {});
          }
          return void setTimeout(() => send(200, newList(kind, own(kind), vars.cursor, state)), vars.cursor ? state.delay : state.firstDelay);
        }
        if (op === 'BookmarkFolders') return send(200, NEW_FOLDERS);
        if (op === 'HomeTimeline') return send(200, { data: { home: { posts: homePosts().map((p) => ({ result: newPost(p.result) })) } } });
        if (op === 'BookmarkAdd') return send(200, { data: { tweet_bookmark_put: 'Done' } });
        if (op === 'BookmarkDelete') return send(200, { data: { tweet_bookmark_delete: 'Done' } });
        return send(404, { errors: [{ message: `unknown op ${op}` }] });
      });
      return true;
    }
    const kind = { '/i/history': 'bookmark', '/i/bookmarks': 'bookmark', '/i/history/likes': 'like', '/i/history/bookmarks/77': 'folder' }[url.pathname];
    if (kind && state.loggedout) return go('/i/jf/onboarding/web?mode=login'), true;
    if (kind && state.lockedPage) return go('/account/access'), true;
    if (url.pathname === '/i/bookmarks' && !state.softRedirect) return go('/i/history'), true;
    if (kind) return page(newListPage(kind, newList(kind, own(kind), '', state), state)), true;
    if (url.pathname === '/home') return state.loggedout ? go('/i/jf/onboarding/web?mode=login') : page(NEW_HOME), true;
    if (url.pathname === '/account/access') return page(NEW_LOCKED), true;
    if (/^\/i\/(jf\/onboarding|flow\/login)/.test(url.pathname)) return page(NEW_LOGIN), true;
    return false;
  }

  function handler(req, res) {
    const url = new URL(req.url, 'https://x.com');
    state.requests.push(`${req.method} ${url.pathname}`);
    if (url.pathname === '/__sim/state') {
      for (const k of ['loggedout', 'extra', 'ratelimit', 'delay']) if (url.searchParams.has(k)) state[k] = k === 'loggedout' ? url.searchParams.get(k) === '1' : Number(url.searchParams.get(k));
      if ([...url.searchParams].length) state.rateLimited = false;
      return json(res, 200, { ...state, requests: state.requests.length });
    }
    if (state.variant === 'rebuilt' && rebuilt(req, res, url)) return;
    const gql = url.pathname.match(/^\/i\/api\/graphql\/[^/]+\/(\w+)$/);
    if (gql) {
      const op = gql[1];
      if (op === 'Bookmarks') {
        const vars = JSON.parse(url.searchParams.get('variables') || '{}');
        const { rough } = state;
        const from = vars.cursor ?? vars.after;
        const pageIndex = from ? Number(String(from).replace(/^[ce]/, '')) / PAGE : 0;
        state.requests.push(`list bookmark ${pageIndex}`);
        if (pageIndex === 0) failed = 0;
        const f = rough.fail;
        if (f && (f.page === pageIndex || f.page === 'every') && (f.page === 'every' ? failed !== pageIndex + 1 && pageIndex : failed < f.times)) {
          failed = f.page === 'every' ? pageIndex + 1 : failed + 1;
          const wait = { ...(f.retryAfter ? { 'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + f.retryAfter) } : {}) };
          return json(res, f.status, { errors: [{ message: 'no', code: f.code ?? 131 }] }, wait);
        }
        if (Object.keys(rough).length) {
          const text = (rough.replace ?? []).reduce((t, [a, b]) => t.replaceAll(a, b), JSON.stringify(bookmarksPage(from)));
          const answer = () => (res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }), res.end(text));
          return void setTimeout(answer, rough.late?.page === pageIndex ? rough.late.ms : 0);
        }
        if (pageIndex === state.ratelimit && !state.rateLimited) {
          state.rateLimited = true;
          const reset = state.retryAfter ? { 'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + state.retryAfter) } : {};
          return json(res, 429, { errors: [{ message: 'Rate limit exceeded', code: 88 }] }, reset);
        }
        if (state.delay) return void setTimeout(() => json(res, 200, bookmarksPage(vars.cursor)), state.delay);
        return json(res, 200, bookmarksPage(vars.cursor));
      }
      if (op === 'Likes' || op === 'BookmarkFolderTimeline') return json(res, 200, bookmarksPage(JSON.parse(url.searchParams.get('variables') || '{}').cursor, op !== 'Likes' ? folder() : state.empty ? [] : likes(), op));
      if (op === 'BookmarkFoldersSlice') return json(res, 200, { data: { viewer: { user_results: { result: { bookmark_collections_slice: { items: [{ __typename: 'BookmarkCollection', id: '77', name: 'Recipes' }] } } } } } });
      if (op === 'HomeTimeline') return json(res, 200, homeTimeline());
      if (state.refuse && /^(Create|Delete)Bookmark$/.test(op)) return json(res, 200, { errors: [{ message: 'refused', code: 37 }], data: {} });
      if (op === 'CreateBookmark') return json(res, 200, { data: { tweet_bookmark_put: 'Done' } });
      if (op === 'DeleteBookmark') return json(res, 200, { data: { tweet_bookmark_delete: 'Done' } });
      return json(res, 404, { errors: [{ message: `unknown op ${op}` }] });
    }
    if (['/i/bookmarks', '/i/bookmarks/77', '/simuser/likes'].includes(url.pathname)) return html(res, state.loggedout ? LOGGED_OUT : BOOKMARKS_PAGE.replace('__RETRY__', state.retryLabel).replace('__ROUGH__', JSON.stringify(state.rough)).replace('<html lang="en">', `<html lang="${state.rough.lang ?? 'en'}"${state.rough.lang === 'ar' ? ' dir="rtl"' : ''}>`));
    if (url.pathname === '/home') return html(res, state.loggedout ? LOGGED_OUT : HOME_PAGE);
    if (url.pathname === '/i/flow/login') return html(res, LOGIN_PAGE);
    if (url.pathname === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }
    // Like X's "this page doesn't exist": inside the column that every page of the old site has.
    return html(res, `<!doctype html><title>X</title><main><div data-testid="primaryColumn"><p>Sim page ${url.pathname}</p></div></main>`);
  }

  return { state, handler, expected, homePosts, likes, folder, PAGE };
}

const SHELL_CSS = `body{margin:0;background:#000;color:#e7e9ea;font:15px/1.4 system-ui,sans-serif}nav{position:fixed;left:0;top:0;width:80px}main{margin-left:100px;max-width:600px}article{border-bottom:1px solid #2f3336;padding:16px;min-height:140px}`;

const BOOKMARKS_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bookmarks / X</title><style>${SHELL_CSS}</style></head><body>
<nav><a data-testid="AppTabBar_Profile_Link" href="/simuser">Profile</a></nav>
<main><div data-testid="primaryColumn"><h2>Bookmarks</h2><button aria-label="More" aria-haspopup="menu">…</button><section id="tl"></section><div id="status"></div></div></main>
<script>
const ROUGH = __ROUGH__;
let pages = 0;
const OP = /likes/.test(location.pathname) ? 'Likes' : /77/.test(location.pathname) ? 'BookmarkFolderTimeline' : 'Bookmarks';
if (OP === 'BookmarkFolderTimeline') fetch('/i/api/graphql/SIMbf/BookmarkFoldersSlice?variables=%7B%7D');
let cursor = null, loading = false, ended = false, n = 0;
const handleOf = (t) => { const u = t.core && t.core.user_results && t.core.user_results.result; return (u && ((u.legacy && u.legacy.screen_name) || (u.core && u.core.screen_name))) || 'x'; };
function get(url) {
  // X uses both transports; alternate so the extension's fetch and XHR hooks are both exercised.
  if (n++ % 2) {
    return new Promise((resolve, reject) => { const x = new XMLHttpRequest(); x.open('GET', url); x.onload = () => resolve({ status: x.status, data: x.status === 200 ? JSON.parse(x.responseText) : null }); x.onerror = reject; x.send(); });
  }
  return fetch(url, { credentials: 'include' }).then(async (r) => ({ status: r.status, data: r.ok ? await r.json() : null }));
}
async function load() {
  if (loading || ended || window.covered || pages >= (ROUGH.silentAfter ?? 1e9)) return;
  loading = true;
  const vars = { count: 20, ...(cursor ? { [ROUGH.after ? 'after' : 'cursor']: cursor } : {}), includePromotedContent: true, ...(OP === 'Likes' ? { userId: '900' } : {}), ...(OP === 'BookmarkFolderTimeline' ? { bookmark_collection_id: '77' } : {}) };
  const url = '/i/api/graphql/SIMbk1/' + OP + '?variables=' + encodeURIComponent(JSON.stringify(vars));
  const r = await get(url).catch(() => ({ status: 0 }));
  if (ROUGH.twice) await get(url);
  if (r.status !== 200) {
    // Like X: a button to try again, labelled in the user's language.
    const s = document.getElementById('status');
    s.innerHTML = '<p>Something went wrong.</p><button role="button">__RETRY__</button>';
    s.querySelector('button').onclick = () => { s.innerHTML = ''; loading = false; load(); };
    return;
  }
  const d = r.data.data;
  pages++;
  if (ROUGH.cover?.page === pages) {
    window.covered = true;
    const box = document.createElement('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.style.cssText = 'position:fixed;left:200px;top:100px;width:500px;height:300px;background:#222';
    box.innerHTML = '<h1>Turn on notifications?</h1><button>Retry</button>';
    box.querySelector('button').onclick = () => (window.pressed = (window.pressed || 0) + 1);
    document.body.append(box);
    if (ROUGH.cover.ms) setTimeout(() => { box.remove(); window.covered = false; }, ROUGH.cover.ms);
  }
  if (ROUGH.captcha === pages) {
    window.covered = true;
    const f = document.createElement('iframe');
    f.src = 'https://client-api.arkoselabs.com/fc/sim';
    f.style.cssText = 'position:fixed;left:200px;top:100px;width:500px;height:400px';
    document.body.append(f);
  }
  const entries = (d.user?.result.timeline_v2 ?? d.bookmark_collection_timeline ?? d.bookmark_timeline_v2).timeline.instructions[0].entries;
  for (const e of entries) {
    if (e.content.entryType === 'TimelineTimelineCursor') { if (e.content.cursorType === 'Bottom') cursor = e.content.value; continue; }
    const res = e.content.itemContent.tweet_results.result || {};
    const t = res.tweet || res;
    if (!t.rest_id) continue;
    const a = document.createElement('article');
    a.innerHTML = '<a href="/' + handleOf(t) + '/status/' + t.rest_id + '">post</a><div data-testid="tweetText"></div>';
    a.querySelector('[data-testid=tweetText]').textContent = (t.legacy && t.legacy.full_text) || '';
    if (ROUGH.badVideo) { const b = document.createElement('button'); b.textContent = 'Retry'; b.onclick = () => (window.pressed = (window.pressed || 0) + 1); a.append(b); }
    document.getElementById('tl').append(a);
  }
  const blank = String(cursor).startsWith('e');
  if (entries.length <= 2 && !blank) ended = true;
  loading = false;
  // An empty page in the middle: this X goes on by itself.
  if (blank) setTimeout(load, 300);
}
addEventListener('scroll', () => { if (innerHeight + scrollY > document.documentElement.scrollHeight - 900) load(); });
load();
</script></body></html>`;

const HOME_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home / X</title><style>${SHELL_CSS}</style></head><body>
<nav><a data-testid="AppTabBar_Profile_Link" href="/simuser">Profile</a></nav>
<main><div data-testid="primaryColumn"><h2>Home</h2><section id="tl"></section></div></main>
<script>
async function act(op, id) {
  await fetch('/i/api/graphql/SIMm1/' + op, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ variables: { tweet_id: id }, queryId: 'SIMm1' }) });
}
(async () => {
  const data = await (await fetch('/i/api/graphql/SIMh1/HomeTimeline?variables=%7B%7D')).json();
  for (const e of data.data.home.home_timeline_urt.instructions[0].entries) {
    if (e.content.entryType === 'TimelineTimelineCursor') continue;
    const res = e.content.itemContent.tweet_results.result;
    const t = res.tweet || res;
    const a = document.createElement('article');
    a.dataset.id = t.rest_id;
    a.innerHTML = '<div data-testid="tweetText"></div><button data-testid="bookmark">Bookmark</button><button data-testid="removeBookmark">Remove</button>';
    a.querySelector('[data-testid=tweetText]').textContent = (t.legacy && t.legacy.full_text) || '';
    a.querySelector('[data-testid=bookmark]').onclick = () => act('CreateBookmark', t.rest_id);
    a.querySelector('[data-testid=removeBookmark]').onclick = () => act('DeleteBookmark', t.rest_id);
    document.getElementById('tl').append(a);
  }
  document.body.dataset.ready = '1';
})();
</script></body></html>`;

const LOGGED_OUT = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>X</title></head><body><main><h1>Happening now</h1><a data-testid="loginButton" href="/login" role="link">Sign in</a></main></body></html>`;

/** Like X's: once the login is through, the page goes on to where it came from without loading a new one. */
const LOGIN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Log in to X</title></head><body><main><h1>Sign in to X</h1><input name="text"></main>
<script>
const wait = setInterval(async () => {
  const s = await (await fetch('/__sim/state')).json();
  if (s.loggedout) return;
  clearInterval(wait);
  document.body.innerHTML = '<nav><a data-testid="AppTabBar_Profile_Link" href="/simuser">Profile</a></nav><main><h1>Home</h1></main>';
  history.pushState({}, '', new URLSearchParams(location.search).get('redirect_after_login') || '/home');
}, 300);
</script></body></html>`;

/** Self-signed certificate for x.com and api.x.com (Chrome runs with --ignore-certificate-errors). */
export function ensureCert(dir) {
  mkdirSync(dir, { recursive: true });
  const key = join(dir, 'x-sim-2.key');
  const cert = join(dir, 'x-sim-2.crt');
  if (!existsSync(key) || !existsSync(cert)) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '30', '-subj', '/CN=x.com', '-addext', 'subjectAltName=DNS:x.com,DNS:api.x.com,DNS:twitter.com'], { stdio: 'ignore' });
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

export function startSim(port, certDir, opts) {
  const sim = createSim(opts);
  const server = createServer(ensureCert(certDir), sim.handler);
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ ...sim, server, close: () => new Promise((r) => server.close(() => r())) })));
}
