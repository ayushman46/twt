/**
 * Puts posts read from another tool's file (lib/import-table) into the library.
 *
 * The file only knows what somebody typed or another program kept. So a post that is here already is only added to:
 * its tags, collections and note join the person's own, and nothing X said is replaced. A post that is not here comes
 * in as `partial`, without a source: everything on screen says so, and the first sync that finds it fills it in.
 */
import { classifyTweet, compileCategories } from './classify';
import { COLLECTION_COLORS } from './actions';
import { db, uid, type Dismissed } from './db';
import { clearUntouchedDemo, DEMO_PREFIX } from './demo';
import { same, undoLibrary, type Change, type LibraryChanges } from './export';
import { computeFacets } from './facets';
import { isFromFile } from './from-file';
import { nameKey, type FoundPost } from './import-table';
import { changeTime } from './ingest';
import { settled } from './journal';
import { forgetNoteTime } from './note-time';
import { tweetUrl } from './parse';
import type { Bookmark, Collection } from './types';
import { pushUndo } from './undo';
import { t } from '@/i18n/core';

/** More new collections than this, and the column holds something else. */
export const MAX_COLLECTIONS = 300;

/** What the library has of these posts, for the preview. */
export async function lookUp(ids: string[]): Promise<{ here: Set<string>; removed: Set<string>; collections: Map<string, string> }> {
  const [here, removed, cols] = await Promise.all([
    db.bookmarks.where('id').anyOf(ids).primaryKeys(),
    db.dismissed.where('id').anyOf(ids).primaryKeys(),
    db.collections.toArray(),
  ]);
  return { here: new Set(here as string[]), removed: new Set(removed as string[]), collections: new Map(cols.map((c) => [nameKey(c.name), c.name])) };
}

export interface ImportedPosts {
  added: number;
  /** Posts that were here and got something from the file. */
  updated: number;
  /** Posts that were here and had it all. */
  unchanged: number;
  collections: number;
  undoId?: number;
}

function enrich(mine: Bookmark, found: FoundPost, collections: string[]): Bookmark {
  const next: Bookmark = { ...mine };
  const tags = found.tags.filter((tag) => !mine.tags.includes(tag));
  if (tags.length) next.tags = [...mine.tags, ...tags];
  // A tag the person had given it elsewhere is their own now, not the AI's.
  if (mine.aiTags?.some((tag) => found.tags.includes(tag))) {
    const left = mine.aiTags.filter((tag) => !found.tags.includes(tag));
    if (left.length) next.aiTags = left;
    else delete next.aiTags;
  }
  const cols = collections.filter((id) => !mine.collections.includes(id));
  if (cols.length) next.collections = [...mine.collections, ...cols];
  if (found.note && !mine.note.includes(found.note)) {
    next.note = mine.note.trim() ? `${mine.note}\n\n${found.note}` : found.note;
    // The file does not say when its note was written.
    forgetNoteTime(next);
  }
  // The words and the author only where nothing is known: a second file may have what the first one lacked.
  if (isFromFile(mine)) {
    if (!mine.text.trim() && found.text) next.text = found.text;
    if (!mine.author.handle && found.handle) {
      next.author = { ...mine.author, handle: found.handle, name: mine.author.name || found.name || found.handle };
      next.url = tweetUrl(found.handle, mine.id);
    }
    if (mine.savedAtGuess && found.saved !== undefined) {
      next.savedAt = found.saved;
      delete next.savedAtGuess;
    }
  }
  return next;
}

export async function importPosts(found: readonly FoundPost[]): Promise<ImportedPosts> {
  // A change that is still being written to thousands of posts must not land on top of this one.
  await settled();
  const wanted = new Map<string, string>();
  for (const p of found) for (const name of p.collections) if (!wanted.has(nameKey(name))) wanted.set(nameKey(name), name);

  const changes: LibraryChanges = { posts: [], collections: [], categories: [], recall: [], dismissed: [], linkMarks: [] };
  let back: Dismissed[] = [];
  let samples: Bookmark[] = [];
  let updated = 0;
  // Only Dexie calls in here: anything else ends the transaction. A write that fails leaves everything as it was.
  await db.transaction('rw', [db.bookmarks, db.collections, db.categories, db.dismissed], async () => {
    const ids = found.map((p) => p.id);
    const [rows, removed, cols, categories] = await Promise.all([db.bookmarks.bulkGet(ids), db.dismissed.bulkGet(ids), db.collections.toArray(), db.categories.toArray()]);
    const now = Date.now();
    const updatedAt = await changeTime();
    const compiled = compileCategories(categories);

    const byName = new Map<string, string>();
    for (const c of cols) if (!byName.has(nameKey(c.name))) byName.set(nameKey(c.name), c.id);
    const made: Collection[] = [];
    for (const [key, name] of wanted) {
      if (byName.has(key)) continue;
      const c: Collection = { id: uid('col_'), name, emoji: '', icon: 'folder', color: COLLECTION_COLORS[made.length % COLLECTION_COLORS.length]!, createdAt: now, order: cols.length + made.length };
      made.push(c);
      byName.set(key, c.id);
    }

    const put: Bookmark[] = [];
    let guess = 0;
    found.forEach((p, i) => {
      const collections = [...new Set(p.collections.map((name) => byName.get(nameKey(name))!))];
      const mine = rows[i];
      if (mine) {
        const next = enrich(mine, p, collections);
        if (same(next, mine)) return;
        put.push({ ...next, facets: next.text === mine.text ? mine.facets : computeFacets(next), updatedAt, editedAt: updatedAt });
        changes.posts.push({ before: mine, after: { id: p.id, updatedAt } });
        updated++;
        return;
      }
      const tweet = {
        id: p.id,
        url: tweetUrl(p.handle, p.id),
        text: p.text,
        lang: 'und',
        // Ids from before November 2010 hold no time: such a post is at least as old as that.
        createdAt: p.posted ?? Date.UTC(2010, 10, 4),
        author: { id: '', handle: p.handle, name: p.name || p.handle, avatar: '', verified: false },
        metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
        media: [],
        links: [],
        hashtags: Array.from(p.text.matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu), (m) => m[1]!),
        mentions: [],
        isReply: false,
        isNote: false,
      };
      put.push({
        ...tweet,
        // Not from X, as far as anybody knows. A sync that finds it adds the source.
        sources: [],
        // Without a date the file's order is kept, as with posts X gives no time for (see lib/ingest).
        ...(p.saved === undefined ? { savedAt: now - ++guess, savedAtGuess: 1 as const } : { savedAt: p.saved }),
        capturedAt: now,
        updatedAt,
        editedAt: updatedAt,
        category: classifyTweet(tweet, compiled).category,
        categorySource: 'rule',
        tags: p.tags,
        collections,
        starred: 0,
        archived: 0,
        read: 0,
        note: p.note,
        facets: computeFacets(tweet),
        partial: true,
      });
      changes.posts.push({ after: { id: p.id, updatedAt } });
    });
    const added = changes.posts.length - updated;
    // Removed here before: a sync would go on leaving it out, and the post would never be filled in.
    back = removed.filter((d, i): d is Dismissed => !!d && !rows[i]);
    if (back.length) await db.dismissed.bulkDelete(back.map((d) => d.id));
    if (added) {
      samples = await db.bookmarks.where('id').startsWith(DEMO_PREFIX).toArray();
      if (samples.length) {
        await clearUntouchedDemo();
        const left = new Set(await db.bookmarks.where('id').startsWith(DEMO_PREFIX).primaryKeys());
        samples = samples.filter((b) => !left.has(b.id));
      }
    }
    if (made.length) await db.collections.bulkAdd(made);
    changes.collections = made.map((after): Change<Collection> => ({ after }));
    if (put.length) await db.bookmarks.bulkPut(put);
  });

  const added = changes.posts.length - updated;
  const result: ImportedPosts = { added, updated, unchanged: found.length - changes.posts.length, collections: changes.collections.length };
  if (!changes.posts.length && !changes.collections.length) return result;
  const run = async () => {
    await settled();
    // One step, as the import was: a post that is gone again without its mark in `dismissed` would come back with the next sync.
    return db.transaction('rw', [db.bookmarks, db.collections, db.categories, db.recall, db.dismissed, db.linkMarks], async () => {
      const n = await undoLibrary(changes);
      if (back.length) {
        const ids = back.map((d) => d.id);
        const [here, marked] = [await db.bookmarks.bulkGet(ids), await db.dismissed.bulkGet(ids)];
        await db.dismissed.bulkPut(back.filter((_, i) => !here[i] && !marked[i]));
      }
      // The samples that made room, unless there are real posts now.
      if (samples.length) {
        const [all, sample] = [await db.bookmarks.count(), await db.bookmarks.where('id').startsWith(DEMO_PREFIX).count()];
        if (all === sample) {
          const updatedAt = await changeTime();
          await db.bookmarks.bulkPut(samples.map((b) => ({ ...b, updatedAt })));
        }
      }
      return n;
    });
  };
  return { ...result, undoId: pushUndo({ label: t('importPosts.undone', { count: added + updated }), ids: [], run }).id };
}
