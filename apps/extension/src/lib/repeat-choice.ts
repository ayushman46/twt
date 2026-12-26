import type { Bookmark } from './types';
import { lastChoice } from './last-choice';
import { addPostsToCollection, categorizePosts, tagPosts } from './library-ops';

/** Shift+C, Shift+M, Shift+T: the last category, collection or tag again. False when there is none, or it no longer `exists`. */
export function repeatChoice(kind: 'category' | 'collection' | 'tag', posts: Bookmark[], exists: (id: string) => boolean): boolean {
  const { category, collection, tag } = lastChoice();
  if (kind === 'tag') {
    if (!tag) return false;
    // Named in a toast: with no field on screen nothing else says which tag it was.
    void tagPosts(posts, [tag], { say: true });
    return true;
  }
  const to = kind === 'category' ? category : collection;
  if (!to || !exists(to.id)) return false;
  void (kind === 'category' ? categorizePosts(posts, to.id, to.name) : addPostsToCollection(posts, to));
  return true;
}
