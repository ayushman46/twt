import { Brain, Check, FlaskConical, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { announce } from '@/store/ui';
import { rich, useT, type MessageKey } from '@/i18n';
import { navigate } from '@/hooks/route';
import { loadDemoLibrary } from '@/lib/demo';
import { nextDayStart, type RecallRating, type RecallStats, type StreakInfo } from '@/lib/recall';
import { startSync, SyncButton } from '../SyncControl';
import { Button, EmptyState, Kbd, cn } from '../ui/primitives';
import { postDir, postLang } from '../TweetText';
import { WeekDays } from './Week';
import { countdown, postLine, ratingLabel, type EndGroup, type endGroups } from './shared';

const GROUP: Record<EndGroup, MessageKey> = { soon: 'recall.groupSoon', later: 'recall.groupLater', done: 'recall.groupDone', archived: 'recall.rating.notUseful' };

/** The last page of the day: what you went over, the week so far, and a way out. No confetti. */
export function SessionDone({
  celebrate,
  reviewed,
  groups,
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
  /** Today's posts, by what happens to them next. */
  groups: ReturnType<typeof endGroups>;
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
  // The title gets the focus, not a button: the key that gave the last answer may still be down.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (celebrate) title.current?.focus({ preventScroll: true });
  }, [celebrate]);
  const best = streak.current > 1 && streak.current >= streak.longest;
  const line = best ? t('recall.longestYet') : streak.current === 1 ? t('recall.dayOne') : streak.current > 1 ? t('recall.inARow', { count: streak.current }) : '';
  return (
    <section aria-labelledby="recall-done-title" className={cn('py-10', celebrate && 'recall-in')}>
      <h2 ref={title} tabIndex={-1} id="recall-done-title" className="text-page text-fg outline-none">
        {t('recall.doneTitle')}
      </h2>
      <p className="mt-2 text-[15px] leading-[23px] text-muted">
        {t('recall.revisited', { count: reviewed })} {line}
      </p>

      <WeekDays stats={stats} today={today} className="mt-8 max-w-[288px]" />

      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!canExtend} loading={extending} onClick={onExtend}>
          {t('recall.reviewMore', { count: 5 })}
        </Button>
        <Button variant="ghost" onClick={() => navigate('#/library/all')}>
          {t('recall.backToLibrary')}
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

      {groups.map((g) => (
        <div key={g.id} data-recall-group={g.id} className="mt-8">
          <h3 className="text-[13px] font-medium text-muted">{t(GROUP[g.id])}</h3>
          <ul className="mt-1">
            {g.posts.map((b) => (
              <li key={b.id}>
                <button type="button" data-id={b.id} onClick={() => onOpen(b.id)} className="-mx-3 flex min-h-10 w-[calc(100%+24px)] items-baseline gap-4 rounded-lg px-3 py-2 text-left transition-colors duration-150 hover:bg-hover active:bg-active">
                  <span lang={postLang(b.lang)} dir={postDir(b.lang)} className="min-w-0 flex-1 truncate text-[15px] leading-[23px] text-fg">
                    {postLine(b)}
                  </span>
                  <span className="max-w-[40%] shrink-0 truncate text-[13px] text-muted">{b.author.name || `@${b.author.handle}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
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
              } catch {
                toast.error(t('wrapped.demoFailed'));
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

export function CaughtUp({
  now,
  filtered,
  unread,
  streakSafe,
  onIncludeAll,
  onExtend,
  extending,
}: {
  now: number;
  filtered: boolean;
  /** Every post came from a file: Recall brings up only posts read from X. */
  unread: boolean;
  /** A streak is running and today cannot break it. */
  streakSafe: boolean;
  onIncludeAll: () => void;
  /** More for today; none when the plan has just found nothing to review. */
  onExtend?: () => void;
  extending: boolean;
}) {
  const t = useT();
  if (unread)
    return (
      <EmptyState
        title={t('recall.syncFirst')}
        action={
          <Button variant="outline" onClick={() => void startSync('bookmark', 'quick')}>
            {t('popup.syncNew')}
          </Button>
        }
      >
        <p>{t('recall.syncFirstBody')}</p>
      </EmptyState>
    );
  return (
    <EmptyState
      icon={<Check />}
      title={t('recall.caughtUp')}
      action={
        <>
          {onExtend ? (
            <Button variant="primary" loading={extending} onClick={onExtend}>
              {t('recall.reviewMore', { count: 5 })}
            </Button>
          ) : null}
          {filtered ? (
            <Button variant="outline" onClick={onIncludeAll}>
              {t('recall.includeAllCategories')}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => void startSync('bookmark', 'quick')}>
              {t('popup.syncNew')}
            </Button>
          )}
        </>
      }
    >
      <p>{rich(t('recall.nothingDue', { time: countdown(nextDayStart(now) - now) }), { b: (s) => <span className="font-medium text-fg tabular-nums">{s}</span> })}</p>
      {filtered ? <p className="mt-1">{t('recall.filteredHint')}</p> : streakSafe ? <p className="mt-1">{t('recall.streakSafe')}</p> : null}
    </EmptyState>
  );
}
