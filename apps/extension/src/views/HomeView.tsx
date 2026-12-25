import { Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { t as translate, useT } from '@/i18n';
import { ACTION_TOAST_MS } from '@/lib/library-ops';
import { usePaintMark } from '@/lib/perf';
import { dayKey, useClock } from '@/lib/recall';
import type { Settings } from '@/lib/storage';
import { pushUndo, takeUndo } from '@/lib/undo';
import { withLibraryAddress } from '@/lib/url-state';
import { useLibrary } from '@/hooks/library';
import { searchLibrary } from '@/hooks/route';
import { announce, useUi } from '@/store/ui';
import { DetailPanel } from '@/components/DetailPanel';
import { featuredOrder, plainText, readMemory, writeMemory, type HomeMemory } from '@/components/home/featured';
import { FeaturedPost } from '@/components/home/FeaturedPost';
import { NewestList } from '@/components/home/NewestList';
import { NewLinks } from '@/components/home/NewLinks';
import { RecallLine } from '@/components/home/RecallLine';
import { savedTimeKnown } from '@/components/home/saved-time';
import { TEXT_LINK } from '@/components/home/styles';
import { SyncNotice } from '@/components/home/SyncNotice';
import { useRecallFirst } from '@/components/home/use-recall-first';
import { SyncButton } from '@/components/SyncControl';
import { Button, Page, PageHeader } from '@/components/ui/primitives';
import { WelcomeView } from './WelcomeView';

const WEEK = 7 * 86_400_000;
const NEWEST = 8;
const NO_POSTS: never[] = [];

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

  const recallFirst = useRecallFirst(lib);
  const settled = ready && recallFirst !== undefined;
  const hidden = useMemo(() => new Set(memory.hidden), [memory.hidden]);
  const order = useMemo(() => (settled ? featuredOrder({ bookmarks: lib.bookmarks, day, now: Date.now(), hidden, skip: recallFirst?.id }) : NO_POSTS), [settled, lib.bookmarks, day, hidden, recallFirst?.id]);
  const featured = order.length ? order[memory.turn % order.length] : undefined;

  const newest = useMemo(
    () =>
      lib.bookmarks
        .filter((b) => !b.archived && b.id !== featured?.id)
        .sort((a, b) => b.savedAt - a.savedAt)
        .slice(0, NEWEST),
    [lib.bookmarks, featured?.id],
  );
  const items = useMemo(() => (featured ? [featured, ...newest] : newest), [featured, newest]);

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
    const turn = (memory.turn + 1) % order.length;
    remember({ ...memory, turn });
    const b = order[turn];
    if (b) announce(`${b.author.name || `@${b.author.handle}`}: ${plainText(b).slice(0, 160)}`);
  };

  const dismiss = () => {
    if (!featured) return;
    const { id } = featured;
    const at = memory.turn % order.length;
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
          // The title is one short word: on a phone its room goes to Sync, whose menu arrow was cut off.
          className="max-sm:[&>div:last-child]:max-w-[80%]"
          // Below lg the sidebar (with its search and Sync) is behind the menu button, so the bar offers both.
          actions={
            <div className="flex items-center gap-1.5 lg:hidden">
              <Button size="icon" variant="ghost" onClick={() => setPaletteOpen(true)} aria-label={t('sidebar.search')}>
                <Search />
              </Button>
              <SyncButton quiet />
            </div>
          }
        />
        <SyncNotice />

        {!settled ? (
          <div aria-hidden className="pt-4 @4xl:pt-8">
            <div className="skeleton h-3.5 w-48 rounded" />
            <div className="skeleton mt-6 h-6 w-full max-w-[680px] rounded-md" />
            <div className="skeleton mt-3 h-6 w-full max-w-[600px] rounded-md" />
            <div className="skeleton mt-3 h-6 w-1/3 rounded-md" />
            <div className="mt-20 h-1" />
          </div>
        ) : featured ? (
          <FeaturedPost b={featured} category={lib.categoryMap.get(featured.category)} active={activeId === featured.id} position={order.length} onOpen={openDetail} onNext={next} onDismiss={dismiss} />
        ) : null}

        {lib.counts.all || lib.loading ? (
          <div className="mt-10">
            <RecallLine first={recallFirst} />
          </div>
        ) : null}

        <div className="mt-10 grid grid-cols-1 gap-x-16 gap-y-12 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
          <section aria-labelledby="home-newest" className="min-w-0 max-w-[720px]">
            <h2 id="home-newest" className="text-section">
              {t('home.newest')}
            </h2>
            {lib.loading ? (
              <div className="mt-4 space-y-6" aria-hidden>
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton h-12 rounded-lg" />
                ))}
              </div>
            ) : (
              <>
                {/* The numbers, as a sentence. Not before the whole library is in: they would tick up. */}
                <p data-home-numbers className="mt-0.5 min-h-5 text-[13px] leading-5 text-muted">
                  {lib.partial
                    ? null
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
                  <>
                    <NewestList posts={newest} categories={lib.categoryMap} activeId={activeId} onOpen={openDetail} />
                    <a href="#/library/all" className={`${TEXT_LINK} mt-3 inline-block text-[13px]`}>
                      {t('home.openLibrary')}
                    </a>
                  </>
                ) : (
                  <p className="mt-4 text-body text-fg-2">
                    {t('home.allArchived')}{' '}
                    <a href="#/library/archived" className={TEXT_LINK}>
                      {t('home.openArchive')}
                    </a>
                  </p>
                )}
              </>
            )}
          </section>
          <NewLinks />
        </div>
      </Page>

      <DetailPanel items={items} onSearch={searchLibrary} />
    </>
  );
}
