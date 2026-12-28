/**
 * Words typed into a post's note or tag field that are not stored yet.
 *
 * Every key press is copied to localStorage at once, because a write to the database does not
 * reliably finish while a page is being closed or reloaded. The copy goes when the text is stored.
 * What a closed page left behind comes back the next time the dashboard opens (recoverDrafts): a note is
 * stored, a half-typed tag waits in its post's field, as only Enter makes it a tag.
 */
import { liveQuery, type Subscription } from 'dexie';
import { t } from '@/i18n';
import { announce } from '@/store/ui';
import { normalizeTag } from './actions';
import { db } from './db';
import { noteStored } from './library-ops';
import { storeNote, type StoredNote } from './store-note';
import { onWipe } from './wipe-signal';

/** Covered by DATA_KEY in wipe-signal.ts: "Delete everything" removes them too. */
const PREFIX = 'twtdash:draft:';
/** This page. Two tabs typing on the same post each keep their own copy. */
const PAGE = Math.random().toString(36).slice(2) + Date.now().toString(36);

type Draft = { page: string; id: string } & ({ kind: 'note'; text: string; seen: string[] } | { kind: 'tag'; text: string });

const keyOf = (kind: Draft['kind'], id: string, page = PAGE) => `${PREFIX}${kind}:${id}:${page}`;
const lockOf = (page: string) => `${PREFIX}${page}`;
const locks = () => globalThis.navigator?.locks;

let held = false;
/** Hold a lock for as long as this page lives, so other tabs can tell its drafts from abandoned ones. */
function holdPage() {
  if (held) return;
  held = true;
  void locks()
    ?.request(lockOf(PAGE), () => new Promise<void>(() => undefined))
    .catch(() => undefined);
}

function put(d: Draft) {
  holdPage();
  try {
    localStorage.setItem(keyOf(d.kind, d.id, d.page), JSON.stringify(d));
  } catch {
    /* storage blocked or full: the normal save still runs */
  }
}

function drop(kind: Draft['kind'], id: string, page = PAGE) {
  try {
    localStorage.removeItem(keyOf(kind, id, page));
  } catch {
    /* storage blocked: there is no copy */
  }
}

export const splitTags = (text: string): string[] => text.split(',').map(normalizeTag).filter(Boolean);

/** Half-typed tags by post, so a field that opens again goes on with them. */
const tagDrafts = new Map<string, string>();
onWipe(() => tagDrafts.clear());
const tagListeners = new Set<() => void>();

/** Remember a half-typed tag (an empty text forgets it). */
export function draftTag(id: string, text: string) {
  if (text.trim()) {
    tagDrafts.set(id, text);
    put({ kind: 'tag', page: PAGE, id, text });
  } else {
    tagDrafts.delete(id);
    drop('tag', id);
  }
}
export const tagDraft = (id: string | undefined): string => (id && tagDrafts.get(id)) || '';
/** Called when a closed page's half-typed tags have been taken over. */
export const onTagDrafts = (fn: () => void) => {
  tagListeners.add(fn);
  return () => void tagListeners.delete(fn);
};

/* ------------------------------------------------------------------ notes */

const SAVE_AFTER_MS = 400;

const cleanNote = (s: string) => (s.trim() ? s : '');

/** Notes with words not stored yet, so leaving a post and coming straight back continues with them. */
const unsaved = new Map<string, NoteEditing>();
/** Goes up with every "Delete everything": words written before it are not kept. */
let wipes = 0;
onWipe(() => {
  wipes++;
  for (const e of unsaved.values()) e.forget();
  unsaved.clear();
});

/** The note of one post while it is being edited. Text that is not stored yet is never replaced by what the library says. */
export class NoteEditing {
  text: string;
  /** The stored text this page last knew, and when it was written. */
  private known: StoredNote;
  /** The newest version the library has shown. */
  private latest: StoredNote;
  private dirty = false;
  /** The last write failed: the words stay here and in the draft, and the next key, blur or start tries again. */
  private failed = false;
  private saving: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  /** The post was removed: its words wait here for an Undo, also one in another tab. */
  private back: Subscription | undefined;

  constructor(
    readonly id: string,
    stored: StoredNote,
  ) {
    this.text = stored.note;
    this.known = stored;
    this.latest = stored;
  }

  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  readonly getText = () => this.text;

  change(text: string) {
    this.set(text);
    this.dirty = true;
    unsaved.set(this.id, this);
    this.keep([this.known.note]);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), SAVE_AFTER_MS);
  }

  /** The library shows this version (another tab, Recall or a restore may have written it). */
  sync(stored: StoredNote) {
    this.latest = stored;
    // Not over unsaved words (saving puts both together), and not back to an older version still on its way through the library.
    if (this.dirty || this.saving || stored.updatedAt < this.known.updatedAt) return;
    const changed = stored.note !== this.known.note;
    this.known = stored;
    if (changed) this.set(stored.note);
  }

  /** Store what is typed. Resolves to true once there was something and it is stored. */
  async save(): Promise<boolean> {
    clearTimeout(this.timer);
    let stored = false;
    while (this.saving) await this.saving;
    while (this.dirty) {
      this.saving = this.store();
      await this.saving;
      this.saving = null;
      if (this.failed) break;
      stored = true;
    }
    this.sync(this.latest);
    return stored;
  }

  /** "Delete everything": nothing of this is stored any more. */
  forget() {
    clearTimeout(this.timer);
    this.back?.unsubscribe();
    this.back = undefined;
    this.dirty = false;
  }

  private waitForPost() {
    this.back ??= liveQuery(() => db.bookmarks.where('id').equals(this.id).count()).subscribe({
      next: (there) => {
        if (!there) return;
        this.back?.unsubscribe();
        this.back = undefined;
        void this.save();
      },
      error: () => (this.back = undefined),
    });
  }

  private async store() {
    const began = wipes;
    const sent = this.text;
    this.dirty = false;
    this.failed = false;
    this.keep([this.known.note, sent]);
    try {
      const result = await storeNote(this.id, sent, [this.known.note]);
      if (result) {
        noteStored(this.id, result.before, result.note);
        announce(t('ops.noteSaved'), 900);
        // Another tab had written something this page has not shown: it now comes first, then what was typed here.
        const theirs = result.note === cleanNote(sent) ? '' : result.note.slice(0, result.note.length - cleanNote(sent).length);
        if (theirs) this.set(this.text.trim() && !sent.trim() ? `${theirs}\n\n${this.text}` : theirs + this.text);
        this.known = { note: result.note, updatedAt: result.updatedAt };
      } else if (began === wipes && this.text.trim()) {
        this.dirty = true;
        this.failed = true;
        this.keep([this.known.note]);
        this.waitForPost();
        return;
      }
      if (this.dirty) this.keep([this.known.note]);
      else {
        drop('note', this.id);
        if (unsaved.get(this.id) === this) unsaved.delete(this.id);
      }
    } catch (e) {
      console.warn('[twtdash] note not saved yet', e);
      this.dirty = true;
      this.failed = true;
    }
  }

  private keep(seen: string[]) {
    put({ kind: 'note', page: PAGE, id: this.id, text: this.text, seen });
  }

  private set(text: string) {
    if (text === this.text) return;
    this.text = text;
    for (const fn of this.listeners) fn();
  }
}

export function editNote(id: string, stored: StoredNote): NoteEditing {
  return unsaved.get(id) ?? new NoteEditing(id, stored);
}

/* --------------------------------------------------------------- recovery */

function leftovers(): Draft[] {
  const out: Draft[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      try {
        const d = JSON.parse(localStorage.getItem(key) ?? '') as Draft;
        if (d.page !== PAGE && typeof d.id === 'string' && typeof d.text === 'string') out.push(d);
      } catch {
        /* not one of ours */
      }
    }
  } catch {
    /* storage blocked: nothing was kept */
  }
  return out;
}

async function storeDraft(d: Draft) {
  if (d.kind === 'note') await storeNote(d.id, d.text, Array.isArray(d.seen) ? d.seen : []);
  else if (splitTags(d.text).length && (await db.bookmarks.get(d.id))) {
    draftTag(d.id, [tagDraft(d.id), d.text].filter(Boolean).join(', '));
    for (const fn of tagListeners) fn();
  }
  drop(d.kind, d.id, d.page);
}

/** Take over what closed or reloaded pages left behind. A page that is still open keeps its own: we wait until it is gone. */
export async function recoverDrafts(): Promise<void> {
  const pages = new Set(leftovers().map((d) => d.page));
  await Promise.all(
    [...pages].map(async (page) => {
      // Read again once it is our turn: the page, or another tab, may have stored it meanwhile.
      const run = async () => {
        for (const d of leftovers()) if (d.page === page) await storeDraft(d);
      };
      try {
        const l = locks();
        await (l ? l.request(lockOf(page), run) : run());
      } catch (e) {
        console.warn('[twtdash] a draft could not be stored yet', e);
      }
    }),
  );
}
