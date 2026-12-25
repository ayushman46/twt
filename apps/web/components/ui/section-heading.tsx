import clsx from "clsx";
import type { ReactNode } from "react";

/** The one h2 style on the landing page. */
export const h2Class =
  "text-balance text-[2.125rem] font-semibold leading-[1.04] tracking-[-0.04em] text-fg sm:text-[3rem] lg:text-[3.5rem] lg:leading-[1]";

/** Title of one thing inside a section, above or below its picture. */
export const h3Class = "text-balance text-[1.375rem] font-semibold leading-tight tracking-[-0.025em] text-fg sm:text-[1.75rem]";

/** Section title, with an optional paragraph that sits to its right on wide screens, on the same baseline. */
export function SectionHeading({ id, title, description, className }: { id?: string; title: ReactNode; description?: ReactNode; className?: string }) {
  return (
    <div className={clsx("grid grid-cols-1 gap-x-12 gap-y-5 lg:grid-cols-12 lg:items-end", className)}>
      <h2 id={id} className={clsx(h2Class, description ? "lg:col-span-7" : "max-w-4xl lg:col-span-12")}>
        {title}
      </h2>
      {description ? <p className="max-w-xl text-pretty text-[17px] leading-relaxed text-muted lg:col-span-5 lg:pb-1">{description}</p> : null}
    </div>
  );
}

/** A landing-page section. Space separates sections; there are no rules between them. */
export function Section({ id, labelledBy, children, className }: { id?: string; labelledBy: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={className}>
      <div className="container-page py-14 sm:py-20 lg:py-24">{children}</div>
    </section>
  );
}
