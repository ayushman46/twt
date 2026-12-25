import { useLiveQuery } from 'dexie-react-hooks';
import { RotateCcw, SkipForward, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { db } from '@/lib/db';
import { mediaUrl } from '@/lib/format';
import {
  EMPTY_STATS,
  addDays,
  againRequeues,
  completeSession,
  computeStreak,
  dayKey,
  dayStart,
  ensureTodaySession,
  extendSession,
  filterKey,
  isNewerSession,
  isPlayable,
  normalizePrefs,
  pendingIds,
  ratingHint,
  recallPrefsItem,
  recallSessionItem,
  recallStatsItem,
  resetRecall,
  review,
  sessionMatches,
  skipCard,
  undoReview,
  updateRecallPrefs,
  useClock,
  useStoredItem,
  type RecallRating,
  type RecallSession,
  type ReviewResult,
} from '@/lib/recall';
import type { Bookmark } from '@/lib/types';
import { pushUndo, takeUndo } from '@/lib/undo';
import { t, useT } from '@/i18n';
import { useSettings } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { searchLibrary } from '@/hooks/route';
import { inOverlay, isTypingTarget, useUi } from '@/store/ui';
import { DetailPanel } from '@/components/DetailPanel';
import { Answers } from '@/components/recall/Answers';
import { CaughtUp, NoLibrary, SessionDone } from '@/components/recall/End';
import { Progress } from '@/components/recall/Progress';
import { AddNote, RecallPost } from '@/components/recall/RecallPost';
import { SettingsPopover } from '@/components/recall/SettingsPopover';
import { WeekLine } from '@/components/recall/Week';
import { hintText, ratingLabel, type Outlook, type PlayableRow, type RecallRow } from '@/components/recall/shared';
import { Dialog } from '@/components/ui/overlays';
import { Button, Kbd, Page, PageHeader, cn } from '@/components/ui/primitives';

/* Motion */

const EXIT_MS = 100;
const SWIPE_AT = 96;

type ExitDir = 'left' | 'right' | 'fade';
const EXIT_FOR: Record<RecallRating, ExitDir> = { again: 'left', good: 'right', mastered: 'fade', notUseful: 'fade' };

/** Scoped keyframes (globals.css belongs to the app shell). Opacity and transform only; the global reduced-motion rule still applies. */
const RECALL_CSS = `
@keyframes recall-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes recall-out-right { from { transform: translateX(var(--dx, 0px)); } to { opacity: 0; transform: translateX(calc(var(--dx, 0px) + 32px)); } }
@keyframes recall-out-left { from { transform: translateX(var(--dx, 0px)); } to { opacity: 0; transform: translateX(calc(var(--dx, 0px) - 32px)); } }
@keyframes recall-out-fade { to { opacity: 0; } }
.recall-in { animation: recall-in 140ms ease-out backwards; }
.recall-out-right { animation: recall-out-right ${EXIT_MS}ms ease-out forwards; }
.recall-out-left { animation: recall-out-left ${EXIT_MS}ms ease-out forwards; }
.recall-out-fade { animation: recall-out-fade ${EXIT_MS}ms ease-out forwards; }
`;

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** Session state that ignores storage events older than what we already applied locally. */
function useSessionState(): [RecallSession | null | undefined, (s: RecallSession | null) => void] {
  const [value, setValue] = useState<RecallSession | null | undefined>(undefined);
  const accept = useCallback((next: RecallSession | null) => setValue((prev) => (isNewerSession(prev, next) ? next : prev)), []);
  useEffect(() => {
    let alive = true;
    void recallSessionItem.getValue().then((v) => alive && accept(v));
    const unwatch = recallSessionItem.watch((v) => accept(v));
    return () => {
      alive = false;
      unwatch();
    };
  }, [accept]);
  return [value, accept];
}

interface Exiting {
  row: PlayableRow;
  dir: ExitDir;
  dx: number;
  /** The answer that sent it away; none when it was skipped. */
  rating?: RecallRating;
}

/** `again`: rated "Again" and sent to the back of today's session (still pending). */
type Op = { kind: 'done' | 'skip' | 'again'; id: string; seq: number };

const NO_IDS: string[] = [];

export function RecallView() {
  useT();
  const lib = useLibrary();
  const [{ singleKeyShortcuts: keys }] = useSettings();
  const openDetail = useUi((s) => s.openDetail);
  const reduced = useReducedMotion();
  const [prefsRaw] = useStoredItem(recallPrefsItem);
  const prefs = useMemo(() => (prefsRaw ? normalizePrefs(prefsRaw) : undefined), [prefsRaw]);
  const [session, acceptSession] = useSessionState();
  const [statsRaw, setStats] = useStoredItem(recallStatsItem);
  const stats = statsRaw ?? EMPTY_STATS;
  const now = useClock(30_000);
  const today = dayKey(now);
  const streak = useMemo(() => computeStreak(stats, today), [stats, today]);

  const libReady = !lib.loading && !lib.partial;
  const fresh = !!prefs && !!session && sessionMatches(session, prefs, today, libReady ? lib.bookmarks.length : undefined);

  // Plan today's session once the library is in memory (reloads reuse the stored plan instantly).
  const planKey = useRef('');
  useEffect(() => {
    if (!prefs || session === undefined || fresh || !libReady || !lib.counts.total) return;
    const key = `${today}|${prefs.cardsPerDay}|${filterKey(prefs.categories)}|${lib.bookmarks.length}|${session?.rev ?? 0}`;
    if (planKey.current === key) return;
    planKey.current = key;
    void ensureTodaySession({ bookmarks: lib.bookmarks, byId: lib.byId })
      .then(acceptSession)
      .catch((err) => {
        console.error('[twtdash] recall planning failed', err);
        toast.error(t('recall.planFailed'));
      });
  }, [prefs, session, fresh, libReady, today, lib.counts.total, lib.bookmarks, lib.byId, acceptSession]);

  // Live rows for today's plan (bookmark + schedule), straight from IndexedDB.
  const ids = fresh && session ? session.ids : NO_IDS;
  const idsKey = ids.join('|');
  const rows = useLiveQuery(async () => {
    const [bs, cs] = await Promise.all([db.bookmarks.bulkGet(ids), db.recall.bulkGet(ids)]);
    const map = new Map<string, RecallRow>();
    ids.forEach((id, i) => map.set(id, { id, b: bs[i], card: cs[i] }));
    return { key: idsKey, map };
  }, [idsKey]);
  const rowsReady = rows?.key === idsKey;

  // Every planned post is gone (sample data removed, then the real library synced): plan the day again
  // instead of saying "all caught up" until tomorrow.
  const orphaned = libReady && !!lib.counts.total && rowsReady && ids.length > 0 && ids.every((id) => !rows.map.get(id)?.b);
  useEffect(() => {
    if (!orphaned) return;
    planKey.current = '';
    void recallSessionItem.removeValue().then(() => acceptSession(null));
  }, [orphaned, acceptSession]);

  // Optimistic ops: the UI advances instantly; storage catches up a few ms later.
  const [ops, setOps] = useState<Op[]>([]);
  const seq = useRef(0);
  const order = useMemo(() => {
    if (!fresh || !session) return NO_IDS;
    let list = pendingIds(session);
    for (const op of ops) {
      list = list.filter((x) => x !== op.id);
      if (op.kind !== 'done') list.push(op.id);
    }
    return list;
  }, [fresh, session, ops]);
  const queue = useMemo(() => {
    const out: PlayableRow[] = [];
    for (const id of order) {
      const r = rows?.map.get(id);
      if (r && isPlayable(r.b, r.card)) out.push(r as PlayableRow);
    }
    return out;
  }, [order, rows]);

  const reviewedCount = useMemo(() => {
    if (!fresh || !session) return 0;
    const set = new Set(session.reviewed);
    for (const op of ops) if (op.kind === 'done') set.add(op.id);
    return set.size;
  }, [fresh, session, ops]);
  const total = reviewedCount + queue.length;
  const current = queue[0];

  const [exiting, setExiting] = useState<Exiting | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const [lastReview, setLastReview] = useState<ReviewResult | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const [extending, setExtending] = useState(false);
  const [dx, setDx] = useState(0);
  const lastAction = useRef('');
  const exitTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(exitTimer.current), []);

  // Every post starts at its first line (once the one before it has left).
  const shownBefore = useRef(false);
  const onScreen = exiting?.row.id ?? current?.id;
  /** The post this visit began with: only it carries the swipe hint. */
  const firstId = useRef<string | undefined>(undefined);
  firstId.current ??= onScreen;
  useLayoutEffect(() => {
    setNoteOpen(false);
    if (shownBefore.current) window.scrollTo({ top: 0 });
    shownBefore.current = !!onScreen;
  }, [onScreen]);

  // Screen-reader progress.
  useEffect(() => {
    if (!current) return;
    const msg = `${lastAction.current}${t('recall.srCard', { n: reviewedCount + 1, total, name: current.b.author.name || current.b.author.handle })}`;
    lastAction.current = '';
    setAnnounce(msg);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warm the next card's images so the transition never waits on the network.
  const upcoming = queue[1]?.b;
  useEffect(() => {
    if (!upcoming) return;
    const urls = [upcoming.media[0] && mediaUrl(upcoming.media[0].url, upcoming.media.length === 1 ? 'large' : 'medium'), upcoming.card?.image && mediaUrl(upcoming.card.image, 'medium')];
    for (const u of urls) if (u) new Image().src = u;
  }, [upcoming?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const startExit = useCallback(
    (row: PlayableRow, dir: ExitDir, fromDx = 0, rating?: RecallRating) => {
      window.clearTimeout(exitTimer.current);
      setDx(0);
      if (reduced) return setExiting(null);
      setExiting({ row, dir, dx: fromDx, rating });
      exitTimer.current = window.setTimeout(() => setExiting(null), EXIT_MS);
    },
    [reduced],
  );

  /** Answers are on the same Ctrl+Z stack as everything else, so it always reverses the newest thing done. */
  const undoIds = useRef(new Map<ReviewResult, number>());
  const undoToasts = useRef(new Map<ReviewResult, string | number>());
  const undo = useCallback(
    async (r?: ReviewResult | null) => {
      const target = r ?? lastReview;
      if (!target) return;
      // An older toast can undo an earlier answer: the bar keeps offering the latest one.
      setLastReview((l) => (l === target ? null : l));
      takeUndo(undoIds.current.get(target) ?? -1);
      // Its message must not stay behind offering an Undo that is already used up.
      const shown = undoToasts.current.get(target);
      if (shown !== undefined) toast.dismiss(shown);
      undoToasts.current.delete(target);
      setCelebrate(false);
      try {
        const res = await undoReview(target);
        acceptSession(res.session);
        setStats(res.stats);
        const undid = t('recall.srUndid', { rating: ratingLabel(target.rating) });
        lastAction.current = `${undid} `;
        setAnnounce(undid);
      } catch {
        toast.error(t('recall.undoFailed'));
        return 0;
      }
    },
    [lastReview, acceptSession, setStats],
  );

  const rate = useCallback(
    (rating: RecallRating, fromDx = 0) => {
      const row = queue[0];
      if (!row || exiting) return;
      const n = ++seq.current;
      const alone = queue.length === 1;
      // "Again" keeps the card in today's session (at the back) unless it is the last one left.
      const requeue = rating === 'again' && againRequeues(row.card, Date.now(), undefined, alone);
      setOps((o) => [...o, { kind: requeue ? 'again' : 'done', id: row.id, seq: n }]);
      startExit(row, EXIT_FOR[rating], fromDx, rating);
      if (alone) setCelebrate(true);
      const label = ratingLabel(rating);
      const marked =
        rating === 'good' || rating === 'again' ? t('recall.srMarkedBack', { rating: label, when: hintText(ratingHint(row.card, rating, Date.now(), undefined, alone)) }) : t('recall.srMarked', { rating: label });
      lastAction.current = `${marked} `;
      if (queue.length === 1) setAnnounce(`${lastAction.current}${t('recall.srComplete')}`);
      review(row.id, rating)
        .then((r) => {
          acceptSession(r.session);
          setStats(r.stats);
          setLastReview(r);
          // Not once the card was answered again or Recall was reset.
          const current = async () => (await db.recall.get(r.id))?.lastReviewedAt === r.card.lastReviewedAt;
          undoIds.current.set(r, pushUndo({ label, ids: [], run: async () => ((await current()) ? undo(r) : 0) }).id);
          if (rating === 'notUseful')
            undoToasts.current.set(
              r,
              toast(t('recall.archived'), {
                description: t('recall.archivedDesc'),
                action: { label: t('common.undo'), onClick: () => void undo(r) },
                // The default (bottom) spot is where the answers are, at any width.
                position: 'top-center',
              }),
            );
        })
        .catch((err) => {
          console.error('[twtdash] recall review failed', err);
          toast.error(t('recall.rateFailed'));
          setCelebrate(false);
        })
        .finally(() => setOps((o) => o.filter((x) => x.seq !== n)));
    },
    [queue, exiting, startExit, acceptSession, setStats, undo],
  );

  const skip = useCallback(() => {
    const row = queue[0];
    if (!row || exiting || queue.length < 2) return;
    const n = ++seq.current;
    setOps((o) => [...o, { kind: 'skip', id: row.id, seq: n }]);
    startExit(row, 'fade');
    lastAction.current = `${t('recall.srSkipped')} `;
    skipCard(row.id)
      .then((s) => acceptSession(s))
      .finally(() => setOps((o) => o.filter((x) => x.seq !== n)));
  }, [queue, exiting, startExit, acceptSession]);

  const openOnX = useCallback(() => {
    const b = queue[0]?.b;
    if (b) window.open(b.url, '_blank', 'noopener,noreferrer');
  }, [queue]);

  const keepGoing = useCallback(async () => {
    setExtending(true);
    try {
      const s = await extendSession({ bookmarks: lib.bookmarks, byId: lib.byId }, 5);
      acceptSession(s);
      setCelebrate(false);
      if (s && !pendingIds(s).length) toast(t('recall.allScheduled'), { description: t('recall.allScheduledDesc') });
    } finally {
      setExtending(false);
    }
  }, [lib.bookmarks, lib.byId, acceptSession]);

  // Keyboard: 1–4 rate, ←/→, S skip, O open, N note, Z undo.
  const handlers = useRef({ rate, skip, openOnX, undo, keys, note: () => setNoteOpen(true) });
  handlers.current = { rate, skip, openOnX, undo, keys, note: () => setNoteOpen(true) };
  const active = !!current && !exiting;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const ui = useUi.getState();
      if (ui.paletteOpen || ui.shortcutsOpen || ui.activeId || inOverlay(e.target)) return;
      const h = handlers.current;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // One-key shortcuts can be turned off in Settings (voice typing, screen readers); the arrows stay.
      if (!h.keys && !k.startsWith('Arrow')) return;
      const rating = ({ '1': 'again', '2': 'good', '3': 'mastered', '4': 'notUseful', ArrowLeft: 'again', ArrowRight: 'good' } as Record<string, RecallRating>)[k];
      if (rating) h.rate(rating);
      else if (k === 's') h.skip();
      else if (k === 'o') h.openOnX();
      else if (k === 'n') h.note();
      else if (k === 'z' || k === 'u') void h.undo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Touch swipe: right = Good, left = Again soon. Vertical scrolling stays native.
  const drag = useRef<{ x: number; y: number; id: number; on: boolean } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' || !active) return;
    if ((e.target as HTMLElement).closest('a, button, textarea, input, video')) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const mx = e.clientX - d.x;
    const my = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my) * 1.3) {
        d.on = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      } else if (Math.abs(my) > 12) {
        drag.current = null;
        return;
      } else return;
    }
    setDx(mx);
  };
  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.on || d.id !== e.pointerId) return;
    const mx = e.clientX - d.x;
    if (Math.abs(mx) >= SWIPE_AT) rate(mx > 0 ? 'good' : 'again', mx);
    else setDx(0);
  };

  // A plan whose leftovers vanished (archived elsewhere) still earns the day.
  const credited = useRef('');
  const complete = fresh && rowsReady && !queue.length && reviewedCount > 0 && !exiting;
  useEffect(() => {
    if (!complete || !session || session.completedAt || ops.length || credited.current === session.day) return;
    credited.current = session.day;
    void completeSession().then((r) => {
      acceptSession(r.session);
      setStats(r.stats);
    });
  }, [complete, session, ops.length, acceptSession, setStats]);

  // Schedule outlook. Cards still waiting in today's session aren't "tomorrow" yet.
  const pendingKey = order.join('|');
  const outlook = useLiveQuery(async (): Promise<Outlook> => {
    const pending = new Set(pendingKey ? pendingKey.split('|') : []);
    const t2 = dayStart(addDays(today, 2));
    const t8 = dayStart(addDays(today, 8));
    const [soon, mastered, all] = await Promise.all([db.recall.where('due').below(t8).toArray(), db.recall.where('state').equals('done').count(), db.recall.count()]);
    let tomorrow = 0;
    let week = 0;
    for (const c of soon) {
      if (c.state === 'done' || pending.has(c.id)) continue;
      week++;
      if (c.due < t2) tomorrow++;
    }
    return { tomorrow, week, mastered, inRotation: all - mastered };
  }, [today, pendingKey]);

  /* Render */

  const loading = lib.loading || !prefs || session === undefined;
  const filtered = !!prefs?.categories.length;
  const revisited = useMemo(() => {
    if (!fresh || !session) return [];
    return session.reviewed.map((id) => rows?.map.get(id)?.b).filter((b): b is Bookmark => !!b && !b.archived);
  }, [fresh, session, rows]);
  const chrome = !loading && !!lib.counts.total;
  /** Nothing to go over: the page is as wide as the others, so its title stands where theirs do. */
  const empty = !loading && !lib.counts.total;
  let inSession = false;
  let body: ReactNode;

  if (loading) body = <PostSkeleton />;
  else if (!lib.counts.total) body = <NoLibrary />;
  else if (!fresh || (!rowsReady && !queue.length)) body = <PostSkeleton label={libReady ? t('recall.picking') : t('sidebar.loading')} />;
  else if (!queue.length && !exiting) {
    body =
      reviewedCount > 0 ? (
        <SessionDone
          celebrate={celebrate}
          reviewed={reviewedCount}
          posts={revisited}
          streak={streak}
          stats={stats}
          today={today}
          dueTomorrow={outlook?.tomorrow}
          now={now}
          canExtend={libReady}
          extending={extending}
          onExtend={() => void keepGoing()}
          onOpen={openDetail}
          lastRating={lastReview?.rating}
          onUndo={() => void undo()}
          keys={keys}
        />
      ) : (
        <CaughtUp now={now} filtered={filtered} streak={streak.current} onIncludeAll={() => void updateRecallPrefs({ categories: [] })} />
      );
  } else {
    inSession = true;
    /** On screen: the post being answered, or the one on its way out. */
    const row = exiting?.row ?? current;
    const canSkip = queue.length > 1 || !!exiting;
    const firstPost = !reviewedCount && row?.id === firstId.current;
    const skipButton = (place: string) => (
      <Button size="sm" variant="ghost" className={cn('text-muted hover:text-fg', place)} onClick={skip} aria-keyshortcuts={keys ? 'S' : undefined}>
        <SkipForward /> {t('recall.skip')} {keys ? <Kbd className="ml-0.5 hidden sm:inline-flex">S</Kbd> : null}
      </Button>
    );
    const undoButton = (place: string) =>
      lastReview ? (
        <Button size="sm" variant="ghost" className={cn('text-muted hover:text-fg', place)} onClick={() => void undo()} aria-keyshortcuts={keys ? 'Z' : undefined}>
          <Undo2 /> <span className="min-w-0 truncate leading-5">{t('recall.undoRating', { rating: ratingLabel(lastReview.rating) })}</span> {keys ? <Kbd className="ml-0.5 hidden sm:inline-flex">Z</Kbd> : null}
        </Button>
      ) : null;
    body = (
      <>
        {/* A short window (a laptop at 200%, a phone on its side) has no room for bars around the post: there nothing here sticks. */}
        <div data-recall-head className="sticky top-under-bar z-10 flex min-h-12 items-center gap-x-4 bg-bg py-2 [@media(max-height:599px)]:static">
          <span className="shrink-0 text-[13px] text-muted tabular-nums">{t('recall.position', { n: Math.min(reviewedCount + 1, total), total })}</span>
          <Progress done={reviewedCount} total={total} className="flex-1" />
          <div className="min-w-0 empty:hidden max-sm:hidden">
            <WeekLine stats={stats} streak={streak} today={today} outlook={outlook} />
          </div>
        </div>

        {/* A short post floats in the middle of the page; a long one starts at the top and scrolls with it. */}
        <div className="relative my-auto overflow-x-clip py-6 [@media(max-height:599px)]:py-3">
          {row ? (
            // The same element plays the exit, then the next post takes its place: nothing overlaps and nothing jumps.
            <article
              key={row.id}
              aria-roledescription={t('recall.card')}
              aria-label={t('recall.postBy', { name: row.b.author.name || row.b.author.handle })}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              style={exiting ? ({ '--dx': `${exiting.dx}px` } as CSSProperties) : dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined}
              className={cn('[touch-action:pan-y] transition-transform duration-150 ease-out', exiting ? `pointer-events-none recall-out-${exiting.dir}` : !reduced && 'recall-in')}
            >
              <RecallPost b={row.b} card={row.card} category={lib.categoryMap.get(row.b.category)} now={now} noteOpen={!exiting && noteOpen} setNoteOpen={setNoteOpen} onOpen={openOnX} keys={keys} />
            </article>
          ) : null}
        </div>

        <div data-recall-dock className="sticky bottom-page z-10 bg-bg pt-3 pb-3 md:pb-[max(12px,env(safe-area-inset-bottom))] [@media(max-height:599px)]:static">
          {dx ? <SwipeLabel dx={dx} /> : null}
          {/* Phones: always this tall, whatever is in it, so the answers and Skip stay under the thumb. */}
          <div data-recall-slot className="-mt-3 flex h-12 items-center justify-between gap-3 sm:hidden">
            {canSkip ? skipButton('-ml-3 h-11') : <span className="text-[13px] text-muted">{t('recall.lastCard')}</span>}
            {lastReview ? undoButton('-mr-3 h-11 min-w-0 shrink') : firstPost ? <span className="text-right text-[12px] leading-4 text-balance text-muted [@media(hover:hover)]:hidden">{t('recall.swipeHint')}</span> : null}
          </div>
          <Answers card={row?.card} chosen={exiting?.rating} alone={queue.length < 2} now={now} onRate={(r) => rate(r)} disabled={!current || !!exiting} keys={keys} />
          <div className="mt-2 flex min-h-8 items-center justify-between gap-2 max-sm:hidden">
            <div className="flex shrink-0 items-center gap-1">
              {canSkip ? skipButton('-ml-3') : <span className="mr-2 text-[13px] text-muted">{t('recall.lastCard')}</span>}
              {row && !row.b.note.trim() && !noteOpen ? <AddNote onClick={() => setNoteOpen(true)} keys={keys} /> : null}
            </div>
            {lastReview ? undoButton('-mr-3 min-w-0 shrink') : <span className="truncate text-[12px] text-muted [@media(hover:hover)]:hidden">{t('recall.swipeHint')}</span>}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <style>{RECALL_CSS}</style>

      <Page className={cn('flex min-h-page flex-col', !empty && 'max-w-[744px]', inSession && 'pb-0')}>
        <PageHeader
          title={t('nav.recall')}
          actions={chrome && prefs ? <SettingsPopover prefs={prefs} categories={lib.categories} counts={lib.counts.categories} onReset={() => setResetOpen(true)} /> : undefined}
        />
        <div className={cn('flex w-full flex-1 flex-col', !inSession && chrome && 'justify-center')}>{body}</div>
      </Page>

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </p>

      <Dialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        title={t('recall.resetTitle')}
        description={t('recall.resetDesc')}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setResetOpen(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              setResetOpen(false);
              await resetRecall();
              setOps([]);
              setLastReview(null);
              setCelebrate(false);
              planKey.current = '';
              credited.current = '';
              acceptSession(null);
              setStats(EMPTY_STATS);
              toast(t('recall.resetDone'), { description: t('recall.resetDoneDesc') });
            }}
          >
            <RotateCcw /> {t('recall.reset')}
          </Button>
        </div>
      </Dialog>

      <DetailPanel items={revisited} onSearch={searchLibrary} />
    </>
  );
}

/** Which answer letting go of the post would give. Sits above the answers, where the thumb is not. */
function SwipeLabel({ dx }: { dx: number }) {
  return (
    <span aria-hidden className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 rounded-lg [@media(max-height:599px)]:fixed [@media(max-height:599px)]:bottom-[calc(var(--tab-bar-h)+12px)] bg-ink px-3 py-1.5 text-[13px] font-medium text-ink-fg" style={{ opacity: Math.min(1, Math.abs(dx) / SWIPE_AT) }}>
      {ratingLabel(dx > 0 ? 'good' : 'again')}
    </span>
  );
}

function PostSkeleton({ label }: { label?: string }) {
  const t = useT();
  return (
    <div className="flex flex-1 flex-col" aria-busy="true">
      <div className="flex min-h-12 items-center gap-4">
        <div className="skeleton h-3.5 w-14 rounded" />
        <div className="skeleton h-[3px] flex-1 rounded-full" />
      </div>
      <div className="my-auto py-6">
        <div className="mb-4 flex items-center gap-3">
          <div className="skeleton size-8 rounded-full" />
          <div className="space-y-1.5">
            <div className="skeleton h-3 w-28 rounded" />
            <div className="skeleton h-3 w-44 rounded" />
          </div>
        </div>
        <div className="space-y-3">
          <div className="skeleton h-5 w-full rounded" />
          <div className="skeleton h-5 w-[60%] rounded" />
        </div>
        <div className="skeleton mt-6 h-60 w-[min(100%,384px)] rounded-lg" />
      </div>
      <p className="pb-6 text-[13px] text-muted" role="status">
        {label ?? t('recall.loading')}
      </p>
    </div>
  );
}
