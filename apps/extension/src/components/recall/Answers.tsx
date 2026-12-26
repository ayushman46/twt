import { useLayoutEffect, useRef } from 'react';
import { ratingHint, type RatingHint, type RecallRating } from '@/lib/recall';
import type { RecallCard } from '@/lib/types';
import { useLocale, useT } from '@/i18n';
import { Kbd, cn } from '../ui/primitives';
import { RATINGS, hintText, ratingLabel } from './shared';

const LABEL = 'block text-[14px] leading-5 font-medium sm:text-[15px]';
const HINT = 'block text-[12px] leading-4 tabular-nums sm:leading-[18px]';

/** Everything a hint can say, at its longest: the phone layout is chosen for all of them, so it never changes between two posts. */
const EVERY_HINT: RatingHint[] = [
  { unit: 'later', count: 0 },
  { unit: 'tomorrow', count: 1 },
  { unit: 'days', count: 13 },
  { unit: 'weeks', count: 8 },
  { unit: 'months', count: 10 },
  { unit: 'year', count: 1 },
  { unit: 'never', count: 0 },
  { unit: 'archive', count: 0 },
];

/** The most lines a label and a hint may take before the answers go two by two: a hint broken over two short lines is hard to read at a glance. */
const MAX_LINES = { label: 2, hint: 1 };

/**
 * The four answers. Each says what it is and what happens next ("Again · later today").
 * One row of four. On a phone, where a language's hints do not fit a quarter of the width on one line, two rows of two.
 */
export function Answers({ id, card, said, chosen, alone, now, onRate, disabled, waiting, keys }: { /** The post the answers are for. */ id: string; card?: RecallCard; /** Its words, read once when a screen reader enters the answers. */ said?: string; /** The answer just given, while its post is on its way out. */ chosen?: RecallRating; alone: boolean; now: number; onRate: (r: RecallRating) => void; disabled: boolean; /** The post is still hidden: the answers hold their place, out of sight and out of reach. */ waiting?: boolean; keys: boolean }) {
  const t = useT();
  const locale = useLocale();
  const group = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);

  // Measured, not guessed from the language: fonts differ between devices.
  useLayoutEffect(() => {
    const el = group.current;
    const words = ruler.current;
    if (!el || !words) return;
    const lines = (s: HTMLElement) => Math.round(s.offsetHeight / parseFloat(getComputedStyle(s).lineHeight));
    const fit = () => {
      const all = [...words.children] as HTMLElement[];
      const button = el.firstElementChild as HTMLElement;
      const inner = () => {
        const s = getComputedStyle(button);
        return button.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      };
      el.removeAttribute('data-pairs');
      el.style.removeProperty('--answer-h');
      if (window.innerWidth >= 640) return;
      words.style.width = `${inner()}px`;
      if (all.some((s) => s.scrollWidth > s.clientWidth || lines(s) > MAX_LINES[s.dataset.kind as keyof typeof MAX_LINES])) {
        el.setAttribute('data-pairs', '');
        words.style.width = `${inner()}px`;
      }
      const tallest = (kind: string) => Math.max(...all.filter((s) => s.dataset.kind === kind).map((s) => s.offsetHeight));
      const edges = button.offsetHeight - button.clientHeight + 16;
      el.style.setProperty('--answer-h', `${tallest('label') + tallest('hint') + edges}px`);
    };
    fit();
    let width = el.offsetWidth;
    const resized = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      fit();
    });
    resized.observe(el);
    let alive = true;
    void document.fonts?.ready.then(() => alive && fit());
    return () => {
      alive = false;
      resized.disconnect();
    };
  }, [locale]);

  return (
    <div className={cn('relative', waiting && 'invisible')} inert={waiting}>
      <div ref={group} tabIndex={-1} role="group" aria-label={t('recall.question')} aria-describedby={said ? 'recall-said' : undefined} className="group/answers grid grid-cols-4 gap-1.5 rounded-xl data-pairs:grid-cols-2 sm:gap-2">
        {RATINGS.map((r) => {
          const suggested = r.id === 'good';
          return (
            <button
              key={r.id}
              type="button"
              // Not `disabled`: the button keeps keyboard focus while the next post comes in.
              aria-disabled={disabled || undefined}
              data-chosen={chosen === r.id || undefined}
              onClick={() => !disabled && onRate(r.id)}
              aria-keyshortcuts={keys ? r.key : undefined}
              className={cn(
                'flex min-h-[max(56px,var(--answer-h,0px))] min-w-0 items-center gap-2 max-sm:items-start rounded-xl border border-transparent px-0.5 py-2 text-center transition-[color,background-color,outline-color] duration-150 ease-out select-none sm:min-h-14 sm:px-4 sm:text-left',
                // The answer just given keeps an ink ring while its post leaves. High contrast draws "transparent", so there it is the page's own colour.
                'outline-2 outline-offset-2 outline-transparent outline-solid focus-visible:outline-accent data-chosen:outline-fg forced-colors:outline-[Canvas] forced-colors:focus-visible:outline-[Highlight] forced-colors:data-chosen:outline-[CanvasText]',
                suggested ? 'btn-brand' : 'bg-tile text-fg hover:bg-tile-hover active:bg-tile-active',
              )}
            >
              <span className="min-w-0 flex-1">
                <span className={LABEL}>{ratingLabel(r.id)}</span>
                <span className="sr-only">, </span>
                <span className={cn(HINT, suggested ? 'text-ink-fg' : 'text-muted')}>{hintText(ratingHint(id, card, r.id, now, undefined, alone))}</span>
              </span>
              {keys ? <Kbd className={cn('hidden shrink-0 self-start sm:inline-flex', suggested ? 'border-ink-fg/30 bg-transparent text-ink-fg' : 'bg-transparent')}>{r.key}</Kbd> : null}
            </button>
          );
        })}
      </div>
      {said ? (
        <span id="recall-said" hidden>
          {said}
        </span>
      ) : null}
      <div aria-hidden className="invisible absolute top-0 left-0 h-0 overflow-hidden text-center sm:hidden">
        <div ref={ruler}>
          {RATINGS.map((r) => (
            <span key={r.id} data-kind="label" className={LABEL}>
              {ratingLabel(r.id)}
            </span>
          ))}
          {EVERY_HINT.map((h) => (
            <span key={h.unit} data-kind="hint" className={HINT}>
              {hintText(h)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
