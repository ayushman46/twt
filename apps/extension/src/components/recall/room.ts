import { useLayoutEffect, useState, type RefObject } from 'react';

/** What follows a picture before the answers begin: the space under the post and, on a phone, "Add a note" (elsewhere it is beside Skip). */
const below = () => (window.innerWidth < 640 ? 80 : 24);
/** However little room there is, a picture smaller than this says nothing. The page scrolls instead. */
const SMALLEST = 176;

/**
 * How tall the picture may be for the post to end above the answers, without scrolling.
 * `picture` is the block around it. The page marks its parts: data-recall-head (progress), data-recall-dock (answers).
 */
export function usePictureRoom(picture: RefObject<HTMLElement | null>): number {
  const [room, setRoom] = useState(SMALLEST);
  useLayoutEffect(() => {
    const el = picture.current;
    const article = el?.closest('article');
    const head = document.querySelector<HTMLElement>('[data-recall-head]');
    const dock = document.querySelector<HTMLElement>('[data-recall-dock]');
    if (!el || !article || !head?.parentElement || !dock) return;
    const measure = () => {
      // The space above the post is taken from where it is without centring or scrolling.
      const top = head.parentElement!.getBoundingClientRect().top + window.scrollY + head.offsetHeight + parseFloat(getComputedStyle(article.parentElement!).paddingTop);
      const above = el.getBoundingClientRect().top - article.getBoundingClientRect().top;
      // A link's picture has its name under it.
      const img = el.querySelector('a > img');
      const caption = img ? el.getBoundingClientRect().bottom - img.getBoundingClientRect().bottom : 0;
      const bottom = window.innerHeight - (parseFloat(getComputedStyle(dock).bottom) || 0) - dock.offsetHeight;
      setRoom(Math.max(SMALLEST, Math.floor(bottom - top - above - caption - below())));
    };
    measure();
    // The article covers words that wrap again and fonts that arrive late; the dock, answers that need two rows.
    const sizes = new ResizeObserver(measure);
    sizes.observe(article);
    sizes.observe(dock);
    window.addEventListener('resize', measure);
    return () => {
      sizes.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [picture]);
  return room;
}
