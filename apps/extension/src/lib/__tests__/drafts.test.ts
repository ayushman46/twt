import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { deleteBookmarks, restoreBookmarks } from '../actions';
import { db } from '../db';
import { draftTag, tagDraft, onTagDrafts, editNote, recoverDrafts, type NoteEditing } from '../drafts';
import { ingestTweets } from '../ingest';
import { undoLast } from '../library-ops';
import { normalizeTweet } from '../parse';
import { storeNote } from '../store-note';
import { clearUndo } from '../undo';
import { announceWipe, DATA_KEY } from '../wipe-signal';
import { cardTweet } from './fixtures';

/** A minimal Storage for node. */
class MemoryStorage {
  m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key = (i: number) => [...this.m.keys()][i] ?? null;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

let store: MemoryStorage;
let id: string;
const row = async () => (await db.bookmarks.get(id))!;
const note = async () => (await row()).note;
const open = async (): Promise<NoteEditing> => editNote(id, await row());
/** What a page that closed left in localStorage: the same drafts, under another page's name. */
const closePage = () => {
  const left = [...store.m].map(([k, v]) => {
    const d = JSON.parse(v) as { page: string };
    return [k.replace(d.page, 'gone'), JSON.stringify({ ...d, page: 'gone' })] as const;
  });
  store.m = new Map(left);
};

beforeEach(async () => {
  fakeBrowser.reset();
  clearUndo();
  store = new MemoryStorage();
  vi.stubGlobal('localStorage', store);
  await Promise.all([db.bookmarks.clear(), db.dismissed.clear()]);
  const t = normalizeTweet(cardTweet)!;
  id = t.id;
  await ingestTweets([{ tweet: t }], { source: 'bookmark' });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the note of an open post', () => {
  it('"Delete everything" forgets half-typed tags too', () => {
    draftTag(id, 'private wo');
    expect(tagDraft(id)).toBe('private wo');
    announceWipe();
    expect(tagDraft(id)).toBe('');
  });

  it('words typed after another tab removed the post come back with Undo there', async () => {
    const e = await open();
    e.change('call the');
    await e.save();
    const gone = await deleteBookmarks([id]);
    e.change('call the CA tomorrow');
    expect(await e.save()).toBe(false);
    expect(e.text).toBe('call the CA tomorrow');
    expect(store.length).toBe(1);
    await restoreBookmarks(gone);
    await vi.waitFor(async () => expect(await note()).toBe('call the CA tomorrow'));
    await vi.waitFor(() => expect(store.length).toBe(0));
  });

  it('"Delete everything" also forgets words that wait for their post', async () => {
    const e = await open();
    const was = await row();
    await deleteBookmarks([id]);
    e.change('private');
    await e.save();
    announceWipe();
    expect(store.length).toBe(0);
    await db.bookmarks.put(was);
    await new Promise((r) => setTimeout(r, 50));
    expect(await note()).toBe('');
    expect((await open()).text).toBe('');
  });

  it('is stored, and its draft goes', async () => {
    const e = await open();
    e.change('call the CA');
    expect(store.length).toBe(1);
    expect(DATA_KEY.test(store.key(0)!)).toBe(true);
    expect(await e.save()).toBe(true);
    expect(await note()).toBe('call the CA');
    expect(store.length).toBe(0);
    expect(await e.save()).toBe(false);
  });

  it('shows what another tab wrote, when nothing is unsaved here', async () => {
    const e = await open();
    await storeNote(id, 'written in tab B', ['']);
    e.sync(await row());
    expect(e.getText()).toBe('written in tab B');
    e.change('written in tab B, and here');
    await e.save();
    expect(await note()).toBe('written in tab B, and here');
  });

  it('keeps both texts when the other one has not been shown yet, once', async () => {
    const e = await open();
    await storeNote(id, 'long note from tab B', ['']);
    e.change('ok');
    await e.save();
    expect(await note()).toBe('long note from tab B\n\nok');
    expect(e.getText()).toBe('long note from tab B\n\nok');
    e.change(`${e.getText()} then`);
    await e.save();
    expect(await note()).toBe('long note from tab B\n\nok then');
  });

  it('keeps what is typed while a save that finds another text is on its way', async () => {
    const e = await open();
    await storeNote(id, 'theirs', ['']);
    e.change('mine');
    const saving = e.save();
    e.change('mine too');
    await saving;
    expect(await note()).toBe('theirs\n\nmine too');
    expect(e.getText()).toBe('theirs\n\nmine too');
  });

  it('clearing a note never clears words that were not shown', async () => {
    await storeNote(id, 'old');
    const e = await open();
    await storeNote(id, 'old, and new from tab B');
    e.change('');
    await e.save();
    expect(await note()).toBe('old, and new from tab B');
    expect(e.getText()).toBe('old, and new from tab B');
  });

  it('is not put back to an older version that arrives late', async () => {
    const e = await open();
    e.change('one');
    await e.save();
    const older = { note: 'one', updatedAt: (await row()).updatedAt - 5 };
    e.change('one two');
    await e.save();
    e.sync(older);
    expect(e.getText()).toBe('one two');
  });

  it('survives a failed write, and the next save stores it', async () => {
    const e = await open();
    const fail = vi.spyOn(db.bookmarks, 'where').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    e.change('do not lose me');
    expect(await e.save()).toBe(false);
    expect(fail).toHaveBeenCalled();
    expect(store.length).toBe(1);
    // Leaving the post and coming back shows the words, not the stored note.
    expect((await open()).getText()).toBe('do not lose me');
    expect(await e.save()).toBe(true);
    expect(await note()).toBe('do not lose me');
  });

  it('can still be undone', async () => {
    await storeNote(id, 'before');
    const e = await open();
    e.change('after');
    await e.save();
    vi.stubGlobal('document', { activeElement: {}, body: {} });
    await undoLast();
    expect(await note()).toBe('before');
  });
});

describe('words a closed page left behind', () => {
  it('a note is stored at the next start', async () => {
    await storeNote(id, 'saved part');
    const e = await open();
    e.change('saved part LASTWORDS');
    closePage();
    await recoverDrafts();
    expect(await note()).toBe('saved part LASTWORDS');
    expect(store.length).toBe(0);
  });

  it('an old draft never replaces a newer note, and is not added twice', async () => {
    const e = await open();
    e.change('draft');
    closePage();
    const again = new Map(store.m);
    await storeNote(id, 'newer note');
    await recoverDrafts();
    expect(await note()).toBe('newer note\n\ndraft');
    store.m = again;
    await recoverDrafts();
    expect(await note()).toBe('newer note\n\ndraft');
  });

  /** As another page would have left it: nothing of it in this page's memory. */
  const leftTag = (post: string, text: string, page = 'gone') => store.setItem(`twtdash:draft:tag:${post}:${page}`, JSON.stringify({ kind: 'tag', page, id: post, text }));

  it('a half-typed tag waits in the field of its post: it is not made a tag, and still there after another reload', async () => {
    const before = (await row()).tags;
    leftTag(id, 'Recipe ideas, diwa');
    const told = vi.fn();
    const off = onTagDrafts(told);
    await recoverDrafts();
    off();
    expect(told).toHaveBeenCalledTimes(1);
    expect((await row()).tags).toEqual(before);
    expect(tagDraft(id)).toBe('Recipe ideas, diwa');
    expect([...store.m.keys()].some((k) => k.endsWith(':gone'))).toBe(false);
    expect(store.length).toBe(1);
    draftTag(id, '');
    expect([store.length, tagDraft(id)]).toEqual([0, '']);
  });

  it('a half-typed tag of a post that is gone, or of a selection, is forgotten', async () => {
    leftTag('123', 'x1');
    leftTag('selection', 'x2');
    await recoverDrafts();
    expect(store.length).toBe(0);
  });

  it('waits while the page that is typing is still open', async () => {
    const waiting: Array<() => Promise<void>> = [];
    vi.stubGlobal('navigator', { locks: { request: (_: string, run: () => Promise<void>) => (waiting.push(run), Promise.resolve()) } });
    store.setItem('twtdash:draft:tag:x:other', JSON.stringify({ kind: 'tag', page: 'other', id, text: 'half' }));
    await recoverDrafts();
    expect(tagDraft(id)).toBe('');
    await waiting[0]!();
    expect(tagDraft(id)).toBe('half');
    draftTag(id, '');
  });
});
