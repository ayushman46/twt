/**
 * Selecting posts on a phone as a step of the browser history: Back leaves the selection first, and the
 * library only after that. The step lives in `history.state`, next to the library's own (lib/url-state) and
 * the open post's (lib/post-history); the address does not change.
 */
import { keepNextLink, postEntry } from './post-history';
import { isLibraryHash, saveLibraryScroll } from './url-state';

const KEY = 'twtdashSelect';

/** The address the step was added to. A search typed while selecting changes it, and the step is then a real one: the library before that search. */
const from = (): string | undefined => {
  const hash = (history.state as Record<string, unknown> | null)?.[KEY];
  return typeof hash === 'string' ? hash : undefined;
};

/** The entry on screen, as far as we know, is the selection's step. */
let onStep = false;
/** A step back we asked for is on its way (it is not immediate), and the moment it lands. */
let leaving = false;
let ours = false;

function write(value: string | undefined, method: 'pushState' | 'replaceState') {
  try {
    history[method]({ ...(history.state as object | null), [KEY]: value }, '');
  } catch {
    /* some browsers limit how often this may be called */
  }
  onStep = from() !== undefined;
}

function add() {
  saveLibraryScroll();
  // The page stays where it is when the step is taken back, also after scrolling while selecting.
  history.scrollRestoration = 'manual';
  write(location.hash, 'pushState');
}

/** Take the step back, if this entry is one. */
function drop() {
  const hash = from();
  // A post opened on top of the selection has a step of its own: this one goes when that one has.
  if (hash === undefined || leaving || postEntry()?.step) return;
  if (hash !== location.hash) return write(undefined, 'replaceState');
  leaving = true;
  const onPop = () => {
    if (location.hash !== hash) return;
    stop();
    ours = true;
    setTimeout(() => (ours = false));
  };
  const stop = () => {
    clearTimeout(timer);
    leaving = false;
    window.removeEventListener('popstate', onPop, true);
  };
  const timer = setTimeout(stop, 1000);
  window.addEventListener('popstate', onPop, true);
  keepNextLink();
  history.back();
}

/** Selecting started or ended, or the library has just opened. */
export function selectingChanged(selecting: boolean, phone: boolean) {
  if (!selecting) drop();
  else if (phone && !leaving && from() === undefined && isLibraryHash(location.hash)) add();
}

/** The history moved. True when that took the selection's step back: the selection has to end. */
export function selectPopped(selecting: boolean, phone: boolean): boolean {
  const left = onStep && from() === undefined;
  onStep = from() !== undefined;
  if (onStep) {
    // Nothing is selected here any more (another screen in between, a reload): the step would do nothing.
    if (!selecting) drop();
    return false;
  }
  if (!left) return false;
  // The entry below keeps the place the list was scrolled to meanwhile.
  saveLibraryScroll();
  if (ours && selecting) {
    // Something was selected again while our own step back was on its way.
    selectingChanged(true, phone);
    return false;
  }
  return selecting;
}
