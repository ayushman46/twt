import type { MouseEvent } from 'react';
import { useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { cn } from '../ui/primitives';
import { ScrollStrip } from '../ui/scroll-strip';

export interface StripKind {
  id: string;
  label: string;
  count: number;
  href: string;
}

/** The kinds on the shelf in one row of links, the shown one filled. Scrolls sideways when they do not fit. */
export function KindStrip({ kinds, active, wide, onPick }: { /** Nothing beside it: it runs to both edges of the page. */ wide?: boolean; kinds: readonly StripKind[]; active: string; onPick: () => void }) {
  const t = useT();
  const pick = (e: MouseEvent) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) onPick();
  };

  return (
    <nav aria-label={t('shelf.filterByType')} className={cn('-ml-5 min-w-0 flex-1 sm:-ml-8', wide && '-mr-5 sm:-mr-8')}>
      <ScrollStrip className="px-2.5 pt-1.5 pb-2.5 sm:px-[22px]">
      {kinds.map((k) => {
        const on = k.id === active;
        return (
          <a
            key={k.id}
            href={k.href}
            data-kind={k.id}
            aria-current={on ? 'page' : undefined}
            onClick={pick}
            className={cn('flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 pointer-coarse:h-11', on ? 'bg-active text-fg' : 'text-muted hover:bg-hover hover:text-fg')}
          >
            {k.label} <span className={cn('font-normal tabular-nums', on ? 'text-fg-2' : 'text-muted')}>{fmtNumber(k.count)}</span>
          </a>
        );
      })}
      </ScrollStrip>
    </nav>
  );
}
