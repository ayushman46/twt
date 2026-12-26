import { clsx, type ClassValue } from 'clsx';
import { createContext, forwardRef, useContext, useLayoutEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { extendTailwindMerge } from 'tailwind-merge';
import { ArrowDownRight, ArrowUpRight, ChevronDown, LoaderCircle } from 'lucide-react';

/** Our named type sizes (globals.css): without this, `text-body` next to `text-fg` would be dropped as a second colour. */
const twMerge = extendTailwindMerge({ extend: { classGroups: { 'font-size': [{ text: ['bar', 'title', 'section', 'body', 'lead', 'read', 'page'] }] } } });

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
  /* Ink. One per view. Its hover and pressed fills are in .btn-brand (globals.css). */
  primary: 'btn-brand border-transparent',
  /* Hairline edge: the default for everything else. */
  secondary: 'border-line-strong bg-panel text-fg hover:bg-panel-2 active:bg-panel-3',
  /* The accent tint: only for something that is on or selected. */
  soft: 'border-transparent bg-accent-soft text-accent hover:bg-accent/15 active:bg-accent/20 active:text-accent-hover',
  ghost: 'border-transparent text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
  outline: 'border-line-strong bg-panel text-fg hover:bg-panel-2 active:bg-panel-3',
  /* Destructive: neutral until hovered, then red. */
  danger: 'border-transparent text-fg-2 hover:bg-hover hover:text-bad active:bg-active',
};

const sizes: Record<Size, string> = {
  xs: 'h-7 gap-1.5 rounded-lg px-2.5 text-[12px]',
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-[13px]',
  md: 'h-9 gap-2 rounded-lg px-3.5 text-[13px]',
  lg: 'h-11 gap-2 rounded-lg px-5 text-[15px]',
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
        'inline-flex shrink-0 items-center justify-center border font-medium whitespace-nowrap select-none transition-colors duration-[120ms] ease-out disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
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
  'w-full border border-line-strong bg-panel text-fg outline-none transition-[border-color,box-shadow] placeholder:text-muted focus:border-accent focus:shadow-[inset_0_0_0_1px_var(--accent)]';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(field, 'h-9 rounded-lg px-3 text-[13px]', className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn(field, 'resize-none rounded-lg px-3 py-2.5 text-[13px] leading-5', className)} {...props} />;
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
      <select ref={ref} className={cn(field, 'cursor-pointer appearance-none truncate rounded-lg pr-8', icon ? 'pl-8' : 'pl-2.5', size === 'sm' ? 'h-8 text-[13px]' : 'h-9 text-[13px]', className)} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted" />
    </span>
  );
});

/** A keycap. Decorative for screen readers (the shortcut is in the control's name or the shortcuts dialog) and hidden on touch screens (`kbd-hint`): put the same class on any other keyboard-only hint. */
export function Kbd({ children, className, spoken, always }: { children: ReactNode; className?: string; /** The key is part of a sentence ("Press / to search"): keep it for screen readers. */ spoken?: boolean; /** The key is what the screen is about (the shortcuts window): shown on touch screens too. */ always?: boolean }) {
  return (
    <kbd
      aria-hidden={spoken ? undefined : true}
      className={cn(
        !always && 'kbd-hint',
        'inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-line-strong bg-panel-2 px-1 font-sans text-[11px] font-medium text-muted',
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
      <h2 className="text-section text-fg">{title}</h2>
      {children ? <div className="mt-1.5 text-[13px] leading-5 text-balance text-muted">{children}</div> : null}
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
 * What the dashboard shell puts around every page bar. The shell provides it; views never touch it.
 * `register` tells the shell a page bar is on screen (it draws a plain one itself for screens without).
 */
export const PageChromeContext = createContext<{ register: () => () => void; below: ReactNode; menu: boolean } | null>(null);

const PAGE_WIDTH = {
  /** 1240px: dashboards, lists, settings. */
  page: 'max-w-[1240px]',
  /** One reading column (Recall, Ask). */
  read: 'max-w-[824px]',
  /** The whole sheet (the post wall, a table). */
  full: 'max-w-none',
} as const;

/**
 * Page body: one gutter on every route, and a column centred in the sheet. The bar is not part of the column: it spans the sheet.
 * Adopt with <Page><PageHeader …/>…</Page>.
 */
export function Page({ children, className, width = 'page' }: { children: ReactNode; className?: string; width?: keyof typeof PAGE_WIDTH }) {
  return <div className={cn('mx-auto w-full px-5 pb-16 sm:px-8', PAGE_WIDTH[width], className)}>{children}</div>;
}

/**
 * From inside a centred <Page>, out to both edges of the sheet, with the sheet's own gutter: the bar and the line
 * under it are the fixed part of the frame, whatever width a page's column has. --sheet-w is set by the shell (App.tsx).
 */
export const BAR_SPAN = 'mx-[calc((100%-var(--sheet-w,100%))/2)] px-5 sm:px-8';

/**
 * The page bar: 52px, sticks to the top of the sheet, first child of <Page>. It is the page's <h1>.
 *   title     15/600, one line (ends in an ellipsis; a string title is also its tooltip)
 *   badge     the count, in muted text right after the title (no pill)
 *   subtitle  a short fact about what is on screen ("Friday, December 25"), in muted text on wide
 *             screens only. Never an explanation: that belongs in the empty state or a tooltip.
 *   icon      a 16px glyph or a small avatar before the title
 *   actions   right-aligned controls (sm size); they scroll sideways on a phone rather than wrap
 * A view's own toolbar goes under it with `sticky top-under-bar z-10 bg-bg`, as a sibling inside <Page>.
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
  const chrome = useContext(PageChromeContext);
  const register = chrome?.register;
  useLayoutEffect(() => register?.(), [register]);
  return (
    <>
      <header
        data-page-bar
        className={cn(BAR_SPAN, 'sticky top-page z-20 flex h-page-bar items-center gap-3 bg-bg', chrome?.menu && 'md:max-lg:pl-[68px]', className)}
      >
        {/* The count follows the title directly; whatever a view wraps it in, it is plain muted text here. */}
        <div className="flex min-w-0 flex-1 items-center gap-2 [&>h1+span]:shrink-0 [&>h1+span]:rounded-none [&>h1+span]:bg-transparent [&>h1+span]:px-0 [&>h1+span]:text-[13px] [&>h1+span]:font-normal [&>h1+span]:text-muted">
          {icon ? <span className="grid size-5 shrink-0 place-items-center text-[16px] leading-none text-muted [&>span]:!size-5 [&>span]:!text-[9px]">{icon}</span> : null}
          <h1 tabIndex={-1} title={typeof title === 'string' ? title : undefined} className="text-bar -my-1 min-w-0 truncate py-1 text-fg outline-none">
            {title}
          </h1>
          {badge}
          {subtitle ? <div className="ml-1 min-w-0 flex-1 truncate text-[13px] text-muted max-lg:hidden">{subtitle}</div> : null}
        </div>
        {/* The negative margin and padding leave room for focus rings inside the scroll box. */}
        {actions ? <div className="-my-1 -mr-1 flex max-w-[65%] shrink-0 items-center gap-2 overflow-x-auto py-1 pr-1 [scrollbar-width:none]">{actions}</div> : null}
      </header>
      {chrome?.below ? <div className={BAR_SPAN}>{chrome.below}</div> : null}
    </>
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
 * One KPI: label (12/500 muted), value (24/600 tabular, or 15/600 two-line text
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
  /** The value is a word or name (15/600, wraps to two lines) rather than a number. */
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
            <span className="line-clamp-2 min-w-0 text-section break-words text-fg" title={title}>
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
