/**
 * The library's search and sort live in the address: `#/library/all?q=agents&sort=likes`.
 *
 * The address is the state: a library link without `q` shows that view unfiltered. Typing rewrites
 * the current history entry (`replaceState`), so Back never steps through keystrokes; following an
 * author or a hashtag is a step of its own (`followSearch`). Each library
 * entry also remembers its scroll position in `history.state`, so coming Back to it (or reloading)
 * shows the same search at the same place. The sort order is a preference: a link that does not
 * name one keeps the order in use.
 */
import { isSortKey, type SortKey } from './query';

export interface LibraryAddress {
  q: string;
  sort: SortKey;
}

interface SavedEntry extends LibraryAddress {
  /** The hash without its query, to tell a library entry from one that was navigated over. */
  path: string;
  y: number;
}

const STATE_KEY = 'twtdash';
const DEFAULT_SORT: SortKey = 'saved';

/** The hash without `?…`. */
export const hashPath = (hash: string) => hash.split('?')[0] ?? '';

export const isLibraryHash = (hash: string) => /^#\/library(\/|$)/.test(hashPath(hash));

/** `hash` with the search and sort as its query. An empty search and the default sort are left out. */
export function withLibraryAddress(hash: string, { q, sort }: LibraryAddress): string {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (sort !== DEFAULT_SORT) params.set('sort', sort);
  const query = params.toString();
  return query ? `${hashPath(hash)}?${query}` : hashPath(hash);
}

/** The search and sort a library link asks for. A missing or unknown value is left out. */
export function readLibraryAddress(hash: string): Partial<LibraryAddress> {
  const params = new URLSearchParams(hash.split('?')[1] ?? '');
  const out: Partial<LibraryAddress> = {};
  const q = params.get('q');
  if (q !== null) out.q = q;
  const sort = params.get('sort');
  if (isSortKey(sort)) out.sort = sort;
  return out;
}

function savedEntry(): SavedEntry | null {
  const s = (history.state as Record<string, unknown> | null)?.[STATE_KEY] as Partial<SavedEntry> | undefined;
  if (!s || typeof s.q !== 'string' || !isSortKey(s.sort) || s.path !== hashPath(location.hash)) return null;
  return { q: s.q, sort: s.sort, path: s.path, y: typeof s.y === 'number' ? s.y : 0 };
}

function replaceEntry(entry: SavedEntry, url?: string) {
  try {
    history.replaceState({ ...(history.state as object | null), [STATE_KEY]: entry }, '', url);
  } catch {
    /* some browsers limit how often the address may change; the next write catches up */
  }
}

/** Put the current search and sort in the address of this history entry (never a new entry). */
export function writeLibraryAddress(address: LibraryAddress) {
  if (!isLibraryHash(location.hash)) return;
  const url = withLibraryAddress(location.hash, address);
  const prev = savedEntry();
  if (prev && prev.q === address.q && prev.sort === address.sort && url === location.hash) return;
  replaceEntry({ ...address, path: hashPath(location.hash), y: prev?.y ?? 0 }, url);
}

/** Remember how far this library entry is scrolled. */
export function saveLibraryScroll() {
  const entry = savedEntry();
  if (!entry || restoring || !isLibraryHash(location.hash)) return;
  const y = Math.round(window.scrollY);
  if (y !== entry.y) replaceEntry({ ...entry, y });
}

/** Give the library entry just opened by its link a scroll position, as if it had been there before. */
export function placeLibraryEntry(y: number) {
  const { q = '', sort = DEFAULT_SORT } = readLibraryAddress(location.hash);
  replaceEntry({ q, sort, path: hashPath(location.hash), y });
}

/** Show this search in the view we are in, as a new history entry: Back returns to the search, the place and the post it was followed from. */
export function followSearch(address: LibraryAddress) {
  // The position is saved a moment after scrolling stops: don't lose it by leaving sooner.
  saveLibraryScroll();
  const hash = withLibraryAddress(location.hash, address);
  if (hash !== location.hash) location.hash = hash;
}

let pendingScroll: number | null = null;
/** On the way back to a saved position: the page is still at its top, which is not where the entry was. */
let restoring = false;

/** The scroll position to restore for the entry just navigated to (once). */
export function takePendingScroll(): number | null {
  const y = pendingScroll;
  pendingScroll = null;
  return y;
}

let changing = false;

/** The search and sort being set right now come from the address (a link, Back, Forward), not from the reader's hands. */
export const addressChanging = () => changing;

/**
 * What the address says the library should show: a history entry we wrote (Back, Forward, reload)
 * wins, including its scroll position; otherwise the link's own `?q=&sort=` (no `q` is no search).
 * `preferLink` is for a link opened again on top of the entry it already made.
 */
export function readLibraryEntry({ preferLink = false } = {}): { q: string; sort?: SortKey } | null {
  // Only the entry being opened may move the page: a position nobody took must not reach the next view.
  pendingScroll = null;
  if (!isLibraryHash(location.hash)) return null;
  // The caller puts what this returns in the store before it does anything else.
  changing = true;
  queueMicrotask(() => (changing = false));
  const link = readLibraryAddress(location.hash);
  const entry = savedEntry();
  if (entry && !(preferLink && (link.q !== undefined || link.sort !== undefined))) {
    pendingScroll = entry.y > 0 ? entry.y : null;
    return { q: entry.q, sort: entry.sort };
  }
  return { q: link.q ?? '', sort: link.sort };
}

/**
 * Scroll back to `y` once the page is tall enough for it (results are still mounting right after a
 * navigation) and `ready`: laid out as it was when `y` was saved, with the post that was open beside it.
 * Gives up after a few seconds, or as soon as the user scrolls, types or taps. Returns a cancel function.
 */
export function restoreScroll(y: number, ready: () => boolean = () => true, frames = 300): () => void {
  let raf = 0;
  let left = frames;
  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  restoring = true;
  const stop = () => {
    restoring = false;
    cancelAnimationFrame(raf);
    for (const e of events) window.removeEventListener(e, stop, true);
  };
  const step = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if ((max >= y - 1 && ready()) || left-- <= 0) {
      window.scrollTo({ top: Math.max(0, Math.min(y, max)) });
      stop();
      return;
    }
    raf = requestAnimationFrame(step);
  };
  for (const e of events) window.addEventListener(e, stop, { capture: true, passive: true });
  raf = requestAnimationFrame(step);
  return stop;
}
