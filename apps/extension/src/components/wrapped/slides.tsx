import { ArrowRight, RotateCcw } from 'lucide-react';
import { useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { Avatar, Logo } from '@/components/Brand';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { ColumnChart } from '@/components/ColumnChart';
import { ShareStudio } from '@/components/ShareCard';
import { startSync } from '@/components/SyncControl';
import { Button, Kbd, cn } from '@/components/ui/primitives';
import { catName, rich, t } from '@/i18n';
import { FALLBACK_CATEGORY_ID } from '@twtdash/shared';
import { fmtCompact, fmtDate, fmtNumber } from '@/lib/format';
import { leader, PART_ORDER, RANK_MIN, type When } from '@/lib/habits';
import { hasStreak, openedPct, storyFacts, topInterest, WRAPPED_MIN_POSTS, type WrappedAuthor, type WrappedPeriod, type WrappedStats } from '@/lib/wrapped';
import { comparedPeriod, dayDate, factText, fmtHour, personaLine, personaName, personaWhy, weekdayName } from '@/lib/wrapped-text';
import { EmptyLibraryActions } from '@/components/shelf/EmptyLibraryActions';
import { bucketLabel, CountUp, delay, periodLabel, periodPhrase, useNarrow } from './shared';
import { useCoverFit, YearGrid } from './YearGrid';

/*
 * Sizes use the stage's own width and height (cqw / cqh: the stage is a size
 * container), so every slide fits between the top and bottom bars on a short
 * laptop (1366×768) and on a phone alike.
 */
/** Slide label: sentence case, muted. */
const kicker = 'text-[14px] leading-6 text-muted sm:text-[16px]';
/** With forced colours the browser lays a solid plate behind each line of words: set this tight, a line's plate covers the line above. */
const NO_PLATE = 'forced-colors:[forced-color-adjust:none] forced-colors:text-[CanvasText]';
/** The big numbers: confident, semibold, tight. */
const numeral = `font-semibold tracking-[-0.055em] tabular-nums text-fg ${NO_PLATE}`;
/** Slide headline: one colour (fg), no accent words. */
const headline = `text-[clamp(32px,min(6cqw,9.5cqh),64px)] leading-[1.04] font-semibold tracking-[-0.04em] text-balance text-fg ${NO_PLATE}`;

/** The same words as Insights for posts X gave no save time for. */
const undatedText = (s: WrappedStats) => (s.undated ? t(s.period === 'all' ? 'wrapped.undatedAll' : 'insights.undated', { count: s.undated }) : null);

const TOUCH = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/** Every post here has a save time, or enough of them do for a picture of the days to be about this library. */
const isDated = (s: WrappedStats) => s.timed === s.total || s.timed >= RANK_MIN;

export function IntroSlide({ s, reduced, handle }: { s: WrappedStats; reduced: boolean; handle?: string | null }) {
  const big = s.period === 'year' ? s.label : periodLabel(s.period);
  const facts = [t('wrapped.introSaves', { count: s.total }), ...(s.interestCount ? [t('wrapped.introInterests', { count: s.interestCount })] : []), t('wrapped.introAccounts', { count: s.authorCount })];
  const cover = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const fit = useCoverFit(cover, s.period === 'year' && !narrow && isDated(s));
  const gap = fit === 'tight' ? 'mt-4' : 'mt-8';
  return (
    <div ref={cover} className={cn('flex flex-col items-start', fit === 'tight' && '-my-2')}>
      <p className="wr-in inline-flex items-center gap-2 text-[13px] text-muted" style={delay(0, reduced)}>
        <Logo className="size-5" />
        {t('wrapped.brand')}
        {handle ? <span>· @{handle}</span> : null}
      </p>
      <p className={cn(gap, 'wr-in text-[clamp(22px,min(4.2cqw,6cqh),40px)] leading-tight font-semibold tracking-[-0.03em] text-muted')} style={delay(100, reduced)}>
        {s.period === 'all' ? t('wrapped.introAll') : t('wrapped.introPeriod')}
      </p>
      <h2
        className={cn(numeral, 'wr-in mt-[0.06em] -ml-[0.04em]', fit === 'off' ? 'text-[clamp(72px,min(21cqw,28cqh),224px)]' : 'text-[clamp(96px,min(15cqw,18cqh),144px)]', 'leading-[0.9]')}
        // Digits need no room for vowel signs, whatever the language.
        style={{ ...delay(180, reduced), lineHeight: s.period === 'year' ? 0.9 : undefined }}
      >
        {big}
      </h2>
      <p className={cn(fit === 'tight' ? 'mt-4' : 'mt-6', 'wr-in flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-fg-2 tabular-nums sm:text-[16px]')} style={delay(320, reduced)}>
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
      {fit === 'off' ? null : <YearGrid s={s} className={cn(gap, 'wr-in')} style={delay(400, reduced)} />}
      {s.archived || s.undated ? (
        <div className="wr-in mt-3 max-w-[560px] text-[13px] leading-5 text-muted" style={delay(400, reduced)}>
          {s.archived ? <p>{t('common.includesArchived', { count: s.archived })}</p> : null}
          {s.undated ? <p>{undatedText(s)}</p> : null}
        </div>
      ) : null}
      <p className={cn(gap, 'wr-in inline-flex items-center gap-2 text-[13px] text-muted')} style={delay(480, reduced)}>
        {TOUCH ? t('wrapped.introBeginTouch') : rich(t('wrapped.introBegin'), { k: (k) => <Kbd spoken>{k}</Kbd> })}
      </p>
    </div>
  );
}

export function TotalSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const buckets = s.timeline.buckets;
  const peak = s.peak.bucket;
  const dated = isDated(s);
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
      <div className="wr-in mt-3 flex flex-wrap items-baseline gap-x-5" style={delay(80, reduced)}>
        <span className={cn(numeral, 'text-[clamp(80px,min(21cqw,25cqh),208px)] leading-[0.9]')}>
          <CountUp value={s.total} reduced={reduced} />
        </span>
        <span className="text-[clamp(26px,min(4.6cqw,6.5cqh),48px)] font-semibold tracking-[-0.03em] text-muted">{t('wrapped.totalUnit', { count: s.total })}</span>
      </div>
      <div className="wr-in mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-fg-2 sm:text-[16px]" style={delay(200, reduced)}>
        {s.timed === s.total ? <span>{perDay ? t('wrapped.perDay', { n: perDay }) : t('wrapped.perWeek', { n: perWeek })}</span> : null}
        {change !== undefined && change !== null && s.previous ? (
          <span className="inline-flex items-center gap-1 text-[14px] text-muted tabular-nums">
            {s.yearFinished && s.period === 'year'
              ? t('wrapped.vsPrevYear', { arrow: change >= 0 ? '↑' : '↓', pct: Math.abs(Math.round(change * 100)), year: s.previous.label })
              : t('wrapped.vsPrev', { arrow: change >= 0 ? '↑' : '↓', pct: Math.abs(Math.round(change * 100)), period: comparedPeriod(s) })}
          </span>
        ) : s.previous && s.previous.total === 0 && !s.undated ? (
          <span className="text-[14px] text-muted">{s.yearFinished && s.period === 'year' ? t('wrapped.nothingPrevYear', { year: s.previous.label }) : t('wrapped.nothingPrev', { period: comparedPeriod(s) })}</span>
        ) : null}
        {s.archived ? <span className="text-[14px] text-muted">{t('common.includesArchived', { count: s.archived })}</span> : null}
      </div>

      {buckets.length > 1 && dated ? (
        <figure className="wr-in mt-(--gap)" style={delay(300, reduced)}>
          <div className="h-[clamp(96px,calc(17cqh+24px),184px)]">
            <ColumnChart
              axis={false}
              grow={!reduced}
              height="fill"
              peak={peak}
              label={peak === undefined ? t('insights.timeUnit', { unit }) : t('wrapped.chartAria', { unit, label: bucketLabel(buckets[peak]!, unit), count: buckets[peak]!.count })}
              data={buckets.map((b) => ({ key: b.key, label: bucketLabel(b, unit), full: bucketLabel(b, unit), value: b.count }))}
            />
          </div>
          <figcaption className="mt-4 text-[14px] text-muted">
            {unit === 'day' && peak !== undefined
              ? rich(t('wrapped.biggestDay', { date: bucketLabel(buckets[peak]!, unit), count: buckets[peak]!.count }), { b: strong })
              : unit !== 'day' && s.peak.month && s.busiestMonth
                ? rich(
                    t('wrapped.biggestMonth', {
                      month: fmtDate(Date.UTC(s.busiestMonth.year, s.busiestMonth.month, 1), { month: 'long', year: s.busiestMonth.year === s.year ? undefined : 'numeric', timeZone: 'UTC' }),
                      count: s.busiestMonth.count,
                    }),
                    { b: strong },
                  )
                : s.timed >= RANK_MIN
                  ? t('insights.timeEven', { unit: unit === 'day' ? 'day' : 'month' })
                  : null}
          </figcaption>
        </figure>
      ) : null}
    </div>
  );
}

export function CategoriesSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  // "Other" is never the headline: it is what could not be sorted, not an interest.
  const top = topInterest(s);
  const topics = s.categories.filter((c) => c.id !== FALLBACK_CATEGORY_ID);
  const rows = [...topics, ...s.categories.filter((c) => c.id === FALLBACK_CATEGORY_ID)];
  const lead = leader(topics, s.total);
  const leads = lead.kind === 'one' ? [lead.top.id] : lead.kind === 'two' ? [lead.top.id, lead.second.id] : [];
  const max = s.categories[0]!.share || 1;
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.catsKicker')}
      </p>
      <h2 className={cn(headline, 'wr-in mt-2')} style={delay(80, reduced)}>
        {top && lead.kind === 'one'
          ? rich(t(top.share >= 0.3 ? 'wrapped.catsMostly' : 'wrapped.catsLedBy', { name: catName(top) }), { a: (x) => x })
          : lead.kind === 'two'
            ? t('insights.topicTwo', { a: catName(lead.top), b: catName(lead.second), count: lead.top.count })
            : lead.kind === 'thin'
              ? t('insights.topicThin', { count: s.total })
              : t('wrapped.catsMixed')}
      </h2>
      {top && lead.kind === 'one' ? (
        <p className="wr-in mt-3 text-[14px] text-muted tabular-nums sm:text-[16px]" style={delay(160, reduced)}>
          {t('wrapped.catsShare', { pct: Math.round(top.share * 100), count: s.interestCount })}
        </p>
      ) : null}
      <ol className="mt-7 sm:mt-(--gap)">
        {rows.map((c, i) => (
          <li key={c.id} className="wr-in grid grid-cols-[24px_minmax(0,1fr)_48px] items-center gap-x-3 py-2.5 sm:grid-cols-[32px_minmax(0,1fr)_minmax(0,1.4fr)_56px] sm:gap-x-5 sm:py-3" style={delay(240 + i * 80, reduced)}>
            <span className="row-start-1 text-[13px] text-muted tabular-nums">{i < topics.length ? i + 1 : null}</span>
            <div className="col-start-2 row-start-1 flex min-w-0 items-center gap-2 text-[14px] font-medium text-fg sm:text-[16px]">
              <CategoryGlyph category={c} className="text-[16px] text-muted" />
              <span className="truncate">{catName(c)}</span>
            </div>
            <div className="col-start-2 row-start-2 mt-2 h-1.5 overflow-hidden rounded-full bg-tile forced-colors:border forced-colors:border-[CanvasText] sm:col-start-3 sm:row-start-1 sm:mt-0">
              <div
                className={cn('h-full origin-left rounded-full [animation:wr-grow-x_.5s_ease-out_both]', 'forced-colors:bg-[CanvasText]', leads.includes(c.id) ? 'bg-accent' : 'bg-fg/30')}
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

function AuthorRows({ authors, from, reduced }: { authors: WrappedAuthor[]; /** Rank of the first row; none when nobody leads. */ from?: number; reduced: boolean }) {
  return (
    <ol className="mt-7 grid gap-x-8 sm:mt-(--gap) sm:grid-cols-2">
      {authors.map((a, i) => (
        <li key={a.handle} className="wr-in flex min-h-[52px] items-center gap-3 py-2" style={delay(260 + i * 80, reduced)}>
          {from ? <span className="w-5 text-[13px] text-muted tabular-nums">{i + from}</span> : null}
          <Avatar src={a.avatar} name={a.name} handle={a.handle} size={32} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-medium text-fg">{a.name || a.handle}</div>
            <div className="truncate text-[12px] text-muted">@{a.handle}</div>
          </div>
          <span className="text-[14px] font-medium text-fg tabular-nums">{fmtNumber(a.count)}</span>
        </li>
      ))}
    </ol>
  );
}

export function AuthorsSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const lead = leader(s.authors, s.total);
  const nameOf = (a: WrappedAuthor) => a.name || a.handle;
  if (lead.kind !== 'one') {
    // Two level at the top are both named; a wider tie names nobody.
    const two = lead.kind === 'two' ? [lead.top, lead.second] : [];
    return (
      <div className="flex flex-col">
        <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
          {t('wrapped.slide.authors')}
        </p>
        {two.length ? (
          <div className="wr-in mt-6 flex items-center gap-3" style={delay(60, reduced)}>
            {two.map((a) => (
              <Avatar key={a.handle} src={a.avatar} name={a.name} handle={a.handle} size={60} className="shrink-0" />
            ))}
          </div>
        ) : null}
        <h2 className="wr-in mt-4 text-[clamp(26px,min(4.6cqw,7cqh),48px)] leading-[1.12] font-semibold tracking-[-0.035em] text-balance text-fg" style={delay(100, reduced)}>
          {two.length
            ? t('insights.personTwo', { a: nameOf(two[0]!), b: nameOf(two[1]!), count: two[0]!.count })
            : t(lead.kind === 'thin' ? 'insights.personThin' : 'insights.personEven', { count: s.total, people: s.authorCount })}
        </h2>
        <AuthorRows authors={s.authors.slice(two.length)} from={two.length ? 3 : undefined} reduced={reduced} />
        {two.length ? (
          <p className="wr-in mt-5 text-[13px] text-muted" style={delay(640, reduced)}>
            {t('wrapped.authorsTotal', { count: s.authorCount })}
          </p>
        ) : null}
      </div>
    );
  }
  const top = lead.top;
  const rest = s.authors.slice(1);
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.authorsKicker')}
      </p>
      <div className="wr-in mt-6 flex items-center gap-4 sm:gap-6" style={delay(100, reduced)}>
        <Avatar src={top.avatar} name={top.name} handle={top.handle} size={80} className="shrink-0 max-sm:!size-[60px] max-sm:!text-[24px]" />
        <div className="min-w-0">
          <h2 className="truncate text-[clamp(28px,min(5.4cqw,8.5cqh),56px)] leading-[1.1] font-semibold tracking-[-0.035em] text-fg">{nameOf(top)}</h2>
          <div className="mt-1 truncate text-[14px] text-muted sm:text-[16px]">@{top.handle}</div>
        </div>
      </div>
      <p className="wr-in mt-5 text-[14px] text-fg-2 sm:text-[16px]" style={delay(180, reduced)}>
        {rich(top.count > s.total * 0.6 ? t('wrapped.authorsShareMost', { count: top.count, pct: Math.round((top.count / s.total) * 100) }) : t('wrapped.authorsShare', { count: top.count, every: Math.round(s.total / top.count) }), { b: (x) => <span className="font-semibold text-fg tabular-nums">{x}</span> })}
      </p>
      {rest.length ? <AuthorRows authors={rest} from={2} reduced={reduced} /> : null}
      <p className="wr-in mt-5 text-[13px] text-muted" style={delay(640, reduced)}>
        {t('wrapped.authorsTotal', { count: s.authorCount })}
      </p>
    </div>
  );
}

/** Hours with a label under the chart: midnight, 6 AM, noon, 6 PM. */
const HOUR_TICKS = [0, 6, 12, 18];
/** Weekday of a Monday-first index, 0 = Sunday. */
const sundayFirst = (i: number) => (i + 1) % 7;

/** One small column chart with a muted title; the peak is in the accent. */
function Bars({ title, values, peak, label, full, tick, aria, reduced, className }: { title: string; values: number[]; /** The column the slide talks about, if any. */ peak?: number; label: (i: number) => string; full?: (i: number) => string; tick: (i: number) => boolean; aria: string; reduced: boolean; className?: string }) {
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

/** Insights' own sentence for what stands out, or the hour itself when one leads. */
function whenHeadline(w: When): ReactNode {
  const f = w.finding;
  if (w.hour !== undefined) return rich(t('wrapped.yourHour', { hour: fmtHour(w.hour) }), { a: (x) => <span className="whitespace-nowrap">{x}</span> });
  if (f.kind === 'cell') return t('insights.whenCell', { day: weekdayName(sundayFirst(f.day)), part: f.part });
  if (f.kind === 'day') return t('insights.whenDay', { day: weekdayName(sundayFirst(f.day)) });
  if (f.kind === 'part') return t('insights.whenPart', { part: f.part });
  return t('insights.whenEven');
}

export function WhenSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const w = s.when;
  const f = w.finding;
  const byHour = s.hours;
  // Counted like Insights: 1 am on Monday belongs to Sunday night.
  const byDay = w.parts.map((row) => PART_ORDER.reduce((n, p) => n + row[p], 0));
  const dayFull = (i: number) => weekdayName(sundayFirst(i));
  return (
    <div className="flex flex-col">
      <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
        {t('wrapped.whenKicker')}
      </p>
      <h2 className={cn(headline, 'wr-in mt-2')} style={delay(80, reduced)}>
        {whenHeadline(w)}
      </h2>
      <div className="wr-in mt-8 grid grid-cols-[minmax(0,2.1fr)_minmax(0,1fr)] gap-6 sm:mt-10 sm:gap-12" style={delay(240, reduced)}>
        <Bars title={t('wrapped.byHour')} values={byHour} peak={w.hour} label={fmtHour} tick={(h) => HOUR_TICKS.includes(h)} aria={w.hour === undefined ? t('wrapped.byHour') : t('wrapped.clockAria', { hour: fmtHour(w.hour) })} reduced={reduced} />
        <Bars title={t('wrapped.byDay')} values={byDay} peak={w.day} label={(i) => weekdayName(sundayFirst(i), 'narrow')} full={dayFull} tick={() => true} aria={w.day === undefined ? t('wrapped.byDay') : t('wrapped.weekAria', { day: dayFull(w.day) })} reduced={reduced} />
      </div>
      <p className="wr-in mt-5 text-[14px] text-muted" style={delay(320, reduced)}>
        {f.kind === 'cell' || f.kind === 'day' || f.kind === 'part' ? t('insights.whenShare', { count: f.count, total: w.total }) : t('insights.whenEvenBody', { count: w.total })}
      </p>
    </div>
  );
}

/** A number and what it counts, set in type alone. */
function Fact({ value, label, style }: { value: string; label: ReactNode; style?: CSSProperties }) {
  return (
    <div className="wr-in flex min-w-0 flex-col-reverse" style={style}>
      <dt className="mt-1 text-[13px] leading-5 text-muted">{label}</dt>
      <dd className="text-[clamp(28px,4.4cqh,40px)] leading-[1.1] font-semibold tracking-[-0.04em] text-fg tabular-nums">{value}</dd>
    </div>
  );
}

export function StreakSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
  const days = s.streak?.days ?? 0;
  const dots = Math.min(days, 28);
  const liked = s.mostLiked;
  const known = hasStreak(s);
  const opened = openedPct(s);
  return (
    <div className="flex flex-col">
      {known ? (
        <>
          <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
            {t('wrapped.streakKicker')}
          </p>
          <div className="wr-in mt-3 flex flex-wrap items-baseline gap-x-5" style={delay(80, reduced)}>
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
                <span key={i} className="size-3 rounded-[3px] bg-fg/25 forced-colors:bg-[CanvasText] [animation:wr-dot_.35s_ease-out_both] sm:size-3.5" style={delay(260 + i * 30, reduced)} />
              ))}
              {days > dots ? <span className="ml-1.5 text-[12px] font-medium text-muted tabular-nums">+{days - dots}</span> : null}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <p className={cn(kicker, 'wr-in')} style={delay(0, reduced)}>
            {t('wrapped.slide.opened')}
          </p>
          <div className="wr-in mt-3 flex flex-wrap items-baseline gap-x-5" style={delay(80, reduced)}>
            <span className={cn(numeral, 'text-[clamp(80px,min(21cqw,25cqh),208px)] leading-[0.9]')}>{opened}%</span>
            <span className="text-[clamp(26px,min(4.6cqw,6.5cqh),48px)] font-semibold tracking-[-0.03em] text-muted">{t('wrapped.opened')}</span>
          </div>
        </>
      )}
      <dl className="mt-10 flex flex-wrap items-end gap-x-14 gap-y-6">
        {known ? (
          <>
            {opened ? <Fact value={`${opened}%`} label={t('wrapped.opened')} style={delay(420, reduced)} /> : null}
            <Fact value={fmtNumber(s.activeDays)} label={t('wrapped.activeDays')} style={delay(500, reduced)} />
          </>
        ) : null}
        {liked && liked.likes > 0 ? (
          <Fact
            value={fmtCompact(liked.likes)}
            label={
              <a href={liked.url} target="_blank" rel="noreferrer noopener" className="rounded underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current">
                {t('wrapped.likesOnTop', { handle: liked.authorHandle })}
              </a>
            }
            style={delay(580, reduced)}
          />
        ) : null}
      </dl>
    </div>
  );
}

export function PersonaSlide({ s, reduced }: { s: WrappedStats; reduced: boolean }) {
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
      {facts.length === 1 ? (
        // One fact is a sentence, not a list.
        <p className="wr-in mt-8 max-w-[560px] text-[16px] leading-normal text-fg-2" style={delay(reveal + 380, reduced)}>
          {factText(facts[0]!, s)}
        </p>
      ) : facts.length ? (
        <ul className="mt-8 grid w-full max-w-[920px] gap-x-8 sm:grid-cols-3">
          {facts.map((f, i) => (
            <li key={f.id} className={cn('wr-in flex gap-3 border-t border-line pt-3 pb-1 text-[14px] leading-snug text-fg-2', i > 1 && 'max-sm:hidden')} style={delay(reveal + 380 + i * 100, reduced)}>
              <span className="pt-px text-[12px] text-muted tabular-nums">{i + 1}</span>
              <span className="min-w-0">{factText(f, s)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ShareSlide({ s, reduced, handle, onReplay }: { s: WrappedStats; reduced: boolean; handle?: string | null; onReplay: () => void }) {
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
        {/* Beside the options, the image keeps the heading's left edge. */}
        <ShareStudio stats={s} handle={handle} className="md:[&>figure]:justify-start" />
      </div>
    </div>
  );
}

export function EmptySlide({ s, counts, libraryEmpty, samples, onPeriod }: { s: WrappedStats; counts: Record<WrappedPeriod, number>; libraryEmpty: boolean; /** Offer sample posts: only when they would not mix with imported likes. */ samples: boolean; onPeriod: (p: WrappedPeriod) => void }) {
  const alt = (['year', '12m', 'all'] as WrappedPeriod[]).find((p) => p !== s.period && counts[p] >= WRAPPED_MIN_POSTS);
  return (
    <div className="flex flex-col items-start">
      <h2 className={cn(headline, 'wr-in')}>{t('wrapped.emptyTitle')}</h2>
      <p className="wr-in mt-4 max-w-[540px] text-[14px] leading-relaxed text-muted sm:text-[16px]">
        {libraryEmpty ? t('wrapped.emptyBody') : t('wrapped.emptySaved', { count: s.total, when: periodPhrase(s), min: WRAPPED_MIN_POSTS })}
      </p>
      {!libraryEmpty && s.undated && s.period !== 'all' ? <p className="wr-in mt-3 max-w-[540px] text-[13px] leading-5 text-muted">{undatedText(s)}</p> : null}
      <div className="wr-in mt-8 flex flex-wrap gap-2 [&_svg]:stroke-[1.75]">
        {libraryEmpty && samples ? (
          <EmptyLibraryActions />
        ) : alt ? (
          <Button variant="primary" onClick={() => onPeriod(alt)}>
            {t('wrapped.seeInstead', { period: alt, year: s.year })} <ArrowRight />
          </Button>
        ) : (
          <Button variant="primary" onClick={() => void startSync('bookmark', 'quick')}>
            {t('welcome.sync')}
          </Button>
        )}
      </div>
    </div>
  );
}
