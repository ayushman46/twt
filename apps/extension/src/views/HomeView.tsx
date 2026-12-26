import { Search } from 'lucide-react';
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { t as translate, useT } from '@/i18n';
import { ACTION_TOAST_MS } from '@/lib/library-ops';
import { fmtWeekdayDate } from '@/lib/format';
import { usePaintMark } from '@/lib/perf';
import { dayKey, useClock } from '@/lib/recall';
import type { Settings } from '@/lib/storage';
import type { Bookmark } from '@/lib/types';
import { pushUndo, takeUndo } from '@/lib/undo';
import { withLibraryAddress } from '@/lib/url-state';
import { useLibrary } from '@/hooks/library';
import { usePostKeys } from '@/hooks/post-keys';
import { searchLibrary } from '@/hooks/route';
import { announce, useUi } from '@/store/ui';
import { DetailPanel } from '@/components/DetailPanel';
import { featuredOrder, plainText, readMemory, runnersUp, writeMemory, type HomeMemory } from '@/components/home/featured';
import { FeaturedPost } from '@/components/home/FeaturedPost';
import { NewestList } from '@/components/home/NewestList';
import { NewLinks } from '@/components/home/NewLinks';
import { RecallLine } from '@/components/home/RecallLine';
import { savedTimeKnown } from '@/components/home/saved-time';
import { HEADING_LINK, TEXT_LINK } from '@/components/home/styles';
import { SyncNotice } from '@/components/home/SyncNotice';
import { useHoldPost } from '@/components/home/use-hold-post';
import { useRecallToday } from '@/components/home/use-recall-today';
import { SyncButton } from '@/components/SyncControl';
import { Button, Page, PageHeader } from '@/components/ui/primitives';
import { useReadingPaneDocked } from '@/components/ui/reading-pane';
import { WelcomeView } from './WelcomeView';

const WEEK = 7 * 86_400_000;
const NEWEST = 8;
/** With room for columns: the list is as long as a day or two of heavy saving, and no taller. */
const NEWEST_WIDE = 12;
const NO_POSTS: Bookmark[] = [];

/** Narrower than this the page is one column of a phone, without the two posts under the lead. */
const ROOM = '(min-width: 616px)';
const WIDE = '(min-width: 1024px)';
const watch = (query: string) => (cb: () => void) => {
  const mq = window.matchMedia(query);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const watchRoom = watch(ROOM);
const watchWide = watch(WIDE);

/** What Home shows, by id. */
interface Front {
  /** What you last chose here (Show another, Hide, Undo): a new choice makes a new page. */
  choice: HomeMemory;
  lead?: string;
  next: string[];
  newest: string[];
}

export function HomeView({ settings }: { settings: Settings }) {
  const t = useT();
  const lib = useLibrary();
  const activeId = useUi((s) => s.activeId);
  const openDetail = useUi((s) => s.openDetail);
  const setPaletteOpen = useUi((s) => s.setPaletteOpen);
  const now = useClock();
  const day = dayKey(now);
  const ready = !lib.loading && !lib.partial;

  const [stored, setStored] = useState<HomeMemory>(() => readMemory(day));
  // Past midnight a new day starts its own order.
  const memory = stored.day === day ? stored : { ...stored, day, turn: 0 };
  const latest = useRef(memory);
  latest.current = memory;
  const remember = (m: HomeMemory) => {
    latest.current = m;
    writeMemory(m);
    setStored(m);
  };

  const recall = useRecallToday(lib);
  const recallFirst = recall?.first;
  const settled = ready && recall !== undefined;
  const hidden = useMemo(() => new Set(memory.hidden), [memory.hidden]);
  const order = useMemo(() => {
    if (!settled) return NO_POSTS;
    const from = { bookmarks: lib.bookmarks, day, now: Date.now(), hidden, recall: recall?.seen };
    const posts = featuredOrder({ ...from, skip: recallFirst?.id });
    // Recall opens with the only post there is: better twice on the page than no lead.
    return posts.length ? posts : featuredOrder(from);
  }, [settled, lib.bookmarks, day, hidden, recallFirst?.id, recall?.seen]);
  const room = useSyncExternalStore(watchRoom, () => window.matchMedia(ROOM).matches);
  const wide = useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches);
  const turn = order.length ? memory.turn % order.length : 0;
  const lead = order[turn];

  const fresh = useMemo((): Front => {
    const newest = lib.bookmarks
      .filter((b) => !b.archived && b.id !== lead?.id)
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, wide ? NEWEST_WIDE : NEWEST)
      .map((b) => b.id);
    const next = room ? runnersUp(order, turn, new Set(newest)).map((b) => b.id) : [];
    return { choice: stored, lead: lead?.id, next: next.length === 2 ? next : [], newest };
  }, [lib.bookmarks, lead?.id, order, turn, room, wide, stored]);

  // While a post is open the page keeps its posts: a sync must not reorder the list under the reader. It moves on
  // with your own choice, and when the lead itself is archived or gone.
  const kept = useRef<Front | null>(null);
  const open = activeId !== null && kept.current?.choice === stored && (!kept.current.lead || lib.byId.get(kept.current.lead)?.archived === 0);
  if (!open) kept.current = settled ? fresh : null;
  const front = (open && kept.current) || fresh;
  const { featured, runners, newest, items } = useMemo(() => {
    const posts = (ids: string[]) => ids.map((id) => lib.byId.get(id)).filter((b): b is Bookmark => !!b);
    const live = (b: Bookmark) => !b.archived;
    const featured = front.lead ? lib.byId.get(front.lead) : undefined;
    const next = posts(front.next);
    const newest = posts(front.newest);
    // The pane walks through everything on the page, from the top.
    return { featured, runners: next.filter(live), newest: newest.filter(live), items: [...(featured ? [featured] : []), ...next, ...newest] };
  }, [front, lib.byId]);

  usePostKeys(items, lib.byId, settings.singleKeyShortcuts);
  const end = useRef<HTMLDivElement>(null);
  useHoldPost(useReadingPaneDocked(), end);

  /** Saved in the last 7 days; undefined when some of those times are only guesses. */
  const week = useMemo(() => {
    let n = 0;
    for (const b of lib.bookmarks) {
      if (b.archived || b.savedAt < now - WEEK) continue;
      if (!savedTimeKnown(b)) return undefined;
      n++;
    }
    return n;
  }, [lib.bookmarks, now]);

  usePaintMark('route:home:painted', !lib.loading);

  if (!lib.loading && !lib.counts.total) return <WelcomeView embedded settings={settings} />;

  const next = () => {
    // The first post shown under it, so never one that is already further down the page.
    const [below] = runnersUp(order, turn, new Set(front.newest));
    const to = (below ? order.indexOf(below) : turn + 1) % order.length;
    remember({ ...memory, turn: to });
    const b = order[to];
    if (b) announce(`${b.author.name || `@${b.author.handle}`}: ${plainText(b).slice(0, 160)}`);
  };

  const dismiss = () => {
    if (!featured) return;
    const { id } = featured;
    const at = turn;
    remember({ ...memory, hidden: [...memory.hidden, id], turn: at });
    let shown: string | number | undefined;
    const label = translate('home.dismissed');
    const entry = pushUndo({
      label,
      ids: [id],
      run: () => {
        toast.dismiss(shown);
        const m = latest.current;
        remember({ ...m, hidden: m.hidden.filter((x) => x !== id), turn: at });
      },
    });
    shown = toast(label, {
      description: translate('home.dismissedBody'),
      duration: ACTION_TOAST_MS,
      action: { label: translate('common.undo'), onClick: () => void takeUndo(entry.id)?.run() },
    });
  };

  const numbers = [
    week ? { href: withLibraryAddress('#/library/all', { q: 'saved:7d', sort: 'saved' }), text: t('home.numWeek', { count: week }) } : null,
    lib.counts.unread ? { href: '#/library/unread', text: t('home.numUnread', { count: lib.counts.unread }) } : null,
    { href: '#/library/all', text: t('home.numAll', { count: lib.counts.all }) },
  ].filter((x) => x !== null);

  return (
    <>
      <Page className="@container">
        <PageHeader
          title={t('nav.home')}
          subtitle={fmtWeekdayDate(now)}
          // The title is one short word: on a phone all the other room goes to Sync, whose label gives way before its menu arrow does.
          className="max-sm:[&>div:first-child]:flex-none max-sm:[&>div:last-child]:min-w-0 max-sm:[&>div:last-child]:max-w-none max-sm:[&>div:last-child]:flex-1 max-sm:[&>div:last-child]:justify-end"
          // Below lg the sidebar (with its search and Sync) is behind the menu button, so the bar offers both.
          actions={
            <div className="flex min-w-0 items-center gap-1.5 lg:hidden">
              <Button size="icon" variant="ghost" className="shrink-0" onClick={() => setPaletteOpen(true)} aria-label={t('sidebar.search')}>
                <Search />
              </Button>
              <SyncButton quiet className="min-w-0" />
            </div>
          }
        />
        <SyncNotice />

        {/* The order here is the order on a phone and for the keyboard; globals.css puts the four parts on the grid. */}
        <div className="front-page">
          {!settled ? (
            <div aria-hidden className="fp-lead">
              <div className="flex h-8 items-center">
                <div className="skeleton h-3.5 w-40 rounded" />
              </div>
              <div className="skeleton mt-4 h-9 w-full max-w-[640px] rounded-lg" />
              <div className="skeleton mt-2 h-9 w-3/5 rounded-lg" />
              <div className="skeleton mt-5 h-4 w-48 rounded" />
            </div>
          ) : featured ? (
            <FeaturedPost
              b={featured}
              category={lib.categoryMap.get(featured.category)}
              categories={lib.categoryMap}
              next={runners}
              activeId={activeId}
              position={order.length}
              onOpen={openDetail}
              onNext={next}
              onDismiss={dismiss}
            />
          ) : null}

          {lib.counts.all || lib.loading ? <RecallLine first={recallFirst} /> : null}

          <section aria-labelledby="home-newest" className="fp-newest min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 @min-[36rem]:flex-nowrap">
              <h2 id="home-newest" className="shrink-0 text-section">
                {t('home.newest')}
              </h2>
              {/* The numbers, as a sentence. Not before the whole library is in: they would tick up. */}
              <p data-home-numbers className="order-3 min-h-5 w-full min-w-0 text-[13px] leading-5 text-muted @min-[36rem]:order-none @min-[36rem]:w-auto">
                {lib.loading || lib.partial
                  ? '\u00a0' // keeps the baseline, so the heading beside it stays put
                  : numbers.map((n, i) => (
                      <span key={n.href}>
                        {i ? ', ' : null}
                        <a href={n.href} className="rounded underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current">
                          {n.text}
                        </a>
                      </span>
                    ))}
              </p>
              {lib.counts.all ? (
                <a href="#/library/all" className={HEADING_LINK}>
                  {t('home.openLibrary')}
                </a>
              ) : null}
            </div>
            {lib.loading ? (
              <div className="mt-6 grid gap-x-12 gap-y-8 @min-[36rem]:grid-cols-2 @min-[54rem]:grid-cols-3" aria-hidden>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="skeleton h-[91px] rounded-lg" />
                ))}
              </div>
            ) : lib.counts.all ? (
              newest.length ? (
                <NewestList posts={newest} categories={lib.categoryMap} activeId={activeId} onOpen={openDetail} />
              ) : null
            ) : (
              <p className="mt-3 text-body text-fg-2">
                {t('home.allArchived')}{' '}
                <a href="#/library/archived" className={TEXT_LINK}>
                  {t('home.openArchive')}
                </a>
              </p>
            )}
          </section>

          <NewLinks />
        </div>
        <div ref={end} aria-hidden />
      </Page>

      <DetailPanel items={items} onSearch={searchLibrary} />
    </>
  );
}
