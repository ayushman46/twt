import { ArrowRight, Check } from 'lucide-react';
import { loadRecall } from '@/lazy-screens';
import { countdownParts, nextDayStart, useClock, useRecallSummary } from '@/lib/recall';
import { t, useT } from '@/i18n';
import { navigate } from '@/hooks/route';
import { cn } from './ui/primitives';

/** "6h 12m" until the next session, in the UI language (same wording as the Recall screen). */
function countdown(ms: number): string {
  const { h, m } = countdownParts(ms);
  if (h) return t('recall.countdownHm', { h, m });
  return m ? t('recall.countdownM', { m }) : t('recall.countdownSoon');
}

/**
 * "Today's Recall" row for Home: title, a muted sub-line and one action.
 * Self-contained (reads Recall state itself); renders a skeleton while loading.
 */
export function RecallWidget({ className }: { className?: string }) {
  useT();
  const s = useRecallSummary();
  const now = useClock(60_000);

  if (!s) return <div className={cn('skeleton h-16 rounded-xl', className)} aria-hidden />;

  const done = s.doneToday;
  const pct = s.planned ? (s.reviewedToday / s.planned) * 100 : 0;
  const title = done ? t('recall.todayDone') : s.dueToday ? t('recall.widgetTitle') : t('recall.widgetCaughtUp');
  const time = countdown(nextDayStart(now) - now);
  const detail = done
    ? t('recall.widgetDone', { count: s.reviewedToday, time })
    : s.dueToday
      ? s.reviewedToday
        ? t('recall.widgetLeft', { left: s.dueToday, total: s.planned })
        : t('recall.widgetCards', { count: s.dueToday })
      : t('recall.nextSession', { time });
  const streakText = t(s.streakAtRisk ? 'recall.widgetKeepStreak' : 'recall.widgetStreak', { count: s.streak });
  const action = done ? t('recall.widgetMore') : s.dueToday ? (s.reviewedToday ? t('recall.widgetContinue') : t('recall.widgetStart')) : t('recall.widgetOpen');
  const primary = !done && !!s.dueToday;

  return (
    <button
      type="button"
      onClick={() => navigate('#/recall')}
      onPointerEnter={() => void loadRecall()}
      onFocus={() => void loadRecall()}
      className={cn('flex w-full items-center gap-4 rounded-xl border border-line bg-panel px-4 py-3.5 text-left transition-colors hover:bg-hover', className)}
    >
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2 text-[14px] font-semibold tracking-[-0.01em]">
          {done ? <Check aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={2} /> : null}
          <span className="truncate">{title}</span>
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
          <span className="truncate">{detail}</span>
          {s.streak ? <span className="shrink-0 tabular-nums">· {streakText}</span> : null}
        </span>
        {s.reviewedToday && !done ? (
          <span className="mt-2 block h-1 max-w-[240px] overflow-hidden rounded-full bg-panel-2" aria-hidden>
            <span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
          </span>
        ) : null}
      </span>

      <span
        className={cn(
          'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border bg-panel px-3 text-[13px] font-medium transition-colors',
          primary ? 'border-line-strong text-fg' : 'border-line text-fg-2',
        )}
      >
        {action}
        <ArrowRight aria-hidden className="size-4" />
      </span>
    </button>
  );
}
