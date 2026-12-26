/**
 * Data that came through the x.com page. Any script there can post messages that look like ours, so
 * nothing is stored as it arrives: a post is rebuilt from the fields we know, each of the right type,
 * with addresses that can only lead where a post's addresses lead.
 */
import { domainOf, isBlankPost, placeOf, snowflakeToMs, tweetUrl, type TimelineTweet, type XFolder } from './parse';
import type { Author, LinkCard, LinkRef, Media, Metrics, Poll, TweetData } from './types';

type Row = Record<string, unknown>;

const MAX_TEXT = 100_000;
const MAX_SHORT = 5_000;
const MAX_LIST = 200;
const MAX_POSTS = 1_000;

const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isTime = (v: unknown): v is number => isNum(v) && Math.abs(v) <= 8.64e15;
export const isPostId = (v: unknown): v is string => typeof v === 'string' && /^\d{1,20}$/.test(v);

const str = (v: unknown, max = MAX_SHORT): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown): number | undefined => (isNum(v) ? v : undefined);
const list = <T>(v: unknown, read: (x: unknown) => T | undefined): T[] =>
  Array.isArray(v) ? v.slice(0, MAX_LIST).map(read).filter((x): x is T => x !== undefined) : [];

function parsed(v: unknown): URL | undefined {
  try {
    return typeof v === 'string' && v.length <= MAX_SHORT ? new URL(v) : undefined;
  } catch {
    return undefined;
  }
}

/** Pictures and videos are loaded when the library is shown: only from X's own media servers. */
function mediaUrl(v: unknown): string | undefined {
  const u = parsed(v);
  return u?.protocol === 'https:' && /(^|\.)twimg\.com$/.test(u.hostname) ? (v as string) : undefined;
}

function webUrl(v: unknown): string | undefined {
  const u = parsed(v);
  return u?.protocol === 'https:' || u?.protocol === 'http:' ? (v as string) : undefined;
}

function cleanAuthor(v: unknown): Author {
  const a = isRow(v) ? v : {};
  const handle = str(a.handle) ?? '';
  return {
    id: str(a.id) ?? '',
    name: str(a.name) ?? '',
    handle: /^\w{1,20}$/.test(handle) ? handle : '',
    avatar: mediaUrl(a.avatar) ?? '',
    verified: a.verified === true,
    followers: num(a.followers),
  };
}

function cleanMedia(v: unknown): Media | undefined {
  if (!isRow(v)) return undefined;
  const url = mediaUrl(v.url);
  if (!url || (v.type !== 'photo' && v.type !== 'video' && v.type !== 'gif')) return undefined;
  return { type: v.type, url, width: num(v.width), height: num(v.height), alt: str(v.alt), videoUrl: mediaUrl(v.videoUrl), durationMs: num(v.durationMs) };
}

function cleanLink(v: unknown): LinkRef | undefined {
  const url = isRow(v) ? webUrl(v.url) : undefined;
  return url ? { url, display: str((v as Row).display) ?? url, domain: domainOf(url) } : undefined;
}

function cleanCard(v: unknown): LinkCard | undefined {
  const url = isRow(v) ? webUrl(v.url) : undefined;
  if (!url) return undefined;
  const c = v as Row;
  return { url, title: str(c.title), description: str(c.description), image: mediaUrl(c.image), domain: str(c.domain) };
}

function cleanPoll(v: unknown): Poll | undefined {
  if (!isRow(v)) return undefined;
  const options = list(v.options, (o) => (isRow(o) && typeof o.label === 'string' ? { label: str(o.label)!, votes: num(o.votes) ?? 0 } : undefined));
  return options.length ? { options, endsAt: isTime(v.endsAt) ? v.endsAt : undefined } : undefined;
}

function cleanMetrics(v: unknown): Metrics {
  const m = isRow(v) ? v : {};
  const count = (k: keyof Metrics) => num(m[k]) ?? 0;
  return { likes: count('likes'), retweets: count('retweets'), replies: count('replies'), quotes: count('quotes'), views: count('views'), bookmarks: count('bookmarks') };
}

/** Whether a post has the parts that every screen relies on. */
export function wellFormed(v: unknown): v is TweetData {
  if (!isRow(v) || typeof v.text !== 'string' || !isTime(v.createdAt) || !isRow(v.author) || !isRow(v.metrics)) return false;
  const { author, metrics } = v;
  return (
    ['name', 'handle', 'avatar'].every((k) => typeof author[k] === 'string') &&
    Object.values(metrics).every((n) => n === undefined || isNum(n)) &&
    ['media', 'links', 'hashtags', 'mentions'].every((k) => Array.isArray(v[k]))
  );
}

/** The post again, from known fields only; one of the wrong type reads as empty. */
export function rebuildTweet(t: Row): TweetData {
  const id = String(t.id);
  const author = cleanAuthor(t.author);
  const q = isRow(t.quoted) && isPostId(t.quoted.id) ? t.quoted : undefined;
  const by = cleanAuthor(q?.author);
  const article = isRow(t.article) && typeof t.article.title === 'string' ? t.article : undefined;
  const text = (v: unknown) => str(v) ?? '';
  return {
    id,
    // Made here, never taken over: a post must open the post.
    url: tweetUrl(author.handle, id),
    text: str(t.text, MAX_TEXT) ?? '',
    lang: str(t.lang) ?? 'und',
    createdAt: isTime(t.createdAt) ? t.createdAt : (snowflakeToMs(id) ?? 0),
    author,
    media: list(t.media, cleanMedia),
    links: list(t.links, cleanLink),
    hashtags: list(t.hashtags, (h) => str(h)),
    mentions: list(t.mentions, (m) => str(m)),
    card: cleanCard(t.card),
    poll: cleanPoll(t.poll),
    quoted: q && {
      id: q.id as string,
      url: tweetUrl(by.handle, q.id as string),
      text: str(q.text, MAX_TEXT) ?? '',
      createdAt: isTime(q.createdAt) ? q.createdAt : 0,
      author: by,
      media: list(q.media, cleanMedia),
    },
    article: article && { title: text(article.title), preview: str(article.preview), cover: mediaUrl(article.cover) },
    metrics: cleanMetrics(t.metrics),
    isReply: t.isReply === true,
    replyTo: str(t.replyTo),
    conversationId: str(t.conversationId),
    isNote: t.isNote === true,
  };
}

/** A captured post that may be stored, or undefined. One with nothing in it is a post we failed to read, not an empty one. */
export function readTweet(v: unknown): TweetData | undefined {
  const tweet = wellFormed(v) && isPostId(v.id) ? rebuildTweet(v as unknown as Row) : undefined;
  return tweet && !isBlankPost(tweet) ? tweet : undefined;
}

/** A position in the future would make every later quick sync stop too early. */
function readSortIndex(v: unknown): string | undefined {
  if (typeof v !== 'string' || !/^\d{1,20}$/.test(v)) return undefined;
  return v.length >= 15 && placeOf(v) === undefined ? undefined : v;
}

/** The posts of a page that may be stored. A bad one is left out alone. */
export function readTimelineTweets(v: unknown): TimelineTweet[] {
  const out: TimelineTweet[] = [];
  for (const x of Array.isArray(v) ? v.slice(0, MAX_POSTS) : []) {
    const tweet = isRow(x) ? readTweet(x.tweet) : undefined;
    if (tweet) out.push({ tweet, sortIndex: readSortIndex((x as Row).sortIndex) });
  }
  return out;
}

export const isFolderId = (v: unknown): v is string => typeof v === 'string' && /^[\w=+/:.-]{1,200}$/.test(v);

export function readFolders(v: unknown): XFolder[] {
  return list(v, (f) => (isRow(f) && isFolderId(f.id) && typeof f.name === 'string' ? { id: f.id, name: str(f.name)! } : undefined));
}
