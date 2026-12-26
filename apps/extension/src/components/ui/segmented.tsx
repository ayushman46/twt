import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Tip } from './overlays';
import { cn } from './primitives';

export interface SegmentedOption<T extends string> {
  value: T;
  /** Visible text, or the accessible name and tooltip when the control is icon-only. */
  label: string;
  icon?: ReactNode;
  /** Trailing muted count, e.g. "All 28". */
  count?: ReactNode;
  disabled?: boolean;
}

/**
 * How a row of radio buttons answers the keyboard: one Tab stop (the selected option, or the first
 * that can be used), arrow keys move and select with wrap-around, Home and End go to the ends.
 * Spread `radio(i)` on each button inside an element with role="radiogroup".
 */
export function useRadioKeys<T extends string>({ value, onChange, options, disabled }: { value: T; onChange: (value: T) => void; options: ReadonlyArray<{ value: T; disabled?: boolean }>; disabled?: boolean }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const usable = (i: number) => !disabled && !options[i]?.disabled;
  const selected = options.findIndex((o) => o.value === value);
  const tabStop = selected >= 0 && usable(selected) ? selected : options.findIndex((_, i) => usable(i));

  const select = (i: number) => {
    const o = options[i];
    if (!o || !usable(i)) return;
    refs.current[i]?.focus();
    if (o.value !== value) onChange(o.value);
  };

  const step = (from: number, dir: 1 | -1) => {
    for (let k = 1; k <= options.length; k++) {
      const i = (from + dir * k + options.length) % options.length;
      if (usable(i)) return i;
    }
    return from;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    let next: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = step(i, 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = step(i, -1);
    else if (e.key === 'Home') next = step(-1, 1);
    else if (e.key === 'End') next = step(options.length, -1);
    else return;
    e.preventDefault();
    select(next);
  };

  const radio = (i: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      refs.current[i] = el;
    },
    type: 'button' as const,
    role: 'radio' as const,
    'aria-checked': i === selected,
    tabIndex: i === tabStop ? 0 : -1,
    disabled: !usable(i),
    onClick: () => select(i),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => onKeyDown(e, i),
  });

  return { selected, radio };
}

/**
 * The one segmented control: pick one of a few options (time range, layout, type filter).
 *
 * A radiogroup with a roving tabindex: Tab enters on the selected option, arrow
 * keys (and Home/End) move and select. Neutral selection (a raised key on a tile
 * track); the accent is reserved for focus and data.
 *
 *   <Segmented label="Time range" value={range} onChange={setRange} options={[{ value: '30d', label: 'Last 30 days' }, …]} />
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  labelledBy,
  size = 'sm',
  iconOnly,
  disabled,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  /** Accessible name of the group (or pass labelledBy). */
  label?: string;
  labelledBy?: string;
  /** sm: 32px tall with 28px items (next to sm buttons); md: 36px with 32px items (next to md buttons and inputs). */
  size?: 'sm' | 'md';
  /** Show icons only; labels become tooltips and accessible names. */
  iconOnly?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const { selected, radio } = useRadioKeys({ value, onChange, options, disabled });

  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-disabled={disabled || undefined}
      className={cn(
        'inline-flex max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-tile p-0.5 [scrollbar-width:none] forced-colors:outline forced-colors:-outline-offset-1',
        size === 'sm' ? 'h-8' : 'h-9',
        className,
      )}
    >
      {options.map((o, i) => {
        const on = i === selected;
        const button = (
          <button
            key={o.value}
            {...radio(i)}
            aria-label={iconOnly ? o.label : undefined}
            className={cn(
              'inline-flex h-full shrink-0 items-center justify-center gap-1.5 rounded-md border border-transparent text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
              iconOnly ? 'aspect-square px-0' : 'px-2.5',
              on ? 'bg-panel text-fg shadow-[0_0_0_1px_var(--line-strong)] dark:bg-panel-3' : 'text-muted hover:bg-hover hover:text-fg active:bg-active',
            )}
          >
            {o.icon}
            {iconOnly ? null : <span>{o.label}</span>}
            {o.count !== undefined && !iconOnly ? <span className="font-normal text-muted tabular-nums">{o.count}</span> : null}
          </button>
        );
        return iconOnly ? (
          <Tip key={o.value} label={o.label}>
            {button}
          </Tip>
        ) : (
          button
        );
      })}
    </div>
  );
}
