import { useEffect, useRef, type MouseEvent } from 'react';
import { useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { cn } from '../ui/primitives';

export interface StripKind {
  id: string;
  label: string;
  count: number;
  href: string;
}

/** The kinds on the shelf in one row of links, the shown one filled. Scrolls sideways when they do not fit. */
export function KindStrip({ kinds, active, onPick }: { kinds: readonly StripKind[]; active: string; onPick: () => void }) {
  const t = useT();
  const nav = useRef<HTMLElement>(null);

  // Only sideways, and only as far as needed: scrollIntoView would move the page as well.
  useEffect(() => {
    const el = nav.current;
    const link = el?.querySelector<HTMLElement>('[aria-current]');
    if (!el || !link) return;
    const box = el.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    const room = 40; // enough of the next kind to show that there is one
    if (at.left < box.left + room) el.scrollLeft += at.left - box.left - room;
    else if (at.right > box.right - room) el.scrollLeft += at.right - box.right + room;
  }, [active]);

  const pick = (e: MouseEvent) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) onPick();
  };

  return (
    <nav ref={nav} aria-label={t('shelf.filterByType')} className="-mx-5 flex gap-1 overflow-x-auto px-2.5 pt-1.5 pb-2.5 [scrollbar-width:none] sm:-mx-8 sm:px-[22px] [&::-webkit-scrollbar]:hidden">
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
    </nav>
  );
}
