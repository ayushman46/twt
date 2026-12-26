/**
 * Posts removed from twtdash that are still saved on X. Syncs read them again every time, so without a
 * record they would come straight back. Ways back for the user: Undo, bookmarking the post again on X,
 * restoring a backup, or Full resync (which says so).
 *
 * Collections made from X bookmark folders have the same problem, so a deleted one leaves a mark here too.
 *
 * The writers join the caller's transaction, so they change together with the bookmarks row.
 */
import { db, type Dismissed } from './db';
import { bookmarkTimeFromSortIndex, snowflakeToMs, type TimelineTweet } from './parse';
import type { Bookmark, Source } from './types';

/** Clocks of this device and X may differ a little. */
const CLOCK_SLACK = 5 * 60_000;

/** A bookmark position another one can be compared with: a restored file may hold anything, and an impossible one would hide the post for good. */
export const usablePosition = (sortIndex: string | undefined): sortIndex is string => (snowflakeToMs(sortIndex) ?? Infinity) <= Date.now() + 86_400_000;

/** Remember that these posts were removed here, for each place X would list them again. */
export async function dismiss(posts: Array<Pick<Bookmark, 'id' | 'sources' | 'sortIndex'>>): Promise<void> {
  const listed = posts.filter((p) => p.sources.length);
  if (!listed.length) return;
  const before = await db.dismissed.bulkGet(listed.map((p) => p.id));
  const at = Date.now();
  await db.dismissed.bulkPut(
    listed.map((p, i) => {
      const sortIndex = p.sources.includes('bookmark') ? p.sortIndex : before[i]?.sortIndex;
      return { id: p.id, sources: [...new Set([...(before[i]?.sources ?? []), ...p.sources])], sortIndex: usablePosition(sortIndex) ? sortIndex : undefined, at };
    }),
  );
}

/** Forget that posts were removed (for one source, or altogether). */
export async function undismiss(ids: string[], source?: Source): Promise<void> {
  if (!ids.length) return;
  if (!source) return db.dismissed.bulkDelete(ids);
  const rows = (await db.dismissed.bulkGet(ids)).filter((d): d is Dismissed => !!d);
  const left = rows.map((d) => ({ ...d, sources: d.sources.filter((s) => s !== source) }));
  await db.dismissed.bulkDelete(left.filter((d) => !d.sources.length).map((d) => d.id));
  await db.dismissed.bulkPut(left.filter((d) => d.sources.length));
}

const FOLDER_PREFIX = 'xfolder:';

/** Id of the row that says "the collection of this X folder was deleted". Bringing the collection back outranks it. */
export const folderMark = (xFolderId: string) => FOLDER_PREFIX + xFolderId;
export const isFolderMark = (id: string) => id.startsWith(FOLDER_PREFIX);

export async function dismissFolder(xFolderId: string): Promise<void> {
  await db.dismissed.put({ id: folderMark(xFolderId), sources: [], at: Date.now() });
}

/** Full resync: X's folders become collections again. */
export async function undismissFolders(): Promise<void> {
  await db.dismissed.where('id').startsWith(FOLDER_PREFIX).delete();
}

/** The post was bookmarked on X again after it was removed here (on a phone, say): a new save. */
export function savedAgain(d: Dismissed, { tweet, sortIndex }: TimelineTweet): boolean {
  const at = bookmarkTimeFromSortIndex(sortIndex, tweet.createdAt);
  if (at === undefined) return false;
  return usablePosition(d.sortIndex) ? BigInt(sortIndex!) > BigInt(d.sortIndex) : at > d.at + CLOCK_SLACK;
}
