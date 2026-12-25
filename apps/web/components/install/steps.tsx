import type { ReactNode } from "react";
import clsx from "clsx";
import { Info, type LucideIcon } from "lucide-react";

/** Building blocks shared by the English and Hindi install guides. */

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="mt-8 sheet p-5 sm:p-8">{children}</ol>;
}

/** One step. Its picture sits under the text, and beside it once there is room. */
export function Step({ n, title, children, figure }: { n: number; title: string; children: ReactNode; figure?: ReactNode }) {
  return (
    <li className={clsx("group/step relative grid grid-cols-[28px_minmax(0,1fr)] gap-x-4 pb-8 last:pb-0", figure && "lg:grid-cols-[28px_minmax(0,1fr)_352px]")}>
      <div aria-hidden="true" className="absolute bottom-0 left-[13.5px] top-9 w-px bg-line group-last/step:hidden" />
      <span
        aria-hidden="true"
        className="relative flex size-7 items-center justify-center rounded-full border border-line-strong bg-panel text-[12.5px] font-medium tabular-nums text-fg-2"
      >
        {n}
      </span>
      <div className="min-w-0 max-w-2xl pt-[3px]">
        <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">{title}</h3>
        <div className="mt-2 space-y-3 text-[15px] leading-relaxed text-muted">{children}</div>
      </div>
      {figure ? <div className="col-start-2 mt-4 min-w-0 lg:col-start-3 lg:mt-0 lg:pl-4 lg:pt-0.5">{figure}</div> : null}
    </li>
  );
}

export function Note({ children, icon: Icon = Info }: { children: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex gap-3 rounded-lg border border-line bg-inset p-4 text-[14px] leading-relaxed text-muted">
      <Icon className="mt-[3px] size-4 shrink-0" aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

/** A UI label to click or look for. Pass lang="en" for Chrome's own (English) labels on Hindi pages. */
export function Kbd({ children, lang }: { children: ReactNode; lang?: string }) {
  return (
    <strong lang={lang} className="font-medium text-fg-2">
      {children}
    </strong>
  );
}

/** Section of the guide: hairline on top, title, one line of context. */
export function GuideSection({
  id,
  title,
  lead,
  children,
  className = "mt-16 lg:mt-[4.5rem]",
}: {
  id?: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
  /** Space above. */
  className?: string;
}) {
  const titleId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={titleId} className={clsx(className, "pt-2")}>
      <h2 id={titleId} className="text-balance text-[1.75rem] font-semibold leading-tight tracking-[-0.035em] text-fg sm:text-[2.25rem]">
        {title}
      </h2>
      {lead ? <p className="mt-2 max-w-2xl text-pretty text-[16px] leading-relaxed text-muted">{lead}</p> : null}
      {children}
    </section>
  );
}
