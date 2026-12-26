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

/** Today's Recall: the first card's opening words are the invitation. Nothing to review, no block. */
export function RecallLine({ first }: { first: Bookmark | null | undefined }) {
  useT();
  const s = useRecallSummary();
  const now = useClock(60_000);
  if (!s || first === undefined) return <div className="fp-recall skeleton h-[129px] rounded-xl" aria-hidden />;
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
      className="fp-recall group block rounded-xl bg-tile p-4 text-left transition-colors duration-150 ease-out hover:bg-tile-hover active:bg-tile-active"
    >
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <span className="text-section text-fg">{done ? t('recall.todayDone') : t('recall.widgetTitle')}</span>
        <span className="flex items-center gap-2 text-[13px] leading-5 text-muted tabular-nums">
          {detail}
          <ArrowRight aria-hidden className="size-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
        </span>
      </span>
      {!done && words ? (
        <span lang={postLang(first!.lang)} dir="auto" className="fp-words mt-1.5 line-clamp-3 text-body text-pretty break-words text-fg-2">
          {words}
        </span>
      ) : null}
    </button>
  );
}
