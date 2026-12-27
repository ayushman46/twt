/**
 * The docked reading pane: on a wide window (1280px and up) an open post splits the sheet instead of
 * covering it. The page reflows on the left and stays live; nothing is dimmed or trapped.
 *
 * The shell (App.tsx) renders one <ReadingPaneSlot /> inside the sheet, next to <main>. It takes no
 * room until something is in it. A view fills it from anywhere in its tree:
 *
 *   const docked = useReadingPaneDocked();          // true from 1280px up, live
 *   if (!b) return null;
 *   return docked
 *     ? <ReadingPane labelledBy={headingId} data-detail onKeyDown={…}>…the post…</ReadingPane>
 *     : <D.Root …>…the same post in the modal panel…</D.Root>;
 *
 * ReadingPane is only the place and the landmark: an <aside> as tall as the visible sheet, 440–520px
 * wide, a flex column (give the scrolling part `min-h-0 flex-1 overflow-y-auto`). It is not modal, so
 * the caller decides about focus: move it in on open if you want, close on Escape, and put it back on
 * the post's tile on close. Mounting and unmounting it is what opens and closes the split; the post
 * wall keeps the open (or first visible) post where it was on screen while its columns change.
 */
import { useSyncExternalStore, type ComponentPropsWithRef } from 'react';
import { createPortal } from 'react-dom';
import { cn } from './primitives';

const WIDE = '(min-width: 1280px)';
const SIDE = '(min-width: 1024px)';
const PAGE = '(min-width: 640px)';

const subscribeTo = (queries: string[]) => (cb: () => void) => {
  const all = queries.map((q) => window.matchMedia(q));
  for (const mq of all) mq.addEventListener('change', cb);
  return () => {
    for (const mq of all) mq.removeEventListener('change', cb);
  };
};
const matches = (q: string) => window.matchMedia(q).matches;
const subscribeWide = subscribeTo([WIDE]);
const subscribeOver = subscribeTo([SIDE, PAGE]);

/** The slot's element, once the shell has mounted it. */
let host: HTMLElement | null = null;
const listeners = new Set<() => void>();
const setHost = (el: HTMLElement | null) => {
  host = el;
  for (const l of listeners) l();
};
const subscribeHost = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const getHost = () => host;

/** Whether an open post belongs in the docked pane (wide window) rather than in the modal panel. */
export function useReadingPaneDocked(): boolean {
  const wide = useSyncExternalStore(subscribeWide, () => matches(WIDE));
  const slot = useSyncExternalStore(subscribeHost, getHost);
  return wide && !!slot;
}

/**
 * How an open post is laid out, live. One layout is rendered at a time.
 *   docked  1280px and up: beside the page, not modal
 *   side    1024px and up: a 560px panel over the page
 *   page    640px and up: the post is the page
 *   phone   below: full screen, actions at the bottom
 */
export type ReaderLayout = 'docked' | 'side' | 'page' | 'phone';

export function useReaderLayout(): ReaderLayout {
  const docked = useReadingPaneDocked();
  const over = useSyncExternalStore(subscribeOver, () => (matches(SIDE) ? 'side' : matches(PAGE) ? 'page' : 'phone'));
  return docked ? 'docked' : over;
}

/** Rendered once by the shell. */
export function ReadingPaneSlot() {
  return <div ref={setHost} data-reading-slot className="contents" />;
}

type ReadingPaneProps = Omit<ComponentPropsWithRef<'aside'>, 'aria-label' | 'aria-labelledby'> & ({ label: string; labelledBy?: undefined } | { labelledBy: string; label?: undefined });

export function ReadingPane({ label, labelledBy, className, children, ...props }: ReadingPaneProps) {
  const slot = useSyncExternalStore(subscribeHost, getHost);
  if (!slot) return null;
  return createPortal(
    <aside
      {...props}
      data-reading-pane
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cn(
        'sticky top-page flex h-page w-[clamp(440px,36vw,520px)] shrink-0 animate-fade-in flex-col self-start border-l border-line bg-bg outline-none',
        // The keyboard is in here: a short mark on the edge, beside the bar. (The heading that takes focus from code has no ring of its own.)
        // As tall as the pane it looked like a handle that got stuck, and after a click with the mouse it told nobody anything.
        'before:pointer-events-none before:absolute before:top-[calc(var(--page-bar-h)/2-12px)] before:left-0 before:z-10 before:h-6 before:w-[3px] before:rounded-r-full before:bg-accent before:opacity-0 before:transition-opacity before:duration-150 has-[:focus-visible]:before:opacity-100 forced-colors:before:bg-[Highlight]',
        className,
      )}
    >
      {children}
    </aside>,
    slot,
  );
}
