"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const subscribe = (onChange: () => void) => {
  window.addEventListener("load", onChange);
  return () => window.removeEventListener("load", onChange);
};
const loaded = () => document.readyState === "complete";
const never = () => false;

/**
 * Holds a picture just below the first screen back until the page itself has
 * loaded. loading="lazy" is not enough that close to the top: the browser
 * fetches it right away, next to the CSS and fonts the headline waits for.
 * Give the parent a fixed shape, so nothing moves. Without JavaScript the
 * picture is simply there.
 */
export function AfterLoad({ children }: { children: ReactNode }) {
  return useSyncExternalStore(subscribe, loaded, never) ? children : <noscript>{children}</noscript>;
}
