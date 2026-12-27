/**
 * X runs two versions of its site: the old one, and one it rebuilt in 2026 and gives to accounts bit by bit. Their answers
 * carry the same lists under the same keys, but posts in them are laid out differently. Everything here turns an answer into
 * the old layout, so that ./parse stays the only reader. Pure functions; an answer is never changed, X uses the same object.
 */

// X responses are untyped JSON.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const isObj = (v: unknown): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v : []);
const first = (...v: Json[]): Json => v.find((x) => x !== undefined && x !== null);

/** The operation name in one of X's own GraphQL addresses, of either version; undefined for any other address. */
export function xOperation(url: string, base = 'https://x.com/'): string | undefined {
  let u: URL;
  try {
    u = new URL(url, base);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' || !/^(?:api\.|www\.|mobile\.)?(?:x|twitter)\.com$/.test(u.hostname)) return undefined;
  return u.pathname.match(/^\/(?:i\/api\/)?graphql\/[^/]+\/([A-Za-z0-9_]+)\/?$/)?.[1];
}

/** Words of X's own addresses. Any other part of one could be somebody's name. */
const PATH_WORDS = new Set(['i', 'api', 'graphql', 'timeline', 'timelines', 'bookmark', 'bookmarks', 'history', 'likes', 'favorites', 'folders', 'collections', 'list', 'all', 'json', 'v1', 'v2', 'rpc', 'query', 'content']);
/** What X asked for at an address of its own that is not a GraphQL one: its known words, for a report. Undefined for other sites. */
export function otherRequest(url: string, base = 'https://x.com/'): string | undefined {
  try {
    const u = new URL(url, base);
    if (u.protocol !== 'https:' || !/^(?:api\.|www\.)?(?:x|twitter)\.com$/.test(u.hostname)) return undefined;
    const words = u.pathname.split(/[/.]/).filter(Boolean).slice(0, 5).map((w) => (PATH_WORDS.has(w) ? w : 'x'));
    // Only those that could be a list: X asks for a lot else.
    return words.some((w) => /^(?:bookmark|histor|like|favorite|timeline)/.test(w)) ? `path_${words.join('_')}`.slice(0, 40) : undefined;
  } catch {
    return undefined;
  }
}

export type ListKind = 'bookmark' | 'folder' | 'like';

/** Names X has used for the requests of each list. A hint only: the names changed twice in 2026, the keys in the answers did not. */
const LIST_OPS: Record<string, ListKind> = {
  Bookmarks: 'bookmark',
  bookmarksQuery: 'bookmark',
  BookmarkTimeline: 'bookmark',
  BookmarkFolderTimeline: 'folder',
  bookmarkCollectionQuery: 'folder',
  Likes: 'like',
  likesQuery: 'like',
};
export const listOfOp = (op: string): ListKind | undefined => (Object.hasOwn(LIST_OPS, op) ? LIST_OPS[op] : undefined);

/** Every `instructions` list in an answer. */
export function instructionLists(json: Json): Json[][] {
  const out: Json[][] = [];
  const stack: Array<[Json, number]> = [[json, 0]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (!v || typeof v !== 'object' || d > 12) continue;
    if (Array.isArray(v.instructions)) {
      out.push(v.instructions);
      continue;
    }
    for (const k of Object.keys(v)) if (v[k] && typeof v[k] === 'object') stack.push([v[k], d + 1]);
  }
  return out;
}

/**
 * Which of the user's lists an answer holds. Its own keys decide. The old site keeps likes under the key of every
 * profile list, so there, and where X has renamed a key but not the request, the operation name does.
 */
export function timelineKind(json: Json, op = ''): ListKind | undefined {
  const stack: Array<[Json, number]> = [[json, 0]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (!isObj(v) || d > 6) continue;
    for (const k of Object.keys(v)) {
      if (!isObj(v[k])) continue;
      if (/^bookmark_collection_timeline/.test(k)) return 'folder';
      if (/^bookmark_timeline/.test(k)) return listOfOp(op) === 'folder' ? 'folder' : 'bookmark';
      if (/^favorites_by_time_timeline/.test(k)) return 'like';
      // A post can't hold a list, and answers hold many posts.
      if (k !== 'legacy' && k !== 'instructions') stack.push([v[k], d + 1]);
    }
  }
  const named = listOfOp(op);
  return named && instructionLists(json).length ? named : undefined;
}

const NO_ENTRIES = /^Timeline(?:ClearCache|TerminateTimeline|ShowAlert|ShowCover|ClearEntriesUnreadState|MarkEntriesUnread)/;
const typeOf = (i: Json) => str(i?.type) ?? str(i?.__typename) ?? '';

/** The answer has a list we know, and nothing in it: unlike one whose entries X has moved elsewhere. */
export function isEmptyList(json: Json): boolean {
  const lists = instructionLists(json);
  return lists.length > 0 && lists.every((l) => l.every((i) => (Array.isArray(i?.entries) ? !i.entries.length : !i?.entry && !i?.moduleItems && NO_ENTRIES.test(typeOf(i)))));
}

/** X says in words that there is nothing older. */
export const saysEnd = (json: Json): boolean => instructionLists(json).some((l) => l.some((i) => /^TimelineTerminateTimeline/.test(typeOf(i)) && /^bottom$/i.test(str(i.direction) ?? '')));

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITIES[e]!);
const TCO = /^https?:\/\/t\.co\/\w+$/;

/** The new site gives a picture a place in the text instead of its short link: read the link there, or take a last one that nothing else claims. */
function mediaLink(m: Record<string, Json>, text: string, claimed: Set<unknown>): string | undefined {
  if (str(m.url)) return m.url;
  const at = arr(m.indices);
  const cut = at.length === 2 ? Array.from(text).slice(Number(at[0]), Number(at[1])).join('') : '';
  if (TCO.test(cut)) return cut;
  const last = text.match(/https?:\/\/t\.co\/\w+\s*$/)?.[0].trim();
  return last && !claimed.has(last) ? last : undefined;
}

const classicUser = (u: Json): Json => (isObj(u) ? { ...u, is_blue_verified: u.is_blue_verified ?? u.verification?.is_blue_verified } : u);

/** X still knows who wrote it, or says that the account is gone; anything else is a layout we don't know. */
function authorKnown(t: Record<string, Json>): boolean {
  if (!isObj(t.core) || !('user_results' in t.core)) return false;
  const u = t.core.user_results?.result;
  if (!isObj(u) || !Object.keys(u).length || /Unavailable/.test(String(u.__typename ?? ''))) return true;
  return !!(str(u.core?.screen_name) ?? str(u.legacy?.screen_name));
}

/**
 * One post in the old layout. A post without a text or an author where we know to look comes back without `legacy`, which
 * ./parse counts as unreadable: a post reported as unread is better than one stored blank.
 */
function classicTweet(input: Json, depth = 0): Json {
  if (!isObj(input) || depth > 4) return input;
  if (isObj(input.tweet) && !input.details && !str(input.legacy?.full_text)) return { ...input, tweet: classicTweet(input.tweet, depth + 1) };
  if (/Tombstone|Unavailable/.test(String(input.__typename ?? '')) || !input.rest_id) return input;
  const t = input;
  const old = isObj(t.legacy) ? t.legacy : {};
  const d = isObj(t.details) ? t.details : {};
  const c = isObj(t.counts) ? t.counts : {};
  const note = str(t.note_tweet?.note_tweet_results?.result?.text);
  const text = str(d.full_text) ?? str(old.full_text) ?? str(old.text);
  const art = t.article?.article_results?.result;
  if ((text === undefined && note === undefined && !art?.title) || !authorKnown(t)) return { __typename: 'Tweet', rest_id: t.rest_id };
  const urls = arr(t.url_entities).length ? arr(t.url_entities) : arr(old.entities?.urls);
  const plain = decode(text ?? '');
  const claimed = new Set<unknown>(urls.map((u) => u?.url));
  const pictures = arr(t.media_entities2).length ? arr(t.media_entities2) : arr(old.extended_entities?.media ?? old.entities?.media);
  const media = pictures.map((m) => (isObj(m) ? { ...m, url: mediaLink(m, plain, claimed) } : m));
  const mentions = arr(t.mention_entities).map((m) => ({ screen_name: first(m?.screen_name, m?.user_results?.result?.core?.screen_name) }));
  const repost = first(old.retweeted_status_result, old.retweeted_status_results, t.retweeted_tweet_results, t.reposted_tweet_results);
  const quote = first(t.quoted_status_result, t.quoted_tweet_results, t.quoted_post_results);
  const writtenAt = d.created_at_ms === undefined || d.created_at_ms === null ? NaN : Number(d.created_at_ms);
  return {
    ...t,
    core: { ...t.core, user_results: { ...t.core.user_results, result: classicUser(t.core.user_results?.result) } },
    quoted_status_result: quote?.result ? { result: classicTweet(quote.result, depth + 1) } : undefined,
    article: isObj(art) ? { article_results: { result: { ...art, cover_media: first(art.cover_media, art.cover_media_results?.result) } } } : t.article,
    legacy: {
      ...old,
      full_text: text ?? '',
      created_at: old.created_at ?? (Number.isFinite(writtenAt) && Math.abs(writtenAt) <= 8.64e15 ? new Date(writtenAt).toUTCString() : undefined),
      display_text_range: first(d.display_text_range, old.display_text_range),
      entities: { urls, media, hashtags: first(d.hashtag_entities, old.entities?.hashtags) ?? [], user_mentions: mentions.length ? mentions : arr(old.entities?.user_mentions) },
      extended_entities: { media },
      favorite_count: first(c.favorite_count, old.favorite_count),
      retweet_count: first(c.retweet_count, old.retweet_count),
      reply_count: first(c.reply_count, old.reply_count),
      quote_count: first(c.quote_count, old.quote_count),
      bookmark_count: first(c.bookmark_count, old.bookmark_count),
      in_reply_to_status_id_str: first(old.in_reply_to_status_id_str, t.reply_to_results?.rest_id),
      in_reply_to_screen_name: first(old.in_reply_to_screen_name, t.reply_to_user_results?.result?.core?.screen_name),
      retweeted_status_result: repost?.result ? { result: classicTweet(repost.result, depth + 1) } : undefined,
    },
  };
}

/** Whether this looks like a post of the new site, for posts found outside any list. */
export const isNewTweet = (v: Json): boolean => isObj(v) && v.__typename === 'Tweet' && !!v.rest_id && isObj(v.details);
export const classicPost = (v: Json): Json => classicTweet(v);

function classicItem(ic: Json, entryId: string): Json {
  if (!isObj(ic)) return ic;
  const cursorType = first(ic.cursorType, ic.cursor_type);
  if (cursorType) return { ...ic, cursorType };
  const holder = first(ic.tweet_results, ic.post_results);
  // The entry says that it is a post, and there is none where we look: unread.
  if (!holder) return /^tweet-\d+$/.test(entryId) ? { tweet_results: { result: { __typename: 'Tweet', rest_id: entryId.slice(6) } } } : ic;
  return { ...ic, promotedMetadata: first(ic.promotedMetadata, ic.promoted_metadata), tweet_results: { ...holder, result: classicTweet(holder.result) } };
}

function classicEntry(e: Json): Json {
  if (!isObj(e)) return e;
  const entryId = str(e.entryId) ?? str(e.entry_id) ?? '';
  const c = isObj(e.content) ? e.content : {};
  const cursorType = first(c.cursorType, c.cursor_type);
  // Both nestings have been reported.
  const inner = first(c.itemContent, c.item_content, isObj(c.content) ? c.content : undefined);
  const items = arr(c.items).map((it) => {
    const i = it?.item ?? it;
    return { ...it, item: { ...(isObj(i) ? i : {}), itemContent: classicItem(first(i?.itemContent, i?.item_content, i?.content), '') } };
  });
  const itemContent = cursorType ? inner : inner !== undefined || !items.length ? classicItem(inner ?? {}, entryId) : undefined;
  return { ...e, entryId, sortIndex: str(e.sortIndex) ?? str(e.sort_index), content: { ...c, cursorType, itemContent, items: items.length ? items : undefined } };
}

/** An answer of either version, in the layout ./parse reads. */
export function toClassic(json: Json, depth = 0): Json {
  if (!isObj(json) || depth > 12) return json;
  if (Array.isArray(json.instructions)) {
    return {
      ...json,
      instructions: json.instructions.map((i: Json) =>
        isObj(i) ? { ...i, type: typeOf(i) || undefined, ...(Array.isArray(i.entries) ? { entries: i.entries.map(classicEntry) } : {}), ...(i.entry ? { entry: classicEntry(i.entry) } : {}) } : i,
      ),
    };
  }
  return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, toClassic(v, depth + 1)]));
}

const LIST_KEYS: Array<[RegExp, ListKind]> = [
  [/bookmark_collection_timeline/, 'folder'],
  [/bookmark_timeline/, 'bookmark'],
  [/favorites_by_time_timeline/, 'like'],
];

export interface EmbeddedAnswer {
  json?: Json;
  /** It could not be decoded; `list` tells which of the user's lists it held, as far as its text says. */
  list?: ListKind;
  /** Where it was in the script: the same text twice is one answer. */
  text: string;
}

/**
 * Answers that the new site has written into its own page: it loads the first posts of a list with the page and never asks
 * for them again. They are JSON in a JavaScript string. Only the text is read here; nothing of it is run.
 */
export function embeddedAnswers(script: string): EmbeddedAnswer[] {
  const out: EmbeddedAnswer[] = [];
  let from = 0;
  for (;;) {
    const at = script.indexOf('"{\\"data\\":', from);
    if (at < 0) return out;
    let end = at + 1;
    while (end < script.length && script[end] !== '"') end += script[end] === '\\' ? 2 : 1;
    from = end + 1;
    const text = script.slice(at, end + 1);
    try {
      // What JavaScript allows in a string and JSON does not: \x3C and \'.
      const literal = text.replace(/\\(?:x([0-9a-fA-F]{2})|([\s\S]))/g, (m, hex: string | undefined, ch: string) => (hex ? `\\u00${hex}` : ch === "'" ? "'" : m));
      out.push({ json: JSON.parse(JSON.parse(literal)), text });
    } catch {
      out.push({ list: LIST_KEYS.find(([re]) => re.test(text))?.[1], text });
    }
  }
}

/** Put a later part of an answer where its `path` says. */
function graft(whole: Json, part: Json) {
  if (!isObj(part)) return;
  for (const p of arr(part.incremental)) graft(whole, p);
  const path = part.path;
  if (!Array.isArray(path) || !isObj(part.data)) return;
  let at = whole.data;
  // Own fields only: a path must not lead out of the answer.
  for (const k of path) at = at && typeof at === 'object' && Object.hasOwn(at, k) ? at[k] : undefined;
  if (isObj(at)) Object.assign(at, part.data);
}

/** The text of an answer as JSON. X can send one in several parts, one to a line or with headers between them; the first holds the rest. Throws when there is none. */
export function readAnswer(text: string): Json {
  try {
    return JSON.parse(text);
  } catch (err) {
    const parts: Json[] = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith('{')) continue;
      try {
        parts.push(JSON.parse(line));
      } catch {
        // Broken off: what is missing can't be told, so nothing of it counts.
        throw err;
      }
    }
    if (parts.length < 2 || !isObj(parts[0]?.data)) throw err;
    for (const p of parts.slice(1)) graft(parts[0], p);
    return parts[0];
  }
}

const SAFE_NAME = /^[A-Za-z_$][A-Za-z_$0-9]{0,40}$/;
/** A name that X's programmers gave, as opposed to data used as a key. */
export const safeName = (k: string): string => (SAFE_NAME.test(k) && !/\d{4}/.test(k) ? k : '*');

/** Short texts in an answer: names, handles and the like. */
function shortTexts(json: Json, limit = 50_000): Set<string> {
  const out = new Set<string>();
  const stack: Json[] = [json];
  for (let left = limit; stack.length && left > 0; left--) {
    const v = stack.pop();
    if (typeof v === 'string' && v.length <= 41) out.add(v.toLowerCase());
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) stack.push(v[k]);
  }
  return out;
}

/**
 * The fields of an answer with the type of each, and never what is in them: for a report that people can send. A key that is
 * also somewhere a value is data (posts by the handle of their author, say), not a name X gave.
 */
export function shapeOf(json: Json, limit = 300): string[] {
  const paths = new Set<string>();
  const texts = shortTexts(json);
  const nameOf = (k: string) => (texts.has(k.toLowerCase()) ? '*' : safeName(k));
  const walk = (v: Json, path: string, d: number) => {
    if (paths.size >= limit || d > 20) return;
    if (Array.isArray(v)) return v.slice(0, 3).forEach((x) => walk(x, `${path}[]`, d + 1));
    if (isObj(v)) return Object.keys(v).forEach((k) => walk(v[k], path ? `${path}.${nameOf(k)}` : nameOf(k), d + 1));
    paths.add(`${path}: ${v === null ? 'null' : typeof v}`);
  };
  walk(json, '', 0);
  return [...paths];
}
const SHAPE_LINE = /^[A-Za-z_$*][\w$*.[\]]{0,400}: (?:string|number|boolean|null|undefined)$/;
/** A line of `shapeOf`, as opposed to anything else a page could put in its place. */
export const isShapeLine = (v: unknown): v is string => typeof v === 'string' && SHAPE_LINE.test(v) && !/\d{4}/.test(v);
