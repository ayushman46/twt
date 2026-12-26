/** Runs one component's hooks without a page, to press what it hands to its children. The children themselves are not rendered. */
import * as React from 'react';

type Element = { type: unknown; props: Record<string, any> };
type Cell = { value?: any; deps?: unknown[]; cleanup?: void | (() => void) };

const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

/** `effects`: run useEffect too (useLayoutEffect, which measures, never runs). */
export function mount<P>(component: (props: P) => unknown, first: P, { effects = false } = {}) {
  const cells: Cell[] = [];
  let props = first;
  let at = 0;
  let due: Array<() => void> = [];
  const cell = (init: () => Cell) => (cells[at++] ??= init());
  const changed = (c: Cell, deps?: unknown[]) => !deps || !c.deps || deps.some((d, i) => !Object.is(d, c.deps![i]));
  const memo = (make: () => unknown, deps?: unknown[]) => {
    const c = cell(() => ({}));
    if (changed(c, deps)) Object.assign(c, { value: make(), deps });
    return c.value;
  };
  const hooks = {
    useState: (init: unknown) => {
      const c = cell(() => ({ value: typeof init === 'function' ? init() : init }));
      return [c.value, (v: unknown) => void (c.value = typeof v === 'function' ? v(c.value) : v)];
    },
    useRef: (init: unknown) => cell(() => ({ value: { current: init } })).value,
    useMemo: memo,
    useCallback: (fn: unknown, deps?: unknown[]) => memo(() => fn, deps),
    useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
      const c = cell(() => ({}));
      if (!effects || !changed(c, deps)) return;
      c.deps = deps;
      due.push(() => {
        c.cleanup?.();
        c.cleanup = run();
      });
    },
    useLayoutEffect: () => undefined,
    useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
    useDebugValue: () => undefined,
    useDeferredValue: (value: unknown) => value,
    useId: () => 'id',
    useContext: (context: { _currentValue: unknown }) => context._currentValue,
  };
  const render = (next: P = props) => {
    props = next;
    at = 0;
    due = [];
    const before = internals.H;
    internals.H = hooks;
    let tree: unknown;
    try {
      tree = component(props);
    } finally {
      internals.H = before;
    }
    for (const run of due) run();
    return tree;
  };
  /** The elements of this kind in the tree as it is now; also those handed over in props (`composer={…}`). */
  const all = (type: unknown): Element['props'][] => {
    const found: Element['props'][] = [];
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!React.isValidElement(node)) return;
      const el = node as unknown as Element;
      if (el.type === type) found.push(el.props);
      Object.values(el.props).forEach(walk);
    };
    walk(render());
    return found;
  };
  return { render, all };
}
