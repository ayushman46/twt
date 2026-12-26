import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef } from 'react';
import { db } from '@/lib/db';
import { buildQueue, dayKey, isPlayable, normalizePrefs, pendingIds, recallPrefsItem, recallSessionItem, sessionMatches, useClock, useStoredItem, withoutDeleted } from '@/lib/recall';
import type { Bookmark } from '@/lib/types';
import type { LibraryData } from '@/hooks/library';
import { openingOf } from '@/lib/recall-opening';
import { plainText, recallSeen, type RecallSeen } from './featured';

export interface RecallToday {
  /** The post today's Recall opens with; none when there is nothing to review. */
  first: Bookmark | null;
  /** Its words as Home may give them: no more than Recall itself shows at first. */
  words: string;
  /** What Recall has shown or is about to show, as it stood when this page opened. */
  seen: RecallSeen;
}

/** Today's Recall, for Home. Reads the plan, or works out the one Recall would make, without saving it. `undefined` while loading. */
export function useRecallToday(lib: LibraryData): RecallToday | undefined {
  const [prefs] = useStoredItem(recallPrefsItem);
  const [session] = useStoredItem(recallSessionItem);
  const now = useClock();
  const today = dayKey(now);
  const ready = !lib.loading && !lib.partial && !!prefs && session !== undefined;
  const cards = useLiveQuery(() => db.recall.toArray(), []);
  const live = useMemo(() => {
    if (!ready || !cards) return undefined;
    const p = withoutDeleted(normalizePrefs(prefs), lib.categories.map((c) => c.id));
    const byCard = new Map(cards.map((c) => [c.id, c]));
    if (session && sessionMatches(session, p, today, lib.bookmarks.length)) {
      const first = pendingIds(session).map((id) => lib.byId.get(id)).find((b) => isPlayable(b, b && byCard.get(b.id))) ?? null;
      return { first, plan: session.ids, cards };
    }
    const mine = session?.day === today ? session : null;
    const reviewed = new Set(mine?.reviewed ?? []);
    const plan = buildQueue({
      bookmarks: lib.bookmarks,
      byId: lib.byId,
      dueCards: cards.filter((c) => c.due <= now),
      knownIds: new Set(byCard.keys()),
      exclude: reviewed,
      limit: Math.max(0, p.cardsPerDay + (mine?.bonus ?? 0) - reviewed.size),
      categories: p.categories,
      everything: p.everything,
      day: today,
      now,
    });
    return { first: (plan[0] && lib.byId.get(plan[0])) || null, plan: [...reviewed, ...plan], cards };
  }, [ready, cards, prefs, session, today, lib.bookmarks, lib.categories]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once a visit and day: a plan that is not made yet changes when a post is read, and the post you just opened must not
  // be swapped for another. Only a library that has doubled since, in a first sync, is worth a new look.
  const held = useRef<{ day: string; size: number; seen: RecallSeen } | null>(null);
  if (!live) return undefined;
  const size = lib.bookmarks.length;
  if (held.current?.day !== today || size > held.current.size * 2) held.current = { day: today, size, seen: recallSeen(live.cards, live.plan, now) };
  const { first } = live;
  const card = first && normalizePrefs(prefs).hideFirst ? live.cards.find((c) => c.id === first.id) : undefined;
  return { first, words: first ? (openingOf(first, card) ?? plainText(first)) : '', seen: held.current.seen };
}
