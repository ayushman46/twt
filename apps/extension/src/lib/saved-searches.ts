/**
 * Searches kept under a name, in Smart views in the sidebar: the words with their operators, the view they were made
 * in and the order. They are part of the library: in full backups, and gone with "Delete everything".
 */
import { storage } from 'wxt/utils/storage';
import { uid } from './db';
import { isSortKey, type Scope, type SortKey } from './query';

export interface SavedSearch {
  id: string;
  name: string;
  /** As it was typed. */
  q: string;
  sort: SortKey;
  scope: Scope;
  at: number;
}

/** In the order of the sidebar. */
export const savedSearchesItem = storage.defineItem<SavedSearch[]>('local:savedSearches', { fallback: [] });

export const MAX_SAVED = 60;
export const MAX_SAVED_NAME = 60;
const MAX_Q = 1000;

const WITH_VALUE = ['category', 'collection', 'tag', 'author', 'facet'];
const KINDS = [...WITH_VALUE, 'all', 'unread', 'starred', 'archived', 'likes'];

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A row of a backup or of the storage, or null when it is not a search. */
function readOne(v: unknown): SavedSearch | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const q = text(r.q, MAX_Q);
  const name = text(r.name, MAX_SAVED_NAME);
  if (!q || !name || typeof r.id !== 'string' || !r.id) return null;
  const s = (r.scope && typeof r.scope === 'object' ? r.scope : {}) as Record<string, unknown>;
  const kind = KINDS.includes(s.kind as string) ? (s.kind as Scope['kind']) : 'all';
  const value = text(s.value, 200);
  const scope: Scope = !WITH_VALUE.includes(kind) ? { kind } : value ? { kind, value } : { kind: 'all' };
  return { id: r.id.slice(0, 64), name, q, sort: isSortKey(r.sort) ? r.sort : 'saved', scope, at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0 };
}

/** An id is there once: with two, both would be renamed and removed together. */
export function readSavedSearches(v: unknown): SavedSearch[] {
  if (!Array.isArray(v)) return [];
  const out = new Map<string, SavedSearch>();
  for (const x of v.slice(0, MAX_SAVED * 4)) {
    const s = readOne(x);
    if (!s) continue;
    if (!out.has(s.id)) out.set(s.id, s);
    // In a file somebody edited: another search all the same.
    else if (![...out.values()].some((y) => sameSearch(y, s))) for (let n = 2; ; n++) if (!out.has(`${s.id}-${n}`)) { out.set(`${s.id}-${n}`, { ...s, id: `${s.id}-${n}` }); break; }
  }
  return [...out.values()];
}

const sameSearch = (a: Pick<SavedSearch, 'q' | 'scope'>, b: Pick<SavedSearch, 'q' | 'scope'>) => a.q === text(b.q, MAX_Q) && a.scope.kind === b.scope.kind && (a.scope.value ?? '') === (b.scope.value ?? '');

/** The saved search that is on screen. The order may have been changed since: it is the same search. */
export const findSaved = (list: readonly SavedSearch[], q: string, scope: Scope): SavedSearch | undefined => (q.trim() ? list.find((s) => sameSearch(s, { q, scope })) : undefined);

/** The address of a saved search. The order is always named: a link without one keeps the order in use. */
export function savedHash({ q, sort, scope }: Pick<SavedSearch, 'q' | 'sort' | 'scope'>): string {
  const path = scope.value === undefined ? `#/library/${scope.kind}` : `#/library/${scope.kind}/${encodeURIComponent(scope.value.replace(/\p{Surrogate}/gu, '\ufffd'))}`;
  return `${path}?${new URLSearchParams({ q, sort })}`;
}

let queue: Promise<unknown> = Promise.resolve();
/** One change at a time, across all pages of the extension. */
function change(fn: (list: SavedSearch[]) => SavedSearch[]): Promise<SavedSearch[]> {
  const job = async () => {
    const list = readSavedSearches(await savedSearchesItem.getValue());
    const next = fn(list);
    if (next !== list) await savedSearchesItem.setValue(next);
    return next;
  };
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request('twtdash:saved-searches', job) as unknown as Promise<SavedSearch[]>;
  const run = queue.then(job);
  queue = run.catch(() => undefined);
  return run;
}

/** The name, or with a number when another search has it: two rows of one name could not be told apart. */
export function freeName(name: string, list: readonly SavedSearch[], self?: SavedSearch): string {
  const taken = new Set(list.filter((s) => s !== self).map((s) => s.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, MAX_SAVED_NAME - ` ${n}`.length).trimEnd()} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** Keep a search under a name, at the end. One that is there already gets the new name. Returns the name it got. False: there are too many. */
export async function saveSearch(s: Pick<SavedSearch, 'name' | 'q' | 'sort' | 'scope'>): Promise<string | false> {
  const made = readOne({ ...s, id: uid(), at: Date.now() });
  if (!made) return false;
  let name: string | false = false;
  await change((list) => {
    const there = list.find((x) => sameSearch(x, made));
    if (!there && list.length >= MAX_SAVED) return list;
    name = freeName(made.name, list, there);
    return there ? list.map((x) => (x === there ? { ...x, name: name as string, sort: made.sort } : x)) : [...list, { ...made, name }];
  });
  return name;
}

/** Returns the name it got. */
export async function renameSaved(id: string, name: string): Promise<string | undefined> {
  let to = text(name, MAX_SAVED_NAME);
  if (!to) return undefined;
  await change((list) => {
    to = freeName(to, list, list.find((s) => s.id === id));
    return list.map((s) => (s.id === id ? { ...s, name: to } : s));
  });
  return to;
}

export async function moveSaved(id: string, by: -1 | 1): Promise<void> {
  await change((list) => {
    const at = list.findIndex((s) => s.id === id);
    const to = at + by;
    if (at < 0 || to < 0 || to >= list.length) return list;
    const next = [...list];
    [next[at], next[to]] = [next[to]!, next[at]!];
    return next;
  });
}

/** Take one away. What comes back puts it where it was; 0 when it is there again already. */
export async function removeSaved(id: string): Promise<() => Promise<number>> {
  let at = -1;
  let gone: SavedSearch | undefined;
  await change((list) => {
    at = list.findIndex((s) => s.id === id);
    gone = list[at];
    return gone ? list.filter((s) => s.id !== id) : list;
  });
  return async () => {
    let n = 0;
    await change((list) => {
      if (!gone || list.some((s) => s.id === id || sameSearch(s, gone!))) return list;
      n = 1;
      return [...list.slice(0, at), gone, ...list.slice(at)];
    });
    return n;
  };
}

/** What is here stays as it is; the searches of a backup that are missing come after it. `ids`: collections that got another id on the way in. */
export function mergeSaved(mine: readonly SavedSearch[], theirs: readonly SavedSearch[], ids?: ReadonlyMap<string, string>): SavedSearch[] {
  const out = [...mine];
  for (const s of theirs) {
    const value = s.scope.kind === 'collection' ? ids?.get(s.scope.value ?? '') : undefined;
    const next = value ? { ...s, scope: { ...s.scope, value } } : s;
    if (out.length < MAX_SAVED && !out.some((x) => x.id === next.id || sameSearch(x, next))) out.push(next);
  }
  return out;
}
