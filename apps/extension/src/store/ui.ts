import { create } from 'zustand';
import type { Scope, SortKey } from '@/lib/query';
import { updateSettings, type ViewMode } from '@/lib/storage';

interface AiState {
  running: boolean;
  done: number;
  total: number;
  failed: number;
  error?: string;
}

/** A control the next keyboard command should open: the tag field, the note, or the collection menu. */
export type EditorIntent = 'tag' | 'note' | 'collection' | 'category';

interface UiState {
  query: string;
  sort: SortKey;
  view: ViewMode | null;
  selection: Set<string>;
  /** Clicking a post selects it instead of opening it (the toolbar's Select button, or x with no post focused). */
  selectMode: boolean;
  /** Where a Shift+click or Shift+J/K range starts. */
  anchorId: string | null;
  activeId: string | null;
  focusId: string | null;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  collectionDialog: { open: boolean; editId?: string; addIds?: string[] };
  renameTag: string | null;
  /** The search being given a name: one that is saved already (`id`), or one to save. */
  namingSearch: { id?: string; name: string; q: string; sort: SortKey; scope: Scope } | null;
  /** A search was just saved: the sidebar brings its row into view, once. */
  showSaved: boolean;
  /** Posts waiting for "Remove 120 posts?" to be answered, and how many of them the list does not show. */
  removing: string[] | null;
  removingUnseen: number;
  /** Where they go: out of twtdash, or into the Archive. */
  removingTo: 'nowhere' | 'archive';
  /** Posts waiting for "Sort 120 saved posts with AI?" to be answered (lib/send-to-ai). */
  sending: { ids: string[]; force: boolean } | null;
  /** Set by t / n / m; the detail panel or the bulk bar picks it up and clears it. */
  editor: { intent: EditorIntent; target: 'detail' | 'bulk'; at: number } | null;
  /** Text for the app-wide screen-reader status region. */
  liveMessage: string;
  ai: AiState;
  setQuery: (q: string) => void;
  setSort: (s: SortKey) => void;
  setView: (v: ViewMode) => void;
  toggleSelect: (id: string) => void;
  setSelection: (ids: Iterable<string>) => void;
  clearSelection: () => void;
  setSelectMode: (on: boolean) => void;
  setAnchor: (id: string | null) => void;
  openDetail: (id: string | null) => void;
  setFocus: (id: string | null) => void;
  setPaletteOpen: (v: boolean) => void;
  setShortcutsOpen: (v: boolean) => void;
  openCollectionDialog: (opts?: { editId?: string; addIds?: string[] }) => void;
  closeCollectionDialog: () => void;
  setRenameTag: (tag: string | null) => void;
  setNamingSearch: (search: UiState['namingSearch']) => void;
  setShowSaved: (on: boolean) => void;
  setRemoving: (ids: string[] | null, unseen?: number, to?: 'nowhere' | 'archive') => void;
  setSending: (sending: UiState['sending']) => void;
  requestEditor: (intent: EditorIntent, target: 'detail' | 'bulk') => void;
  clearEditor: () => void;
  setAi: (patch: Partial<AiState>) => void;
}

export const useUi = create<UiState>((set) => ({
  query: '',
  sort: 'saved',
  view: null,
  selection: new Set(),
  selectMode: false,
  anchorId: null,
  activeId: null,
  focusId: null,
  paletteOpen: false,
  shortcutsOpen: false,
  collectionDialog: { open: false },
  renameTag: null,
  namingSearch: null,
  showSaved: false,
  removing: null,
  removingUnseen: 0,
  removingTo: 'nowhere',
  sending: null,
  editor: null,
  liveMessage: '',
  ai: { running: false, done: 0, total: 0, failed: 0 },
  setQuery: (query) => set({ query }),
  setSort: (sort) => set({ sort }),
  setView: (view) => {
    set({ view });
    // Remember the last layout as the default.
    void updateSettings({ defaultView: view });
  },
  toggleSelect: (id) =>
    set((s) => {
      const next = new Set(s.selection);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { selection: next, anchorId: id };
    }),
  setSelection: (ids) => set({ selection: new Set(ids) }),
  clearSelection: () => set({ selection: new Set(), anchorId: null }),
  setSelectMode: (selectMode) => set(selectMode ? { selectMode } : { selectMode, selection: new Set(), anchorId: null }),
  setAnchor: (anchorId) => set({ anchorId }),
  openDetail: (activeId) => set({ activeId }),
  setFocus: (focusId) => set({ focusId }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  openCollectionDialog: (opts) => set({ collectionDialog: { open: true, ...opts } }),
  closeCollectionDialog: () => set({ collectionDialog: { open: false } }),
  setRenameTag: (renameTag) => set({ renameTag }),
  setNamingSearch: (namingSearch) => set({ namingSearch }),
  setShowSaved: (showSaved) => set({ showSaved }),
  setRemoving: (removing, removingUnseen = 0, removingTo = 'nowhere') => set({ removing, removingUnseen, removingTo }),
  setSending: (sending) => set({ sending }),
  requestEditor: (intent, target) => set({ editor: { intent, target, at: Date.now() } }),
  clearEditor: () => set({ editor: null }),
  setAi: (patch) => set((s) => ({ ai: { ...s.ai, ...patch } })),
}));

/* Screen-reader announcements */

let announceTimer: ReturnType<typeof setTimeout> | undefined;
let lastAnnounced = '';

/**
 * Say something in the app-wide polite status region (rendered once by the dashboard shell).
 * Calls within `delay` ms collapse into the last one, so typing a search announces the result
 * count once, not per keystroke. Repeating the same text is still read out.
 */
export function announce(text: string, delay = 350) {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    // A changed string is what makes screen readers speak; alternate a trailing no-break space for repeats.
    const next = text === lastAnnounced.replace(/ $/, '') && !lastAnnounced.endsWith(' ') ? `${text} ` : text;
    lastAnnounced = next;
    useUi.setState({ liveMessage: next });
  }, delay);
}

/** Selection helpers (pure, unit-tested). */

/** Ids from the anchor to `id` inclusive, in list order. Falls back to just `id` when the anchor isn't in the list. */
export function rangeIds(order: string[], anchor: string | null, id: string): string[] {
  const to = order.indexOf(id);
  if (to < 0) return [];
  const from = anchor ? order.indexOf(anchor) : -1;
  if (from < 0) return [id];
  const [a, b] = from <= to ? [from, to] : [to, from];
  return order.slice(a, b + 1);
}

/* Keyboard shortcut guards (shared by the app shell and the library) */

/** The event comes from somewhere the user is typing text. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
}

/**
 * The event belongs to an open menu, list, popover or dialog (which handle their own keys).
 * The post detail panel (`data-detail`) is the exception: the library's shortcuts work inside it.
 */
export function inOverlay(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest('[role="menu"], [role="listbox"], [role="dialog"]:not([data-detail]), [role="alertdialog"], [cmdk-root], [data-sonner-toaster]')) return true;
  // An open dialog, popover or menu owns the keyboard even before focus has moved into it.
  return !!document.querySelector('[role="dialog"]:not([data-detail]), [role="alertdialog"], [role="menu"]');
}

/** Enter and Space on a focused control activate that control; they are never library shortcuts. */
export function isControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('button, a[href], summary, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]');
}
