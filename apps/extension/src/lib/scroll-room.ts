/**
 * What gets focus scrolls clear of the sticky bars (html's scroll-padding-top in globals.css). How high a view's own
 * bar is, is only known here. It is set on <html>, and never while a page is being taken down: Chrome styles the document
 * again the moment a focused element is removed, and with <html> changed by then that is the whole old page (60 ms).
 */
const root = () => document.documentElement;

let owner: object | undefined;

/** A view's own toolbar sticks under the page bar and is this many pixels high. The last view to say so counts. */
export function setStickyExtra(by: object, px: number) {
  owner = by;
  const extra = `${px}px`;
  if (root().style.getPropertyValue('--sticky-extra') !== extra) root().style.setProperty('--sticky-extra', extra);
}

/** The view is going: its toolbar no longer counts, once the page it was on is gone and unless the next one has its own. */
export function dropStickyExtra(by: object) {
  setTimeout(() => {
    if (owner !== by) return;
    owner = undefined;
    root().style.removeProperty('--sticky-extra');
  });
}

/**
 * Tab or a click into a search field in a bar: Chrome scrolls to its cursor, which globals.css cannot place (it does so
 * for every other control there), and so to the top of the page. Back to where it was, before that is painted.
 */
export function holdPageForBarFields(): () => void {
  let from: number | undefined;
  const arm = () => {
    from = window.scrollY;
    setTimeout(() => (from = undefined));
  };
  const onFocus = (e: FocusEvent) => {
    if (from === undefined || window.scrollY === from || !(e.target instanceof HTMLInputElement)) return;
    if (e.target.closest('[data-page-bar], .top-under-bar.sticky')) window.scrollTo({ top: from, behavior: 'instant' });
  };
  window.addEventListener('keydown', arm, true);
  window.addEventListener('pointerdown', arm, true);
  window.addEventListener('mousedown', arm, true);
  document.addEventListener('focusin', onFocus);
  return () => {
    window.removeEventListener('keydown', arm, true);
    window.removeEventListener('pointerdown', arm, true);
    window.removeEventListener('mousedown', arm, true);
    document.removeEventListener('focusin', onFocus);
  };
}
