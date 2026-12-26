/**
 * Code-split screens. Loading starts on intent (hovering the nav link) or a few seconds after the library has
 * settled, never while it is busy. A module that has arrived is kept, so its screen draws in the same frame:
 * React.lazy waits even for a loaded one, and then holds its fallback for 300 ms.
 */
export interface Loader<M> {
  (): Promise<M>;
  /** The module, once it is here. */
  now: () => M | undefined;
}

export function keep<M>(load: () => Promise<M>): Loader<M> {
  let mod: M | undefined;
  let going: Promise<M> | undefined;
  const get = () => {
    if (going) return going;
    going = load().then(
      (m) => (mod = m),
      (e: unknown) => {
        // The next visit tries again.
        going = undefined;
        throw e;
      },
    );
    // Whoever only warms a screen ignores the promise: that must not count as an unhandled error. Those who wait still get it.
    going.catch(() => undefined);
    return going;
  };
  return Object.assign(get, { now: () => mod });
}

export const loadInsights = keep(() => import('@/views/InsightsView'));
export const loadRecall = keep(() => import('@/views/RecallView'));
export const loadShelf = keep(() => import('@/views/ShelfView'));
export const loadAsk = keep(() => import('@/views/AskView'));
export const loadWrapped = keep(() => import('@/views/WrappedView'));

let warmed = false;

/** Fetch the later screens one after the other once the app has been quiet for a while. Wrapped waits for intent. */
export function warmLaterScreens(delayMs = 2500) {
  if (warmed) return;
  warmed = true;
  const idle = (cb: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 200));
  const queue: Array<() => Promise<unknown>> = [loadRecall, loadAsk, loadShelf, loadInsights];
  const next = () => {
    const load = queue.shift();
    if (load)
      void load()
        .catch(() => undefined)
        .finally(() => idle(next));
  };
  setTimeout(() => idle(next), delayMs);
}
