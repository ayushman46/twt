import { useT } from '@/i18n';
import { fmtLongDate, fmtShortDate, isoTime } from '@/lib/format';
import { postDate, type DateBasis } from '@/lib/post-date';
import { savedTimeKnown } from './home/saved-time';
import type { Bookmark } from '@/lib/types';

/** The dot between two facts on one line, 6px from each, silent. */
export const Dot = () => (
  <span aria-hidden className="mx-1.5">
    ·
  </span>
);

/** "Saved 24 Dec 2026, 5:35 PM, posted 23 Dec 2026, 9:10 AM": which date is which, for tooltips and screen readers. */
export function postDateTitle(b: Bookmark, t: ReturnType<typeof useT>): string {
  const posted = fmtLongDate(b.createdAt);
  return savedTimeKnown(b) ? t('card.savedAndPosted', { saved: fmtLongDate(b.savedAt), posted }) : t('card.postedOn', { date: posted });
}

/**
 * The short date beside a post ("23h", "Dec 18"), by the rule in lib/post-date. Use it wherever a post
 * is listed, so the same post never shows two dates on two screens.
 */
export function PostDate({ b, by, className }: { b: Bookmark; by?: DateBasis; className?: string }) {
  const t = useT();
  const { at, basis } = postDate(b, by);
  return (
    <time dateTime={isoTime(at)} data-date={basis} title={postDateTitle(b, t)} className={className}>
      {fmtShortDate(at)}
    </time>
  );
}
