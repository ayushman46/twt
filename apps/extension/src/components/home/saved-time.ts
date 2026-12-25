import { bookmarkTimeFromSortIndex } from '@/lib/parse';
import type { Bookmark } from '@/lib/types';

const HOUR = 3_600_000;

/**
 * Whether `savedAt` is when the post was saved, rather than a placeholder. When X gives no bookmark time,
 * an import hands out times counting down from the moment it runs, to keep X's order (see lib/ingest).
 * Such a post looks "saved today" and must not feed "4 saved this week" or "you save most on Sundays".
 */
export function savedTimeKnown(b: Pick<Bookmark, 'savedAt' | 'capturedAt' | 'createdAt' | 'sortIndex'>): boolean {
  if (!Number.isFinite(b.savedAt)) return false;
  if (bookmarkTimeFromSortIndex(b.sortIndex, b.createdAt) !== undefined) return true;
  // Caught live, as it was saved: both times are the same instant.
  const lag = b.capturedAt - b.savedAt;
  return !(lag > 0 && lag < 3 * HOUR);
}
