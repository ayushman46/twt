import Link from "next/link";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";

/** The real steps, manual install included, and how long each one takes. Side by side on wide screens, a list below that. */
export function How({ t, locale }: { t: Dictionary["how"]; locale: Dictionary["locale"] }) {
  return (
    <Section id="how" labelledBy="how-title">
      <SectionHeading id="how-title" title={t.title} />
      <ol className="mt-10 border-t border-line-strong sm:mt-12 lg:grid lg:grid-cols-3 lg:gap-x-12 lg:border-t-0">
        {t.steps.map((step, i) => (
          <li key={step.title} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 border-b border-line-strong py-6 sm:grid-cols-[5rem_minmax(0,1fr)] sm:py-8 lg:flex lg:flex-col lg:border-b-0 lg:border-t lg:pb-0 lg:pt-5">
            <span aria-hidden="true" className="text-[2rem] font-semibold leading-none tracking-[-0.04em] text-fg sm:text-[3rem] lg:text-[15px] lg:font-medium lg:tracking-normal lg:text-muted">
              {i + 1}
            </span>
            <h3 className="pt-1 text-balance text-[1.25rem] font-semibold leading-snug tracking-[-0.02em] text-fg sm:text-[1.5rem] lg:mt-3 lg:pt-0">{step.title}</h3>
            <p className="col-start-2 mt-2 text-pretty text-[15.5px] leading-relaxed text-fg-2">{step.body}</p>
            <p className="col-start-2 mt-2 text-[14px] leading-relaxed text-muted">{step.time}</p>
          </li>
        ))}
      </ol>
      <p className="mt-5">
        <Link href={localePath(locale, "/install")} className="link-inline inline-flex min-h-11 items-center text-[15px] sm:min-h-6">
          {t.guide}
        </Link>
      </p>
    </Section>
  );
}
