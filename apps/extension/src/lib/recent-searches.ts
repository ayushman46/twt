/**
 * The last few searches made in the library, newest first: `twtdash:recent-searches`, on this computer only. Not in a
 * backup. "Delete everything" removes them (lib/wipe-signal).
 */
import { onWipe } from './wipe-signal';

export const RECENT_KEY = 'twtdash:recent-searches';
const MAX = 5;
/** One letter is not a search yet, and a pasted page is no search to come back to. */
const MIN_LENGTH = 2;
const MAX_LENGTH = 200;

const NONE: readonly string[] = [];
let known: readonly string[] | null = null;
const listeners = new Set<() => void>();

const tidy = (q: unknown) => (typeof q === 'string' ? q.replace(/\s+/g, ' ').trim() : '');
const sameAs = (a: string) => {
  const key = a.toLowerCase();
  return (b: string) => b.toLowerCase() === key;
};

function read(): readonly string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    if (!Array.isArray(list)) return NONE;
    const out: string[] = [];
    for (const q of list.map(tidy)) if (q.length >= MIN_LENGTH && q.length <= MAX_LENGTH && !out.some(sameAs(q))) out.push(q);
    return out.slice(0, MAX);
  } catch {
    return NONE;
  }
}

function put(list: readonly string[]) {
  known = list;
  try {
    if (list.length) localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    else localStorage.removeItem(RECENT_KEY);
  } catch {
    /* storage blocked or full: remembered until the tab closes */
  }
  for (const l of listeners) l();
}

/** For useSyncExternalStore: the same array until something changes. */
export const recentSearches = (): readonly string[] => (known ??= read());

export function subscribeRecent(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A search somebody meant: Enter, a result opened, or the field left. */
export function rememberSearch(query: string) {
  const q = tidy(query);
  const length = [...q].length;
  if (length < MIN_LENGTH || q.length > MAX_LENGTH) return;
  let list = recentSearches();
  if (list[0] === q) return;
  // The same word typed further ("rus", then "rust") is one search. "ai", then "ai agents", are two.
  if (list[0] && q.toLowerCase().startsWith(list[0].toLowerCase()) && /^[\p{L}\p{M}\p{N}]/u.test(q.slice(list[0].length))) list = list.slice(1);
  put([q, ...list.filter((x) => !sameAs(q)(x))].slice(0, MAX));
}

export const clearRecentSearches = () => put(NONE);

onWipe(clearRecentSearches);
// Another tab searched, or cleared them.
globalThis.window?.addEventListener('storage', (e) => {
  if (e.key !== RECENT_KEY && e.key !== null) return;
  known = null;
  for (const l of listeners) l();
});
