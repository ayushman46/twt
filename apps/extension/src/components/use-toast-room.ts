import { useEffect } from 'react';

/** Sonner's own numbers: 356px wide at the right edge, the whole width up to 600px. */
const TOAST_WIDTH = 356;
const FULL_WIDTH = 600;
/** Room for a toast with a title, two lines and a button. */
const TOAST_HEIGHT = 112;
const GAP = 12;
/** What a page docks to the bottom of the sheet, and the field you type in where it is not docked. */
const CONTROLS = 'main .sticky.bottom-page, main form:has(textarea), main textarea';

/**
 * Keeps toasts (and their Undo) clear of the controls at the bottom of a page: Recall's answers, Ask's field.
 * --toast-bottom follows the real place of whatever is there. The bulk bar does the same for itself.
 */
export function useToastRoom(on: boolean) {
  useEffect(() => {
    const main = document.getElementById('main');
    if (!on || !main) return;
    const root = document.documentElement;
    let raf = 0;
    let set = 0;
    const sizes = new ResizeObserver(() => schedule());
    const measure = () => {
      raf = 0;
      const h = window.innerHeight;
      const w = root.clientWidth;
      const right = w <= FULL_WIDTH ? 0 : 24;
      const bar = document.querySelector<HTMLElement>('[data-tab-bar]')?.offsetHeight;
      const rest = bar ? bar + GAP : 24;
      let bottom = rest;
      const boxes = [...document.querySelectorAll<HTMLElement>(CONTROLS)].map((el) => (sizes.observe(el), el.getBoundingClientRect())).filter((r) => r.height > 0 && (right === 0 || r.right > w - right - TOAST_WIDTH - GAP));
      // From the lowest up: a field that is out of the way at first may not be once the toast has moved.
      for (const r of boxes.sort((a, b) => b.top - a.top)) {
        if (r.top < h - bottom + GAP && r.bottom > h - bottom - TOAST_HEIGHT) bottom = Math.max(bottom, h - r.top + GAP);
      }
      bottom = Math.round(Math.min(bottom, h - TOAST_HEIGHT));
      if (bottom === set) return;
      set = bottom;
      if (bottom > rest) root.style.setProperty('--toast-bottom', `${bottom}px`);
      else root.style.removeProperty('--toast-bottom');
    };
    const schedule = () => {
      raf ||= requestAnimationFrame(measure);
    };
    sizes.observe(main);
    const parts = new MutationObserver(schedule);
    parts.observe(main, { childList: true, subtree: true });
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      cancelAnimationFrame(raf);
      sizes.disconnect();
      parts.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      root.style.removeProperty('--toast-bottom');
    };
  }, [on]);
}
