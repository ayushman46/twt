/**
 * The menu (a phone's sheet, a small window's drawer) as a history step of its own, so Back closes it and
 * the page underneath stays. Like an open post (lib/post-history) it lives in `history.state`; the address
 * does not change. A link followed from the menu takes the step's place (`navigate`), so Back from there
 * returns to the page, not to a closed menu.
 */
import { keepNextLink } from './post-history';

const KEY = 'twtdashMenu';

/** This history entry is the open menu's step. */
export const onMenuStep = () => !!(globalThis.history?.state as Record<string, unknown> | null)?.[KEY];

export function menuShown() {
  if (onMenuStep()) return;
  try {
    history.pushState({ ...(history.state as object | null), [KEY]: true }, '');
  } catch {
    /* some browsers limit how often this may be called */
  }
}

/** Closed by anything but Back or a link: take the step back. */
export function menuHidden() {
  if (!onMenuStep()) return;
  keepNextLink();
  history.back();
}
