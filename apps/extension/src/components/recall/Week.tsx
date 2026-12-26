import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { getLocale, useT, type MessageKey } from '@/i18n';
import { fmtDate, fmtNumber } from '@/lib/format';
import { addDays, dayStart, firstDay, type RecallStats, type StreakInfo } from '@/lib/recall';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/overlays';
import { cn } from '../ui/primitives';
import type { Outlook } from './shared';

const lastSeven = (today: string) => Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));

/** The last seven days, today last: a tick for a day with a finished session. */
export function WeekDays({ stats, today, className }: { stats: RecallStats; today: string; className?: string }) {
  const t = useT();
  const active = new Set(stats.activeDays);
  const rest = new Set(stats.restDays);
  const began = firstDay(stats) ?? today;
  // "Mo Tu We" in English; other scripts use their narrow weekday names (cutting them would split letters).
  const short = (ms: number) => (getLocale() === 'en' ? fmtDate(ms, { weekday: 'short' }).slice(0, 2) : fmtDate(ms, { weekday: 'narrow' }));
  return (
    <ol className={cn('grid grid-cols-7 gap-1', className)} aria-label={t('recall.last7')}>
      {lastSeven(today).map((d) => {
        const isToday = d === today;
        const on = active.has(d);
        const start = dayStart(d);
        const day = fmtDate(start, { weekday: 'long' });
        const before = !on && !isToday && d < began;
        const state = on ? t('recall.dayDone', { day }) : before ? t('recall.dayBefore', { day }) : rest.has(d) ? t('recall.dayRest', { day }) : isToday ? t('recall.dayPending', { day }) : t('recall.dayMissed', { day });
        return (
          <li key={d} className="flex flex-col items-center gap-1.5">
            <span className="sr-only">{state}</span>
            <span aria-hidden className={cn('text-[11px]', isToday ? 'font-medium text-fg' : 'text-muted')}>
              {short(start)}
            </span>
            <span aria-hidden className={cn('grid size-6 place-items-center rounded-full text-[11px] text-muted', on ? 'bg-ink text-ink-fg' : !before && 'bg-hover', isToday && !on && 'ring-1 ring-line-strong ring-inset')}>
              {on ? <Check className="size-3" strokeWidth={2.5} /> : before ? '·' : rest.has(d) ? '–' : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The week and what is coming, in one quiet line. Nothing at all before the first review, and never a zero.
 * Opens to the details that used to be a column.
 */
export function WeekLine({ stats, streak, today, outlook, onDoneWith }: { stats: RecallStats; streak: StreakInfo; today: string; outlook?: Outlook; /** Opens the list of posts marked "Done with it". */ onDoneWith: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!stats.totalReviews) return null;
  const active = new Set(stats.activeDays);
  const due = outlook?.tomorrow ? t('recall.lineTomorrow', { count: outlook.tomorrow }) : outlook?.week ? t('recall.lineWeek', { count: outlook.week }) : '';
  const parts = [streak.current ? t('recall.widgetStreak', { count: streak.current }) : '', due].filter(Boolean);
  const rows = (
    [
      ['recall.dueTomorrow', outlook?.tomorrow],
      ['recall.dueWeek', outlook?.week],
      ['recall.inRotation', outlook?.inRotation],
      ['recall.longestStreak', streak.longest],
      ['recall.reviewsAllTime', stats.totalReviews],
    ] as Array<[MessageKey, number | undefined]>
  ).filter(([, v]) => v);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={[t('recall.thisWeek'), ...parts].join(', ')} className="-mr-2 flex min-h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[13px] text-muted transition-colors duration-150 hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg">
          <span aria-hidden className="flex shrink-0 gap-1">
            {lastSeven(today).map((d) => (
              <span key={d} className={cn('size-1.5 rounded-full', active.has(d) ? 'bg-ink' : 'bg-line-strong')} />
            ))}
          </span>
          {parts.length ? <span className="truncate tabular-nums">{parts.join(' · ')}</span> : null}
          <ChevronDown aria-hidden className="size-3.5 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={t('recall.overview')} className="w-[min(288px,calc(100vw-24px))] p-4">
        <WeekDays stats={stats} today={today} />
        {streak.current ? <p className="mt-4 text-[12px] leading-[18px] text-muted">{streak.todayCounts ? t('recall.streakDone', { count: streak.current, longest: streak.longest }) : t('recall.streakPending', { count: streak.current })}</p> : null}
        <dl className="mt-4 space-y-2">
          {rows.map(([label, v]) => (
            <div key={label} className="flex items-baseline justify-between gap-3">
              <dt className="text-muted">{t(label)}</dt>
              <dd className="font-medium text-fg tabular-nums">{fmtNumber(v!)}</dd>
            </div>
          ))}
        </dl>
        {outlook?.mastered ? (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onDoneWith();
            }}
            className="-mx-2 mt-2 flex min-h-8 w-[calc(100%+16px)] items-center justify-between gap-3 rounded-lg px-2 text-left text-muted transition-colors duration-150 hover:bg-hover hover:text-fg max-md:min-h-11"
          >
            {t('recall.doneWithCount', { count: outlook.mastered })} <ChevronRight aria-hidden className="size-3.5 shrink-0" />
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
