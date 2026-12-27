import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { t as translate, useT } from '@/i18n';
import { ACTION_TOAST_MS } from '@/lib/library-ops';
import { fmtWeekdayDate } from '@/lib/format';
import { usePaintMark } from '@/lib/perf';
import { dayKey, useClock } from '@/lib/recall';
import { isSyncActive, type Settings } from '@/lib/storage';
import type { Bookmark } from '@/lib/types';
import { pushUndo, takeUndo } from '@/lib/undo';
import { withLibraryAddress } from '@/lib/url-state';
import { useLibrary } from '@/hooks/library';
import { useSyncSnapshot } from '@/hooks/sync';
import { usePostKeys } from '@/hooks/post-keys';
import { searchLibrary } from '@/hooks/route';
import { announce, useUi } from '@/store/ui';
import { DetailPanel } from '@/components/DetailPanel';
import { FIRST_VISITS, featuredOrder, plainText, runnersUp } from '@/components/home/featured';
import { FeaturedPost } from '@/components/home/FeaturedPost';
import { firstWords, justImported } from '@/components/home/first-find';
import { FirstSearch } from '@/components/home/FirstSearch';
import { hideFromHome, homeChoice, homeMemory, onDay, subscribeHome, updateHome } from '@/components/home/memory';
import { NewestList } from '@/components/home/NewestList';
import { NewLinks } from '@/components/home/NewLinks';
import { RecallLine } from '@/components/home/RecallLine';
import { savedTimeKnown } from '@/components/home/saved-time';
import { HEADING_LINK, TEXT_LINK } from '@/components/home/styles';
import { SyncNotice } from '@/components/home/SyncNotice';
import { UpdateNotice } from '@/components/home/UpdateNotice';
import { useHoldPost } from '@/components/home/use-hold-post';
import { useRecallToday } from '@/components/home/use-recall-today';
import { SyncButton } from '@/components/SyncControl';
import { Button, cn, Page, PageHeader } from '@/components/ui/primitives';
import { useReadingPaneDocked } from '@/components/ui/reading-pane';
import { WelcomeView } from './WelcomeView';

const WEEK = 7 * 86_400_000;
const NEWEST = 8;
/** With room for columns: the list is as long as a day or two of heavy saving, and no taller. */
const NEWEST_WIDE = 12;
const NO_POSTS: Bookmark[] = [];
/** With fewer posts than this a look down the page finds as much as a search. */
const WORTH_SEARCHING = 10;
/** This page load has been counted as a visit. */
let counted = false;
/** The help with the first search is on this page: it stays, also after a look at another screen, until it is used or put away. */
let finding = false;
/** Searches of the last days, kept by the library: whoever has one knows how to search. */
const hasSearched = () => {
  try {
    return (localStorage.getItem('twtdash:recent-searches') ?? '[]') !== '[]';
  } catch {
    return false;
  }
};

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
  choice: string;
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

  const stored = useSyncExternalStore(subscribeHome, homeMemory);
  const memory = onDay(stored, day);
  const choice = useMemo(() => homeChoice(stored), [stored]);

  // Decided once per opening of Home, when the library is first there: a sync that brings the tenth post must not push the
  // page down, nor may the field go from under the hand. (The first part of a large library is more than ten.)
  const offered = useRef<boolean | undefined>(undefined);
  if (offered.current === undefined && !lib.loading) offered.current = lib.counts.all >= WORTH_SEARCHING;
  // The import that has just ended brings the help with it, also to a Home that was open meanwhile.
  const { loaded, state, backfill } = useSyncSnapshot();
  const due = !finding && loaded && !stored.found && !stored.searched && stored.visits < FIRST_VISITS && !isSyncActive(state) && justImported(backfill.bookmark, now) && !hasSearched();
  if (due && !lib.loading && lib.counts.all >= WORTH_SEARCHING) finding = true;
  // Used, put away here or in another tab, or gone with the library.
  if (stored.searched) finding = false;
  const helping = finding && lib.counts.all > 0;
  useEffect(() => {
    if (helping && !homeMemory().found) updateHome(() => ({ found: true }));
  }, [helping]);
  const words = useMemo(() => (helping && ready ? firstWords(lib.bookmarks) : undefined), [helping, ready, lib.bookmarks]);
  const searched = () => updateHome(() => ({ searched: true }));
  const searchable = (helping || !!offered.current) && lib.counts.all > 0;
  // It was here on the last visit: its room is kept until the posts are read.
  const [expected] = useState(() => stored.visits > 0);
  useEffect(() => {
    if (!searchable || counted) return;
    counted = true;
    // Only the first few are of interest: they decide about the help.
    if (homeMemory().visits < FIRST_VISITS) updateHome((m) => ({ visits: m.visits + 1 }));
  }, [searchable]);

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
    return { choice, lead: lead?.id, next: next.length === 2 ? next : [], newest };
  }, [lib.bookmarks, lead?.id, order, turn, room, wide, choice]);

  // While a post is open the page keeps its posts: a sync must not reorder the list under the reader. It moves on
  // with your own choice, and when the lead itself is archived or gone.
  const kept = useRef<Front | null>(null);
  const open = activeId !== null && kept.current?.choice === choice && (!kept.current.lead || lib.byId.get(kept.current.lead)?.archived === 0);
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

  // The only post there is leads the page: no list under it, and none that shows up while the lead is being chosen.
  const listed = lib.loading || !lib.counts.all || (newest.length > 0 && (settled || lib.counts.all > 1));

  const putAway = () => {
    searched();
    // The button that had the focus is gone.
    const title = document.querySelector<HTMLElement>('main h1');
    title?.setAttribute('tabindex', '-1');
    title?.focus({ preventScroll: true });
  };

  usePaintMark('route:home:painted', !lib.loading);

  if (!lib.loading && !lib.counts.total) return <WelcomeView embedded settings={settings} />;

  const next = () => {
    // The first post shown under it, so never one that is already further down the page.
    const [below] = runnersUp(order, turn, new Set(front.newest));
    const to = (below ? order.indexOf(below) : turn + 1) % order.length;
    updateHome(() => ({ turn: to }));
    const b = order[to];
    if (b) announce(`${b.author.name || `@${b.author.handle}`}: ${plainText(b).slice(0, 160)}`);
  };

  const dismiss = () => {
    if (!featured) return;
    const { id } = featured;
    const show = hideFromHome(id, turn);
    let shown: string | number | undefined;
    const label = translate('home.dismissed');
    const entry = pushUndo({
      label,
      ids: [id],
      run: () => {
        toast.dismiss(shown);
        show();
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
            <div className="flex min-w-0 items-center gap-1.5 md:hidden">
              <Button size="icon" variant="ghost" className="shrink-0" onClick={() => setPaletteOpen(true)} aria-label={t('sidebar.search')}>
                <Search />
              </Button>
              <SyncButton quiet className="min-w-0" />
            </div>
          }
        />
        <SyncNotice />
        <UpdateNotice />
        {searchable ? <FirstSearch count={lib.counts.all} ready={ready} onSearch={searched} find={helping ? { words, onClose: putAway } : undefined} /> : lib.loading && (due || expected) ? <div aria-hidden className={cn('mt-5', due ? 'h-45 max-sm:h-58' : 'h-11')} /> : null}

        {/* The order here is the order on a phone and for the keyboard; globals.css puts the four parts on the grid. */}
        {/* In one column the lead is as tall as its post: what follows is not shown until that is known, or it would move. */}
        <div className={cn('front-page', !settled && '@max-[35.99rem]:[&>:not(.fp-lead)]:invisible')}>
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

          {/* The only post there is leads the page already: Recall would open with the same one, and the Shelf with its link. */}
          {recallFirst && recallFirst.id === featured?.id ? null : lib.counts.all || lib.loading ? <RecallLine first={recallFirst} words={recall?.words} /> : null}

          {listed ? (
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
          ) : null}

          {settled && lib.counts.all === 1 && featured ? null : <NewLinks />}
        </div>
        <div ref={end} aria-hidden />
      </Page>

      <DetailPanel items={items} onSearch={searchLibrary} />
    </>
  );
}
