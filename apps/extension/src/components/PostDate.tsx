import { useT } from '@/i18n';
import { fmtCompact, fmtLongDate, fmtMonthDay, fmtNumber, fmtShortDate, isoTime } from '@/lib/format';
import { postDate, type DateBasis, type SortMetric } from '@/lib/post-date';
import { savedTimeKnown } from './home/saved-time';
import type { Bookmark } from '@/lib/types';

const WEEK = 7 * 86_400_000;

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
 * is listed, so the same post never shows two dates on two screens. The posted date says that it is one
 * where the others are dates of saving, and is always a day: "Posted Dec 18", not "Posted 3d".
 */
export function PostDate({ b, by, className }: { b: Bookmark; by?: DateBasis; className?: string }) {
  const t = useT();
  const { at, basis } = postDate(b, by);
  return (
    <time dateTime={isoTime(at)} data-date={basis} title={postDateTitle(b, t)} className={className}>
      {basis === (by ?? 'saved') ? fmtShortDate(at) : t('card.postedOn', { date: Date.now() - at < WEEK ? fmtMonthDay(at) : fmtShortDate(at) })}
    </time>
  );
}

/** The number a list is in order of, in the place of the date: "4.2K likes". `bare`: the number alone, for a narrow column. */
export function SortedCount({ b, metric, bare, className }: { b: Bookmark; metric: SortMetric; bare?: boolean; className?: string }) {
  const t = useT();
  const n = b.metrics[metric];
  // No views at all means that X gave no number.
  const full = n || metric === 'likes' ? t(`metric.${metric}`, { count: n }) : '';
  return (
    <span data-metric={metric} title={[full, postDateTitle(b, t)].filter(Boolean).join(' · ')} className={className}>
      {!full ? '—' : bare ? fmtCompact(n) : full.replace(fmtNumber(n), fmtCompact(n))}
    </span>
  );
}
