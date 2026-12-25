import type { ReactNode } from "react";
import { LEGAL_EFFECTIVE_ISO } from "@/lib/site";

/** Shared shell for long-form pages (privacy, terms). */
export function LegalPage({
  title,
  effectiveDate,
  effectiveLabel = "Effective",
  intro,
  children,
}: {
  title: string;
  effectiveDate: string;
  /** "Effective" in the page's language. */
  effectiveLabel?: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-4xl pb-10 pt-4 sm:px-6 sm:pb-16 sm:pt-8">
      {/* One sheet of paper; full-bleed on phones. */}
      <article className="sheet px-4 pb-16 pt-10 max-sm:rounded-none max-sm:border-x-0 sm:px-14 sm:pb-20 sm:pt-16">
        <header className="border-b border-line pb-10">
          <h1 className="text-balance text-[2.5rem] font-semibold leading-[1.02] tracking-[-0.045em] text-fg sm:text-[3.75rem]">{title}</h1>
          <p className="mt-3 text-[14px] text-muted">
            {effectiveLabel} <time dateTime={LEGAL_EFFECTIVE_ISO}>{effectiveDate}</time>
          </p>
          {intro ? <div className="mt-6 text-[17px] leading-relaxed text-fg-2">{intro}</div> : null}
        </header>
        <div className="prose-legal pt-4">{children}</div>
      </article>
    </div>
  );
}
