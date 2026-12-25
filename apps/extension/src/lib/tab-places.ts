/**
 * Where each screen was left, for the phone's tab bar: its tab brings back the address (the library's view
 * and search) and the scroll position. A tab opened for the first time, or a screen reached by a link, starts
 * at its top. Back and Forward are the browser's (and lib/url-state's for the library), not ours.
 */
import { pageOf } from './post-history';
import { isLibraryHash, placeLibraryEntry, restoreScroll } from './url-state';
import { navigate, type Page } from '@/hooks/route';

const places = new Map<string, { hash: string; y: number }>();
/** The scroll position the next screen should open at. null: not ours to say. */
let next: number | null = null;

function remember() {
  places.set(pageOf(location.hash), { hash: location.hash, y: Math.round(window.scrollY) });
}

/** Note where a screen is as it is left, however that happens. Without the Navigation API only the tabs themselves do. */
export function watchPlaces(): () => void {
  const nav = (window as { navigation?: EventTarget }).navigation;
  const onNavigate = (e: Event) => {
    const { navigationType, destination } = e as Event & { navigationType?: string; destination?: { url: string } };
    remember();
    const leaves = !!destination && pageOf(new URL(destination.url).hash) !== pageOf(location.hash);
    if (leaves) next = navigationType === 'traverse' ? null : 0;
  };
  nav?.addEventListener('navigate', onNavigate);
  return () => nav?.removeEventListener('navigate', onNavigate);
}

/** A tab was pressed: another screen opens where it was left; the current one goes to its top, and from there to its first view. */
export function openTab(page: Page, home: string) {
  remember();
  if (pageOf(location.hash) === page) {
    const y = window.scrollY;
    if (y < 2) return navigate(home);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // A long way up is a jump: a virtual list would have to draw everything it flies past.
    return window.scrollTo({ top: 0, behavior: calm || y > 3 * window.innerHeight ? 'instant' : 'smooth' });
  }
  const place = places.get(page);
  navigate(place?.hash ?? home);
  next = place?.y ?? 0;
  // The library puts its own entries back in place: give this one the position, as if Back had led here.
  if (place?.y && isLibraryHash(location.hash)) placeLibraryEntry(place.y);
}

/** Call once a new screen has rendered. Returns a cancel function when a position is on its way. */
export function takePlace(): (() => void) | undefined {
  const y = next;
  next = null;
  if (y === null || isLibraryHash(location.hash)) return undefined;
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (!y) return undefined;
  // Not while placeholders stand above it: what replaces them is taller, and would push the page on. A slow one is not waited for.
  let tries = 0;
  return restoreScroll(y, () => tries++ > 40 || !document.querySelector('main .skeleton'));
}
