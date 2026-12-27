/**
 * The site X rebuilt in 2026, as public reports describe it, for the stand-in in ./server.mjs. Nobody here has looked at the
 * real one: a live sync has to confirm it. What matters to twtdash, and is different from the old site:
 *  - lists are at /i/history, /i/history/likes and /i/history/bookmarks/<id>; /i/bookmarks sends people on to the first;
 *  - the first posts come with the page itself, in inline scripts that remove themselves; they are thrown away after loading;
 *  - everything else is asked for at api.x.com, whose headers a page cannot read;
 *  - posts are laid out differently, and nested in their entries in one of two ways;
 *  - no data-testid, no <time>, and only the rows in view are on the page;
 *  - X asks for the next page only after a full one.
 */
const PAGE = 20;
const place = (ms) => String(BigInt(ms) << 20n);

const newUser = (u) => ({
  rest_id: u.rest_id,
  result: {
    __typename: 'User',
    rest_id: u.rest_id,
    core: { name: u.core?.name ?? u.legacy.name, screen_name: u.core?.screen_name ?? u.legacy.screen_name },
    avatar: { image_url: u.avatar?.image_url ?? u.legacy.profile_image_url_https },
    verification: { is_blue_verified: !!u.is_blue_verified },
  },
});

/** One of the old site's posts in the new layout. */
export function newPost(old) {
  if (old.tweet) return { __typename: 'TweetWithVisibilityResults', tweet: newPost(old.tweet) };
  if (!old.rest_id) return old;
  const { legacy } = old;
  const quote = old.quoted_status_result?.result;
  return {
    __typename: 'Tweet',
    id: 'opaque',
    rest_id: old.rest_id,
    core: { user_results: newUser(old.core.user_results.result) },
    counts: { bookmark_count: legacy.bookmark_count, favorite_count: legacy.favorite_count, quote_count: legacy.quote_count, reply_count: legacy.reply_count, retweet_count: legacy.retweet_count },
    details: { created_at_ms: Date.parse(legacy.created_at), full_text: legacy.full_text, display_text_range: [0, [...legacy.full_text].length] },
    legacy: { conversation_id_str: legacy.conversation_id_str, entities: {}, lang: legacy.lang },
    media_entities2: (legacy.extended_entities?.media ?? []).map(({ url: _, ...m }) => ({ __typename: 'ApiMediaEntity', ...m })),
    url_entities: legacy.entities.urls,
    views: old.views,
    ...(old.note_tweet ? { note_tweet: { is_expandable: true, ...old.note_tweet } } : {}),
    ...(old.card ? { card: { __typename: 'Card', id: 'opaque' } } : {}),
    ...(quote ? { quoted_tweet_results: { rest_id: quote.rest_id, result: newPost(quote) } } : {}),
  };
}

const cursor = (type, value) => ({ entry_id: `cursor-${type.toLowerCase()}-${value}`, sort_index: '0', content: { __typename: 'TimelineTimelineCursor', cursor_type: type, value } });

/** One page of a list. `kind`: bookmark, folder or like. */
export function newList(kind, all, cursorValue, state) {
  const offset = cursorValue ? Number(String(cursorValue).replace(/^[ce]/, '')) || 0 : 0;
  // The two nestings that have been reported, by turns.
  const nest = (offset / PAGE) % 2 ? 'itemContent' : 'content';
  let slice = all.slice(offset, offset + PAGE);
  let bottom = `c${offset + PAGE}`;
  if (!slice.length && offset && state.end === 'repeat') [slice, bottom] = [all.slice(-3), cursorValue];
  const entries = slice.map((p) => ({
    entry_id: `tweet-${p.id}`,
    sort_index: place(p.savedAt),
    content: { __typename: 'TimelineTimelineItem', [nest]: { __typename: 'TimelineTweet', tweet_results: { rest_id: p.id, result: p.gone ? { __typename: 'TweetTombstone', tombstone: {} } : newPost(p.result) } } },
  }));
  if (slice.length || state.end !== 'none') entries.push(cursor('Top', `t${offset}`), cursor('Bottom', bottom));
  const list = { timeline: { id: 'opaque', instructions: [{ __typename: 'TimelineAddEntries', entries }] } };
  const data =
    kind === 'like'
      ? { user_result_by_rest_id: { rest_id: '900', result: { __typename: 'User', favorites_by_time_timeline_v2: list } } }
      : { [kind === 'folder' ? 'bookmark_collection_timeline' : 'bookmark_timeline_v2']: list };
  const text = JSON.stringify({ data });
  // X changes its layout once more.
  if (state.change === 'text') return text.replaceAll('"full_text":', '"body_text":').replaceAll('"note_tweet_results":{"result":{"text":', '"note_tweet_results":{"result":{"words":');
  if (state.change === 'moved') return text.replaceAll('"tweet_results":', '"payload":');
  return text;
}

export const NEW_FOLDERS = JSON.stringify({ data: { viewer: { bookmark_collections_slice: { items: [{ id: '77', name: 'Recipes' }] } } } });

const literal = (json) => JSON.stringify(json).replaceAll('<', '\\x3C');
const CSS = `body{margin:0;background:#000;color:#e7e9ea;font:15px/1.4 system-ui,sans-serif}main{margin-left:100px;max-width:600px}article{border-bottom:1px solid #2f3336;padding:16px;box-sizing:border-box;height:160px;overflow:hidden}`;
const page = (title, body) => `<!doctype html><html lang="en" data-app-version="sim"><head><meta charset="utf-8"><title>${title} / X</title><style>${CSS}</style></head><body>${body}</body></html>`;
const NAV = '<nav><a href="/home">Home</a></nav>';
const start = `<script>self.$R=self.$R||{};$R["tsr"]=[];self.__INITIAL_DATA__={viewerId:"900"};document.currentScript.remove()</script>`;

/**
 * The page of a list, in the pieces X would stream it in. `state.form`: how the first posts are written into it (a or b), `cut`
 * when the text breaks off, `unknown` when it is in a form nobody knows, `none` when the page asks for them itself.
 */
export function newListPage(kind, first, state) {
  const value = literal(state.form === 'cut' ? first.slice(0, first.length / 2) : first);
  const written = {
    a: `($R=>$R[1]={status:"pending"})($R["tsr"]);($R=>$R[2]=Object.assign($R[1],{status:"success",result:$R[3]={kind:0,value:${value}}}))($R["tsr"])`,
    b: `($R=>($R[1]={kind:0,requestId:1,key:"k",name:"BookmarkTimeline"},$R[2]={kind:1,requestId:1,key:"k",result:$R[3]={kind:"Result.Ok",value:${value}}}))($R["tsr"])`,
    unknown: `$R["tsr"][3]={packed:${literal(Buffer.from(first).toString('base64'))}}`,
  };
  const script = written[state.form === 'cut' ? 'a' : state.form];
  const op = kind === 'bookmark' ? state.opName : kind === 'folder' ? 'bookmarkCollectionQuery' : 'likesQuery';
  const app = `<script>
const KIND = ${JSON.stringify(kind)}, OP = ${JSON.stringify(op)};
${state.softRedirect && kind === 'bookmark' ? `setTimeout(() => history.replaceState({}, '', '/i/history'), 1500);` : ''}
const list = document.getElementById('list'), space = document.getElementById('space'), status = document.getElementById('status');
let next = null, loading = false, ended = false, above = 0;
const api = (name, variables) => fetch('https://api.x.com/graphql/SIMn1/' + name, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ variables }) });
function show(text) {
  const entries = Object.values(JSON.parse(text).data).map(function find(v) { return !v || typeof v !== 'object' ? null : v.instructions ? v.instructions[0].entries : Object.values(v).map(find).find(Boolean); })[0];
  let posts = 0;
  const asked = next;
  for (const e of entries) {
    if (e.content.cursor_type) { if (e.content.cursor_type === 'Bottom') next = e.content.value; continue; }
    posts++;
    const a = document.createElement('article');
    a.textContent = JSON.stringify(e.content).slice(0, 200);
    list.append(a);
  }
  // Only what is in view stays on the page.
  while (list.children.length > 12) { list.firstChild.remove(); above++; }
  space.style.height = above * 160 + 'px';
  if (posts < ${PAGE} || next === asked || ${state.stallAfter} * ${PAGE} <= Number(String(next).slice(1))) ended = true;
}
async function load() {
  if (loading || ended) return;
  loading = true;
  const r = await api(OP, { count: ${PAGE}, ...(next ? { cursor: next } : {}), ...(KIND === 'like' ? { userId: '900' } : {}), ...(KIND === 'folder' ? { bookmark_collection_id: '77' } : {}) }).catch(() => null);
  if (!r || !r.ok) {
    status.innerHTML = '<p>Something went wrong. Try reloading.</p><button type="button">${state.retryLabel}</button>';
    status.querySelector('button').onclick = () => { status.innerHTML = ''; loading = false; load(); };
    return;
  }
  show(await r.text());
  loading = false;
}
const first = $R["tsr"][3];
const FIRST = ${state.form === 'cut' ? literal(first) : 'null'};
if (first) show(FIRST || first.value || new TextDecoder().decode(Uint8Array.from(atob(first.packed), (c) => c.charCodeAt(0))));
else load();
if (KIND !== 'like') api('BookmarkFolders', {});
document.currentScript.remove();
// The router lets go of what the page came with.
addEventListener('load', () => { delete self.$R; });
addEventListener('scroll', () => { if (innerHeight + scrollY > document.documentElement.scrollHeight - 900) load(); });
</script>`;
  const [head, tail] = page('History', `${NAV}<main><h2>History</h2><div id="space"></div><section id="list"></section><div id="status"></div></main>${start}<!--first-->${app}`).split('<!--first-->');
  if (!script) return [head, tail];
  // The text of the script arrives in two goes.
  const whole = `<script>${script};document.currentScript.remove()</script>`;
  return [head + whole.slice(0, whole.length / 2), whole.slice(whole.length / 2), tail];
}

export const NEW_HOME = page(
  'Home',
  `${NAV}<main><h2>Home</h2><section id="list"></section></main>
<script>
const api = (name, variables) => fetch('https://api.x.com/graphql/SIMn1/' + name, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ variables }) });
(async () => {
  const data = await (await api('HomeTimeline', {})).json();
  for (const { result } of data.data.home.posts) {
    const t = result.tweet || result;
    const a = document.createElement('article');
    a.dataset.id = t.rest_id;
    a.innerHTML = '<p></p><button aria-label="Bookmark">b</button><button aria-label="Remove from Bookmarks">r</button>';
    a.querySelector('p').textContent = t.details.full_text;
    const [add, remove] = a.querySelectorAll('button');
    add.onclick = () => api('BookmarkAdd', { tweet_id: t.rest_id });
    remove.onclick = () => api('BookmarkDelete', { tweet_id: t.rest_id });
    document.getElementById('list').append(a);
  }
  document.body.dataset.ready = '1';
})();
</script>`,
);

export const NEW_LOGIN = page('Log in to X', `<main><h1>Sign in to X</h1><input name="text"><input type="password"></main>
<script>
const wait = setInterval(async () => {
  if ((await (await fetch('/__sim/state')).json()).loggedout) return;
  clearInterval(wait);
  location.assign(new URLSearchParams(location.search).get('redirect_after_login') || '/home');
}, 300);
</script>`);
export const NEW_LOCKED = page('X', '<main><h1>Your account has been locked</h1><button type="button">Start</button></main>');
