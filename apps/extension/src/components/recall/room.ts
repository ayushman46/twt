import { useLayoutEffect, useState, type RefObject } from 'react';

/** What follows a picture before the answers begin: the space under the post and, on a phone, "Add a note" (elsewhere it is beside Skip). */
const below = () => (window.innerWidth < 640 ? 80 : 24);
/** However little room there is, a picture smaller than this says nothing. The page scrolls instead. */
const SMALLEST = 176;
/** However much room there is, a picture is part of the post, not the page: about half the window, and never more than this. */
const TALLEST = 460;
/** The same function every time: a new one would measure again on every draw. */
const usual = () => TALLEST;
const HALF = 0.52;

export interface Room {
  /** The most height a picture may have. */
  room: number;
  /** The width of the column it stands in. */
  width: number;
}

/**
 * How tall the picture may be for the post to end above the answers, without scrolling.
 * `picture` is the block around it, `gap` what a link's name keeps from its picture, `most` a lower limit than the usual one, `least` the height below which the page scrolls instead. The page marks its parts: data-recall-head (progress), data-recall-dock (answers).
 */
export function usePictureRoom(picture: RefObject<HTMLElement | null>, gap = 0, most: () => number = usual, least = SMALLEST): Room {
  const [room, setRoom] = useState<Room>({ room: least, width: 0 });
  useLayoutEffect(() => {
    const el = picture.current;
    const article = el?.closest('article');
    const head = document.querySelector<HTMLElement>('[data-recall-head]');
    const dock = document.querySelector<HTMLElement>('[data-recall-dock]');
    if (!el || !article || !head?.parentElement || !dock) return;
    const measure = () => {
      // The space above the post is taken from where it is without centring or scrolling.
      // What stands before the progress (the first visit's one line about Recall) takes its room as well.
      let before = 0;
      for (let x = head.previousElementSibling; x; x = x.previousElementSibling) before += (x as HTMLElement).offsetHeight;
      const top = head.parentElement!.getBoundingClientRect().top + window.scrollY + before + head.offsetHeight + parseFloat(getComputedStyle(article.parentElement!).paddingTop);
      const above = el.getBoundingClientRect().top - article.getBoundingClientRect().top;
      // A link's picture has its name under it. (Its margin may be larger than `gap`: it holds the place of a picture that is smaller than expected.)
      const img = el.querySelector('a > img');
      const caption = img ? el.getBoundingClientRect().bottom - img.getBoundingClientRect().bottom - parseFloat(getComputedStyle(img).marginBottom) + gap : 0;
      const bottom = window.innerHeight - (parseFloat(getComputedStyle(dock).bottom) || 0) - dock.offsetHeight;
      const free = bottom - top - above - caption - below();
      const limit = most();
      const next = { room: Math.max(Math.min(least, limit), Math.floor(Math.min(free, window.innerHeight * HALF, limit))), width: el.offsetWidth };
      // Positions are fractions of a pixel, and differ a little while the post slides in: one pixel is no reason to resize a picture.
      setRoom((was) => (Math.abs(was.room - next.room) <= 1 && was.width === next.width ? was : next));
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
  }, [picture, gap, most, least]);
  return room;
}
