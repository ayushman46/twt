/**
 * Whatever opens over the page on a small screen (the menu, a sheet, a popover, a dialog, the palette) is a
 * step of the browser history, so Back closes it and the page underneath stays. The address does not change,
 * and nothing is written into `history.state`: the steps are known by the key the browser gives each entry
 * (the Navigation API; without it Back leaves the page, as it always did).
 *
 *   useOverlayHistory(open, close)   once in the component that owns the overlay
 *
 * The rules:
 * - Back closes the topmost overlay, and only that one.
 * - Closed any other way, its step is taken back a moment later. Until then the next overlay (a menu's dialog)
 *   uses it again, a link takes its place (`navigate`), and a Back goes straight on to the page before.
 * - A step and the entry below it are the same place. What the page wrote into its entry meanwhile (a search,
 *   the open post, the scroll position) moves down with it, and nobody else hears of the move.
 * - An overlay that stays open when told to close (it asks first) gets a new step.
 */
import { useEffect, useRef } from 'react';

interface NavEntry {
  key: string;
  index: number;
}
interface Nav extends EventTarget {
  currentEntry: NavEntry | null;
  entries(): NavEntry[];
}
interface Layer {
  close: () => void;
  /** The key of its history entry. */
  step: string | null;
}
/** An entry as it was just before the browser left it for another one. */
interface Left {
  key: string;
  index: number;
  url: string;
  state: object | null;
}

const SAVED = 'twtdash:overlay-steps';
/** Up to and including the sizes where the sidebar is a drawer. */
const SMALL = '(max-width: 1023.98px)';
/** How long a closed overlay's step waits for whoever opens or follows something next. */
const LINGER = 250;

const nav = (globalThis as { navigation?: Nav }).navigation;
/** Each step: the entry it was opened on, and how the browser was to scroll that one. Kept over a reload. */
const steps = new Map<string, { on: string; scroll: ScrollRestoration }>(readSaved());
/** Open overlays, the topmost last. */
const layers: Layer[] = [];
let left: Left | null = null;
/** Our own step back is on its way; `next`: a link followed in the meantime, which it would undo. */
let going: { next?: string } | null = null;
let mute = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function readSaved(): Array<[string, { on: string; scroll: ScrollRestoration }]> {
  try {
    return nav ? JSON.parse(sessionStorage.getItem(SAVED) ?? '[]') : [];
  } catch {
    return [];
  }
}

function save() {
  try {
    sessionStorage.setItem(SAVED, JSON.stringify([...steps]));
  } catch {
    /* storage blocked: steps are forgotten by a reload */
  }
}

const here = () => nav?.currentEntry?.key ?? '';
const isOpen = (key: string) => layers.some((l) => l.step === key);

/** This history entry is an overlay's step. */
export const onMenuStep = () => steps.has(here());

/** A link is about to take this step's place. */
export function leaveMenuStep() {
  if (steps.delete(here())) save();
}

/** Give an open overlay its step: a new one, or the one the overlay before it has just left. */
function push(layer: Layer) {
  const on = here();
  if (steps.has(on) && !isOpen(on)) {
    layer.step = on;
    return;
  }
  const scroll = history.scrollRestoration;
  try {
    // Coming back to where we are must not move the page, also when it was scrolled in the meantime.
    history.scrollRestoration = 'manual';
    history.pushState(history.state, '');
  } catch {
    /* some browsers limit how often this may be called */
    history.scrollRestoration = scroll;
    return;
  }
  history.scrollRestoration = scroll;
  layer.step = here();
  steps.set(layer.step, { on, scroll });
  save();
}

/** The page is being reloaded or left: a step back now would call that off. The step stays, and Back goes straight past it. */
const leaving = () => clearTimeout(timer);

/** Soon: if the entry we are on is the step of something closed, take it back. */
function settle() {
  clearTimeout(timer);
  // Only while it waits: a page that listens for this all the time is not kept for Back.
  window.addEventListener('beforeunload', leaving);
  timer = setTimeout(() => {
    window.removeEventListener('beforeunload', leaving);
    if (going || !onMenuStep() || isOpen(here())) return;
    const mine = (going = {});
    history.back();
    setTimeout(() => going === mine && (going = null), 1000);
  }, LINGER);
}

/** From a step down to the entry it was opened on: bring along what the page has written since. */
function carry(from: Left, step: { on: string; scroll: ScrollRestoration }) {
  // The browser reports the change of address next. It is about to be undone.
  mute = location.href !== from.url;
  try {
    history.replaceState(from.state, '', from.url);
  } catch {
    mute = false;
  }
  history.scrollRestoration = step.scroll;
}

function onPop(e: Event) {
  const from = left;
  left = null;
  if (!from) {
    // A link, not a move through the history.
    if (going) going.next = location.hash;
    return;
  }
  const own = going;
  going = null;
  if (own?.next) {
    location.hash = own.next;
    return;
  }
  const step = steps.get(from.key);
  const at = nav!.currentEntry!;
  if (step?.on !== at.key) {
    // Several entries at once (a long press on Back): what was open above this one closes.
    for (const l of [...layers]) if (l.step && !nav!.entries().some((x) => x.key === l.step && x.index <= at.index)) drop(l);
    // Going forward, a leftover step is a page like any other: taking it back would bar the way.
    if (at.index < from.index) settle();
    return;
  }
  e.stopImmediatePropagation();
  carry(from, step);
  const layer = layers.find((l) => l.step === from.key);
  if (own) {
    // Opened on the step while it was being taken back.
    if (layer) push(Object.assign(layer, { step: null }));
    settle();
  } else if (layer) {
    drop(layer);
    settle();
  }
  // Nothing was open: this Back was meant for the page.
  else history.back();
}

function drop(layer: Layer) {
  layer.step = null;
  layer.close();
  setTimeout(() => layers.includes(layer) && !layer.step && push(layer), 300);
}

if (nav) {
  nav.addEventListener('navigate', (e) => {
    const { navigationType } = e as Event & { navigationType?: string };
    const at = nav.currentEntry;
    left = navigationType === 'traverse' && at ? { key: at.key, index: at.index, url: location.href, state: history.state as object | null } : null;
  });
  // First of all listeners: this module is loaded before any of them is added.
  window.addEventListener('popstate', onPop, true);
  window.addEventListener(
    'hashchange',
    (e) => {
      if (mute) e.stopImmediatePropagation();
      mute = false;
    },
    true,
  );
}

/** While `open` on a small screen, Back calls `close`. */
export function useOverlayHistory(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open || !nav || !window.matchMedia(SMALL).matches) return;
    const layer: Layer = { close: () => latest.current(), step: null };
    layers.push(layer);
    push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      settle();
    };
  }, [open]);
}
