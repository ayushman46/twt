import { Dialog as D, DropdownMenu as M, Popover as P, Switch as S, Tooltip as T } from 'radix-ui';
import { Check, ChevronRight, X } from 'lucide-react';
import {
  cloneElement,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ComponentPropsWithoutRef,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { t } from '@/i18n/core';
import { isPhone } from '@/hooks/media';
import { useOverlayHistory } from '@/lib/menu-history';
import { cn } from './primitives';

/* Focus return */

/** Recently focused elements, newest last. Lets an overlay hand focus back even when its opener is gone. */
const focusHistory: HTMLElement[] = [];
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || el === document.body) return;
      const i = focusHistory.indexOf(el);
      if (i >= 0) focusHistory.splice(i, 1);
      focusHistory.push(el);
      if (focusHistory.length > 24) focusHistory.shift();
    },
    true,
  );
}

const usable = (el: Element | null | undefined): el is HTMLElement => el instanceof HTMLElement && el.isConnected && el !== document.body && !el.closest('[inert], [aria-hidden="true"]') && el.getClientRects().length > 0;

/** Where focus should go back to when an overlay that opens now is closed. */
export function focusOrigin(): HTMLElement | null {
  if (usable(document.activeElement)) return document.activeElement;
  for (let i = focusHistory.length - 1; i >= 0; i--) if (usable(focusHistory[i])) return focusHistory[i]!;
  return null;
}

/** Put focus back on `el`, or the most recent element still on screen, or the page heading. */
export function returnFocus(el?: HTMLElement | null) {
  const target = usable(el) ? el : (focusOrigin() ?? document.querySelector<HTMLElement>('main h1') ?? document.getElementById('main'));
  if (!target) return;
  if (target.tagName === 'H1') {
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.style.outline = 'none';
  }
  // Where the user just was: the page behind must not move for it, not even clear of the bar it was half under.
  const { top, bottom } = target.getBoundingClientRect();
  target.focus({ preventScroll: target === el || (bottom > 0 && top < window.innerHeight) });
}

/** Open or not, whoever keeps it: the caller (`open`) or nobody. On a small screen Back closes it. */
function useOpen({ open, defaultOpen = false, onOpenChange }: { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(defaultOpen);
  const isOpen = open ?? own;
  const change = (o: boolean) => {
    setOwn(o);
    onOpenChange?.(o);
  };
  useOverlayHistory(isOpen, () => change(false));
  return { open: isOpen, onOpenChange: change };
}

/* Tooltip */

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <T.Provider delayDuration={350} skipDelayDuration={150}>
      {children}
    </T.Provider>
  );
}

const tipCls = 'z-[80] flex items-center gap-2 rounded-lg border border-line bg-panel px-2 py-1 text-[12px] font-medium text-fg shadow-pop';

function TipShortcut({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="kbd-hint rounded bg-panel-2 px-1 text-[11px] text-muted">
      {children}
    </span>
  );
}

export function Tip({ label, children, side = 'top', shortcut }: { label: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; shortcut?: string }) {
  const [open, setOpen] = useState(false);
  return (
    // Not for a finger: it cannot hover, and a tooltip that opened as focus came back from a menu took the next tap.
    <T.Root open={open} onOpenChange={(o) => setOpen(o && !window.matchMedia('(pointer: coarse)').matches)}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        {/* No animation once closed: Radix then unmounts it at once, so a closed tooltip can never linger and swallow Escape. */}
        <T.Content side={side} sideOffset={6} className={cn(tipCls, 'animate-fade-in data-[state=closed]:animate-none')}>
          {label}
          {shortcut ? <TipShortcut>{shortcut}</TipShortcut> : null}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

type TipChildProps = {
  ref?: Ref<HTMLElement>;
  onPointerEnter?: (e: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (e: PointerEvent<HTMLElement>) => void;
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
};

/** The floating label for LazyTip: fixed above (or below) the anchor, kept inside the viewport. */
function TipBubble({ anchor, side, children }: { anchor: DOMRect; side: 'top' | 'bottom'; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(anchor.left + anchor.width / 2);
  const below = side === 'bottom' || anchor.top < 44;
  useLayoutEffect(() => {
    const w = ref.current?.offsetWidth ?? 0;
    const centre = anchor.left + anchor.width / 2;
    setX(Math.min(Math.max(centre, w / 2 + 8), window.innerWidth - w / 2 - 8));
  }, [anchor]);
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className={cn(tipCls, 'pointer-events-none fixed animate-fade-in')}
      style={{ left: x, top: below ? anchor.bottom + 6 : anchor.top - 6, transform: below ? 'translateX(-50%)' : 'translate(-50%, -100%)' }}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * Lightweight tooltip for controls rendered many times (card actions). It never wraps or remounts
 * the trigger, so focus stays on the button when the tooltip appears.
 */
export function LazyTip({ label, children, side = 'top', shortcut }: { label: ReactNode; children: ReactElement<TipChildProps>; side?: 'top' | 'bottom' | 'left' | 'right'; shortcut?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const el = useRef<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = (delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (el.current?.isConnected) setAnchor(el.current.getBoundingClientRect());
    }, delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setAnchor(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!anchor) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', hide, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', hide, true);
    };
  }, [anchor]);
  const p = children.props;
  const child = cloneElement(children, {
    ref: (node: HTMLElement | null) => {
      el.current = node;
    },
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      p.onPointerEnter?.(e);
      if (e.pointerType === 'mouse') show(350);
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      p.onPointerLeave?.(e);
      hide();
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      p.onPointerDown?.(e);
      hide();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      p.onFocus?.(e);
      if (e.currentTarget.matches(':focus-visible')) show(0);
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      p.onBlur?.(e);
      hide();
    },
  });
  return (
    <>
      {child}
      {anchor ? (
        <TipBubble anchor={anchor} side={side === 'bottom' ? 'bottom' : 'top'}>
          {label}
          {shortcut ? <TipShortcut>{shortcut}</TipShortcut> : null}
        </TipBubble>
      ) : null}
    </>
  );
}

/* Dropdown menu */

export function Menu({ open, defaultOpen, onOpenChange, ...props }: ComponentPropsWithoutRef<typeof M.Root>) {
  return <M.Root {...props} {...useOpen({ open, defaultOpen, onOpenChange })} />;
}
export const MenuTrigger = M.Trigger;
export const MenuSub = M.Sub;
export const MenuGroup = M.Group;

const menuPanel =
  'z-[70] min-w-[200px] overflow-hidden rounded-xl border border-line bg-panel p-1 text-[13px] text-fg shadow-pop data-[state=open]:animate-fade-in max-h-[min(70vh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto overscroll-contain';

export function MenuContent({ className, align = 'end', onCloseAutoFocus, ...props }: ComponentPropsWithRef<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        collisionPadding={10}
        className={cn(menuPanel, className)}
        {...props}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e);
          // The button gets focus back right after this, and the browser scrolls to it. A choice that starts a new
          // list ("More from @maya") has just put the page at its top: it stays there.
          const y = window.scrollY;
          queueMicrotask(() => {
            if (window.scrollY !== y) window.scrollTo({ top: y, behavior: 'instant' });
          });
        }}
      />
    </M.Portal>
  );
}

/**
 * The highlighted item takes a neutral fill plus a 2px ink bar on its leading edge, so the keyboard
 * position reads at a glance (a grey tint alone was 1.06:1). Forced colours get an outline.
 */
export const highlightCls =
  'before:pointer-events-none before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-fg before:opacity-0 forced-colors:before:hidden';

/** 32px for a mouse, 44px (and a size up) for a finger, in every menu. */
const itemCls = cn(
  'relative flex h-8 pointer-coarse:min-h-11 pointer-coarse:text-[15px] cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 text-[13px] outline-none data-[disabled]:opacity-40 [&_svg]:size-4 [&_svg]:text-muted',
  highlightCls,
  'data-[highlighted]:bg-active data-[highlighted]:text-fg data-[highlighted]:before:opacity-100 forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:outline-offset-[-2px] forced-colors:data-[highlighted]:outline-solid',
);

/** A shortcut hint shown at the end of a menu item. Hidden from screen readers; the item carries aria-keyshortcuts. */
function ItemShortcut({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="kbd-hint ml-auto pl-4 text-[11px] text-muted">
      {children}
    </span>
  );
}

/** "Ctrl+Z" / "S" → the aria-keyshortcuts form. */
export function keyshortcut(shortcut: string | undefined): string | undefined {
  if (!shortcut || /[↵↑↓]|\s/.test(shortcut)) return shortcut === '↵' ? 'Enter' : undefined;
  return shortcut.replace(/⌘/g, 'Meta').replace(/⇧/g, 'Shift');
}

export function MenuItem({ className, danger, shortcut, children, ...props }: ComponentPropsWithoutRef<typeof M.Item> & { danger?: boolean; shortcut?: string }) {
  return (
    <M.Item aria-keyshortcuts={keyshortcut(shortcut)} className={cn(itemCls, danger && 'text-bad [&_svg]:text-bad', className)} {...props}>
      {children}
      {shortcut ? <ItemShortcut>{shortcut}</ItemShortcut> : null}
    </M.Item>
  );
}

export function MenuCheckItem({ className, children, ...props }: ComponentPropsWithoutRef<typeof M.CheckboxItem>) {
  return (
    <M.CheckboxItem className={cn(itemCls, 'pr-8', className)} {...props}>
      {children}
      <M.ItemIndicator className="absolute right-2.5">
        <Check className="!text-fg" />
      </M.ItemIndicator>
    </M.CheckboxItem>
  );
}

/** A setting of the menu, not a thing to do: it says so by its switch, on or off. */
export function MenuSwitchItem({ className, children, ...props }: ComponentPropsWithoutRef<typeof M.CheckboxItem>) {
  return (
    <M.CheckboxItem className={cn(itemCls, 'group/switch justify-between gap-4', className)} {...props}>
      <span className="min-w-0 truncate">{children}</span>
      {/* In high contrast the system draws no fills: the edge and the thumb say it. */}
      <span aria-hidden className="relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full bg-switch-off transition-colors group-data-[state=checked]/switch:bg-accent-fill forced-colors:border">
        <span className="block size-[14px] translate-x-[2px] rounded-full bg-white shadow-sm transition-transform duration-150 group-data-[state=checked]/switch:translate-x-[14px] forced-colors:bg-[CanvasText]" />
      </span>
    </M.CheckboxItem>
  );
}

export function MenuRadioGroup(props: ComponentPropsWithoutRef<typeof M.RadioGroup>) {
  return <M.RadioGroup {...props} />;
}

export function MenuRadioItem({ className, children, ...props }: ComponentPropsWithoutRef<typeof M.RadioItem>) {
  return (
    <M.RadioItem className={cn(itemCls, 'pr-8', className)} {...props}>
      {children}
      <M.ItemIndicator className="absolute right-2.5">
        <Check className="!text-fg" />
      </M.ItemIndicator>
    </M.RadioItem>
  );
}

export function MenuSubTrigger({ className, children, ...props }: ComponentPropsWithoutRef<typeof M.SubTrigger>) {
  return (
    <M.SubTrigger className={cn(itemCls, 'data-[state=open]:bg-active', className)} {...props}>
      {children}
      <ChevronRight className="ml-auto !size-3.5" />
    </M.SubTrigger>
  );
}

export function MenuSubContent({ className, ...props }: ComponentPropsWithoutRef<typeof M.SubContent>) {
  return (
    <M.Portal>
      {/* Two menus side by side don't fit on a phone: this one lies over its parent there, or half of it would be past the edge. */}
      <M.SubContent sideOffset={window.innerWidth < 480 ? -160 : 6} collisionPadding={10} className={cn(menuPanel, className)} {...props} />
    </M.Portal>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <M.Label className="px-2.5 pt-2 pb-1 text-[12px] font-medium text-muted">{children}</M.Label>;
}

export function MenuSeparator() {
  return <M.Separator className="my-1 h-px bg-line" />;
}

/* Popover */

const SheetContext = createContext({ open: false, sheet: false, close: () => {} });

/** Beside its button; under 768px a sheet from the bottom. `sheet={false}`: always beside its button. */
export function Popover({ open, defaultOpen, onOpenChange, sheet: allowed = true, children, ...props }: ComponentPropsWithoutRef<typeof P.Root> & { sheet?: boolean }) {
  const state = useOpen({ open, defaultOpen, onOpenChange });
  // Decided on opening and kept while it is open: turning the phone does not swap one for the other under a finger.
  const [was, setWas] = useState({ open: false, sheet: false });
  let { sheet } = was;
  if (state.open !== was.open) {
    sheet = state.open && allowed && isPhone();
    setWas({ open: state.open, sheet });
  }
  return (
    <SheetContext value={{ open: state.open, sheet, close: () => state.onOpenChange(false) }}>
      <D.Root open={state.open && sheet} onOpenChange={state.onOpenChange}>
        <P.Root {...props} open={state.open && !sheet} onOpenChange={state.onOpenChange}>
          {children}
        </P.Root>
      </D.Root>
    </SheetContext>
  );
}

export function PopoverTrigger(props: ComponentPropsWithRef<typeof P.Trigger>) {
  const { open, sheet } = useContext(SheetContext);
  return <P.Trigger {...props} {...(sheet && open ? { 'aria-expanded': true, 'data-state': 'open' } : {})} />;
}
export const PopoverAnchor = P.Anchor;

/** Closes the popover, as a sheet too. */
export function PopoverClose(props: ComponentPropsWithRef<typeof P.Close>) {
  const { sheet } = useContext(SheetContext);
  return sheet ? <D.Close {...props} /> : <P.Close {...props} />;
}

/** How far down (px), or how fast (px a millisecond), a sheet is pulled before it closes. */
const PULL = 96;
const FLING = 0.5;

type SheetProps = Pick<ComponentPropsWithoutRef<typeof P.Content>, 'className' | 'children' | 'aria-label' | 'onOpenAutoFocus' | 'onCloseAutoFocus' | 'onEscapeKeyDown' | 'onKeyDown'> & {
  /** What a sheet keeps in reach at its foot. Beside a button it is not drawn: there everything is in reach. */
  footer?: ReactNode;
};

/** A popover on a phone: from the bottom, over a scrim, with its name and Close on top. Pulled down by its head it closes. */
function SheetContent({ className, children, footer, 'aria-label': label, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown, onKeyDown }: SheetProps) {
  const { close } = useContext(SheetContext);
  const box = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const pull = useRef<{ y: number; at: number } | null>(null);

  const move = (e: PointerEvent) => {
    if (pull.current && box.current) box.current.style.transform = `translateY(${Math.max(0, e.clientY - pull.current.y)}px)`;
  };
  const release = (e: PointerEvent) => {
    const from = pull.current;
    const el = box.current;
    pull.current = null;
    if (!from || !el) return;
    const by = e.clientY - from.y;
    const leaves = e.type === 'pointerup' && (by > PULL || (by > 24 && by / Math.max(1, e.timeStamp - from.at) > FLING));
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (leaves && still) return close();
    if (by > 0 && !still) {
      const slide = el.animate([{ transform: el.style.transform }, { transform: leaves ? 'translateY(100%)' : 'none' }], { duration: 150, easing: 'ease-out', fill: leaves ? 'forwards' : 'none' });
      if (leaves) slide.onfinish = close;
    }
    if (!leaves) el.style.transform = '';
  };

  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-[60] animate-fade-in bg-black/40" />
      <D.Content
        ref={box}
        data-sheet
        aria-describedby={undefined}
        onKeyDown={onKeyDown}
        onEscapeKeyDown={onEscapeKeyDown}
        onOpenAutoFocus={(e) => {
          origin.current = focusOrigin();
          onOpenAutoFocus?.(e);
          if (e.defaultPrevented) return;
          // The sheet itself, not its first field: that would bring up the keyboard over what was just opened.
          e.preventDefault();
          (box.current?.querySelector<HTMLElement>('[data-autofocus]') ?? box.current)?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => {
          // The caller may send focus somewhere of its own.
          onCloseAutoFocus?.(e);
          if (e.defaultPrevented) return;
          e.preventDefault();
          returnFocus(origin.current);
        }}
        onInteractOutside={(e) => {
          // Undo stays usable.
          if ((e.target as HTMLElement | null)?.closest?.('[data-sonner-toaster]')) e.preventDefault();
        }}
        className="fixed inset-x-0 bottom-0 z-[61] flex max-h-[86dvh] animate-sheet-in flex-col rounded-t-2xl bg-panel pb-[env(safe-area-inset-bottom)] text-[13px] text-fg shadow-pop outline-none"
      >
        <div
          data-sheet-head
          className="flex h-11 shrink-0 touch-none items-center gap-2 pl-4 select-none"
          onPointerDown={(e) => {
            if (e.button || (e.target as Element).closest('button')) return;
            pull.current = { y: e.clientY, at: e.timeStamp };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={release}
        >
          <D.Title className="min-w-0 flex-1 truncate text-section">{label ?? <span className="sr-only">{t('common.dialog')}</span>}</D.Title>
          <D.Close className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg active:bg-active" aria-label={t('common.close')}>
            <X className="size-[18px]" />
          </D.Close>
        </div>
        {/* The caller's width and height are for the box beside the button; its padding stays. */}
        <div className={cn('p-4', className, 'max-h-none min-h-0 w-full max-w-none flex-1 overflow-y-auto overscroll-contain')}>{children}</div>
        {footer ? <div className="shrink-0 border-t border-line bg-panel px-4 py-3">{footer}</div> : null}
      </D.Content>
    </D.Portal>
  );
}

export function PopoverContent({ className, align = 'start', footer, onCloseAutoFocus, ...props }: ComponentPropsWithoutRef<typeof P.Content> & Pick<SheetProps, 'footer'>) {
  const { sheet } = useContext(SheetContext);
  if (sheet) return <SheetContent className={className} footer={footer} onCloseAutoFocus={onCloseAutoFocus} {...props} />;
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={8}
        collisionPadding={12}
        className={cn('z-[70] rounded-xl border border-line bg-panel p-3 text-[13px] text-fg shadow-pop outline-none data-[state=open]:animate-fade-in', className)}
        {...props}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e);
          // Focus goes back to the trigger a moment after closing. If the user is already typing somewhere
          // (Escape, then "/" and a search), leave focus where they put it.
          const now = document.activeElement;
          if (now instanceof HTMLElement && now !== document.body && now.matches('input, textarea, select, [contenteditable]')) e.preventDefault();
        }}
      />
    </P.Portal>
  );
}

/* Dialog */

/**
 * Modal dialog. It always fits the screen (at 200% zoom too): the body scrolls and the `footer`
 * (the dialog's actions) stays pinned at the bottom. Focus goes back where it came from on close.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  hideClose,
  scrollLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
  hideClose?: boolean;
  /** For a dialog whose body is only text (no fields or buttons): names the body and makes it a Tab stop, so the keyboard can scroll it. */
  scrollLabel?: string;
}) {
  const origin = useRef<HTMLElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  useOverlayHistory(open, () => onOpenChange(false));
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[60] bg-black/40 data-[state=open]:animate-fade-in" />
        <D.Content
          ref={content}
          {...(description ? {} : { 'aria-describedby': undefined })}
          onOpenAutoFocus={(e) => {
            origin.current = focusOrigin();
            // A form opens on its first field (`data-autofocus`), not on Close, however the dialog was opened.
            const field = content.current?.querySelector<HTMLElement>('[data-autofocus]');
            if (field) {
              e.preventDefault();
              field.focus();
            }
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            returnFocus(origin.current);
          }}
          className={cn(
            'fixed top-[max(1rem,8vh)] left-1/2 z-[61] flex max-h-[calc(100dvh-max(1rem,8vh)-1rem)] w-[calc(100vw-32px)] max-w-lg -translate-x-1/2 animate-rise flex-col overflow-hidden rounded-xl border border-line bg-panel text-fg shadow-pop outline-none',
            className,
          )}
        >
          {/* The title and Close stay put; only the body scrolls, so Close never sits on top of a field. */}
          <div className={cn('flex shrink-0 items-start gap-3 px-5 pt-4', title ? 'pb-1' : 'absolute top-0 right-0 z-10 pb-0')}>
            {title ? <D.Title className="min-w-0 flex-1 text-section pt-1">{title}</D.Title> : <D.Title className="sr-only">{t('common.dialog')}</D.Title>}
            {!hideClose ? (
              <D.Close className="-mr-1.5 grid size-8 shrink-0 pointer-coarse:-mt-1.5 pointer-coarse:-mr-3 pointer-coarse:size-11 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg active:bg-active" aria-label={t('common.close')}>
                <X className="size-4" />
              </D.Close>
            ) : null}
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 focus-visible:-outline-offset-2"
            {...(scrollLabel ? { tabIndex: 0, role: 'group', 'aria-label': scrollLabel } : {})}
            // The focus trap wraps around without scrolling; keep whatever gets focus on screen.
            onFocus={(e) => e.target.scrollIntoView({ block: 'nearest' })}
          >
            {description ? <D.Description className="text-[13px] leading-5 text-muted">{description}</D.Description> : null}
            {children ? <div className={cn(description ? 'mt-4' : title ? 'mt-3' : 'mt-5')}>{children}</div> : null}
          </div>
          {footer ? <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-panel px-5 py-3.5 pointer-coarse:[&_button]:min-h-11">{footer}</div> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/* Switch */

/** Id of the visible label for controls rendered inside a labelled settings row. */
export const FieldLabelContext = createContext<string | undefined>(undefined);

export function Switch({ checked, onCheckedChange, disabled, id, label }: { checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; id?: string; label?: string }) {
  const labelledBy = useContext(FieldLabelContext);
  return (
    <S.Root
      id={id}
      aria-label={label}
      aria-labelledby={label ? undefined : labelledBy}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      className="relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full bg-switch-off transition-colors data-[state=checked]:bg-accent-fill disabled:opacity-50"
    >
      <S.Thumb className="block size-[18px] translate-x-[2px] rounded-full bg-white shadow-sm transition-transform duration-150 data-[state=checked]:translate-x-[18px]" />
    </S.Root>
  );
}
