import { ArrowRight } from 'lucide-react';
import { loadRecall } from '@/lazy-screens';
import { countdownParts, nextDayStart, useClock, useRecallSummary } from '@/lib/recall';
import type { Bookmark } from '@/lib/types';
import { t, useT } from '@/i18n';
import { navigate } from '@/hooks/route';
import { postLang } from '@/components/TweetText';
import { plainText } from './featured';

/** "6h 12m" until the next session (same wording as the Recall screen). */
function countdown(ms: number): string {
  const { h, m } = countdownParts(ms);
  if (h) return t('recall.countdownHm', { h, m });
  return m ? t('recall.countdownM', { m }) : t('recall.countdownSoon');
}

/** Today's Recall in one line: the first card's opening words are the invitation. Nothing to review, no line. */
export function RecallLine({ first }: { first: Bookmark | null | undefined }) {
  useT();
  const s = useRecallSummary();
  const now = useClock(60_000);
  if (!s || first === undefined) return <div className="skeleton h-12 rounded-xl" aria-hidden />;
  const done = s.doneToday || !first;
  if (done && !s.reviewedToday) return null;

  const words = first ? plainText(first) : '';
  const detail = done
    ? t('recall.widgetDone', { count: s.reviewedToday, time: countdown(nextDayStart(now) - now) })
    : s.reviewedToday
      ? t('recall.widgetLeft', { left: s.dueToday, total: s.planned })
      : t('recall.widgetCards', { count: s.dueToday });

  return (
    <button
      type="button"
      data-home-recall
      onClick={() => navigate('#/recall')}
      onPointerEnter={() => void loadRecall()}
      onFocus={() => void loadRecall()}
      className="group flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl bg-tile px-4 py-3 text-left transition-colors duration-150 ease-out hover:bg-tile-hover @2xl:flex-nowrap"
    >
      <span className="shrink-0 text-[13px] font-medium text-fg">{done ? t('recall.todayDone') : t('recall.widgetTitle')}</span>
      {!done && words ? (
        <span lang={postLang(first!.lang)} dir="auto" className="order-last w-full min-w-0 truncate text-[15px] leading-6 text-fg-2 @2xl:order-none @2xl:w-auto @2xl:flex-1">
          {words}
        </span>
      ) : null}
      <span className="ml-auto flex shrink-0 items-center gap-2 text-[13px] text-muted tabular-nums">
        {detail}
        <ArrowRight aria-hidden className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
      </span>
    </button>
  );
}
