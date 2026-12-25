import { Brain, Check, FlaskConical, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { announce } from '@/store/ui';
import { rich, useT } from '@/i18n';
import { navigate } from '@/hooks/route';
import { loadDemoLibrary } from '@/lib/demo';
import { nextDayStart, type RecallRating, type RecallStats, type StreakInfo } from '@/lib/recall';
import type { Bookmark } from '@/lib/types';
import { startSync, SyncButton } from '../SyncControl';
import { Button, EmptyState, Kbd, cn } from '../ui/primitives';
import { WeekDays } from './Week';
import { countdown, postLine, ratingLabel } from './shared';

/** The last page of the day: what you went over, the week so far, and a way out. No confetti. */
export function SessionDone({
  celebrate,
  reviewed,
  posts,
  streak,
  stats,
  today,
  dueTomorrow,
  now,
  canExtend,
  extending,
  onExtend,
  onOpen,
  lastRating,
  onUndo,
  keys,
}: {
  /** The session was finished just now, on this screen. */
  celebrate: boolean;
  reviewed: number;
  /** Today's posts, in the order they were answered (archived ones left out). */
  posts: Bookmark[];
  streak: StreakInfo;
  stats: RecallStats;
  today: string;
  dueTomorrow?: number;
  now: number;
  canExtend: boolean;
  extending: boolean;
  onExtend: () => void;
  onOpen: (id: string) => void;
  /** The answer Undo would take back, while there is one. */
  lastRating?: RecallRating;
  onUndo: () => void;
  /** One-key shortcuts are on. */
  keys: boolean;
}) {
  const t = useT();
  const cta = useRef<HTMLButtonElement>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (celebrate) cta.current?.focus({ preventScroll: true });
  }, [celebrate]);
  const best = streak.current > 1 && streak.current >= streak.longest;
  const line = best ? t('recall.longestYet') : streak.current === 1 ? t('recall.dayOne') : streak.current > 1 ? t('recall.inARow', { count: streak.current }) : '';
  const shown = all ? posts : posts.slice(0, 5);
  return (
    <section aria-labelledby="recall-done-title" className={cn('py-10', celebrate && 'recall-in')}>
      <h2 id="recall-done-title" className="text-page text-fg">
        {t('recall.doneTitle')}
      </h2>
      <p className="mt-2 text-[15px] leading-[23px] text-muted">
        {t('recall.revisited', { count: reviewed })} {line}
      </p>

      <WeekDays stats={stats} today={today} className="mt-8 max-w-[288px]" />

      {posts.length ? (
        <div className="mt-8">
          <h3 className="text-[13px] font-medium text-muted">{t('recall.doneList')}</h3>
          <ul className="mt-1">
            {shown.map((b) => (
              <li key={b.id}>
                <button type="button" data-id={b.id} onClick={() => onOpen(b.id)} className="-mx-3 flex min-h-10 w-[calc(100%+24px)] items-baseline gap-4 rounded-lg px-3 py-2 text-left transition-colors duration-150 hover:bg-hover active:bg-active">
                  <span dir="auto" className="min-w-0 flex-1 truncate text-[15px] leading-[23px] text-fg">
                    {postLine(b)}
                  </span>
                  <span className="max-w-[40%] shrink-0 truncate text-[13px] text-muted">{b.author.name || `@${b.author.handle}`}</span>
                </button>
              </li>
            ))}
          </ul>
          {posts.length > shown.length ? (
            <Button size="sm" variant="ghost" className="mt-1 -ml-3 text-muted" onClick={() => setAll(true)}>
              {t('ask.showAll', { count: posts.length })}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Button ref={cta} variant="primary" onClick={() => navigate('#/library/all')}>
          {t('recall.backToLibrary')}
        </Button>
        <Button variant="ghost" disabled={!canExtend} loading={extending} onClick={onExtend}>
          {t('recall.reviewMore', { count: 5 })}
        </Button>
        {lastRating ? (
          <Button variant="ghost" className="text-muted hover:text-fg max-sm:-ml-3.5" onClick={onUndo} aria-keyshortcuts={keys ? 'Z' : undefined}>
            <Undo2 /> {t('recall.undoRating', { rating: ratingLabel(lastRating) })} {keys ? <Kbd className="ml-0.5 hidden sm:inline-flex">Z</Kbd> : null}
          </Button>
        ) : null}
      </div>
      <p className="mt-4 text-[13px] text-muted tabular-nums">
        {t('recall.nextSession', { time: countdown(nextDayStart(now) - now) })}
        {dueTomorrow ? ` · ${t('recall.lineTomorrow', { count: dueTomorrow })}` : ''}
      </p>
    </section>
  );
}

export function NoLibrary() {
  const t = useT();
  const [loading, setLoading] = useState(false);
  return (
    <EmptyState
      icon={<Brain />}
      title={t('recall.emptyTitle')}
      action={
        <>
          <SyncButton size="md" />
          <Button
            variant="ghost"
            loading={loading}
            onClick={async () => {
              setLoading(true);
              try {
                const n = await loadDemoLibrary();
                announce(`${t('welcome.demoLoaded', { count: n })} ${t('recall.demoReady')}`);
              } finally {
                setLoading(false);
              }
            }}
          >
            {loading ? null : <FlaskConical />} {t('recall.tryDemo')}
          </Button>
        </>
      }
    >
      {t('recall.emptyBody')}
    </EmptyState>
  );
}

export function CaughtUp({ now, filtered, streak, onIncludeAll }: { now: number; filtered: boolean; streak: number; onIncludeAll: () => void }) {
  const t = useT();
  return (
    <EmptyState
      icon={<Check />}
      title={t('recall.caughtUp')}
      action={
        filtered ? (
          <Button variant="outline" onClick={onIncludeAll}>
            {t('recall.includeAllCategories')}
          </Button>
        ) : (
          <Button variant="outline" onClick={() => void startSync('bookmark', 'quick')}>
            {t('popup.syncNew')}
          </Button>
        )
      }
    >
      <p>{rich(t('recall.nothingDue', { time: countdown(nextDayStart(now) - now) }), { b: (s) => <span className="font-medium text-fg tabular-nums">{s}</span> })}</p>
      {filtered ? <p className="mt-1">{t('recall.filteredHint')}</p> : streak ? <p className="mt-1">{t('recall.streakSafe')}</p> : null}
    </EmptyState>
  );
}
