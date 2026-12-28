import { useLiveQuery } from 'dexie-react-hooks';
import { RotateCcw, SkipForward, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { db } from '@/lib/db';
import {
  EMPTY_STATS,
  addDays,
  againRequeues,
  completeSession,
  computeStreak,
  dayKey,
  dayStart,
  doneWithPosts,
  dropPlan,
  ensureTodaySession,
  extendSession,
  filterKey,
  isNewerSession,
  isPlayable,
  normalizePrefs,
  pendingIds,
  postpone,
  ratingHint,
  recallPrefsItem,
  recallSessionItem,
  normalizeStats,
  recallStatsItem,
  resetRecall,
  review,
  sessionMatches,
  skipCard,
  undoPostpone,
  undoReview,
  updateRecallPrefs,
  useClock,
  useStoredItem,
  type RecallRating,
  type RecallSession,
  type ReviewResult,
  withoutDeleted,
} from '@/lib/recall';
import { openingOf } from '@/lib/recall-opening';
import { ACTION_TOAST_MS, undoLast as undoInLibrary } from '@/lib/library-ops';
import { peekUndo, pushUndo, takeUndo } from '@/lib/undo';
import { t, useT } from '@/i18n';
import { useSettings } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { searchLibrary } from '@/hooks/route';
import { inOverlay, isControlTarget, isTypingTarget, useUi } from '@/store/ui';
import { flushSync } from 'react-dom';
import { DetailPanel } from '@/components/DetailPanel';
import { postLang } from '@/components/TweetText';
import { Answers } from '@/components/recall/Answers';
import { DoneWith } from '@/components/recall/DoneWith';
import { CaughtUp, NoLibrary, SessionDone } from '@/components/recall/End';
import { warmPictures } from '@/components/recall/Picture';
import { Progress } from '@/components/recall/Progress';
import { AddNote, ReadLater, RecallPost } from '@/components/recall/RecallPost';
import { SettingsPopover } from '@/components/recall/SettingsPopover';
import { WeekLine } from '@/components/recall/Week';
import { SWIPE_AT, endGroups, hintText, ratingLabel, spokenText, swipeAnswers, type Outlook, type PlayableRow, type RecallRow } from '@/components/recall/shared';
import { Dialog } from '@/components/ui/overlays';
import { Button, Kbd, Page, PageHeader, cn } from '@/components/ui/primitives';

/* Motion */

const EXIT_MS = 100;

type ExitDir = 'left' | 'right' | 'fade';
const EXIT_FOR: Record<RecallRating, ExitDir> = { again: 'left', good: 'right', mastered: 'fade', notUseful: 'fade' };

/** Scoped keyframes (globals.css belongs to the app shell). Opacity and transform only; the global reduced-motion rule still applies. */
const RECALL_CSS = `
@keyframes recall-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes recall-in-right { from { opacity: 0; transform: translateX(32px); } }
@keyframes recall-in-left { from { opacity: 0; transform: translateX(-32px); } }
@keyframes recall-out-right { from { transform: translateX(var(--dx, 0px)); } to { opacity: 0; transform: translateX(calc(var(--dx, 0px) + 32px)); } }
@keyframes recall-out-left { from { transform: translateX(var(--dx, 0px)); } to { opacity: 0; transform: translateX(calc(var(--dx, 0px) - 32px)); } }
@keyframes recall-out-fade { to { opacity: 0; } }
@keyframes recall-show { from { opacity: 0; } }
.recall-in { animation: recall-in 140ms ease-out backwards; }
.recall-in-right { animation: recall-in-right 140ms ease-out backwards; }
.recall-in-left { animation: recall-in-left 140ms ease-out backwards; }
.recall-show { animation: recall-show 150ms ease-out; }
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
  /** It was skipped without being asked for: it leaves as it stood. */
  opening?: string | null;
}

/** `again`: rated "Again" and sent to the back of today's session (still pending). `later`: out of it, without an answer. */
type Op = { kind: 'done' | 'skip' | 'again' | 'later'; id: string; seq: number };

/** What a screen reader is told: words of the app, then a post in its own language. `n` counts, so that the same words are read again. */
interface Spoken {
  text: string;
  post?: { words: string; lang?: string };
  /** After the post: the question put to you while the rest is hidden. */
  after?: string;
  n: number;
}

const NO_IDS: string[] = [];
const NONE_ASKED: ReadonlySet<string> = new Set();

export function RecallView() {
  useT();
  const lib = useLibrary();
  const [{ singleKeyShortcuts: keys }] = useSettings();
  const openDetail = useUi((s) => s.openDetail);
  const reduced = useReducedMotion();
  const [prefsRaw] = useStoredItem(recallPrefsItem);
  const prefs = useMemo(() => (prefsRaw ? withoutDeleted(normalizePrefs(prefsRaw), lib.categories.map((c) => c.id)) : undefined), [prefsRaw, lib.categories]);
  const [session, acceptSession] = useSessionState();
  const [statsRaw, setStats] = useStoredItem(recallStatsItem);
  // Days a wrong clock has ahead of today are stored, not shown.
  const stats = useMemo(() => (statsRaw ? normalizeStats(statsRaw) : EMPTY_STATS), [statsRaw]);
  const now = useClock(30_000);
  const today = dayKey(now);
  const streak = useMemo(() => computeStreak(stats, today), [stats, today]);

  const libReady = !lib.loading && !lib.partial;
  const fresh = !!prefs && !!session && sessionMatches(session, prefs, today, libReady ? lib.bookmarks.length : undefined);

  // Plan today's session once the library is in memory (reloads reuse the stored plan instantly).
  const planKey = useRef('');
  const [planFailed, setPlanFailed] = useState(false);
  useEffect(() => {
    if (planFailed || !prefs || session === undefined || fresh || !libReady || !lib.counts.total) return;
    const key = `${today}|${prefs.cardsPerDay}|${filterKey(prefs)}|${lib.bookmarks.length}|${session?.rev ?? 0}`;
    if (planKey.current === key) return;
    planKey.current = key;
    void ensureTodaySession({ bookmarks: lib.bookmarks, byId: lib.byId })
      .then(acceptSession)
      .catch((err) => {
        console.error('[twtdash] recall planning failed', err);
        setPlanFailed(true);
      });
  }, [prefs, session, fresh, libReady, today, lib.counts.total, lib.bookmarks, lib.byId, acceptSession, planFailed]);
  const planAgain = () => {
    planKey.current = '';
    setPlanFailed(false);
  };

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

  // Optimistic ops: the UI advances instantly; storage catches up a few ms later.
  const [ops, setOps] = useState<Op[]>([]);

  // Every planned post is gone (sample data removed, then the real library synced), or all were archived before any answer:
  // plan the day again instead of saying "all caught up" until tomorrow. Not while an answer is being saved (it archives
  // first), nor before the library in memory knows: the new plan would pick the same posts.
  const gone = (id: string) => {
    const r = rows?.map.get(id);
    return session?.reviewed.length ? !r?.b : !isPlayable(r?.b, r?.card) && !isPlayable(lib.byId.get(id), r?.card);
  };
  const orphaned = libReady && !!lib.counts.total && rowsReady && !ops.length && ids.length > 0 && ids.every(gone);
  useEffect(() => {
    if (!orphaned || !session) return;
    planKey.current = '';
    void dropPlan(session).then(acceptSession);
  }, [orphaned, session, acceptSession]);

  const seq = useRef(0);
  const order = useMemo(() => {
    if (!fresh || !session) return NO_IDS;
    let list = pendingIds(session);
    for (const op of ops) {
      list = list.filter((x) => x !== op.id);
      if (op.kind === 'skip' || op.kind === 'again') list.push(op.id);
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
  const [lastReview, showLastReview] = useState<ReviewResult | null>(null);
  /** The same, without waiting for the screen to be drawn: a key pressed in between must find it. */
  const latest = useRef<ReviewResult | null>(null);
  const setLastReview = useCallback((r: ReviewResult | null) => {
    latest.current = r;
    showLastReview(r);
  }, []);
  const [noteOpen, setNoteOpen] = useState(false);
  const [spoken, setSpoken] = useState<Spoken>({ text: '', n: 0 });
  const say = useCallback((text: string, post?: Spoken['post'], after?: string) => setSpoken((s) => ({ text, post, after, n: s.n + 1 })), []);
  const [resetOpen, setResetOpen] = useState(false);
  const [doneWithOpen, setDoneWithOpen] = useState(false);
  const [extending, setExtending] = useState(false);
  const [dx, setDx] = useState(0);
  /** An answer taken back: its post returns from the side it left by. */
  const [returning, setReturning] = useState<{ id: string; dir: ExitDir } | null>(null);
  const lastAction = useRef('');
  const exitTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(exitTimer.current), []);

  // Remember first, then read: a post that comes back shows its opening until you ask for the rest. What was asked for is
  // not stored: after a reload, or once the post has been round again, it is a question again.
  const [asked, setAsked] = useState<ReadonlySet<string>>(NONE_ASKED);
  const ask = useCallback((id: string) => setAsked((was) => new Set(was).add(id)), []);
  const opening = useMemo(() => (prefs?.hideFirst && current ? openingOf(current.b, current.card) : null), [prefs?.hideFirst, current]);
  const hidden = !!opening && !asked.has(current?.id ?? '');
  const showButton = useRef<HTMLButtonElement>(null);
  /** The post before left with the focus on an answer or on "Show the post": the focus goes on to what takes its place. */
  const inDock = useRef(false);
  useLayoutEffect(() => {
    if (exiting) return;
    if (inDock.current) {
      if (hidden) showButton.current?.focus({ preventScroll: true });
      // The button it was on is gone with the hidden post: the answers, not the top of the page.
      else if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-recall-dock] [role="group"]')?.focus({ preventScroll: true });
    }
    inDock.current = false;
  }, [hidden, exiting, current?.id]);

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

  const [optionsOpen, setOptionsOpen] = useState(false);
  /** The post that was read out last. */
  const read = useRef<string | undefined>(undefined);
  // Each new post is read out: where it stands, who wrote it, and its words. R says it once more.
  const sayPost = () => {
    if (!current) return;
    const { b } = current;
    say(`${lastAction.current}${t('recall.srCardBy', { n: reviewedCount + 1, total, name: b.author.name || b.author.handle })}`, { words: hidden && opening ? opening : spokenText(b), lang: postLang(b.lang) }, hidden ? t('recall.whatRest') : undefined);
    lastAction.current = '';
  };
  useEffect(() => {
    // Each option that is ticked plans the day again: only the post it ends with is read out, once the options close.
    if (optionsOpen || (current && read.current === current.id)) return;
    read.current = current?.id;
    sayPost();
  }, [current?.id, optionsOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Something was taken back. It is said with the post that comes back; by itself when that post was on screen all along. (After the effect above, on purpose.) */
  const [undone, setUndone] = useState(0);
  useEffect(() => {
    if (!undone || !lastAction.current) return;
    say(lastAction.current.trim());
    lastAction.current = '';
  }, [undone, say]);

  // Warm the next card's images so the transition never waits on the network.
  const upcoming = queue[1]?.b;
  useEffect(() => {
    if (upcoming) warmPictures(upcoming);
  }, [upcoming?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const startExit = useCallback(
    (row: PlayableRow, dir: ExitDir, fromDx = 0, rating?: RecallRating) => {
      window.clearTimeout(exitTimer.current);
      setDx(0);
      setAsked(NONE_ASKED);
      setReturning(null);
      inDock.current = !!document.activeElement?.closest('[data-recall-dock] [role="group"], [data-recall-show]');
      if (reduced) return setExiting(null);
      setExiting({ row, dir, dx: fromDx, rating, opening: hidden ? opening : null });
      exitTimer.current = window.setTimeout(() => setExiting(null), EXIT_MS);
    },
    [reduced, hidden, opening],
  );

  /** "Show the post": the rest of it, and the answers. The focus goes to the group, not to an answer: a key held down must not give one. */
  const show = useCallback(() => {
    const row = queue[0];
    if (!row || !hidden || exiting) return;
    flushSync(() => ask(row.id));
    document.querySelector<HTMLElement>('[data-recall-dock] [role="group"]')?.focus({ preventScroll: true });
    say('', { words: spokenText(row.b), lang: postLang(row.b.lang) });
  }, [queue, hidden, exiting, say, ask]);

  /** Answers are on the same Ctrl+Z stack as everything else, so it always reverses the newest thing done. */
  const undoIds = useRef(new Map<ReviewResult, number>());
  /** Every answer given here, on that stack from the moment of the key press. */
  const ownUndo = useRef(new Set<number>());
  /** What was on the stack before this screen was opened is not Z's to take back here. */
  const [undoFrom] = useState(() => peekUndo()?.id ?? 0);
  const undoToasts = useRef(new Map<ReviewResult, string | number>());
  /** The answer still being written, on a slow or busy disk: Undo waits for it instead of missing it. */
  const saving = useRef<Promise<ReviewResult | undefined> | null>(null);
  const undo = useCallback(
    /** `told`: whoever asked for it shows a message, which is read out. */
    async (r?: ReviewResult | null, told = false) => {
      const target = r ?? (saving.current ? await saving.current : latest.current);
      // Pressed twice while it was being saved: the first press has taken it back.
      if (!target || (!r && latest.current !== target)) return;
      // An older toast can undo an earlier answer: the bar keeps offering the latest one.
      if (latest.current === target) setLastReview(null);
      takeUndo(undoIds.current.get(target) ?? -1);
      // Its message must not stay behind offering an Undo that is already used up.
      const shown = undoToasts.current.get(target);
      if (shown !== undefined) toast.dismiss(shown);
      undoToasts.current.delete(target);
      setCelebrate(false);
      // You have just read it: it comes back as you left it.
      ask(target.id);
      setReturning({ id: target.id, dir: EXIT_FOR[target.rating] });
      try {
        const res = await undoReview(target);
        acceptSession(res.session);
        setStats(res.stats);
        lastAction.current = told ? '' : `${t('recall.srUndid', { rating: ratingLabel(target.rating) })} `;
        setUndone((n) => n + 1);
      } catch {
        toast.error(t('recall.undoFailed'));
        return 0;
      }
    },
    [acceptSession, setStats, setLastReview, ask],
  );

  const rate = useCallback(
    (rating: RecallRating, fromDx = 0) => {
      const row = queue[0];
      if (!row || exiting || hidden) return;
      const n = ++seq.current;
      const alone = queue.length === 1;
      // "Again" keeps the card in today's session (at the back) unless it is the last one left.
      const requeue = rating === 'again' && againRequeues(row.card, Date.now(), undefined, alone);
      setOps((o) => [...o, { kind: requeue ? 'again' : 'done', id: row.id, seq: n }]);
      startExit(row, EXIT_FOR[rating], fromDx, rating);
      if (alone) setCelebrate(true);
      const label = ratingLabel(rating);
      const marked =
        rating === 'good' || rating === 'again' ? t('recall.srMarkedBack', { rating: label, when: hintText(ratingHint(row.id, row.card, rating, Date.now(), undefined, alone)) }) : t('recall.srMarked', { rating: label });
      lastAction.current = `${marked} `;
      if (alone) {
        say(`${marked} ${t('recall.srComplete')}`);
        lastAction.current = '';
      }
      // On the stack at once, so that Ctrl+Z right after an answer cannot reach past it.
      const entry = pushUndo({
        label,
        ids: [],
        run: async () => {
          const r = await saved;
          // Not once the card was answered again or Recall was reset.
          return r && (await db.recall.get(r.id))?.lastReviewedAt === r.card.lastReviewedAt ? undo(r, true) : 0;
        },
      });
      ownUndo.current.add(entry.id);
      const saved = review(row.id, rating)
        .then((r) => {
          acceptSession(r.session);
          setStats(r.stats);
          setLastReview(r);
          undoIds.current.set(r, entry.id);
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
          return r;
        })
        .catch((err) => {
          takeUndo(entry.id);
          console.error('[twtdash] recall review failed', err);
          toast.error(t('recall.rateFailed'));
          setCelebrate(false);
          // It comes back as you answered it, not as a question.
          ask(row.id);
          return undefined;
        })
        .finally(() => {
          if (saving.current === saved) saving.current = null;
          setOps((o) => o.filter((x) => x.seq !== n));
        });
      saving.current = saved;
    },
    [queue, exiting, hidden, startExit, acceptSession, setStats, undo, say, setLastReview, ask],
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

  /** "Read tomorrow" taken back with Z, as an answer is: the newest thing done here goes first. */
  const putOff = useRef(new Map<number, () => Promise<unknown>>());
  const later = useCallback(() => {
    const row = queue[0];
    if (!row || exiting) return;
    const n = ++seq.current;
    setOps((o) => [...o, { kind: 'later', id: row.id, seq: n }]);
    const wasHidden = hidden;
    const before = latest.current;
    startExit(row, 'fade');
    setLastReview(null);
    const label = t('recall.postponed');
    if (queue.length === 1) {
      // The last one of the day: say so, the screen changes with it, and the button that was pressed goes. The focus is on
      // the title of the last page, or of the screen when nothing was answered.
      if (reviewedCount) setCelebrate(true);
      else document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    }
    let shown: string | number | undefined;
    const back = async (told = false) => {
      const p = await saved;
      // Without a number this would take away every message there is.
      if (shown !== undefined) toast.dismiss(shown);
      if (!p) return 0;
      try {
        const s = await undoPostpone(p);
        if (s === undefined) return 0;
        setCelebrate(false);
        // Put off without looking at it: still a question.
        if (!wasHidden) ask(row.id);
        lastAction.current = told ? '' : `${t('recall.srUndid', { rating: t('recall.readLater') })} `;
        acceptSession(s);
        setUndone((n) => n + 1);
        // Undo offers the answer before it again.
        if (!latest.current) setLastReview(before);
      } catch (err) {
        console.error('[twtdash] recall undo failed', err);
        toast.error(t('recall.undoFailed'));
        return 0;
      }
    };
    const entry = pushUndo({ label, ids: [row.id], run: () => back(true) });
    putOff.current.set(entry.id, back);
    const saved = postpone(row.id)
      .then((p) => {
        acceptSession(p.session);
        // It is also what a screen reader is told: a message is read out by itself.
        shown = toast(label, { duration: ACTION_TOAST_MS, position: 'top-center', action: { label: t('common.undo'), onClick: () => void (takeUndo(entry.id) && back()) } });
        return p;
      })
      .catch((err) => {
        takeUndo(entry.id);
        console.error('[twtdash] recall read later failed', err);
        toast.error(t('recall.laterFailed'));
        setCelebrate(false);
        if (!wasHidden) ask(row.id);
        setLastReview(before);
        return undefined;
      })
      .finally(() => setOps((o) => o.filter((x) => x.seq !== n)));
  }, [queue, exiting, hidden, reviewedCount, startExit, acceptSession, setLastReview, ask]);

  /** Z: the newest thing done here: an answer, "Read tomorrow", or what was done to a post opened over this screen. Ctrl+Z goes through the stack by itself. */
  const undoLast = useCallback(() => {
    const top = peekUndo();
    if (top && putOff.current.has(top.id)) return void (takeUndo(top.id) && putOff.current.get(top.id)!());
    if (top && top.id > undoFrom && !ownUndo.current.has(top.id)) return void undoInLibrary();
    void undo();
  }, [undo, undoFrom]);

  const openLink = useCallback(() => {
    // The page's own button: it is there when the post has a link and is not hidden.
    document.querySelector<HTMLAnchorElement>('main [data-recall-link]')?.click();
  }, []);

  const openOnX = useCallback(() => {
    const b = queue[0]?.b;
    if (b) window.open(b.url, '_blank', 'noopener,noreferrer');
  }, [queue]);

  const filtered = !!prefs?.categories.length;
  const keepGoing = useCallback(async () => {
    setExtending(true);
    try {
      const s = await extendSession({ bookmarks: lib.bookmarks, byId: lib.byId }, 5);
      acceptSession(s);
      setCelebrate(false);
      if (s && !pendingIds(s).length) toast(t('recall.allScheduled'), { description: filtered ? t('recall.filteredHint') : undefined });
    } finally {
      setExtending(false);
    }
  }, [lib.bookmarks, lib.byId, acceptSession, filtered]);

  // Keyboard: 1–4 answer, S skip, O open, L its link, N note, Z undo, R reads the post out again. Space and Enter show a hidden post.
  const note = () => {
    show();
    setNoteOpen(true);
  };
  const handlers = useRef({ rate, skip, openOnX, openLink, undo: undoLast, keys, sayPost, note, show, hidden });
  handlers.current = { rate, skip, openOnX, openLink, undo: undoLast, keys, sayPost, note, show, hidden };
  const active = !!current && !exiting;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const ui = useUi.getState();
      if (ui.paletteOpen || ui.shortcutsOpen || ui.activeId || inOverlay(e.target)) return;
      const h = handlers.current;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // On a button or link they press that; anywhere else they are "Show the post".
      if (h.hidden && (k === ' ' || k === 'Enter')) {
        if (isControlTarget(e.target)) return;
        e.preventDefault();
        return h.show();
      }
      // One-key shortcuts can be turned off in Settings (voice typing, screen readers).
      if (!h.keys) return;
      const rating = ({ '1': 'again', '2': 'good', '3': 'mastered', '4': 'notUseful' } as Record<string, RecallRating>)[k];
      if (rating) h.rate(rating);
      else if (k === 's') h.skip();
      else if (k === 'o') h.openOnX();
      else if (k === 'l') h.openLink();
      else if (k === 'n') h.note();
      else if (k === 'r') h.sayPost();
      else if (k === 'z' || k === 'u') h.undo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Touch swipe: right = Got it, left = Again. Vertical scrolling stays native.
  const drag = useRef<{ x: number; y: number; id: number; on: boolean; /** The last tenth of a second: how fast it is going when let go. */ trail: Array<{ x: number; at: number }> } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' || !active || hidden) return;
    if ((e.target as HTMLElement).closest('a, button, textarea, input, video')) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, trail: [{ x: e.clientX, at: e.timeStamp }] };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.trail = [...d.trail.filter((p) => e.timeStamp - p.at < 100), { x: e.clientX, at: e.timeStamp }];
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
    // Taken over by the browser (a scroll, a gesture): that is no letting go.
    if (e.type === 'pointercancel') return setDx(0);
    const from = d.trail.find((p) => e.timeStamp - p.at < 100);
    const speed = from && e.timeStamp > from.at ? (e.clientX - from.x) / (e.timeStamp - from.at) : 0;
    if (swipeAnswers(mx, speed)) rate(mx > 0 ? 'good' : 'again', mx);
    else setDx(0);
  };

  // A plan whose leftovers vanished (archived elsewhere) still earns the day.
  const credited = useRef('');
  const complete = fresh && rowsReady && !queue.length && reviewedCount > 0 && !exiting;
  useEffect(() => {
    // Taken back: finishing again earns the day again.
    if (!complete) credited.current = '';
    if (!complete || !session || session.completedAt || ops.length || credited.current === session.day) return;
    credited.current = session.day;
    void completeSession().then((r) => {
      acceptSession(r.session);
      setStats(r.stats);
    });
  }, [complete, session, ops.length, acceptSession, setStats]);

  // Schedule outlook. Cards still waiting in today's session aren't "tomorrow" yet.
  const pendingKey = order.join('|');
  const perDay = prefs?.cardsPerDay ?? 0;
  const outlook = useLiveQuery(async (): Promise<Outlook> => {
    const pending = new Set(pendingKey ? pendingKey.split('|') : []);
    const t2 = dayStart(addDays(today, 2));
    const t8 = dayStart(addDays(today, 8));
    const [soon, retired, all, doneWith] = await Promise.all([db.recall.where('due').below(t8).toArray(), db.recall.where('state').equals('done').count(), db.recall.count(), doneWithPosts()]);
    let tomorrow = 0;
    let week = 0;
    for (const c of soon) {
      if (c.state === 'done' || pending.has(c.id)) continue;
      week++;
      if (c.due < t2) tomorrow++;
    }
    // More may be waiting than a day has places for: no one is promised, or threatened with, more than the sessions hold.
    return { tomorrow: Math.min(tomorrow, perDay), week: Math.min(week, perDay * 7), mastered: doneWith.length, inRotation: all - retired };
  }, [today, pendingKey, perDay]);

  /* Render */

  // What this screen is for, until the first answer ever given. It leaves with the post that was answered, not before it.
  const intro = useRef(false);
  if (!exiting) intro.current = !!statsRaw && !stats.totalReviews && !ops.some((op) => op.kind === 'done' || op.kind === 'again');

  const loading = lib.loading || !prefs || session === undefined;
  const groups = useMemo(() => {
    if (!fresh || !session) return [];
    return endGroups(session.reviewed.map((id) => rows?.map.get(id)).filter((r): r is PlayableRow => !!r?.b), today);
  }, [fresh, session, rows, today]);
  /** The reading pane walks through them as the page lists them. */
  const revisited = useMemo(() => groups.flatMap((g) => g.posts), [groups]);
  const chrome = !loading && !!lib.counts.total;
  /** Nothing to go over: the page is as wide as the others, so its title stands where theirs do. */
  const empty = !loading && !lib.counts.total;
  let inSession = false;
  let body: ReactNode;

  if (loading) body = <PostSkeleton />;
  else if (!lib.counts.total) body = <NoLibrary />;
  else if (!fresh && planFailed)
    body = (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 py-10">
        <p role="alert" className="text-[15px] leading-[23px] text-fg-2">
          {t('recall.planFailed')}
        </p>
        <Button onClick={planAgain}>{t('app.screenErrorRetry')}</Button>
      </div>
    );
  else if (!fresh || (!rowsReady && !queue.length)) body = <PostSkeleton label={libReady ? t('recall.picking') : t('sidebar.loading')} />;
  else if (!queue.length && !exiting) {
    body =
      reviewedCount > 0 ? (
        <SessionDone
          celebrate={celebrate}
          reviewed={reviewedCount}
          groups={groups}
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
        <CaughtUp
          now={now}
          filtered={filtered}
          unread={libReady && lib.bookmarks.length > 0 && lib.bookmarks.every((b) => b.partial)}
          streakSafe={streak.current > 0 && !streak.atRisk}
          onIncludeAll={() => void updateRecallPrefs({ categories: [], everything: true })}
          // Put off or archived, the posts are gone but the library may hold others. On a rest day it was just asked.
          onExtend={libReady && !stats.restDays.includes(today) ? () => void keepGoing() : undefined}
          extending={extending}
        />
      );
  } else {
    inSession = true;
    /** On screen: the post being answered, or the one on its way out. */
    const row = exiting?.row ?? current;
    const canSkip = queue.length > 1 || !!exiting;
    const firstPost = !reviewedCount && !hidden && row?.id === firstId.current;
    /** The opening alone, while the rest is not asked for. A post on its way out keeps the look it had. */
    const teaser = exiting ? (exiting.opening ?? null) : hidden ? opening : null;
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
        {intro.current ? <p className="pt-2 text-[13px] leading-5 text-pretty text-muted">{t('recall.intro')}</p> : null}
        {/* A short window (a laptop at 200%, a phone on its side) has no room for bars around the post: there nothing here sticks. */}
        <div data-recall-head className="sticky top-under-bar z-10 flex min-h-12 items-center gap-x-4 bg-bg py-2 [@media(max-height:599px)]:static">
          <span className="shrink-0 text-[13px] text-muted tabular-nums">{t('recall.position', { n: Math.min(reviewedCount + 1, total), total })}</span>
          <Progress done={reviewedCount} total={total} className="flex-1" />
          <div className="min-w-0 empty:hidden max-sm:hidden">
            <WeekLine stats={stats} streak={streak} today={today} outlook={outlook} onDoneWith={() => setDoneWithOpen(true)} />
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
              data-hidden={teaser ? '' : undefined}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              style={exiting ? ({ '--dx': `${exiting.dx}px` } as CSSProperties) : dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined}
              className={cn('[touch-action:pan-y] transition-transform duration-150 ease-out', exiting ? `pointer-events-none recall-out-${exiting.dir}` : !reduced && (returning?.id === row.id && returning.dir !== 'fade' ? `recall-in-${returning.dir}` : 'recall-in'))}
            >
              <RecallPost b={row.b} card={row.card} opening={teaser} revealed={!exiting && asked.has(row.id) && !!opening} category={lib.categoryMap.get(row.b.category)} now={now} noteOpen={!exiting && noteOpen} setNoteOpen={setNoteOpen} onOpen={openOnX} onLater={later} keys={keys} />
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
          {/* The answers keep their place while they wait, so the button is where the thumb is and nothing moves when they come. */}
          <div className="relative">
            {/* Just shown, the post was read out in full: the answers need not describe it again. */}
            <Answers waiting={!!teaser} id={row?.id ?? ''} card={row?.card} said={row && !teaser && !asked.has(row.id) ? spokenText(row.b) : undefined} chosen={exiting?.rating} alone={queue.length < 2} now={now} onRate={(r) => rate(r)} disabled={!current || !!exiting} keys={keys} />
            {teaser ? (
              <Button ref={showButton} variant="primary" data-recall-show className="absolute inset-x-0 bottom-0 h-14 rounded-xl text-[15px]" onClick={show} aria-keyshortcuts="Space Enter">
                {t('recall.showPost')} <Kbd className="hidden border-ink-fg/30 bg-transparent text-ink-fg sm:inline-flex">{t('key.space')}</Kbd>
              </Button>
            ) : null}
          </div>
          <div className="mt-2 flex min-h-8 items-center justify-between gap-2 max-sm:hidden">
            <div className="flex shrink-0 items-center gap-1">
              {canSkip ? skipButton('-ml-3') : <span className="mr-2 text-[13px] text-muted">{t('recall.lastCard')}</span>}
              {row ? <ReadLater onClick={later} /> : null}
              {row && !teaser && !row.b.note.trim() && !noteOpen ? <AddNote onClick={() => setNoteOpen(true)} keys={keys} /> : null}
            </div>
            {lastReview ? undoButton('-mr-3 min-w-0 shrink') : teaser ? null : <span className="truncate text-[12px] text-muted [@media(hover:hover)]:hidden">{t('recall.swipeHint')}</span>}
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
          actions={chrome && prefs ? <SettingsPopover prefs={prefs} categories={lib.categories} counts={lib.counts.categories} mastered={outlook?.mastered ?? 0} open={optionsOpen} setOpen={setOptionsOpen} onDoneWith={() => setDoneWithOpen(true)} onReset={() => setResetOpen(true)} /> : undefined}
        />
        <div className={cn('flex w-full flex-1 flex-col', !inSession && chrome && 'justify-center')}>{body}</div>
      </Page>

      <p data-recall-said className="sr-only" aria-live="polite" aria-atomic="true">
        {spoken.text}
        {spoken.post ? <span lang={spoken.post.lang}> {spoken.post.words}</span> : null}
        {spoken.after ? ` ${spoken.after}` : null}
        {/* A changed string is what makes a screen reader speak: the same post said twice differs by a space. */}
        {spoken.n % 2 ? '\u00a0' : ''}
      </p>

      <Dialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        title={t('recall.resetTitle')}
        description={t('recall.resetDesc')}
        footer={
          <>
            <Button variant="ghost" className="ml-auto" onClick={() => setResetOpen(false)}>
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
          </>
        }
      />

      <DoneWith open={doneWithOpen} onOpenChange={setDoneWithOpen} />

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
