/**
 * The open post as part of the browser history, so Back does what it looks like it should.
 *
 * Over the page (a phone, a small window) an open post is a history step of its own: Back closes it
 * and the page underneath is as it was. Beside the page (wide windows) it adds no step, but the entry
 * remembers it, so following an author and coming Back finds the search, the place and the post again.
 * It lives in `history.state`, next to the library's own (lib/url-state); the address does not change.
 */
import { hashPath, isLibraryHash, saveLibraryScroll } from './url-state';

const KEY = 'twtdashPost';

interface PostEntry {
  id: string;
  /** Opening it added this history step: closing it takes the step back. */
  step: boolean;
}

const raw = () => (history.state as Record<string, unknown> | null)?.[KEY];

/** The post this history entry shows. null: closed here. undefined: this entry never had one. */
export function postEntry(): PostEntry | null | undefined {
  const e = raw() as Partial<PostEntry> | null | undefined;
  if (e === undefined || e === null) return e;
  return typeof e.id === 'string' ? { id: e.id, step: !!e.step } : undefined;
}

function write(entry: PostEntry | null, method: 'pushState' | 'replaceState') {
  try {
    history[method]({ ...(history.state as object | null), [KEY]: entry }, '');
  } catch {
    /* some browsers limit how often this may be called */
  }
}

/**
 * A link that asks for one post (`#/library/all?post=123`, from the popup): this entry shows it from now on. The
 * address goes back to the view's own, so that what is read, shared or searched there later does not carry the post.
 */
export function takePostLink(): string | null {
  const [path, query] = location.hash.split('?');
  const params = new URLSearchParams(query ?? '');
  const id = params.get('post');
  if (!id || !isLibraryHash(location.hash)) return null;
  params.delete('post');
  try {
    history.replaceState({ ...(history.state as object | null), [KEY]: { id, step: false } satisfies PostEntry }, '', params.size ? `${path}?${params}` : path);
  } catch {
    /* some browsers limit how often this may be called: the post still opens */
  }
  return id;
}

export const pageOf = (hash: string) => hashPath(hash).split('/')[1] || 'home';

/** Until when a step back we asked for may still be on its way (it is not immediate). */
let leavingUntil = 0;
const leaving = () => Date.now() < leavingUntil;

/** The panel shows `id`. `docked`: beside the page, not over it. */
export function postShown(id: string, docked: boolean) {
  // The step of the post closed a moment ago is still being taken back: postPopped() does this once it is.
  if (leaving()) return;
  const entry = postEntry();
  if (docked || entry?.step) {
    if (entry?.id !== id) write({ id, step: !!entry?.step }, 'replaceState');
    return;
  }
  saveLibraryScroll();
  write(null, 'replaceState');
  // The library puts its own scroll position back, and j / k move the page under the post: the browser must not undo that.
  if (isLibraryHash(location.hash)) history.scrollRestoration = 'manual';
  write({ id, step: true }, 'pushState');
}

/** A link followed before that step back is done would be undone by it: follow it again. */
export function keepNextLink() {
  const from = location.hash;
  let next = '';
  const onPop = () => {
    if (location.hash !== from) {
      next = location.hash;
      return;
    }
    stop();
    if (next) location.hash = next;
  };
  const timer = setTimeout(() => stop(), 1000);
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('popstate', onPop);
  };
  window.addEventListener('popstate', onPop);
}

/** The panel was closed by the user (✕, Escape, the backdrop). */
export function postHidden() {
  const entry = postEntry();
  if (!entry || leaving()) return;
  if (entry.step) {
    leavingUntil = Date.now() + 1000;
    keepNextLink();
    history.back();
  } else write(null, 'replaceState');
}

/** Back or Forward within a page: what the panel should show now. undefined: leave it as it is. */
export function postPopped(showing: string | null, docked: boolean): string | null | undefined {
  const wasLeaving = leaving();
  leavingUntil = 0;
  const entry = postEntry();
  if (wasLeaving && showing) {
    // Another post was opened in the meantime.
    postShown(showing, docked);
    return undefined;
  }
  // The list may have moved with j / k while the post was open.
  if (entry === null) saveLibraryScroll();
  if (entry) return entry.id;
  // A link followed while a post is open beside the page keeps it open.
  return entry === undefined && docked ? undefined : null;
}
