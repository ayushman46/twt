/**
 * Search from the browser's address bar: "tw", a space, then words (the `omnibox` key in the manifest).
 *
 * The browser may have stopped the background, so nothing is ready when the first letter comes. Enter works at once: it
 * only needs what was typed. The posts under it come once the library has been read, which happens when "tw " is typed
 * and is kept until the search is over. Nothing is read before that, and nothing leaves the browser.
 */
import { browser } from 'wxt/browser';
import { loadOverlayStrings, ot } from '@/entrypoints/x-bridge.content/overlay';
import { overlayStringsItem } from '@/i18n/overlay-en';
import { wellFormed } from './captured';
import { db } from './db';
import { everyPost } from './journal';
import { applyOperators, isEmptyQuery, mayRelate, parseQuery, withoutUnfinished } from './query';
import { listed, SearchIndex } from './scan-search';
import type { Bookmark, Category, Collection } from './types';
import { withLibraryAddress } from './url-state';

/** Rows under the first one; browsers show about this many. */
const MAX_POSTS = 5;
/** Letters of a post in a row, and of these at most so many before the word that was looked for. */
const ROOM = 100;
const LEAD_IN = 24;
/** Several letters typed quickly are one search. */
const PAUSE_MS = 60;
/** A library left in memory by a search that ended without a word (the window was closed, say). */
const KEEP_MS = 60_000;

export interface Suggestion {
  /** What the browser puts in the address bar when the row is chosen, and hands back on Enter. */
  content: string;
  description: string;
}

/** On one line, without what XML does not allow or nobody can see (direction marks could turn the row around). */
export const plainLine = (s: string) =>
  s
    .replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\uffff]|\p{Surrogate}/gu, '')
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .trim();

const XML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** Chrome and those built on it read a description as XML and refuse one that is not; Firefox shows it as it is. */
const inXml = (s: string) => s.replace(/[&<>"']/g, (c) => XML[c]!);
const text = (s: string, xml: boolean) => (xml ? inXml(plainLine(s)) : plainLine(s));

/** The words of the post around the first of `words`. */
function excerpt(b: Bookmark, words: readonly string[]): string {
  const line = plainLine([b.text, b.article?.title, b.card?.title, b.quoted?.text].filter(Boolean).join(' ').replace(/https?:\/\/\S+/g, ' '));
  const lower = line.toLowerCase();
  const at = Math.min(...words.map((w) => lower.indexOf(w.toLowerCase())).filter((i) => i >= 0), Infinity);
  let from = 0;
  if (at !== Infinity && at > ROOM - LEAD_IN) {
    const space = line.indexOf(' ', at - LEAD_IN);
    from = space >= 0 && space < at ? space + 1 : at - LEAD_IN;
  }
  // By whole characters: half an emoji is not allowed in XML.
  const letters = [...line.slice(from).replace(/^[\udc00-\udfff]/, '')];
  return `${from ? '… ' : ''}${letters.slice(0, ROOM).join('').trim()}${letters.length > ROOM ? '…' : ''}`;
}

/** The post's own address: readable in the address bar, and all that is needed to find it again. */
const contentOf = (b: Bookmark) => `https://x.com/${/^\w{1,20}$/.test(b.author.handle) ? b.author.handle : 'i'}/status/${b.id}`;
const POST = /^https:\/\/(?:x|twitter)\.com\/\w{1,20}\/status\/([\w-]{1,40})$/;

export function suggestionFor(b: Bookmark, words: readonly string[], xml: boolean): Suggestion {
  const who = text(b.author.name, xml) || text(`@${b.author.handle}`, xml);
  const said = excerpt(b, words);
  return { content: contentOf(b), description: !said ? who : xml ? `${inXml(said)} <dim>· ${who}</dim>` : `${said} · ${who}` };
}

/** Where Enter leads: the library with this search; with the post open when a row was chosen. */
export function placeFor(content: string, typed: string, saved: boolean): string {
  const id = POST.exec(content.trim())?.[1];
  // An address typed by hand is no search: it would leave the library behind the post empty.
  const q = (id && saved ? (POST.test(typed) ? '' : typed) : content).trim();
  const hash = withLibraryAddress('#/library/all', { q, sort: 'saved' });
  return id && saved ? `${hash}${hash.includes('?') ? '&' : '?'}post=${id}` : hash;
}

/** The library as the Library page searches it: the same operators, the same words, the same order. */
export class BarSearch {
  private index = new SearchIndex();
  private byId: Map<string, Bookmark>;
  constructor(
    private posts: Bookmark[],
    private categories: Category[],
    private collections: Collection[],
    names: Record<string, string | undefined> = {},
  ) {
    this.byId = new Map(posts.map((b) => [b.id, b]));
    const cat = new Map(categories.map((c) => [c.id, `${c.name} ${(c.builtin && names[`cat.${c.id}`]) || ''}`]));
    const col = new Map(collections.map((c) => [c.id, c.name]));
    this.index.sync(posts, { key: '', of: (b) => [cat.get(b.category) ?? '', ...b.collections.map((id) => col.get(id) ?? '')].join(' ') });
  }

  find(typed: string, max = MAX_POSTS): Bookmark[] {
    const pq = parseQuery(withoutUnfinished(typed));
    if (isEmptyQuery(pq)) return [];
    const hits = pq.text.trim() ? this.index.search(pq.text, { related: mayRelate(pq) }) : undefined;
    const list = hits ? [...hits.keys(), ...hits.weaker.keys()].flatMap((id) => this.byId.get(id) ?? []) : this.posts;
    const all = applyOperators(list, pq, { categories: this.categories, collections: this.collections, matchText: (words) => this.index.search(words, { related: false }) });
    const { posts: found, scores } = hits ? listed(all, hits) : { posts: all, scores: undefined };
    return [...found].sort((a, b) => (scores ? scores.get(b.id)! - scores.get(a.id)! : 0) || b.savedAt - a.savedAt).slice(0, max);
  }
}

async function readLibrary(): Promise<BarSearch> {
  const [rows, categories, collections, strings] = await Promise.all([everyPost(), db.categories.toArray(), db.collections.toArray(), overlayStringsItem.getValue().catch(() => null)]);
  // The Library page leaves the archive out; a row an old version stored broken must not stop the search.
  return new BarSearch(rows.filter((b) => !b.archived && wellFormed(b)), categories, collections, strings?.strings);
}

/** `open` shows a place in the dashboard, in the tab the browser says. `xml`: how this browser reads descriptions. */
export function listenToAddressBar(open: (hash: string, where: 'here' | 'newTab' | 'behind') => Promise<unknown>, xml = !import.meta.env.FIREFOX): void {
  const bar = browser.omnibox as typeof browser.omnibox | undefined;
  // Firefox for Android has no such thing.
  if (!bar) return;
  let library: Promise<BarSearch> | undefined;
  let forget: ReturnType<typeof setTimeout> | undefined;
  let typed = '';

  const read = () => {
    clearTimeout(forget);
    forget = setTimeout(done, KEEP_MS);
    if (!library) {
      const reading = (library = readLibrary());
      // Asked for again with the next letter.
      reading.catch(() => library === reading && (library = undefined));
    }
    return library;
  };
  const done = () => {
    clearTimeout(forget);
    library = undefined;
    typed = '';
  };
  /** The row that is always there. */
  const first = async (q: string) => {
    const [, posts] = await Promise.all([loadOverlayStrings(), db.bookmarks.limit(1).count().catch(() => 1)]);
    if (q !== typed) return;
    const row = !posts ? ot('overlay.barEmpty') : q ? ot('overlay.barSearch', { query: q }) : ot('overlay.searchYours');
    await bar.setDefaultSuggestion({ description: text(row, xml) });
  };
  const quietly = (job: Promise<unknown>) => void job.catch((err: unknown) => console.error('[twtdash] address bar', err));

  bar.onInputStarted.addListener(() => {
    typed = '';
    quietly(first(''));
    quietly(read());
  });
  bar.onInputChanged.addListener((input, suggest) => {
    const q = input.trim();
    typed = q;
    quietly(first(q));
    if (!q) return suggest([]);
    quietly(
      (async () => {
        const [search] = await Promise.all([read(), new Promise((r) => setTimeout(r, PAUSE_MS))]);
        // Another letter came: its own answer is on the way.
        if (q !== typed) return;
        const { highlight } = parseQuery(q);
        suggest(search.find(q).map((b) => suggestionFor(b, highlight, xml)));
      })(),
    );
  });
  bar.onInputCancelled?.addListener(done);
  bar.onInputEntered.addListener((content, disposition) => {
    const q = typed;
    done();
    quietly(
      (async () => {
        const id = POST.exec(content.trim())?.[1];
        const saved = !!id && !!(await db.bookmarks.get(id).catch(() => undefined));
        // With nothing saved yet Home is the page that brings the bookmarks in.
        const empty = !(await db.bookmarks.limit(1).count().catch(() => 1));
        await open(empty ? '#/home' : placeFor(content, q, saved), disposition === 'newForegroundTab' ? 'newTab' : disposition === 'newBackgroundTab' ? 'behind' : 'here');
      })(),
    );
  });
}
