import { clsx, type ClassValue } from 'clsx';
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { twMerge } from 'tailwind-merge';
import { ArrowDownRight, ArrowUpRight, ChevronDown, LoaderCircle } from 'lucide-react';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger' | 'soft';
type Size = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm';

/*
 * Hover and pressed states use the translucent --hover / --active fills (bg-hover,
 * bg-active), which read on the canvas, the sidebar and panels alike. Every
 * variant keeps a 1px border (transparent where it isn't drawn) so buttons keep
 * an edge in Windows High Contrast.
 */
const variants: Record<Variant, string> = {
  /* Solid accent fill. One per viewport. */
  primary: 'btn-brand border-transparent',
  /* Bordered panel: the default for everything else. */
  secondary: 'border-line bg-panel text-fg hover:bg-panel-2 hover:border-line-strong active:bg-panel-3',
  soft: 'border-transparent bg-accent-soft text-accent hover:bg-accent/15',
  ghost: 'border-transparent text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
  outline: 'border-line-strong bg-panel text-fg hover:bg-panel-2 active:bg-panel-3',
  /* Destructive: neutral until hovered, then red. */
  danger: 'border-transparent text-fg-2 hover:bg-hover hover:text-bad active:bg-active',
};

const sizes: Record<Size, string> = {
  xs: 'h-7 gap-1.5 rounded-lg px-2.5 text-xs',
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-[13px]',
  md: 'h-9 gap-2 rounded-lg px-3.5 text-sm',
  lg: 'h-11 gap-2 rounded-lg px-5 text-sm',
  icon: 'h-9 w-9 rounded-lg',
  'icon-sm': 'h-7 w-7 rounded-md max-sm:h-9 max-sm:w-9',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, className, children, disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 items-center justify-center border font-medium whitespace-nowrap select-none transition-colors duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading ? <LoaderCircle className="animate-spin" /> : null}
      {children}
    </button>
  );
});

const field =
  'w-full border border-line-strong bg-panel text-fg outline-none transition-[border-color,box-shadow] placeholder:text-faint focus:border-accent focus:shadow-[inset_0_0_0_1px_var(--accent)]';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(field, 'h-9 rounded-lg px-3 text-sm', className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn(field, 'resize-none rounded-lg px-3 py-2.5 text-sm leading-relaxed', className)} {...props} />;
});

/**
 * The one dropdown: a native <select> (keyboard, screen reader, zoom and touch friendly as is)
 * drawn like the other fields, with our chevron. `sm` is 32px (next to sm buttons, in popovers),
 * `md` 36px (next to inputs). `icon` is a 14px glyph inside the left edge.
 */
export const Select = forwardRef<HTMLSelectElement, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: 'sm' | 'md'; icon?: ReactNode; wrapperClassName?: string }>(function Select(
  { className, wrapperClassName, size = 'md', icon, children, ...props },
  ref,
) {
  return (
    <span className={cn('relative inline-flex max-w-full min-w-0', wrapperClassName)}>
      {icon ? <span aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted [&_svg]:size-3.5">{icon}</span> : null}
      <select ref={ref} className={cn(field, 'cursor-pointer appearance-none truncate rounded-lg pr-8', icon ? 'pl-8' : 'pl-2.5', size === 'sm' ? 'h-8 text-[13px]' : 'h-9 text-[14px]', className)} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted" />
    </span>
  );
});

/** A keycap. Decorative for screen readers (the shortcut is in the control's name or the shortcuts dialog) and hidden on touch screens (`kbd-hint`): put the same class on any other keyboard-only hint. */
export function Kbd({ children, className, spoken }: { children: ReactNode; className?: string; /** The key is part of a sentence ("Press / to search"): keep it for screen readers. */ spoken?: boolean }) {
  return (
    <kbd
      aria-hidden={spoken ? undefined : true}
      className={cn(
        'kbd-hint inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-line-strong bg-panel-2 px-1 font-sans text-[11px] font-medium text-muted',
        className,
      )}
    >
      {children}
    </kbd>
  );
}

export function Badge({ children, className, color }: { children: ReactNode; className?: string; color?: string }) {
  return (
    <span
      className={cn('inline-flex h-[22px] max-w-full items-center gap-1 truncate rounded-full px-2 text-[12px] font-medium', !color && 'bg-panel-2 text-fg-2', className)}
      style={color ? { background: `color-mix(in oklab, ${color} 14%, transparent)`, color: `color-mix(in oklab, ${color} 75%, var(--fg))` } : undefined}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cn('size-4 animate-spin text-muted', className)} />;
}

export function SectionLabel({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between px-2.5 pt-4 pb-1.5', className)}>
      <span className="text-[12px] font-medium text-muted">{children}</span>
      {action}
    </div>
  );
}

/** One icon in muted text, a heading, one sentence and one button. No tile. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md animate-rise flex-col items-center px-6 py-20 text-center">
      {icon ? <div className="mb-4 text-muted [&_svg]:size-6">{icon}</div> : null}
      <h3 className="text-section text-fg">{title}</h3>
      {children ? <div className="mt-1.5 text-sm leading-relaxed text-balance text-muted">{children}</div> : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/** A flat panel: hairline border, no shadow. */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-xl border border-line bg-panel', className)}>{children}</div>;
}

/** Small muted label above a heading. Sentence case, no uppercase eyebrow. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('text-[12px] font-medium text-muted', className)}>{children}</div>;
}

/**
 * Page body: one max width and one gutter on every route, so titles share a left edge.
 * Adopt with <Page><PageHeader …/>…</Page>.
 */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mx-auto w-full max-w-[1240px] px-5 pb-16 sm:px-8', className)}>{children}</div>;
}

/**
 * Page title (24/30 semibold), an optional one-line subtitle (14/20 muted) and right-aligned actions.
 * `icon` is a 30px tile before the title (a category or collection glyph) and `badge` a small count
 * after it; neither moves the title's baseline, so every route's title sits at the same y.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  icon,
  badge,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pt-8', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {icon ? <span className="grid size-[30px] shrink-0 place-items-center rounded-lg border border-line bg-panel text-[16px] leading-none text-fg-2">{icon}</span> : null}
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 tabIndex={-1} className="text-page min-w-0 break-words text-fg outline-none">
              {title}
            </h1>
            {badge}
          </div>
          {subtitle ? <p className="mt-1 text-[14px] leading-5 text-muted">{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** Joined KPI strip: hairline-separated cells in one bordered panel (2 columns on phones, 4 from md). */
export function StatStrip({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4', className)}>{children}</div>;
}

export interface StatDelta {
  /** Signed change; 0 shows `same` instead. */
  value: number;
  /** Already formatted absolute change, e.g. "3" or "1.2k". */
  display: string;
  /** "vs last week" */
  vs: string;
  /** "Same as last week" */
  same: string;
}

/**
 * One KPI: label (12/500 muted), value (24/600 tabular, or 16/600 two-line text
 * for words such as a category name), then one meta line (12 muted) or a delta.
 * Nothing is cut mid-word: long labels and meta lines wrap, and cells in a strip share a height.
 * With onClick the whole cell is a button.
 */
export function Stat({
  label,
  value,
  icon,
  text,
  meta,
  delta,
  loading,
  compact,
  onClick,
  title,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  /** 16px glyph before a text value. */
  icon?: ReactNode;
  /** The value is a word or name (16/600, wraps to two lines) rather than a number. */
  text?: boolean;
  meta?: ReactNode;
  delta?: StatDelta;
  loading?: boolean;
  /** Tighter padding for small surfaces (the popup). */
  compact?: boolean;
  onClick?: () => void;
  title?: string;
  className?: string;
}) {
  const up = (delta?.value ?? 0) > 0;
  const body = (
    <span className={cn('flex flex-1 flex-col transition-colors duration-150', compact ? 'px-3 py-2.5' : 'p-4', onClick && 'group-hover:bg-hover group-active:bg-active')}>
      <span className="text-[12px] leading-4 font-medium text-muted">{label}</span>
      <span className={cn('flex min-h-[30px] min-w-0 items-center gap-2', compact ? 'mt-1' : 'mt-2')}>
        {loading ? (
          <span className="skeleton h-[26px] w-14 rounded-md" aria-hidden />
        ) : text ? (
          <>
            {icon ? <span className="shrink-0 text-muted [&_svg]:size-4">{icon}</span> : null}
            <span className="line-clamp-2 min-w-0 text-[16px] leading-[22px] font-semibold tracking-[-0.01em] break-words text-fg" title={title}>
              {value}
            </span>
          </>
        ) : (
          <span className="text-[24px] leading-[30px] font-semibold tracking-[-0.02em] text-fg tabular-nums">{value}</span>
        )}
      </span>
      {delta ? (
        <span className="mt-auto flex min-w-0 flex-wrap items-center gap-x-1 pt-1.5 text-[12px] leading-4 text-muted">
          {delta.value === 0 ? (
            <span>{delta.same}</span>
          ) : (
            <>
              {up ? <ArrowUpRight aria-hidden className="size-3.5 shrink-0" /> : <ArrowDownRight aria-hidden className="size-3.5 shrink-0" />}
              <span className="shrink-0 font-medium text-fg-2 tabular-nums">
                {up ? '+' : '−'}
                {delta.display}
              </span>
              <span className="min-w-0">{delta.vs}</span>
            </>
          )}
        </span>
      ) : meta ? (
        <span className="mt-auto pt-1.5 text-[12px] leading-4 text-muted">{meta}</span>
      ) : null}
    </span>
  );
  const cell = cn('group flex min-w-0 flex-col bg-panel text-left', className);
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cell, 'focus-visible:-outline-offset-2')}>
      {body}
    </button>
  ) : (
    <div className={cell}>{body}</div>
  );
}
