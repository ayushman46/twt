import { savedTimeKnown } from '@/components/home/saved-time';
import type { SortKey } from './query';
import type { Bookmark } from './types';

export type DateBasis = 'saved' | 'posted';

/**
 * Which date a list of posts shows. This is a library of saves, so it is the day a post was saved,
 * unless the list is in order of posting: then the dates follow that order.
 */
export const dateBasis = (sort: SortKey): DateBasis => (sort === 'newest' || sort === 'oldest' ? 'posted' : 'saved');

/** The one date shown beside a post, on every screen. The saved date when it is really known, else the posted date. */
export function postDate(b: Pick<Bookmark, 'savedAt' | 'capturedAt' | 'createdAt' | 'sortIndex'>, by: DateBasis = 'saved'): { at: number; basis: DateBasis } {
  return by === 'saved' && savedTimeKnown(b) ? { at: b.savedAt, basis: 'saved' } : { at: b.createdAt, basis: 'posted' };
}
