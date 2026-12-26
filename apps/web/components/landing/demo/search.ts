import { isFiller, SearchIndex, tokenize } from "./engine";
import { fold, type DemoPost, type Term } from "./mark";

type Index = InstanceType<typeof SearchIndex>;

/**
 * The home page demo's search is the extension's own, bundled into engine.js by
 * `node tests/demo-search.mjs --write`. This file only hands it the sample posts
 * and asks it which of their words to mark.
 */
export interface DemoIndex {
  posts: Index;
  /** Every word of the posts and category names as a post of its own: searching these for a typed word gives all the words that match it. */
  words: Index;
}

const WORDS = /[\p{L}\p{M}\p{N}]+/gu;

/** A post as the extension's search reads it. */
const row = (id: string, text: string, label: string, p?: DemoPost) => ({
  id,
  text,
  label,
  author: { name: p?.name ?? "", handle: p?.handle ?? "" },
  tags: p?.tags ?? [],
  note: "",
  card: { title: p?.title, description: p?.more },
  links: [],
  media: [],
});

function indexOf(rows: Array<ReturnType<typeof row>>): Index {
  const index = new SearchIndex();
  index.sync(rows, { key: "label", of: (b: { label: string }) => b.label });
  return index;
}

const wordsOf = (texts: string[]): string[] => [...new Set(texts.flatMap((t) => fold(t).match(WORDS) ?? []))];

export function indexPosts(posts: DemoPost[], categories: Record<string, string>): DemoIndex {
  const shown = wordsOf(posts.flatMap((p) => [p.text, p.name, p.title ?? "", ...p.tags]));
  return {
    posts: indexOf(posts.map((p) => row(p.id, p.text, categories[p.category] ?? "", p))),
    // A category's name is a label here too: the search looks for less in those.
    words: indexOf([...shown.map((w) => row(w, w, "")), ...wordsOf(Object.values(categories)).map((w) => row(w, "", w))]),
  };
}

/** Posts matching the query, best first; `partial` when none has every word. `terms` are the words to mark in them. */
export function search(posts: DemoPost[], index: DemoIndex, query: string): { posts: DemoPost[]; terms: Term[]; partial?: boolean } {
  const typed: string[] = [...new Set<string>(tokenize(query) as string[])];
  if (!typed.length) return { posts, terms: [] };
  const hits = index.posts.search(query);
  const told = typed.filter((t) => !isFiller(t));
  const terms = (told.length ? told : typed).map((text): Term => {
    const fixed = hits.corrections.find((c: { typed: string; used: string[] }) => c.typed === text);
    if (fixed) return { text, alts: fixed.used };
    const same = index.words.search(text);
    // Not in the posts: what it finds is only a guess, and the search above did not go by it.
    return { text, alts: same.corrections.length ? [] : [...same.keys()] };
  });
  // Other forms the search found, also those of a corrected word and those written as two ("cheat sheet").
  terms[0]!.alts = [...new Set([...terms[0]!.alts, ...hits.also])];
  return {
    posts: posts.filter((p) => hits.has(p.id)).sort((a, b) => hits.get(b.id)! - hits.get(a.id)!),
    terms,
    partial: hits.partial,
  };
}

export { markWords, type DemoPost, type Term } from "./mark";
