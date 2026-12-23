/**
 * Wrapped — a story-style recap of what the user saved on X, ending in a
 * shareable image (the growth loop). Tap/click or ←/→ to move, Space to pause.
 */
import { ArrowRight, ChevronLeft, ChevronRight, Heart, Pause, Play, RotateCcw, Share2, Sprout } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { toast } from 'sonner';
import { Avatar, Logo } from '@/components/Brand';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { ColumnChart } from '@/components/ColumnChart';
import { ShareStudio } from '@/components/ShareCard';
import { startSync } from '@/components/SyncControl';
import { Tip } from '@/components/ui/overlays';
import { Button, Kbd, cn } from '@/components/ui/primitives';
import { Segmented } from '@/components/ui/segmented';
import { catName, rich, t, useT, type MessageKey } from '@/i18n';
import { fmtCompact, fmtDate, fmtNumber } from '@/lib/format';
import { perfStat, usePaintMark } from '@/lib/perf';
import { viewerItem } from '@/lib/storage';
import { computeWrapped, countByPeriod, storyFacts, WRAPPED_MIN_POSTS, WRAPPED_PERIODS, type WrappedBucket, type WrappedPeriod, type WrappedStats } from '@/lib/wrapped';
import { dayDate, factText, fmtHour, personaLine, personaName, personaWhy, weekdayName } from '@/lib/wrapped-text';
import { useStorageItem } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { useRoute } from '@/hooks/route';
import { useUi } from '@/store/ui';

/* ------------------------------------------------------------------ Setup */

type SlideId = 'intro' | 'total' | 'categories' | 'authors' | 'when' | 'streak' | 'persona' | 'share' | 'empty';

interface SlideDef {
  id: SlideId;
  title: MessageKey;
  /** Auto-advance after this many ms; 0 = stay. */
  ms: number;
}

/** Story motion: a calm rise and bars that grow. No blur, no bounce, nothing infinite. */
const KEYFRAMES = `
@keyframes wr-progress { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes wr-in { from { opacity: 0; transform: translateY(12px) } to { opacity: 1; transform: none } }
@keyframes wr-grow-x { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes wr-dot { from { opacity: 0; transform: scale(.6) } to { opacity: 1; transform: none } }
.wr-in { animation: wr-in .6s cubic-bezier(.16, 1, .3, 1) both }
`;

/** "12 months", "30 days", "All time" (short forms for phones: "12M"…). The year names itself. */
const periodLabel = (p: Exclude<WrappedPeriod, 'year'>, short = false) => t(`wrapped.period.${p}${short ? 'Short' : ''}` as MessageKey);

/** "in 2026", "in the last 30 days", "since you started". */
const periodPhrase = (s: WrappedStats) => t(`wrapped.phrase.${s.period}`, { year: s.label });

/** Chart labels in the UI language: "Mar 4" for days, "Mar" for months, the year itself. */
function bucketLabel(b: WrappedBucket, unit: WrappedStats['timeline']['unit']): string {
  if (unit === 'day') return dayDate(b.day);
  return unit === 'month' ? dayDate(b.day, { month: 'short' }) : b.label;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** Phone-width window: short labels in the period switch. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(max-width: 639px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** Height that fills the viewport below the element's top edge. */
function useFillHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [h, setH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setH(Math.max(480, Math.round(window.innerHeight - top)));
    };
    update();
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    if (ref.current?.parentElement?.parentElement) ro?.observe(ref.current.parentElement.parentElement);
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, []);
  return [ref, h] as const;
}

function delay(ms: number, reduced: boolean): CSSProperties {
  return { animationDelay: reduced ? '0ms' : `${ms}ms` };
}

/** Number that counts up when it appears (static with reduced motion). */
function CountUp({ value, reduced, duration = 1400, format = fmtNumber }: { value: number; reduced: boolean; duration?: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
      setShown(Math.round(value * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced, duration]);
  return (
    <>
      <span aria-hidden className="tabular-nums">
        {format(shown)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}

/*
 * Sizes use the stage's own width and height (cqw / cqh: the stage is a size
 * container), so every slide fits between the top and bottom bars on a short
 * laptop (1366×768) and on a phone alike.
 */
/** Slide label: sentence case, muted. */
const kicker = 'text-[14px] leading-6 text-muted sm:text-[16px]';
/** The big numbers: confident, semibold, tight. */
const numeral = 'font-semibold tracking-[-0.055em] tabular-nums text-fg';
/** Slide headline: one colour (fg), no accent words. */
const headline = 'text-[clamp(32px,min(6cqw,9.5cqh),64px)] leading-[1.04] font-semibold tracking-[-0.04em] text-balance text-fg';
const tile = 'rounded-xl border border-line bg-panel';

/* ----------------------------------------------------------------- Slides */

function IntroSlide({ s, reduced, handle }: { s: WrappedStats; reduced: boolean; handle?: string | null }) {
  const big = s.period === 'year' ? s.label : periodLabel(s.period);
  const facts = [t('wrapped.introSaves', { count: s.total }), t('wrapped.introInterests', { count: s.categoryCount }), t('wrapped.introAccounts', { count: s.authorCount })];
  return (
    <div className="flex flex-col items-start">
      <p className="wr-in inline-flex items-center gap-2 text-[13px] text-muted" style={delay(0, reduced)}>
        <Logo className="size-5" />
        {t('wrapped.brand')}
        {handle ? <span>· @{handle}</span> : null}
      </p>
      <p className="wr-in mt-8 text-[clamp(22px,min(4.2cqw,6cqh),40px)] leading-tight font-semibold tracking-[-0.03em] text-muted" style={delay(100, reduced)}>
        {s.period === 'all' ? t('wrapped.introAll') : t('wrapped.introPeriod')}
      </p>
      <h2 className={cn(numeral, 'wr-in mt-[0.06em] -ml-[0.04em] text-[clamp(72px,min(21cqw,28cqh),224px)] leading-[0.9]')} style={delay(180, reduced)}>
        {big}
      </h2>
      <p className="wr-in mt-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-fg-2 tabular-nums sm:text-[16px]" style={delay(320, reduced)}>
        {facts.map((f, i) => (
          <span key={f} className="inline-flex items-center gap-3">
            {i ? (
              <span aria-hidden className="text-faint">
                ·
              </span>
            ) : null}
            {f}
          </span>
        ))}
      </p>
      <p className="wr-in mt-8 inline-flex items-center gap-2 text-[13px] text-muted" style={delay(480, reduced)}>
        {rich(t('wrapped.introBegin'), { k: (k) => <Kbd spoken>{k}</Kbd> })}
      </p>
    </div>
  );
}

function TotalSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const buckets = s.timeline.buckets;
  const peak = buckets.reduce((best, b, i) => (b.count > buckets[best]!.count ? i : best), 0);
  const change = s.previous?.change;
  const perDay = s.perDay >= 10 ? fmtNumber(Math.round(s.perDay)) : s.perDay >= 1 ? s.perDay.toFixed(1) : null;
  const perWeek = (s.perDay * 7).toFixed(1).replace(/\.0$/, '');
  const unit = s.timeline.unit;
  const strong = (x: string) => <span className="font-medium text-fg">{x}</span>;
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in first-letter:uppercase')} style={delay(0, reduced)}>
        {t('wrapped.totalKicker', { period: s.period, year: s.label })}
      </p>
      <div className="wr-in mt-3 flex flex-wrap items-baseline gap-x-4" style={delay(80, reduced)}>
        <span className={cn(numeral, 'text-[clamp(80px,min(21cqw,25cqh),208px)] leading-[0.9]')}>
          <CountUp value={s.total} reduced={reduced} />
        </span>
        <span className="text-[clamp(26px,min(4.6cqw,6.5cqh),48px)] font-semibold tracking-[-0.03em] text-muted">{t('wrapped.totalUnit', { count: s.total })}</span>
      </div>
      <div className="wr-in mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-fg-2 sm:text-[16px]" style={delay(200, reduced)}>
        <span>{perDay ? t('wrapped.perDay', { n: perDay }) : t('wrapped.perWeek', { n: perWeek })}</span>
        {change !== undefined && change !== null && s.previous ? (
          <span className="inline-flex items-center gap-1 text-[14px] text-muted tabular-nums">
            {t('wrapped.vsPrev', { arrow: change >= 0 ? '↑' : '↓', pct: Math.abs(Math.round(change * 100)), period: s.period })}
          </span>
        ) : s.previous && s.previous.total === 0 && s.total > 0 ? (
          <span className="text-[14px] text-muted">{t('wrapped.nothingPrev', { period: s.period })}</span>
        ) : null}
      </div>

      {buckets.length > 1 ? (
        <figure className="wr-in mt-8" style={delay(300, reduced)}>
          <div className="h-[clamp(96px,calc(17cqh+24px),184px)]">
            <ColumnChart
              axis={false}
              grow={!reduced}
              height="fill"
              peak={peak}
              label={t('wrapped.chartAria', { unit, label: bucketLabel(buckets[peak]!, unit), count: buckets[peak]!.count })}
              data={buckets.map((b) => ({ key: b.key, label: bucketLabel(b, unit), full: bucketLabel(b, unit), value: b.count }))}
            />
          </div>
          <figcaption className="mt-4 text-[14px] text-muted">
            {unit === 'day'
              ? rich(t('wrapped.biggestDay', { date: bucketLabel(buckets[peak]!, unit), count: buckets[peak]!.count }), { b: strong })
              : s.busiestMonth
                ? rich(
                    t('wrapped.biggestMonth', {
                      month: fmtDate(Date.UTC(s.busiestMonth.year, s.busiestMonth.month, 1), { month: 'long', year: s.busiestMonth.year === s.year ? undefined : 'numeric', timeZone: 'UTC' }),
                      count: s.busiestMonth.count,
                    }),
                    { b: strong },
                  )
                : null}
          </figcaption>
        </figure>
      ) : null}
    </div>
  );
}

function CategoriesSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const top = s.categories[0]!;
  const max = top.share || 1;
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.catsKicker')}
      </p>
      <h2 className={cn(headline, 'wr-in mt-2')} style={delay(80, reduced)}>
        {rich(t(top.share >= 0.3 ? 'wrapped.catsMostly' : 'wrapped.catsLedBy', { name: catName(top) }), { a: (x) => x })}
      </h2>
      <p className="wr-in mt-3 text-[14px] text-muted tabular-nums sm:text-[16px]" style={delay(160, reduced)}>
        {t('wrapped.catsShare', { pct: Math.round(top.share * 100), count: s.categoryCount })}
      </p>
      <ol className="mt-7 divide-y divide-line border-y border-line sm:mt-8">
        {s.categories.map((c, i) => (
          <li key={c.id} className="wr-in grid grid-cols-[24px_minmax(0,1fr)_48px] items-center gap-x-3 py-2.5 sm:grid-cols-[32px_minmax(0,1fr)_minmax(0,1.4fr)_56px] sm:gap-x-5 sm:py-3" style={delay(240 + i * 80, reduced)}>
            <span className="row-start-1 text-[13px] text-muted tabular-nums">{String(i + 1).padStart(2, '0')}</span>
            <div className="col-start-2 row-start-1 flex min-w-0 items-center gap-2 text-[14px] font-medium text-fg sm:text-[16px]">
              <CategoryGlyph category={c} className="text-[16px] text-muted" />
              <span className="truncate">{catName(c)}</span>
            </div>
            <div className="col-start-2 row-start-2 mt-2 h-1.5 overflow-hidden rounded-full bg-panel-2 sm:col-start-3 sm:row-start-1 sm:mt-0">
              <div
                className={cn('h-full origin-left rounded-full [animation:wr-grow-x_.9s_cubic-bezier(.16,1,.3,1)_both]', i === 0 ? 'bg-accent' : 'bg-fg/30')}
                style={{ width: `${Math.max(3, (c.share / max) * 100)}%`, ...delay(340 + i * 80, reduced) }}
              />
            </div>
            <span className="col-start-3 row-start-1 text-right text-[14px] font-medium text-fg tabular-nums sm:col-start-4 sm:text-[16px]">{Math.max(1, Math.round(c.share * 100))}%</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function AuthorsSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const [top, ...rest] = s.authors;
  if (!top) return null;
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.authorsKicker')}
      </p>
      <div className="wr-in mt-6 flex items-center gap-4 sm:gap-6" style={delay(100, reduced)}>
        <Avatar src={top.avatar} name={top.name} handle={top.handle} size={80} className="shrink-0 max-sm:!size-[60px] max-sm:!text-[24px]" />
        <div className="min-w-0">
          <h2 className="truncate text-[clamp(28px,min(5.4cqw,8.5cqh),56px)] leading-[1.1] font-semibold tracking-[-0.035em] text-fg">{top.name || top.handle}</h2>
          <div className="mt-1 truncate text-[14px] text-muted sm:text-[16px]">@{top.handle}</div>
        </div>
      </div>
      <p className="wr-in mt-5 text-[14px] text-fg-2 sm:text-[16px]" style={delay(180, reduced)}>
        {rich(t('wrapped.authorsShare', { count: top.count, every: Math.max(1, Math.round(s.total / top.count)) }), { b: (x) => <span className="font-semibold text-fg tabular-nums">{x}</span> })}
      </p>
      {rest.length ? (
        <ol className="mt-7 grid gap-x-8 sm:mt-8 sm:grid-cols-2">
          {rest.map((a, i) => (
            <li key={a.handle} className="wr-in flex min-h-[52px] items-center gap-3 border-t border-line py-2" style={delay(260 + i * 80, reduced)}>
              <span className="w-5 text-[13px] text-muted tabular-nums">{i + 2}</span>
              <Avatar src={a.avatar} name={a.name} handle={a.handle} size={32} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-medium text-fg">{a.name || a.handle}</div>
                <div className="truncate text-[12px] text-muted">@{a.handle}</div>
              </div>
              <span className="text-[14px] font-medium text-fg tabular-nums">{fmtNumber(a.count)}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <p className="wr-in mt-5 text-[13px] text-muted" style={delay(640, reduced)}>
        {t('wrapped.authorsTotal', { count: s.authorCount })}
      </p>
    </div>
  );
}

function timeOfDayLine(h: number): string {
  if (h >= 5 && h < 12) return t('wrapped.morning');
  if (h >= 12 && h < 17) return t('wrapped.afternoon');
  if (h >= 17 && h < 22) return t('wrapped.evening');
  return t('wrapped.night');
}

/** Hours with a label under the chart: midnight, 6 AM, noon, 6 PM. */
const HOUR_TICKS = [0, 6, 12, 18];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** One small column chart with a muted title; the peak is in the accent. */
function Bars({ title, values, peak, label, full, tick, aria, reduced, className }: { title: string; values: number[]; peak: number; label: (i: number) => string; full?: (i: number) => string; tick: (i: number) => boolean; aria: string; reduced: boolean; className?: string }) {
  // Long tick labels ("दोपहर 12") would touch on a phone: keep every other one there.
  const narrow = useNarrow();
  const ticks = values.map((_, i) => i).filter(tick);
  const long = values.length > 12 && ticks.some((i) => label(i).length > 5);
  const shown = (i: number) => tick(i) && !(narrow && long && ticks.indexOf(i) % 2 === 1);
  return (
    <figure className={cn('min-w-0', className)}>
      <figcaption className="text-[12px] leading-4 font-medium text-muted">{title}</figcaption>
      <div className="mt-3 h-[clamp(88px,calc(14cqh+24px),136px)]">
        <ColumnChart
          axis={false}
          grow={!reduced}
          height="fill"
          peak={peak}
          tick={shown}
          label={aria}
          data={values.map((v, i) => ({ key: String(i), label: label(i), full: (full ?? label)(i), value: v }))}
        />
      </div>
    </figure>
  );
}

function WhenSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const peak = s.busiestHour!;
  const day = s.busiestWeekday!;
  const week = WEEK_ORDER.map((d) => s.weekdays[d]!);
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.whenKicker')}
      </p>
      <h2 className={cn(headline, 'wr-in mt-2')} style={delay(80, reduced)}>
        {rich(t('wrapped.yourHour', { hour: fmtHour(peak.hour) }), { a: (x) => <span className="whitespace-nowrap">{x}</span> })}
      </h2>
      <p className="wr-in mt-3 text-[14px] text-fg-2 sm:text-[16px]" style={delay(160, reduced)}>
        {timeOfDayLine(peak.hour)}
      </p>
      <div className="wr-in mt-8 grid grid-cols-[minmax(0,2.1fr)_minmax(0,1fr)] gap-6 sm:mt-10 sm:gap-12" style={delay(240, reduced)}>
        <Bars title={t('wrapped.byHour')} values={s.hours} peak={peak.hour} label={fmtHour} tick={(h) => HOUR_TICKS.includes(h)} aria={t('wrapped.clockAria', { hour: fmtHour(peak.hour) })} reduced={reduced} />
        <Bars title={t('wrapped.byDay')} values={week} peak={WEEK_ORDER.indexOf(day.day)} label={(i) => weekdayName(WEEK_ORDER[i]!, 'narrow')} full={(i) => weekdayName(WEEK_ORDER[i]!)} tick={() => true} aria={t('wrapped.weekAria', { day: weekdayName(day.day) })} reduced={reduced} />
      </div>
      <p className="wr-in mt-5 text-[14px] text-muted" style={delay(320, reduced)}>
        {rich(t('wrapped.dayLine', { day: weekdayName(day.day), count: day.count }), { b: (x) => <span className="font-medium text-fg">{x}</span> })}
      </p>
    </div>
  );
}

function StreakSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const days = s.streak?.days ?? 0;
  const dots = Math.min(days, 28);
  const liked = s.mostLiked;
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.streakKicker')}
      </p>
      <div className="wr-in mt-3 flex flex-wrap items-baseline gap-x-4" style={delay(80, reduced)}>
        <span className={cn(numeral, 'text-[clamp(80px,min(21cqw,25cqh),208px)] leading-[0.9]')}>
          <CountUp value={days} reduced={reduced} duration={1000} />
        </span>
        <span className="text-[clamp(26px,min(4.6cqw,6.5cqh),48px)] font-semibold tracking-[-0.03em] text-muted">{t('wrapped.streakUnit', { count: days })}</span>
      </div>
      <p className="wr-in mt-4 text-[14px] text-fg-2 sm:text-[16px]" style={delay(160, reduced)}>
        {days > 1
          ? rich(t('wrapped.streakRange', { start: dayDate(s.streak!.start), end: dayDate(s.streak!.end) }), { b: (x) => <span className="font-medium text-fg">{x}</span> })
          : t('wrapped.streakNone')}
      </p>
      {days > 1 ? (
        <div className="wr-in mt-5 flex max-w-[600px] flex-wrap items-center gap-1.5" aria-hidden style={delay(220, reduced)}>
          {Array.from({ length: dots }, (_, i) => (
            <span key={i} className="size-3 rounded-[3px] bg-fg/25 [animation:wr-dot_.35s_ease-out_both] sm:size-3.5" style={delay(260 + i * 30, reduced)} />
          ))}
          {days > dots ? <span className="ml-1.5 text-[12px] font-medium text-muted tabular-nums">+{days - dots}</span> : null}
        </div>
      ) : null}
      <dl className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className={cn(tile, 'wr-in p-4 sm:p-5')} style={delay(420, reduced)}>
          <dd className="text-[30px] leading-none font-semibold tracking-[-0.04em] text-fg tabular-nums sm:text-[36px]">{Math.round(s.readShare * 100)}%</dd>
          <dt className="mt-2 text-[13px] text-muted">{t('wrapped.opened')}</dt>
        </div>
        <div className={cn(tile, 'wr-in p-4 sm:p-5')} style={delay(500, reduced)}>
          <dd className="text-[30px] leading-none font-semibold tracking-[-0.04em] text-fg tabular-nums sm:text-[36px]">{fmtNumber(s.activeDays)}</dd>
          <dt className="mt-2 text-[13px] text-muted">{t('wrapped.activeDays')}</dt>
        </div>
        {liked && liked.likes > 0 ? (
          <a
            href={liked.url}
            target="_blank"
            rel="noreferrer noopener"
            className={cn(tile, 'wr-in col-span-2 block p-4 transition-colors duration-150 hover:border-line-strong hover:bg-hover sm:col-span-1 sm:p-5')}
            style={delay(580, reduced)}
          >
            <span className="flex items-center gap-2 text-[30px] leading-none font-semibold tracking-[-0.04em] text-fg tabular-nums sm:text-[36px]">
              {fmtCompact(liked.likes)} <Heart className="size-5 text-muted" strokeWidth={1.75} />
            </span>
            <span className="mt-2 block truncate text-[13px] text-muted">{t('wrapped.mostLiked', { handle: liked.authorHandle })}</span>
          </a>
        ) : null}
      </dl>
    </div>
  );
}

function PersonaSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const reveal = reduced ? 0 : 500;
  // Only facts the earlier slides have not already told.
  const facts = useMemo(() => storyFacts(s), [s]);
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.personaKicker')}
      </p>
      <h2 className="wr-in mt-3 max-w-[16ch] text-[clamp(40px,min(8.5cqw,13cqh),104px)] leading-[1] font-semibold tracking-[-0.045em] text-balance text-fg" style={delay(reveal, reduced)}>
        {personaName(s)}
      </h2>
      <p className="wr-in mt-5 max-w-[560px] text-[16px] leading-normal text-fg-2" style={delay(reveal + 160, reduced)}>
        {personaLine(s)}
      </p>
      <p className="wr-in mt-2.5 text-[14px] text-muted" style={delay(reveal + 260, reduced)}>
        {personaWhy(s)}
      </p>
      {facts.length ? (
        <ul className="mt-8 grid w-full max-w-[920px] gap-x-8 sm:grid-cols-3">
          {facts.map((f, i) => (
            <li key={f.id} className={cn('wr-in flex gap-3 border-t border-line py-3.5 text-[14px] leading-snug text-fg-2', i > 1 && 'max-sm:hidden')} style={delay(reveal + 380 + i * 100, reduced)}>
              <span className="pt-px text-[12px] text-muted tabular-nums">{String(i + 1).padStart(2, '0')}</span>
              <span className="min-w-0">{factText(f, s)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ShareSlide({ s, reduced, handle, onReplay }: { s: WrappedStats; reduced: boolean; handle?: string | null; onReplay: () => void }) {
  return (
    <div className="flex flex-col">
      <div className="wr-in mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-7" style={delay(0, reduced)}>
        <div>
          <h2 className="text-[clamp(26px,min(4.2cqw,5.6cqh),40px)] leading-[1.1] font-semibold tracking-[-0.035em] text-fg">{t('wrapped.shareTitle')}</h2>
          <p className="mt-1.5 text-[14px] text-muted max-sm:hidden">{t('wrapped.shareSub')}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onReplay} className="-mr-3 text-muted hover:text-fg [&_svg]:stroke-[1.75]">
          <RotateCcw /> {t('wrapped.replay')}
        </Button>
      </div>
      <div className="wr-in" style={delay(100, reduced)}>
        <ShareStudio stats={s} handle={handle} />
      </div>
    </div>
  );
}

function EmptySlide({ s, counts, libraryEmpty, onPeriod }: { s: WrappedStats; counts: Record<WrappedPeriod, number>; libraryEmpty: boolean; onPeriod: (p: WrappedPeriod) => void }) {
  const alt = (['year', '12m', 'all'] as WrappedPeriod[]).find((p) => p !== s.period && counts[p] >= WRAPPED_MIN_POSTS);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const tryDemo = async () => {
    setLoadingDemo(true);
    try {
      const { loadDemoLibrary } = await import('@/lib/demo');
      await loadDemoLibrary();
      toast.success(t('wrapped.demoLoaded'), { description: t('wrapped.demoLoadedDesc') });
    } catch {
      toast.error(t('wrapped.demoFailed'));
    } finally {
      setLoadingDemo(false);
    }
  };
  return (
    <div className="flex flex-col items-start">
      <Sprout className="wr-in size-7 text-muted" strokeWidth={1.75} aria-hidden />
      <h2 className={cn(headline, 'wr-in mt-6')}>{t('wrapped.emptyTitle')}</h2>
      <p className="wr-in mt-4 max-w-[540px] text-[14px] leading-relaxed text-muted sm:text-[16px]">
        {libraryEmpty ? t('wrapped.emptyBody') : t('wrapped.emptySaved', { count: s.total, when: periodPhrase(s), min: WRAPPED_MIN_POSTS })}
      </p>
      <div className="wr-in mt-8 flex flex-wrap gap-2 [&_svg]:stroke-[1.75]">
        {alt ? (
          <Button variant="primary" onClick={() => onPeriod(alt)}>
            {t('wrapped.seeInstead', { period: alt, year: s.year })} <ArrowRight />
          </Button>
        ) : (
          <Button variant="primary" onClick={() => void startSync('bookmark', libraryEmpty ? 'full' : 'quick')}>
            {t('welcome.sync')}
          </Button>
        )}
        {libraryEmpty ? (
          <Button variant="outline" onClick={() => void tryDemo()} loading={loadingDemo} className="shadow-none">
            {t('wrapped.previewDemo')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Story */

function buildSlides(s: WrappedStats): SlideDef[] {
  if (s.total < WRAPPED_MIN_POSTS) return [{ id: 'empty', title: 'wrapped.slide.empty', ms: 0 }];
  const out: SlideDef[] = [
    // The cover waits for the reader: the story only starts moving once they begin.
    { id: 'intro', title: 'wrapped.slide.intro', ms: 0 },
    { id: 'total', title: 'wrapped.slide.total', ms: 7500 },
    { id: 'categories', title: 'wrapped.slide.categories', ms: 8000 },
  ];
  if (s.authors.length) out.push({ id: 'authors', title: 'wrapped.slide.authors', ms: 7500 });
  out.push(
    { id: 'when', title: 'wrapped.slide.when', ms: 8000 },
    { id: 'streak', title: 'wrapped.slide.streak', ms: 7500 },
    { id: 'persona', title: 'wrapped.slide.persona', ms: 11000 },
    { id: 'share', title: 'wrapped.slide.share', ms: 0 },
  );
  return out;
}

function isInteractive(el: EventTarget | null): boolean {
  return el instanceof Element && !!el.closest('button, a, input, select, textarea, label, [role="switch"], [role="radio"], [role="menu"], [role="menuitem"], [data-no-tap]');
}

function Story({
  s,
  counts,
  period,
  onPeriod,
  handle,
  libraryEmpty,
}: {
  s: WrappedStats;
  counts: Record<WrappedPeriod, number>;
  period: WrappedPeriod;
  onPeriod: (p: WrappedPeriod) => void;
  handle?: string | null;
  libraryEmpty: boolean;
}) {
  const t = useT();
  const reduced = useReducedMotion();
  const narrow = useNarrow();
  const slides = useMemo(() => buildSlides(s), [s]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [holding, setHolding] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const [run, setRun] = useState(0);
  const [announce, setAnnounce] = useState('');
  const [stageRef, height] = useFillHeight<HTMLDivElement>();
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const i = Math.min(index, slides.length - 1);
  const slide = slides[i]!;
  const autoplay = !reduced && slide.ms > 0;
  const running = autoplay && !paused && !holding && !hidden;

  const go = useCallback(
    (to: number, manual = true) => {
      const next = Math.max(0, Math.min(slides.length - 1, to));
      setIndex(next);
      setRun((r) => r + 1);
      if (manual) setAnnounce(t('wrapped.srSlide', { n: next + 1, total: slides.length, title: t(slides[next]!.title) }));
      scroller.current?.scrollTo({ top: 0 });
    },
    [slides, t],
  );
  const next = useCallback(() => go(i + 1), [go, i]);
  const prev = useCallback(() => go(i - 1), [go, i]);

  // Restart from the top when the period changes.
  useEffect(() => {
    setIndex(0);
    setRun((r) => r + 1);
  }, [period]);

  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || useUi.getState().paletteOpen) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [contenteditable], [role="radiogroup"], [role="menu"], [role="dialog"]')) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prev();
      } else if ((e.key === ' ' || e.key === 'k') && !el?.closest('button, a')) {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev]);

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || isInteractive(e.target)) return;
    down.current = { x: e.clientX, y: e.clientY, t: performance.now() };
    setHolding(true);
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const d = down.current;
    down.current = null;
    setHolding(false);
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) return dx < 0 ? next() : prev();
    if (performance.now() - d.t > 380 || Math.hypot(dx, dy) > 10 || slide.id === 'share' || slide.id === 'empty') return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX - rect.left < rect.width * 0.3) prev();
    else next();
  };
  const onPointerCancel = () => {
    down.current = null;
    setHolding(false);
  };

  const replay = () => {
    setPaused(false);
    go(0);
  };

  const content =
    slide.id === 'intro' ? (
      <IntroSlide s={s} reduced={reduced} handle={handle} />
    ) : slide.id === 'total' ? (
      <TotalSlide s={s} reduced={reduced} />
    ) : slide.id === 'categories' ? (
      <CategoriesSlide s={s} reduced={reduced} />
    ) : slide.id === 'authors' ? (
      <AuthorsSlide s={s} reduced={reduced} />
    ) : slide.id === 'when' ? (
      <WhenSlide s={s} reduced={reduced} />
    ) : slide.id === 'streak' ? (
      <StreakSlide s={s} reduced={reduced} />
    ) : slide.id === 'persona' ? (
      <PersonaSlide s={s} reduced={reduced} />
    ) : slide.id === 'share' ? (
      <ShareSlide s={s} reduced={reduced} handle={handle} onReplay={replay} />
    ) : (
      <EmptySlide s={s} counts={counts} libraryEmpty={libraryEmpty} onPeriod={onPeriod} />
    );

  const multi = slides.length > 1;
  const chromeBtn =
    'grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-[background-color,color,transform] duration-150 hover:bg-hover hover:text-fg active:scale-[0.96] active:bg-active disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4';

  return (
    <section
      ref={stageRef}
      aria-roledescription="carousel"
      aria-label={t('wrapped.story')}
      className="relative isolate flex touch-pan-y flex-col overflow-hidden bg-bg text-fg select-none [&_svg.lucide]:stroke-[1.75]"
      style={{ height: height ?? 'calc(100dvh - 48px)', containerType: 'size' }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => holding && onPointerCancel()}
    >
      <style>{KEYFRAMES}</style>

      {/* Top chrome: progress + controls */}
      {/* From sm up the title sits where every other page has it (same gutter, same top), with the progress under it. */}
      <header className="relative z-10 mx-auto flex w-full max-w-[1240px] flex-col px-5 pt-3 sm:flex-col-reverse sm:px-8 sm:pt-8">
        {multi ? (
          <div className="flex gap-1 sm:mt-4 sm:gap-1.5" aria-hidden>
            {slides.map((x, n) => (
              <div key={x.id} className="h-[2px] flex-1 overflow-hidden rounded-full bg-line-strong">
                {n === i && autoplay ? (
                  <div
                    key={run}
                    className="h-full origin-left rounded-full bg-fg"
                    style={{ animation: `wr-progress ${x.ms}ms linear both`, animationPlayState: running ? 'running' : 'paused' }}
                    onAnimationEnd={() => go(i + 1, false)}
                  />
                ) : (
                  <div className={cn('h-full origin-left rounded-full bg-fg transition-transform duration-300', n <= i ? 'scale-x-100' : 'scale-x-0')} />
                )}
              </div>
            ))}
          </div>
        ) : null}
        <div className={cn('flex items-center gap-1.5', multi && 'max-sm:mt-3')}>
          {/* Phones: the period switch leads the row (the app bar above already says where you are). */}
          <h1 tabIndex={-1} className="text-page sr-only truncate text-fg outline-none sm:not-sr-only">
            {t('nav.wrapped')}
          </h1>
          <span aria-hidden className="flex-1 max-sm:hidden" />
          <Segmented
            label={t('wrapped.timePeriod')}
            value={period}
            onChange={onPeriod}
            options={WRAPPED_PERIODS.map((p) => ({ value: p, label: p === 'year' ? String(s.year) : periodLabel(p, narrow) }))}
            className="tabular-nums max-sm:mr-auto"
          />
          {autoplay ? (
            <Tip label={paused ? t('wrapped.play') : t('wrapped.pause')} shortcut="Space">
              <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? t('wrapped.playStory') : t('wrapped.pauseStory')} className={chromeBtn}>
                {paused ? <Play /> : <Pause />}
              </button>
            </Tip>
          ) : null}
          {multi && slide.id !== 'share' ? (
            <Tip label={t('wrapped.skipToShare')}>
              <button type="button" onClick={() => go(slides.length - 1)} aria-label={t('wrapped.skipToShare')} className={chromeBtn}>
                <Share2 />
              </button>
            </Tip>
          ) : null}
        </div>
      </header>

      {/* Slide */}
      <div ref={scroller} className="relative z-0 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
        <div
          key={`${slide.id}-${period}-${run}`}
          role="group"
          aria-roledescription="slide"
          aria-label={t('wrapped.slideOf', { n: i + 1, total: slides.length, title: t(slide.title) })}
          className={cn('mx-auto flex min-h-full w-full max-w-[960px] flex-col justify-center px-5 sm:px-10 sm:py-8', slide.id === 'share' ? 'py-4' : 'py-6')}
        >
          {content}
        </div>
      </div>

      {/* Bottom chrome */}
      {multi ? (
        <footer className="relative z-10 mx-auto flex w-full max-w-[1240px] items-center justify-between gap-3 px-5 pt-1 pb-3 sm:px-8 sm:pb-5">
          <button type="button" onClick={prev} disabled={i === 0} aria-label={t('wrapped.prevSlide')} className={cn(chromeBtn, 'size-9 border border-line bg-panel')}>
            <ChevronLeft />
          </button>
          <span className="text-[12px] text-muted tabular-nums">
            <span className="hidden sm:inline">{reduced ? t('wrapped.hintKeys') : paused ? t('wrapped.hintPaused') : t('wrapped.hintTap')} · </span>
            {i + 1} / {slides.length}
          </span>
          <button type="button" onClick={next} disabled={i === slides.length - 1} aria-label={t('wrapped.nextSlide')} className={cn(chromeBtn, 'size-9 border border-line bg-panel')}>
            <ChevronRight />
          </button>
        </footer>
      ) : null}

      <div className="sr-only" aria-live={running ? 'off' : 'polite'}>
        {announce}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- View */

function defaultPeriod(counts: Record<WrappedPeriod, number>): WrappedPeriod {
  if (counts.year >= WRAPPED_MIN_POSTS) return 'year';
  if (counts['12m'] >= WRAPPED_MIN_POSTS) return '12m';
  return 'all';
}

function StageSkeleton() {
  return (
    <div className="relative h-[calc(100dvh-48px)] overflow-hidden bg-bg lg:h-dvh" aria-busy="true" aria-label={t('wrapped.loading')}>
      <div className="mx-auto flex w-full max-w-[1240px] flex-col px-5 pt-3 sm:flex-col-reverse sm:px-8 sm:pt-8">
        <div className="flex gap-1.5 sm:mt-4">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-[2px] flex-1 rounded-full bg-line-strong" />
          ))}
        </div>
        <div className="skeleton h-[30px] w-32 rounded-lg max-sm:mt-3" />
      </div>
      <div className="relative mx-auto flex h-full max-w-[960px] flex-col justify-center gap-5 px-5 sm:px-10">
        <div className="skeleton h-4 w-40 rounded" />
        <div className="skeleton h-32 w-3/4 rounded-xl" />
        <div className="skeleton h-4 w-1/2 rounded" />
      </div>
    </div>
  );
}

export function WrappedView() {
  useT();
  const lib = useLibrary();
  const route = useRoute();
  const viewer = useStorageItem(viewerItem, null);
  const ready = !lib.loading && !lib.partial;

  const counts = useMemo(() => countByPeriod(lib.bookmarks), [lib.bookmarks]);
  const fromRoute = WRAPPED_PERIODS.includes(route.section as WrappedPeriod) ? (route.section as WrappedPeriod) : null;
  const [chosen, setChosen] = useState<WrappedPeriod | null>(fromRoute);
  const period = chosen ?? defaultPeriod(counts);

  const stats = useMemo(() => {
    const t0 = performance.now();
    const s = computeWrapped(lib.bookmarks, { period, categories: lib.categories });
    perfStat('wrapped', performance.now() - t0);
    return s;
  }, [lib.bookmarks, lib.categories, period]);

  usePaintMark('route:wrapped:painted', ready, period);

  if (!ready) return <StageSkeleton />;
  return <Story s={stats} counts={counts} period={period} onPeriod={setChosen} handle={viewer?.handle} libraryEmpty={!lib.counts.total} />;
}
