/**
 * The story: one fact per slide, ending in a shareable image. Tap, swipe or ←/→ to move, Space to pause.
 */
import { ChevronLeft, ChevronRight, Pause, Play, Share2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Tip } from '@/components/ui/overlays';
import { PageHeader, Select, cn } from '@/components/ui/primitives';
import { useT, type MessageKey } from '@/i18n';
import { hasStreak, hasStreakSlide, WRAPPED_MIN_POSTS, type WrappedPeriod, type WrappedStats } from '@/lib/wrapped';
import { useUi } from '@/store/ui';
import { GAP, KEYFRAMES, useFillHeight, useReducedMotion } from './shared';
import { AuthorsSlide, CategoriesSlide, EmptySlide, IntroSlide, PersonaSlide, ShareSlide, StreakSlide, TotalSlide, WhenSlide } from './slides';

type SlideId = 'intro' | 'total' | 'categories' | 'authors' | 'when' | 'streak' | 'persona' | 'share' | 'empty';

interface SlideDef {
  id: SlideId;
  title: MessageKey;
  /** Auto-advance after this many ms; 0 = stay. */
  ms: number;
}

function buildSlides(s: WrappedStats): SlideDef[] {
  if (s.total < WRAPPED_MIN_POSTS) return [{ id: 'empty', title: 'wrapped.slide.empty', ms: 0 }];
  const out: SlideDef[] = [
    // The cover waits for the reader: the story only starts moving once they begin.
    { id: 'intro', title: 'wrapped.slide.intro', ms: 0 },
    { id: 'total', title: 'wrapped.slide.total', ms: 7500 },
    { id: 'categories', title: 'wrapped.slide.categories', ms: 8000 },
  ];
  if (s.authors.length) out.push({ id: 'authors', title: 'wrapped.slide.authors', ms: 7500 });
  // Too few known save times to say when: no slide about it.
  if (s.when.finding.kind !== 'thin') out.push({ id: 'when', title: 'wrapped.slide.when', ms: 8000 });
  if (hasStreakSlide(s)) out.push({ id: 'streak', title: hasStreak(s) ? 'wrapped.slide.streak' : 'wrapped.slide.opened', ms: 7500 });
  out.push(
    { id: 'persona', title: 'wrapped.slide.persona', ms: 11000 },
    { id: 'share', title: 'wrapped.slide.share', ms: 0 },
  );
  return out;
}

function isInteractive(el: EventTarget | null): boolean {
  return el instanceof Element && !!el.closest('button, a, input, select, textarea, label, [role="switch"], [role="radio"], [role="menu"], [role="menuitem"], [data-no-tap]');
}

export function Story({
  s,
  counts,
  choice,
  choices,
  onPeriod,
  handle,
  libraryEmpty,
  samples,
}: {
  s: WrappedStats;
  counts: Record<WrappedPeriod, number>;
  /** What is on screen, as a value of `choices` ("2025", "30d"…). */
  choice: string;
  choices: ReadonlyArray<{ value: string; label: string }>;
  onPeriod: (choice: string) => void;
  handle?: string | null;
  /** No bookmarks at all. */
  libraryEmpty: boolean;
  /** Nothing else is saved either, so sample posts may be offered. */
  samples: boolean;
}) {
  const t = useT();
  const reduced = useReducedMotion();
  const slides = useMemo(() => buildSlides(s), [s]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [holding, setHolding] = useState(false);
  /** The mouse is on a chart column or a link, or keyboard focus is in the slide: the story waits. */
  const [inspecting, setInspecting] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const [run, setRun] = useState(0);
  const [announce, setAnnounce] = useState('');
  const [stageRef, height] = useFillHeight<HTMLDivElement>();
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const i = Math.min(index, slides.length - 1);
  const slide = slides[i]!;
  const autoplay = !reduced && slide.ms > 0;
  const reading = useUi((s) => !!s.activeId); // a post opened from a slide: the story waits behind it
  const running = autoplay && !paused && !holding && !inspecting && !hidden && !reading;

  const go = useCallback(
    (to: number, manual = true) => {
      const next = Math.max(0, Math.min(slides.length - 1, to));
      setIndex(next);
      setRun((r) => r + 1);
      setInspecting(false); // the slide that goes away sends no leave or blur
      // Only a slide someone asked for. Emptied by the others, so that coming back to the same one is read again.
      setAnnounce(manual ? t('wrapped.srSlide', { n: next + 1, total: slides.length, title: t(slides[next]!.title) }) : '');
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
    setInspecting(false);
  }, [choice]);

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
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && el === document.body) {
        // On a short window the slide scrolls, not the page.
        scroller.current?.scrollBy({ top: e.key === 'ArrowDown' ? 60 : -60 });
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
      <EmptySlide s={s} counts={counts} libraryEmpty={libraryEmpty} samples={samples} onPeriod={(p) => onPeriod(p === 'year' ? String(s.year) : p)} />
    );

  const multi = slides.length > 1;
  const chromeBtn =
    'grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4';

  return (
    <section
      ref={stageRef}
      aria-roledescription="carousel"
      aria-label={t('wrapped.story')}
      className="relative isolate flex touch-pan-y flex-col overflow-hidden bg-bg text-fg select-none md:rounded-xl [&_svg.lucide]:stroke-[1.75]"
      style={{ height: height ?? 'calc(100dvh - 16px)', containerType: 'size' }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => holding && onPointerCancel()}
    >
      <style>{KEYFRAMES}</style>

      <div className="relative z-10 mx-auto w-full max-w-[1240px] px-5 sm:px-8">
        <PageHeader
          // Nothing scrolls in here: the bar stands where every other page's does, without the sticky offset.
          className="static"
          title={t('nav.wrapped')}
          actions={
            <>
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
              <Select size="sm" aria-label={t('wrapped.timePeriod')} value={choice} onChange={(e) => onPeriod(e.target.value)} className="tabular-nums">
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </>
          }
        />
        {multi ? (
          <div className="mt-1 flex gap-1" aria-hidden>
            {slides.map((x, n) => (
              <div key={x.id} className="h-[2px] flex-1 overflow-hidden rounded-full bg-line-strong forced-colors:bg-[GrayText]">
                {n === i && autoplay ? (
                  <div
                    key={run}
                    className="h-full origin-left rounded-full bg-fg forced-colors:bg-[Highlight]"
                    style={{ animation: `wr-progress ${x.ms}ms linear both`, animationPlayState: running ? 'running' : 'paused' }}
                    onAnimationEnd={() => go(i + 1, false)}
                  />
                ) : (
                  <div className={cn('h-full origin-left rounded-full bg-fg transition-transform duration-150 forced-colors:bg-[Highlight]', n <= i ? 'scale-x-100' : 'scale-x-0')} />
                )}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Slide */}
      <div
        ref={scroller}
        data-stage-scroll
        className="relative z-0 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
        // Move, not over: a pointer lying still must not hold up the slide that comes in under it.
        onPointerMove={(e) => e.pointerType === 'mouse' && setInspecting(!!e.currentTarget.querySelector(':focus-visible') || !!(e.target as Element).closest('[data-col], a'))}
        onPointerLeave={(e) => setInspecting(!!e.currentTarget.querySelector(':focus-visible'))}
        // Keyboard focus only: after a tap or a closed post, focus stays on the link and would hold the story for good.
        onFocus={(e) => e.target.matches(':focus-visible') && setInspecting(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setInspecting(false)}
      >
        <div
          key={`${slide.id}-${choice}-${run}`}
          role="group"
          aria-roledescription="slide"
          aria-label={t('wrapped.slideOf', { n: i + 1, total: slides.length, title: t(slide.title) })}
          className={cn('mx-auto flex min-h-full w-full max-w-[960px] flex-col justify-center px-5 sm:px-10 sm:py-(--gap)', slide.id === 'share' ? 'py-4' : 'py-[min(24px,var(--gap))]')}
          style={{ '--gap': GAP } as CSSProperties}
        >
          {content}
        </div>
      </div>

      {/* Bottom chrome */}
      {multi ? (
        <footer className="relative z-10 mx-auto flex w-full max-w-[1240px] items-center justify-between gap-3 px-3 pt-1 pb-3 sm:px-6 [@container(max-height:320px)]:py-0">
          <button type="button" onClick={prev} disabled={i === 0} aria-label={t('wrapped.prevSlide')} className={cn(chromeBtn, 'size-9')}>
            <ChevronLeft />
          </button>
          <span className="text-[12px] text-muted tabular-nums">
            <span className="hidden sm:inline">{reduced ? t('wrapped.hintKeys') : paused ? t('wrapped.hintPaused') : t('wrapped.hintTap')} · </span>
            {i + 1} / {slides.length}
          </span>
          <button type="button" onClick={next} disabled={i === slides.length - 1} aria-label={t('wrapped.nextSlide')} className={cn(chromeBtn, 'size-9')}>
            <ChevronRight />
          </button>
        </footer>
      ) : null}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </div>
    </section>
  );
}
