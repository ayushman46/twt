import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Section } from "@/components/ui/section-heading";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";

/** The problem in two sentences, then the three steps that solve it. */
export function Problem({ t, locale }: { t: Dictionary["problem"]; locale: Dictionary["locale"] }) {
  return (
    <Section id="how" labelledBy="problem-title">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <h2
            id="problem-title"
            className="max-w-xl text-balance text-[1.875rem] font-semibold leading-[1.1] tracking-[-0.03em] text-fg sm:text-[2.5rem] sm:leading-[1.05]"
          >
            {t.title}
          </h2>
          <p className="mt-4 max-w-xl text-pretty text-base leading-relaxed text-muted sm:text-[17px]">{t.body}</p>
        </div>

        <div>
          <h3 className="text-[13px] font-medium text-muted">{t.stepsLabel}</h3>
          <ol className="mt-3 border-t border-line">
            {t.steps.map((step, i) => (
              <li key={step.title} className="flex gap-4 border-b border-line py-5">
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-line-strong text-[12px] font-medium tabular-nums text-fg-2"
                >
                  {i + 1}
                </span>
                <div>
                  <p className="text-[15.5px] font-semibold tracking-[-0.01em] text-fg">{step.title}</p>
                  <p className="mt-1 text-pretty text-[14.5px] leading-relaxed text-muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <Link
            href={localePath(locale, "/install")}
            className="group mt-5 inline-flex min-h-6 items-center gap-1.5 text-[14px] font-medium text-accent"
          >
            {t.guide}
            <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </Section>
  );
}
