/**
 * Wrapped: a story-style recap of what the user saved on X, for this year, any
 * year before it, or a rolling period, ending in a shareable image.
 */
import { useMemo, useState } from 'react';
import { Page, PageHeader } from '@/components/ui/primitives';
import { periodLabel } from '@/components/wrapped/shared';
import { Story } from '@/components/wrapped/Story';
import { useT } from '@/i18n';
import { perfStat, usePaintMark } from '@/lib/perf';
import { viewerItem } from '@/lib/storage';
import { computeWrapped, countByPeriod, isLikeOnly, WRAPPED_MIN_POSTS, wrappedYears, type WrappedPeriod } from '@/lib/wrapped';
import { useStorageItem } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { useRoute } from '@/hooks/route';

const ROLLING: ReadonlyArray<Exclude<WrappedPeriod, 'year'>> = ['12m', '30d', 'all'];

/** "2025" or "30d" (from the picker or `#/wrapped/2025`) as options for lib/wrapped. */
function parseChoice(value: string | undefined): { period: WrappedPeriod; year?: number } | null {
  if (value && /^20\d\d$/.test(value)) return { period: 'year', year: Number(value) };
  if (value === 'year') return { period: 'year' };
  const period = ROLLING.find((p) => p === value);
  return period ? { period } : null;
}

function defaultPeriod(counts: Record<WrappedPeriod, number>): WrappedPeriod {
  if (counts.year >= WRAPPED_MIN_POSTS) return 'year';
  if (counts['12m'] >= WRAPPED_MIN_POSTS) return '12m';
  return 'all';
}

function StageSkeleton() {
  const t = useT();
  return (
    <Page>
      <PageHeader title={t('nav.wrapped')} />
      <div aria-busy="true" aria-label={t('wrapped.loading')} role="status" className="mx-auto max-w-[960px] pt-[18vh]">
        <div className="skeleton h-4 w-40 rounded" />
        <div className="skeleton mt-5 h-32 w-3/4 rounded-xl" />
        <div className="skeleton mt-5 h-4 w-1/2 rounded" />
      </div>
    </Page>
  );
}

export function WrappedView() {
  useT();
  const lib = useLibrary();
  const route = useRoute();
  const viewer = useStorageItem(viewerItem, null);
  const ready = !lib.loading && !lib.partial;
  const [chosen, setChosen] = useState(() => parseChoice(route.section));

  // Insights counts the whole library, so with likes imported its totals can be higher.
  const saved = useMemo(() => lib.bookmarks.filter((b) => !isLikeOnly(b)), [lib.bookmarks]);
  const counts = useMemo(() => countByPeriod(saved, undefined, undefined, chosen?.year), [saved, chosen?.year]);
  const years = useMemo(() => wrappedYears(saved), [saved]);
  const period = chosen?.period ?? defaultPeriod(counts);

  const stats = useMemo(() => {
    const t0 = performance.now();
    const s = computeWrapped(saved, { period, year: chosen?.year, categories: lib.categories });
    perfStat('wrapped', performance.now() - t0);
    return s;
  }, [saved, lib.categories, period, chosen?.year]);

  const choice = period === 'year' ? String(stats.year) : period;
  usePaintMark('route:wrapped:painted', ready, choice);

  if (!ready) return <StageSkeleton />;
  // Every year with a story to tell, the current one, and whichever is on screen.
  const choices = [
    ...years.filter((y, i) => i === 0 || y.count >= WRAPPED_MIN_POSTS || y.year === stats.year).map((y) => ({ value: String(y.year), label: String(y.year) })),
    ...ROLLING.map((p) => ({ value: p, label: periodLabel(p) })),
  ];
  return <Story s={stats} counts={counts} choice={choice} choices={choices} onPeriod={(v) => setChosen(parseChoice(v))} handle={viewer?.handle} libraryEmpty={!saved.length} samples={!lib.bookmarks.length} />;
}
