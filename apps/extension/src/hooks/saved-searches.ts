import { useMemo } from 'react';
import { findSaved, readSavedSearches, savedSearchesItem, type SavedSearch } from '@/lib/saved-searches';
import { useStorageItem } from '@/hooks/data';
import type { Route } from '@/hooks/route';
import { useUi } from '@/store/ui';

const NONE: SavedSearch[] = [];

export function useSavedSearches(): SavedSearch[] {
  const stored = useStorageItem(savedSearchesItem, NONE);
  return useMemo(() => (stored?.length ? readSavedSearches(stored) : NONE), [stored]);
}

/** The id of the saved search on screen. Draws again when that changes, not at every letter typed. */
export function useOpenSaved(list: readonly SavedSearch[], route: Route): string | undefined {
  return useUi((s) => (route.page === 'library' && list.length ? findSaved(list, s.query, route.scope)?.id : undefined));
}
