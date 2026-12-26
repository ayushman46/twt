import { ASK_LIMITS } from '@twtdash/shared';
import { FlaskConical, MessagesSquare, SquarePen } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AiError, aiReady, whileAiAllowed } from '@/lib/ai-config';
import { AskError, askAi, clearAskHistory, ensureAiAccess, loadAskHistory, needTopicMessage, noMatchMessage, notSavedMessage, prepareAskIndex, retrieveForQuestion, saveToAskHistory, suggestQuestions, warmAskIndex, type SavedAnswer } from '@/lib/ask';
import { loadDemoLibrary } from '@/lib/demo';
import { usePaintMark } from '@/lib/perf';
import { searchIndex } from '@/lib/scan-search';
import type { Settings } from '@/lib/storage';
import type { Bookmark } from '@/lib/types';
import { onWipe } from '@/lib/wipe-signal';
import { useLibrary } from '@/hooks/library';
import { searchLibrary, type Route } from '@/hooks/route';
import { announce, inOverlay, isTypingTarget, useUi } from '@/store/ui';
import { useLocale, useT } from '@/i18n';
import { Composer } from '@/components/ask/Composer';
import { Start } from '@/components/ask/Start';
import { handleList, peopleNotes, TurnView } from '@/components/ask/Turn';
import { controllers, hasMatches, isComplete, MAX_MATCHES, newId, persistSession, useAsk, type Turn } from '@/components/ask/store';
import { DetailPanel } from '@/components/DetailPanel';
import { SyncButton } from '@/components/SyncControl';
import { Button, EmptyState, Page, PageHeader } from '@/components/ui/primitives';

/** An empty library: bring the posts in, or look around with made-up ones first. */
function EmptyActions() {
  const t = useT();
  const [loading, setLoading] = useState(false);
  return (
    <>
      <SyncButton size="md" />
      <Button
        variant="ghost"
        loading={loading}
        onClick={async () => {
          setLoading(true);
          try {
            const n = await loadDemoLibrary();
            announce(t('welcome.demoLoaded', { count: n })); // the banner on every page says it to the eye
          } finally {
            setLoading(false);
          }
        }}
      >
        {loading ? null : <FlaskConical />} {t('welcome.demo')}
      </Button>
    </>
  );
}

/** Between the page bar and the question that was just asked. */
const TURN_GAP = 24;

export function AskView({ route, settings }: { route: Route; settings: Settings }) {
  const t = useT();
  const lib = useLibrary();
  const turns = useAsk((s) => s.turns);
  const openDetail = useUi((s) => s.openDetail);
  const [value, setValue] = useState('');
  const [recent, setRecent] = useState<SavedAnswer[]>(loadAskHistory);
  const heroRef = useRef<HTMLTextAreaElement>(null);
  const dockRef = useRef<HTMLTextAreaElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const ready = aiReady(settings);
  const busy = turns.some((t) => t.status === 'searching' || t.status === 'thinking' || t.status === 'streaming');

  usePaintMark('route:ask:painted', !lib.loading);

  // "Delete everything" in another tab: the saved questions listed here, and one being typed, go too.
  useEffect(
    () =>
      onWipe(() => {
        setRecent([]);
        setValue('');
      }),
    [],
  );

  // Prefill from #/ask?q=…
  useEffect(() => {
    if (route.q) {
      setValue(route.q.slice(0, ASK_LIMITS.questionChars));
      requestAnimationFrame(() => (heroRef.current ?? dockRef.current)?.focus());
    }
  }, [route.q]);

  // Build ranking statistics in idle time so the first answer starts instantly.
  useEffect(() => {
    if (lib.loading || lib.partial || !lib.bookmarks.length) return;
    return warmAskIndex(lib.bookmarks, lib.categoryMap);
  }, [lib.loading, lib.partial, lib.bookmarks, lib.categoryMap]);

  // The docked field's height, for the last turn's own (see LAST_TURN): it grows with the question and the language.
  const talking = !!turns.length && !lib.loading;
  useLayoutEffect(() => {
    const el = dock.current;
    if (!talking || !el) return;
    const tell = () => thread.current?.style.setProperty('--ask-dock', `${el.offsetHeight}px`);
    tell();
    const size = new ResizeObserver(tell);
    size.observe(el);
    return () => size.disconnect();
  }, [talking]);

  // A new question scrolls to the top of the screen and its answer streams in below it.
  const lastId = turns[turns.length - 1]?.id;
  useEffect(() => {
    if (!lastId) return;
    const frame = requestAnimationFrame(() => {
      const turn = document.getElementById(`turn-${lastId}`);
      const bar = document.querySelector('[data-page-bar]');
      if (!turn || !bar) return;
      // Measured, not scrollIntoView: that adds the page's own scroll padding on top. `smooth` moves even where the system asks for no motion.
      window.scrollBy({ top: turn.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - TURN_GAP, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [lastId]);

  const locale = useLocale();
  const suggestions = useMemo(
    () =>
      suggestQuestions({
        bookmarks: lib.bookmarks,
        categories: lib.categories,
        categoryCounts: lib.counts.categories,
        authors: lib.authors,
        locale,
        ai: ready,
      }),
    [lib.bookmarks, lib.categories, lib.counts.categories, lib.authors, locale, ready],
  );

  const threadPosts = useMemo(() => {
    const ids = new Set<string>();
    for (const t of turns) for (const id of t.mode === 'matches' ? t.matchIds : t.citedIds.length ? t.citedIds : t.contextIds) ids.add(id);
    return [...ids].map((id) => lib.byId.get(id)).filter((b): b is Bookmark => !!b);
  }, [turns, lib.byId]);

  const onOpen = useCallback((id: string) => openDetail(id), [openDetail]);

  /** `replacing`: ask an answered question again in its place. The old answer stays until the new one has text, and comes back if there is none. */
  const ask = (raw: string, replacing?: Turn) => {
    const question = raw.trim().slice(0, ASK_LIMITS.questionChars);
    if (!question || busy) return;
    // Must start inside the click / key press so the browser can show its permission prompt.
    const access = ready ? ensureAiAccess(settings) : Promise.resolve();
    const store = useAsk.getState();
    const earlier = replacing ? store.turns.slice(0, Math.max(0, store.turns.findIndex((t) => t.id === replacing.id))) : store.turns;
    const prior = [...earlier].reverse().find(ready ? isComplete : hasMatches);
    const history = earlier.filter(isComplete).slice(-3).map((t) => ({ question: t.question, answer: t.answer }));
    const fresh: Turn = { id: replacing?.id ?? newId(), question, at: Date.now(), status: 'searching', mode: ready ? 'ai' : 'matches', answer: '', contextIds: [], citedIds: [], matchIds: [] };
    const turn: Turn = replacing ? { ...replacing, status: 'searching', retry: {} } : fresh;
    if (replacing) store.replace(turn);
    else {
      store.add(turn);
      setValue('');
      // The first question takes the large field away: the cursor goes on in the one below. Not on a phone, where that opens the keyboard over the answer.
      if (!store.turns.length && window.matchMedia('(pointer: fine)').matches) requestAnimationFrame(() => dockRef.current?.focus({ preventScroll: true }));
    }

    // Registered before the search, so Stop works from the first moment. Turning AI off or removing the key stops it too.
    const controller = new AbortController();
    controllers.set(turn.id, controller);
    const allowed = whileAiAllowed(settings);
    if (ready) allowed.signal.addEventListener('abort', () => controller.abort(), { once: true });
    // Awaited further down; a refusal that arrives before then is not an unhandled one.
    access.catch(() => undefined);

    void (async () => {
      const patch = (p: Partial<Turn>) => useAsk.getState().patch(turn.id, p);
      let frame = 0;
      let pending = '';
      /** A retry that came to nothing: the old answer again, unchanged, with a line that says so. Stopping it is no failure: no line then. */
      const restore = (why: NonNullable<Turn['retry']> = {}) => {
        useAsk.getState().replace({ ...replacing!, retry: controller.signal.aborted ? undefined : { ...why, failed: true } });
      };
      let swapped = !replacing;
      /** The new answer has begun: from here on the old one is gone. */
      const swap = (p: Partial<Turn>) => {
        if (swapped) return patch(p);
        swapped = true;
        useAsk.getState().replace({ ...fresh, ...p });
      };
      try {
        // Let "Searching…" paint, then finish the index in slices: a 10,000-post library never freezes the page.
        await new Promise((r) => setTimeout(r, 16));
        await prepareAskIndex(lib.bookmarks, lib.categoryMap, controller.signal);
        if (controller.signal.aborted) {
          if (replacing) restore();
          else patch({ status: 'stopped', mode: 'ai' });
          return;
        }
        const retrieval = retrieveForQuestion(question, lib.bookmarks, {
          categories: lib.categoryMap,
          substringSearch: (s) => searchIndex.search(s),
          previous: prior
            ? ready
              ? { question: prior.topic ?? prior.question, citedIds: prior.citedIds, contextIds: prior.contextIds }
              : { question: prior.topic ?? prior.question, citedIds: prior.matchIds.slice(0, 3), contextIds: prior.matchIds.slice(0, 8), vagueOnly: true }
            : undefined,
        });

        if (!ready) {
          const matchIds = retrieval.ranked.slice(0, MAX_MATCHES).map((r) => r.b.id);
          patch({
            status: 'done',
            mode: 'matches',
            matchIds,
            windowEmpty: retrieval.windowEmpty,
            weak: retrieval.weak,
            needsTopic: retrieval.needsTopic,
            topic: retrieval.topic,
            people: retrieval.people,
          });
          // The list appears above the field, where the focus stays: say that it came, or that nothing did.
          const { missing, nothing } = peopleNotes(t, retrieval.people);
          if (missing || nothing) announce([missing, nothing, matchIds.length && t('ask.found', { count: matchIds.length })].filter(Boolean).join(' '));
          else announce(retrieval.needsTopic && !matchIds.length ? t('ask.needTopic') : retrieval.weak && matchIds.length ? `${t('ask.matchesWeak')}: ${t('ask.found', { count: matchIds.length })}` : t('ask.matchesReady', { count: matchIds.length }));
          return;
        }
        // Nothing new found, but there is an answer to go on from: let the AI judge, with that answer's posts.
        // Someone nothing was saved from is an answer in itself.
        const nobody = retrieval.people && !retrieval.people.saved.length ? handleList(retrieval.people.missing) : '';
        const context = retrieval.context.length || !prior || nobody ? retrieval.context : prior.contextIds.map((id) => lib.byId.get(id)).filter((b): b is Bookmark => !!b);
        if (!context.length) {
          const { language } = retrieval.analysis;
          const answer = nobody ? notSavedMessage(language, nobody) : (retrieval.needsTopic ? needTopicMessage : noMatchMessage)(language);
          if (replacing) restore({ error: answer });
          else {
            patch({ status: 'done', mode: 'empty', answer, windowEmpty: retrieval.windowEmpty });
            announce(nobody ? t('ask.personNotSaved', { handle: nobody }) : retrieval.needsTopic ? t('ask.needTopic') : t('ask.matchesReady', { count: 0 }));
          }
          return;
        }

        const contextIds = context.map((b) => b.id);
        const about = { contextIds, windowEmpty: retrieval.windowEmpty, topic: retrieval.topic, people: retrieval.people };
        patch(replacing ? { status: 'thinking', retry: { reading: contextIds.length } } : { status: 'thinking', ...about });
        await access;
        controller.signal.throwIfAborted();
        const result = await askAi({
          question,
          context,
          settings,
          categories: lib.categoryMap,
          history,
          signal: controller.signal,
          onText: (text) => {
            pending = text;
            if (!frame)
              frame = requestAnimationFrame(() => {
                frame = 0;
                swap({ ...about, answer: pending, status: 'streaming' });
              });
          },
        });
        cancelAnimationFrame(frame);
        // Stopped before any text, or broken off while a whole answer was there already: keep that one.
        if (replacing && !swapped && !result.answer) return restore();
        if (replacing && result.interrupted && isComplete(replacing)) return restore({ errorKey: 'ask.retryInterrupted' });
        swap({ ...about, status: result.stopped ? 'stopped' : 'done', answer: result.answer, contextIds: result.contextIds, citedIds: result.citedIds, model: result.model, truncated: result.truncated, interrupted: result.interrupted });
        // Only whole answers are worth coming back to: a broken-off one stays on screen with "Try again".
        if (!result.stopped && !result.interrupted && result.answer) {
          announce(t('ask.answerReady', { count: result.citedIds.length }));
          setRecent(saveToAskHistory({ id: turn.id, question, answer: result.answer, contextIds: result.contextIds, citedIds: result.citedIds, model: result.model, at: Date.now() }));
        }
      } catch (err) {
        cancelAnimationFrame(frame);
        // Our own errors carry a message id (re-rendered when the UI language changes). Anything unexpected gets a plain sentence, never a raw error.
        const known = err instanceof AiError && !(err instanceof AskError);
        const stopped = controller.signal.aborted;
        const why: NonNullable<Turn['retry']> = stopped
          ? {}
          : {
              error: known ? err.message : '',
              errorKey: err instanceof AskError ? err.key : known ? undefined : 'ask.error.generic',
              errorVars: err instanceof AskError ? err.vars : undefined,
              errorCode: err instanceof AiError ? err.code : undefined,
            };
        if (replacing) restore(why);
        else patch(stopped ? { status: 'stopped' } : { status: 'error', ...why });
      } finally {
        allowed.end();
        controllers.delete(turn.id);
        persistSession();
      }
    })();
  };

  const stop = () => {
    for (const c of controllers.values()) c.abort();
  };

  const retry = (t: Turn) => {
    if (busy) return;
    if (t.mode === 'ai' && t.answer) {
      // Without AI there is no new answer to be had: keep this one and say why.
      if (ready) ask(t.question, { ...t, retry: undefined });
      else useAsk.getState().patch(t.id, { retry: { failed: true, errorKey: 'ask.error.setup', errorCode: 'config' } });
      return;
    }
    useAsk.getState().remove(t.id);
    ask(t.question);
  };

  const restore = (s: SavedAnswer) => {
    if (busy) return;
    useAsk.getState().add({ id: newId(), question: s.question, at: Date.now(), status: 'done', mode: 'ai', answer: s.answer, contextIds: s.contextIds, citedIds: s.citedIds, matchIds: [], model: s.model, restoredAt: s.at });
    persistSession();
  };

  const newChat = () => {
    stop();
    useAsk.getState().reset();
    persistSession();
    setValue('');
    requestAnimationFrame(() => heroRef.current?.focus());
  };

  const clearRecent = () => {
    clearAskHistory();
    setRecent([]);
    toast.success(t('ask.cleared'));
  };

  // Esc stops the answer from anywhere on the page (the question field does it itself). An open post closes first.
  useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || ui.activeId || ui.paletteOpen || ui.shortcutsOpen || isTypingTarget(e.target) || inOverlay(e.target)) return;
      stop();
    };
    // Capture: the Stop button's own tooltip, which names this key, would otherwise use it up to close itself.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy]);

  // Esc closes the post, J/K walk the posts behind the answers (as in the library).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !ui.activeId || ui.paletteOpen || ui.shortcutsOpen || isTypingTarget(e.target) || inOverlay(e.target)) return;
      if (e.key === 'Escape') ui.openDetail(null);
      else if (e.key === 'j' || e.key === 'k') {
        const next = threadPosts[threadPosts.findIndex((b) => b.id === ui.activeId) + (e.key === 'j' ? 1 : -1)];
        if (!next) return;
        e.preventDefault();
        ui.openDetail(next.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [threadPosts]);

  if (lib.loading) {
    return (
      <Page width="read" className="flex min-h-page max-w-[744px] flex-col pb-0">
        <PageHeader title={t('nav.askShort')} />
        <div className="my-auto w-full pb-[12vh]" aria-busy="true">
          <div className="skeleton h-7 w-64 rounded" />
          <div className="skeleton mt-6 h-[112px] rounded-xl" />
        </div>
      </Page>
    );
  }

  if (!lib.counts.total) {
    return (
      <Page>
        <PageHeader title={t('nav.askShort')} />
        <EmptyState icon={<MessagesSquare />} title={t('ask.emptyTitle')} action={<EmptyActions />}>
          {t('ask.emptyBody')}
        </EmptyState>
      </Page>
    );
  }

  // Said once, under the first posts found: not under every question, nor where there is nothing to write about.
  const offerId = ready ? undefined : turns.find((t) => hasMatches(t))?.id;
  /** The AI wrote something that can be wrong. A list of posts can't. */
  const written = turns.some((t) => t.mode === 'ai' && !!t.answer);

  const composer = (hero: boolean) => <Composer value={value} onChange={setValue} onSubmit={() => ask(value)} onStop={stop} busy={busy} hero={hero} inputRef={hero ? heroRef : dockRef} />;

  return (
    <>
      <Page width="read" className="flex min-h-page max-w-[744px] flex-col pb-0">
        <PageHeader
          title={t('nav.askShort')}
          actions={
            turns.length ? (
              <Button size="sm" variant="ghost" onClick={newChat} className="-mr-2">
                <SquarePen /> {t('ask.newChat')}
              </Button>
            ) : undefined
          }
        />
        <div className="flex w-full flex-1 flex-col">
          {turns.length ? (
            <>
              {/* The bottom padding keeps the end of the last answer clear of the docked composer, the scroll margin whatever gets the focus. */}
              <div ref={thread} className="flex-1 space-y-12 pt-6 pb-10 [&_:is(a,button)]:scroll-mb-[calc(var(--ask-dock,98px)+var(--sheet-gap)+4px)]">
                {turns.map((t, i) => (
                  <TurnView key={t.id} turn={t} settings={settings} last={i === turns.length - 1} offer={t.id === offerId} onRetry={retry} onOpen={onOpen} />
                ))}
              </div>
              <div ref={dock} className="sticky bottom-page z-10 bg-bg pt-2 pb-3 md:pb-[max(12px,env(safe-area-inset-bottom))]">
                {composer(false)}
                {written ? <p className="mt-2 text-[12px] leading-[18px] text-pretty text-muted">{t('ask.disclaimer')}</p> : null}
              </div>
            </>
          ) : (
            <Start composer={composer(true)} settings={settings} suggestions={suggestions} recent={recent} onPick={ask} onRestore={restore} onClear={clearRecent} />
          )}
        </div>
      </Page>

      <DetailPanel items={threadPosts} onSearch={searchLibrary} />
    </>
  );
}
