import { bookmarkTimeFromSortIndex } from './parse';
import type { Bookmark } from './types';

/** What has to be known about a post to date it. */
export type Dated = Pick<Bookmark, 'savedAt' | 'savedAtGuess' | 'capturedAt' | 'createdAt' | 'sortIndex'>;

const HOUR = 3_600_000;

/**
 * Whether `savedAt` is when the post was saved, rather than a placeholder. When X gives no bookmark time,
 * an import hands out times counting down from the moment it runs, to keep X's order (see lib/ingest).
 * Such a post looks "saved today" and must not feed "4 saved this week" or "you save most on Sundays".
 */
export function savedTimeKnown(b: Dated): boolean {
  if (!Number.isFinite(b.savedAt)) return false;
  if (b.savedAtGuess) return false;
  // Caught live, as it was saved: both times are the same instant.
  const lag = b.capturedAt - b.savedAt;
  if (!(lag > 0 && lag < 3 * HOUR)) return true;
  return bookmarkTimeFromSortIndex(b.sortIndex, b.createdAt) !== undefined;
}
