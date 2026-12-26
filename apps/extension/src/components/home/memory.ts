/**
 * What Home remembers, shared by every Home there is: the page is made anew each time you come back to it, an Undo
 * may outlive the page it was made on, and another tab may hide posts too. So each change is made to what is stored
 * at that moment, never to a copy.
 */
import { dayKey } from '@/lib/recall';
import { onWipe } from '@/lib/wipe-signal';
import { HOME_KEY, readMemory, writeMemory, type HomeMemory } from './featured';

let raw: string | null | undefined;
let known: HomeMemory | undefined;
/** Storage blocked or full: the memory holds here until the page closes. */
let held: HomeMemory | undefined;
const listeners = new Set<() => void>();
const notify = () => {
  for (const l of listeners) l();
};

const stored = () => {
  try {
    return localStorage.getItem(HOME_KEY);
  } catch {
    return null;
  }
};

/** For useSyncExternalStore: the same object until something changes. The turn is that of its own `day`. */
export function homeMemory(): HomeMemory {
  if (held) return held;
  const now = stored();
  if (!known || now !== raw) {
    raw = now;
    known = readMemory();
  }
  return known;
}

export function subscribeHome(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Past midnight a new day starts its own order. */
export const onDay = (m: HomeMemory, day: string): HomeMemory => (m.day === day ? m : { ...m, day, turn: 0 });

/**
 * What was last chosen on Home (Show another, Hide, Undo). Not the object itself: a visit counted in another tab is no
 * choice. With the day, as today's turn 1 is another choice than yesterday's.
 */
export const homeChoice = (m: HomeMemory): string => [m.day, m.turn, ...m.hidden].join(' ');

export function updateHome(change: (m: HomeMemory) => Partial<HomeMemory>) {
  const m = onDay(homeMemory(), dayKey(Date.now()));
  const next = { ...m, ...change(m) };
  if (writeMemory(next)) {
    held = undefined;
    known = next;
    raw = stored();
  } else held = next;
  notify();
}

/** Hide a post from Home. Returns what takes only that back. */
export function hideFromHome(id: string, turn: number): () => void {
  updateHome((m) => ({ hidden: [...m.hidden.filter((x) => x !== id), id], turn }));
  return () => updateHome((m) => ({ hidden: m.hidden.filter((x) => x !== id), turn }));
}

onWipe(() => {
  held = undefined;
  try {
    localStorage.removeItem(HOME_KEY);
  } catch {
    /* storage blocked: nothing to remove */
  }
  notify();
});
// Another tab changed it, or removed it.
globalThis.window?.addEventListener('storage', (e) => {
  if (e.key !== HOME_KEY && e.key !== null) return;
  if (e.newValue === null) held = undefined;
  notify();
});
