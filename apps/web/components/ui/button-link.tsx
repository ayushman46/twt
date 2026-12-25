import Link from "next/link";
import clsx from "clsx";
import type { AnchorHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.98] aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

const variants: Record<Variant, string> = {
  // Ink on paper. One per screen.
  primary: "bg-ink text-ink-fg hover:bg-ink-hover",
  secondary: "border border-line-strong bg-panel text-fg hover:bg-panel-2",
  ghost: "text-fg-2 hover:bg-panel-2 hover:text-fg",
};

const sizes: Record<Size, string> = {
  // Phones get a 44px target at every size.
  sm: "h-11 px-3.5 text-[13.5px] sm:h-8 sm:px-3 sm:text-[13px]",
  md: "h-11 px-4 text-sm sm:h-9",
  lg: "h-12 px-6 text-[15.5px]",
};

export function buttonClasses({ variant = "primary", size = "md", className }: { variant?: Variant; size?: Size; className?: string } = {}) {
  return clsx(base, variants[variant], sizes[size], className);
}

type ButtonLinkProps = {
  href: string;
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "className" | "children">;

/** Link styled as a button. Internal routes use next/link; external, hash and file links use <a>. */
export function ButtonLink({ href, variant, size, className, children, ...rest }: ButtonLinkProps) {
  const classes = buttonClasses({ variant, size, className });
  const isPlainAnchor = /^(https?:|mailto:|#)/.test(href) || href.startsWith("/downloads/");
  if (isPlainAnchor) {
    return (
      <a href={href} className={classes} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={classes} {...rest}>
      {children}
    </Link>
  );
}
