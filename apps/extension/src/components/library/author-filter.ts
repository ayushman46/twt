/**
 * On a phone "posts by this person" is a chip under the search field, not `from:"mayabuilds"` inside it.
 * The search itself stays one string: these two take the filter out of it and put it back.
 */
import { fromAuthor } from '@/lib/query';

export interface AuthorFilter {
  /** The handle (or full name) in the filter. */
  who: string;
  /** The search without it, exactly as typed. */
  rest: string;
}

const FROM = /(^|\s)from:"([^"]+)"(?=\s|$)/gi;

/** The one `from:"…"` of a search. null when there is none, or more than a chip can say (two people, or a side of an OR). */
export function splitAuthor(query: string): AuthorFilter | null {
  const found = [...query.matchAll(FROM)];
  const m = found[0];
  if (found.length !== 1 || !m || /\sOR(\s|$)/.test(query)) return null;
  const before = query.slice(0, m.index);
  const after = query.slice(m.index + m[0].length);
  return { who: m[2]!, rest: before ? before + after : after.replace(/^\s/, '') };
}

/** The search for `rest` within one person's posts. */
export const joinAuthor = (who: string, rest: string) => (rest ? `${fromAuthor(who)} ${rest}` : fromAuthor(who));
