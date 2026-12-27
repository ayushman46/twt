import { X } from 'lucide-react';
import type { ReactNode } from 'react';

/** One quiet line under Home's bar, with an X that puts it away. */
export function NoticeLine({ children, hideLabel, onHide, ...rest }: { children: ReactNode; hideLabel: string; onHide: () => void; [data: `data-${string}`]: string }) {
  return (
    <div {...rest} className="flex items-start gap-3 py-2 text-[13px] leading-5 text-muted">
      <p className="min-w-0 max-w-[720px] flex-1 text-pretty">{children}</p>
      <button
        type="button"
        aria-label={hideLabel}
        title={hideLabel}
        onClick={() => {
          onHide();
          // The button is gone: go on from the top of the page, not from nowhere.
          document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
        }}
        className="relative -my-1 ml-auto grid size-7 shrink-0 place-items-center rounded-lg text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}
