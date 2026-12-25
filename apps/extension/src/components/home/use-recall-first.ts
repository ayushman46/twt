import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { db } from '@/lib/db';
import { buildQueue, dayKey, isPlayable, normalizePrefs, pendingIds, recallPrefsItem, recallSessionItem, sessionMatches, useClock, useStoredItem } from '@/lib/recall';
import type { Bookmark } from '@/lib/types';
import type { LibraryData } from '@/hooks/library';

/**
 * The post today's Recall opens with. Reads the plan, or works out the one Recall would make, without
 * saving it. `undefined` while loading, `null` when there is nothing to review.
 */
export function useRecallFirst(lib: LibraryData): Bookmark | null | undefined {
  const [prefs] = useStoredItem(recallPrefsItem);
  const [session] = useStoredItem(recallSessionItem);
  const now = useClock();
  const today = dayKey(now);
  const ready = !lib.loading && !lib.partial && !!prefs && session !== undefined;
  const cards = useLiveQuery(() => db.recall.toArray(), []);
  return useMemo(() => {
    if (!ready || !cards) return undefined;
    const p = normalizePrefs(prefs);
    const byCard = new Map(cards.map((c) => [c.id, c]));
    if (session && sessionMatches(session, p, today, lib.bookmarks.length)) {
      return pendingIds(session).map((id) => lib.byId.get(id)).find((b) => isPlayable(b, b && byCard.get(b.id))) ?? null;
    }
    const mine = session?.day === today ? session : null;
    const reviewed = new Set(mine?.reviewed ?? []);
    const [id] = buildQueue({
      bookmarks: lib.bookmarks,
      byId: lib.byId,
      dueCards: cards.filter((c) => c.due <= now),
      knownIds: new Set(byCard.keys()),
      exclude: reviewed,
      limit: Math.max(0, p.cardsPerDay + (mine?.bonus ?? 0) - reviewed.size),
      categories: p.categories,
      day: today,
      now,
    });
    return (id && lib.byId.get(id)) || null;
  }, [ready, cards, prefs, session, today, lib.bookmarks]); // eslint-disable-line react-hooks/exhaustive-deps
}
