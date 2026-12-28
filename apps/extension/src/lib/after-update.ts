/**
 * The one line after an update by hand: which version this is now, what is new, and that the library is as it was,
 * which is said only when it was compared. The dashboard writes down a short sum of the library while it is used; the
 * first opening after an update compares it. All of it stays in this browser.
 */
import { storage } from 'wxt/utils/storage';
import type { Bookmark } from './types';
import { isNewer, notesIn, type VersionInfo } from './update-check';

export interface Updated {
  from: string;
  to: string;
  /** How many posts were compared and found unchanged. 0: not compared, or not the same. Undefined: not looked at yet. */
  same?: number;
}
export const updatedItem = storage.defineItem<Updated | null>('local:updated', { fallback: null });

export interface LibraryMark {
  posts: number;
  sum: number;
}
export const libraryMarkItem = storage.defineItem<LibraryMark | null>('local:libraryMark', { fallback: null });

/** What this version brought, in two short sentences. It is for the version it names: at the next release it is written anew. */
const NEWS: VersionInfo = {
  version: '1.5.3',
  notes: 'Fixed: after restoring a backup from another computer, a newer note no longer loses to an older one. Escape closes one thing at a time, and removing the sample data can be undone.',
  notesHi: 'ठीक किया: दूसरे कंप्यूटर का बैकअप रीस्टोर करने पर नया नोट अब पुराने नोट की वजह से नहीं छूटता। Escape एक बार में एक ही चीज़ बंद करता है, और सैंपल डेटा हटाना वापस लिया जा सकता है।',
};

export const whatsNew = (version: string, locale: string): string | undefined => (version === NEWS.version ? notesIn(NEWS, locale) : undefined);

/** Called by the background when the browser says that the extension was replaced. */
export async function rememberUpdate(from: string | undefined, to: string): Promise<void> {
  // Loading the same folder again is not an update.
  if (from && isNewer(to, from)) await updatedItem.setValue({ from, to });
}

export const clearUpdated = () => updatedItem.removeValue();

/** The same for the same posts with the same notes, tags, collections, category, star and place, in any order. */
export function libraryMark(posts: readonly Bookmark[]): LibraryMark {
  let sum = 0;
  for (const b of posts) {
    const text = `${b.id}\n${b.note}\n${b.tags.join('\t')}\n${b.collections.join('\t')}\n${b.category}\n${b.starred}${b.archived}${b.read}`;
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    sum = (sum + (h >>> 0)) % Number.MAX_SAFE_INTEGER;
  }
  return { posts: posts.length, sum };
}

/** With the whole library read: answer the question an update left, once, and write down how the library is now. */
export async function checkLibraryAfterUpdate(posts: readonly Bookmark[]): Promise<void> {
  const now = libraryMark(posts);
  const updated = await updatedItem.getValue();
  const before = await libraryMarkItem.getValue();
  if (updated && updated.same === undefined) await updatedItem.setValue({ ...updated, same: before?.sum === now.sum && before.posts === now.posts ? now.posts : 0 });
  if (before?.sum !== now.sum || before.posts !== now.posts) await libraryMarkItem.setValue(now);
}
