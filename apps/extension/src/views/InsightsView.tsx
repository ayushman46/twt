import { ChartColumn } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { FALLBACK_CATEGORY_ID } from '@twtdash/shared';
import { catName, t, tMaybe, useLocale, useT, type MessageKey } from '@/i18n';
import { fmtCompact, fmtDate, fmtMonthDay, fmtNumber } from '@/lib/format';
import { RANK_MIN } from '@/lib/habits';
import { usePaintMark } from '@/lib/perf';
import type { Scope } from '@/lib/query';
import { withLibraryAddress } from '@/lib/url-state';
import { useSettings } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { usePostKeys } from '@/hooks/post-keys';
import { parseHash, scopeHash, searchLibrary } from '@/hooks/route';
import { useUi } from '@/store/ui';
import { Avatar } from '@/components/Brand';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { ColumnChart } from '@/components/ColumnChart';
import { DetailPanel } from '@/components/DetailPanel';
import { plainText } from '@/components/home/featured';
import { TEXT_LINK } from '@/components/home/styles';
import { defaultRange, leader, makeup, PART_ORDER, rangeOf, rangeQuery, select, timeFinding, timeline, usualRate, topicShift, whenSaved, type Range, type Timeline, type Unit, type When } from '@/components/insights/analyze';
import { RankedList } from '@/components/insights/RankedList';
import { DataTable, Section } from '@/components/insights/Section';
import { WeekGrid, weekdays } from '@/components/insights/WeekGrid';
import { EmptyPreview } from '@/components/EmptyPreview';
import { EmptyLibraryActions } from '@/components/shelf/EmptyLibraryActions';
import { postDir, postLang } from '@/components/TweetText';
import { Button, EmptyState, Page, PageHeader, cn } from '@/components/ui/primitives';
import { Segmented } from '@/components/ui/segmented';

const NO_POSTS: never[] = [];

const RANGES: Array<{ id: Range; label: MessageKey }> = [
  { id: '30d', label: 'insights.range.30d' },
  { id: '90d', label: 'insights.range.90d' },
  { id: '12m', label: 'insights.range.12m' },
  { id: 'all', label: 'insights.range.all' },
];

/** The period in a sentence or a table: "December 13", "November 2026", "2024". */
function periodName(start: number, unit: Unit): string {
  const year = new Date(start).getFullYear() === new Date().getFullYear() ? undefined : ('numeric' as const);
  if (unit === 'year') return String(new Date(start).getFullYear());
  if (unit === 'month') return fmtDate(start, { month: 'long', year: 'numeric' });
  return fmtDate(start, { month: 'long', day: 'numeric', year });
}

/** Under a column: "Oct", with the year on the first column and every January. */
function periodTick(start: number, unit: Unit, first: boolean): string {
  if (unit === 'year') return String(new Date(start).getFullYear());
  if (unit !== 'month') return fmtMonthDay(start);
  const month = fmtDate(start, { month: 'short' });
  return first || new Date(start).getMonth() === 0 ? `${month} ’${String(new Date(start).getFullYear()).slice(2)}` : month;
}

const UNIT_LABEL: Record<Unit, MessageKey> = { day: 'insights.day', week: 'insights.week', month: 'insights.month', year: 'insights.year' };

/** About how many, without false precision: 1.7, 4.3, 27. */
const about = (n: number) => (n < 10 ? String(Math.round(n * 10) / 10) : fmtNumber(Math.round(n)));

/** Without a period that stands out the chart has a plain name: there is nothing to say about it. */
function OverTime({ line }: { line: Timeline }) {
  const locale = useLocale();
  const { unit, buckets } = line;
  const finding = timeFinding(line);
  const rate = usualRate(line);
  const data = useMemo(
    () =>
      buckets.map((b, i) => {
        const name = periodName(b.start, unit);
        return { key: String(b.start), label: periodTick(b.start, unit, i === 0), full: unit === 'week' ? t('insights.weekOf', { date: name }) : name, value: b.count, partial: b.partial };
      }),
    [buckets, unit, locale], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const peak = finding.kind === 'peak' ? finding.index : undefined;
  const title =
    peak !== undefined
      ? t(finding.kind === 'peak' && finding.soFar ? 'insights.timePeakSoFar' : 'insights.timePeak', { unit, period: periodName(buckets[peak]!.start, unit), count: buckets[peak]!.count })
      : t('insights.timePlain');
  const unitNote = t('insights.timeUnit', { unit });
  return (
    <Section
      id="time"
      title={title}
      note={rate !== undefined ? `${unitNote} ${t('insights.timeRate', { unit, n: about(rate) })}` : unitNote}
      table={
        <DataTable
          caption={t('chart.aria')}
          head={[t(UNIT_LABEL[unit]), t('layout.saved')]}
          rows={[...data].reverse().map((d) => ({ key: d.key, cells: [d.partial ? t('chart.soFar', { period: d.full }) : d.full, fmtNumber(d.value)] }))}
        />
      }
    >
      <ColumnChart data={data} height={220} peak={peak} />
    </Section>
  );
}

type WhenFinding = Exclude<When['finding'], { kind: 'even' | 'thin' }>;

function whenTitle(f: WhenFinding): string {
  if (f.kind === 'cell') return t('insights.whenCell', { day: weekdays('long')[f.day]!, part: f.part });
  return f.kind === 'day' ? t('insights.whenDay', { day: weekdays('long')[f.day]! }) : t('insights.whenPart', { part: f.part });
}

/** Only for someone with a habit: a week of evenly grey squares tells nobody anything. */
function WhenYouSave({ when }: { when: When }) {
  useLocale();
  const f = when.finding;
  if (f.kind === 'thin' || f.kind === 'even') return null;
  const days = weekdays('long');
  return (
    <Section
      id="when"
      title={whenTitle(f)}
      note={t('insights.whenShare', { count: f.count, total: when.total })}
      table={
        <DataTable
          caption={t('insights.heatmapAria')}
          head={[t('insights.day'), ...PART_ORDER.map((p) => t(`insights.part.${p}`)), t('layout.saved')]}
          rows={when.parts.map((row, d) => ({ key: String(d), cells: [days[d], ...PART_ORDER.map((p) => fmtNumber(row[p])), fmtNumber(PART_ORDER.reduce((s, p) => s + row[p], 0))] }))}
        />
      }
    >
      <WeekGrid when={when} />
    </Section>
  );
}

export function InsightsView() {
  useT();
  const lib = useLibrary();
  const activeId = useUi((s) => s.activeId);
  const openDetail = useUi((s) => s.openDetail);
  // The chosen range is kept in the address, so that Back from a row finds the page as it was left.
  const [chosen, setChosen] = useState(() => rangeOf(location.hash));
  useEffect(() => {
    const onChange = () => {
      if (parseHash(location.hash).page === 'insights') setChosen(rangeOf(location.hash));
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const setRange = (id: Range) => {
    setChosen(id);
    try {
      history.replaceState(history.state, '', `#/insights?range=${id}`);
    } catch {
      /* some browsers limit how often the address may change */
    }
  };
  const usual = useMemo(() => defaultRange(lib.bookmarks), [lib.bookmarks]);
  /** Too few posts for a pattern: no periods to choose from, no chart, no best of three. */
  const tiny = !lib.loading && !lib.partial && lib.bookmarks.length < RANK_MIN;
  const range = tiny ? 'all' : (chosen ?? usual);

  const { posts, timed, undated, line, when, mix, savedIn, shift } = useMemo(() => {
    const now = Date.now();
    const s = select(lib.bookmarks, range, now);
    return { ...s, line: timeline(s.timed, range, now), when: whenSaved(s.timed), mix: makeup(s.posts), savedIn: rangeQuery(range, now), shift: topicShift(s.timed, FALLBACK_CATEGORY_ID) };
  }, [lib.bookmarks, range]);

  // Only beside an open post: with none, J must not take the page to this one list.
  const [{ singleKeyShortcuts }] = useSettings();
  usePostKeys(activeId ? mix.popular : NO_POSTS, lib.byId, singleKeyShortcuts);

  const pending = lib.loading || lib.partial;
  const empty = !pending && !lib.counts.total;
  usePaintMark('route:insights:painted', !pending);

  const picker = (className: string) => (
    // At 320px (a window at 400% zoom) the last choice would be cut in the middle of a word.
    <Segmented className={cn('max-[359px]:[&>button]:px-1.5', className)} label={t('insights.timeRange')} value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r.id, label: t(r.label) }))} disabled={pending} />
  );
  // Nothing to filter in an empty library: the bar is the title alone.
  const header = (
    <>
      <PageHeader title={t('nav.insights')} actions={empty || tiny ? undefined : picker('max-sm:hidden')} />
      {empty || tiny ? null : <div className="py-1 sm:hidden">{picker('')}</div>}
    </>
  );

  if (pending) {
    return (
      <Page>
        {header}
        <div className="pt-8" aria-hidden>
          <div className="skeleton h-6 w-80 max-w-full rounded-md" />
          <div className="skeleton mt-3 h-3.5 w-48 rounded" />
          <div className="skeleton mt-6 h-[200px] rounded-lg" />
        </div>
      </Page>
    );
  }

  if (empty) {
    return (
      <Page>
        {header}
        <EmptyState
          title={t('insights.empty')}
          action={<EmptyLibraryActions />}
        >
          {t('insights.emptyBody')}
        </EmptyState>
        <EmptyPreview screen="insights" />
      </Page>
    );
  }

  const total = posts.length;
  const catLabel = (id: string) => {
    const c = lib.categoryMap.get(id);
    return c ? catName(c) : id;
  };
  const kindLabel = (k: string) => (k === 'text' ? t('insights.textOnly') : (tMaybe(`facet.${k}`) ?? k));

  // "Other" is where unsorted posts land: it can be the longest bar, but it is not something you save.
  const topic = leader(mix.topics.filter((r) => r.key !== FALLBACK_CATEGORY_ID), total);
  const unsorted = mix.topics.find((r) => r.key === FALLBACK_CATEGORY_ID)?.count ?? 0;
  const person = leader(mix.people, total);
  const kind = leader(mix.kinds, total);
  const leads = (l: typeof topic) => new Set(l.kind === 'one' ? [l.top.key] : l.kind === 'two' ? [l.top.key, l.second.key] : []);
  const topicLead = leads(topic);
  const personLead = leads(person);
  const kindLead = leads(kind);
  /** The posts behind a row: its place in the library, for the same time. */
  const link = (scope: Scope) => withLibraryAddress(scopeHash(scope), { q: savedIn, sort: 'saved' });
  const nameOf = (key: string) => mix.people.find((p) => p.key === key)?.name ?? key;

  return (
    <>
      <Page className="@container">
        {header}
        {tiny ? (
          <div data-insights-tiny className="pt-6">
            <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.015em] text-fg">{t('insights.tiny', { count: total })}</h2>
            <p className="mt-1.5 text-body text-fg-2">{t('insights.tinyNote', { min: RANK_MIN })}</p>
          </div>
        ) : null}
        {undated && !tiny ? <p className="pt-2 text-[13px] leading-5 text-muted">{t(range !== 'all' ? 'insights.undated' : timed.length ? 'insights.undatedAll' : 'insights.undatedOnly', { count: undated })}</p> : null}

        {!total ? (
          <EmptyState
            icon={<ChartColumn />}
            title={t('insights.noneInRange')}
            action={
              <Button size="md" onClick={() => setRange('all')}>
                {t('insights.seeAll')}
              </Button>
            }
          />
        ) : (
          <div className="space-y-16 pt-6 @4xl:pt-8">
            {shift ? (
              <section data-insight="lately" aria-labelledby="insight-lately" className="max-w-[720px]">
                <h2 id="insight-lately" className="text-[24px] leading-8 font-semibold tracking-[-0.015em] text-balance text-fg">
                  {t('insights.lately', { name: catLabel(shift.category) })}
                </h2>
                <p className="mt-1.5 text-body text-pretty text-fg-2">
                  {t('insights.latelyShare', { count: shift.count, of: shift.of, before: shift.before, beforeOf: shift.beforeOf })}{' '}
                  <a href={withLibraryAddress(scopeHash({ kind: 'category', value: shift.category }), { q: '', sort: 'saved' })} className={TEXT_LINK}>
                    {t('insights.latelySee')}
                  </a>
                </p>
              </section>
            ) : null}
            {line.buckets.length > 2 && !tiny ? <OverTime line={line} /> : null}

            <div className="grid grid-cols-1 gap-x-16 gap-y-16 @4xl:grid-cols-2">
              <Section
                id="topics"
                title={
                  topic.kind === 'one'
                    ? t('insights.topicOne', { name: catLabel(topic.top.key), count: topic.top.count, total })
                    : topic.kind === 'two'
                      ? t('insights.topicTwo', { a: catLabel(topic.top.key), b: catLabel(topic.second.key), count: topic.top.count })
                      : t('sidebar.categories')
                }
                note={unsorted && topic.kind !== 'thin' && topic.kind !== 'even' && unsorted >= topic.top.count ? t('insights.topicOther', { count: unsorted }) : undefined}
              >
                <RankedList
                  key={range}
                  rows={mix.topics.map((r) => {
                    const c = lib.categoryMap.get(r.key);
                    return { ...r, name: catLabel(r.key), icon: c ? <CategoryGlyph category={c} className="size-4 text-muted" /> : undefined, href: link({ kind: 'category', value: r.key }), lead: topicLead.has(r.key) };
                  })}
                />
              </Section>

              <Section
                id="people"
                title={
                  person.kind === 'one'
                    ? t('insights.personOne', { name: nameOf(person.top.key), count: person.top.count })
                    : person.kind === 'two'
                      ? t('insights.personTwo', { a: nameOf(person.top.key), b: nameOf(person.second.key), count: person.top.count })
                      : t('sidebar.topAuthors')
                }
              >
                <RankedList
                  key={range}
                  total={mix.peopleCount}
                  rows={mix.people.slice(0, 12).map((p) => ({ ...p, icon: <Avatar src={p.avatar} name={p.name} handle={p.key} size={20} />, href: link({ kind: 'author', value: p.key }), lead: personLead.has(p.key) }))}
                />
              </Section>

              {when.finding.kind === 'even' || when.finding.kind === 'thin' ? null : (
                <div className="@4xl:col-span-2">
                  <WhenYouSave when={when} />
                </div>
              )}

              {/* Two short answers side by side, then the posts over the whole width. */}
              <div className="contents">
                {kind.kind === 'one' ? (
                <Section
                  id="kinds"
                  title={
                    kind.top.key === 'text'
                      ? t('insights.kindText', { count: kind.top.count, total })
                      : t('insights.kindOne', { kind: kindLabel(kind.top.key), count: kind.top.count, total })
                  }
                  note={t('insights.kindNote')}
                >
                  <RankedList
                    key={range}
                    max={total}
                    rows={mix.kinds.map((r) => ({ ...r, name: kindLabel(r.key), href: r.key === 'text' ? undefined : link({ kind: 'facet', value: r.key }), lead: kindLead.has(r.key) }))}
                  />
                </Section>
                ) : null}

                <Section id="read" title={mix.read === total ? t('insights.readAll', { count: total }) : t('insights.readSome', { read: mix.read, count: total })}>
                  <div aria-hidden className="h-1.5 rounded-[3px] bg-tile forced-colors:border forced-colors:border-[CanvasText]">
                    {mix.read ? <div className="h-full rounded-r-[3px] bg-accent forced-colors:bg-[CanvasText]" style={{ width: `${(mix.read / total) * 100}%` }} /> : null}
                  </div>
                  {lib.counts.unread ? (
                    <a href="#/library/unread" className={cn(TEXT_LINK, 'mt-4 inline-block text-[13px]')}>
                      {t('insights.readRest', { count: lib.counts.unread })}
                    </a>
                  ) : null}
                </Section>
              </div>

              {mix.popular.length && !tiny ? (
                <Section id="popular" className="@4xl:col-span-2" title={t('insights.popularTitle', { likes: fmtCompact(mix.popular[0]!.metrics.likes) })} note={t('insights.popularSub')}>
                  <ol className="-mx-3 gap-x-10 @4xl:columns-2">
                    {mix.popular.map((b) => (
                      <li key={b.id} className="break-inside-avoid">
                        <button
                          type="button"
                          data-id={b.id}
                          aria-current={activeId === b.id || undefined}
                          onClick={() => openDetail(b.id)}
                          className={cn('flex w-full items-start gap-6 rounded-xl px-3 py-3 text-left transition-colors duration-150 hover:bg-tile', activeId === b.id && 'bg-tile-hover')}
                        >
                          <span className="min-w-0 max-w-[720px] flex-1">
                            <span lang={postLang(b.lang)} dir={postDir(b.lang)} className="line-clamp-2 text-body break-words text-fg">
                              {plainText(b) || t('common.mediaPost')}
                            </span>
                            <span className="mt-1 block truncate text-[12px] text-muted">{b.author.name || `@${b.author.handle}`}</span>
                          </span>
                          <span className="ml-auto shrink-0 text-[13px] leading-[23px] text-fg-2 tabular-nums">{t('insights.likes', { likes: fmtCompact(b.metrics.likes) })}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </Section>
              ) : null}
            </div>
          </div>
        )}
      </Page>
      <DetailPanel items={mix.popular} onSearch={searchLibrary} />
    </>
  );
}
