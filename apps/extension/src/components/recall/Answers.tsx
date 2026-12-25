import { ratingHint, type RecallRating } from '@/lib/recall';
import type { RecallCard } from '@/lib/types';
import { useT } from '@/i18n';
import { Kbd, cn } from '../ui/primitives';
import { RATINGS, hintText, ratingLabel } from './shared';

/**
 * The four answers. Each says what it is and what happens next ("Again · later today").
 * Two rows of two on a phone, one row of four when there is room.
 */
export function Answers({ card, alone, now, onRate, disabled, keys }: { card?: RecallCard; alone: boolean; now: number; onRate: (r: RecallRating) => void; disabled: boolean; keys: boolean }) {
  const t = useT();
  return (
    <div className="@container">
      <div role="group" aria-label={t('recall.rate')} className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
        {RATINGS.map((r) => {
          const suggested = r.id === 'good';
          return (
            <button
              key={r.id}
              type="button"
              // Not `disabled`: the button keeps keyboard focus while the next post comes in.
              aria-disabled={disabled || undefined}
              onClick={() => !disabled && onRate(r.id)}
              aria-keyshortcuts={keys ? r.key : undefined}
              className={cn(
                'flex min-h-14 min-w-0 items-center gap-2 rounded-xl border border-transparent px-4 py-2 text-left transition-colors duration-150 ease-out select-none',
                suggested ? 'btn-brand' : 'bg-tile text-fg hover:bg-tile-hover active:bg-panel-3',
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] leading-5 font-medium">{ratingLabel(r.id)}</span>
                <span className="sr-only">, </span>
                <span className={cn('block text-[12px] leading-[18px] tabular-nums', suggested ? 'text-ink-fg' : 'text-muted')}>{hintText(ratingHint(card, r.id, now, undefined, alone))}</span>
              </span>
              {keys ? <Kbd className={cn('hidden shrink-0 self-start @lg:inline-flex', suggested ? 'border-ink-fg/30 bg-transparent text-ink-fg' : 'bg-transparent')}>{r.key}</Kbd> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
