import Link from "next/link";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";

/** The real steps, manual install included, and how long each one takes. */
export function How({ t, locale }: { t: Dictionary["how"]; locale: Dictionary["locale"] }) {
  return (
    <Section id="how" labelledBy="how-title">
      <SectionHeading id="how-title" title={t.title} />
      <ol className="mt-10 border-t border-line-strong sm:mt-14">
        {t.steps.map((step, i) => (
          <li key={step.title} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 border-b border-line-strong py-6 sm:grid-cols-[5rem_minmax(0,1fr)] sm:py-8 lg:grid-cols-12 lg:gap-x-12">
            <span aria-hidden="true" className="text-[2rem] font-semibold leading-none tracking-[-0.04em] text-fg sm:text-[3rem] lg:col-span-1">
              {i + 1}
            </span>
            <h3 className="pt-1 text-balance text-[1.25rem] font-semibold leading-snug tracking-[-0.02em] text-fg sm:text-[1.5rem] lg:col-span-4">{step.title}</h3>
            <p className="col-start-2 mt-2 text-pretty text-[15.5px] leading-relaxed text-fg-2 lg:col-span-5 lg:col-start-auto lg:mt-0 lg:pt-1.5">{step.body}</p>
            <p className="col-start-2 mt-2 text-[14px] leading-relaxed text-muted lg:col-span-2 lg:col-start-auto lg:mt-0 lg:pt-2 lg:text-right">{step.time}</p>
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
