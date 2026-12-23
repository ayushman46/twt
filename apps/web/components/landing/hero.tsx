import clsx from "clsx";
import { ArrowRight, Check } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import type { Dictionary } from "@/lib/i18n/types";
import { installLabels } from "@/lib/install-cta";
import { installHref } from "@/lib/site";
import { MobileShare } from "./mobile-share";
import { ProductShot } from "./product-shot";

/*
 * One promise, one filled button, and the real product straight away.
 * Nothing here is wrapped in <Reveal>: the headline and the capture are the
 * LCP candidates and must paint with the first frame.
 */
export function Hero({ dict }: { dict: Dictionary }) {
  const t = dict.hero;
  const cta = installLabels(dict);
  return (
    <section aria-labelledby="hero-title" className="pb-16 pt-10 sm:pb-20 sm:pt-14 lg:pt-16">
      <div className="container-page">
        <h1
          id="hero-title"
          className={clsx(
            "max-w-4xl text-balance font-semibold tracking-[-0.04em] text-fg",
            // Devanagari needs more line height (app/globals.css), so the Hindi headline is set a step smaller.
            dict.locale === "hi"
              ? "text-[2.125rem] min-[400px]:text-[2.375rem] sm:text-[3rem] lg:text-[3.5rem]"
              : "text-[2.5rem] leading-[1.05] min-[400px]:text-[2.75rem] sm:text-[3.5rem] lg:text-[4.25rem] lg:leading-[1.02]",
          )}
        >
          {t.titleLine1} <br className="hidden sm:block" />
          {t.titleLine2}
        </h1>

        <p className="mt-5 max-w-[38rem] text-pretty text-[17px] leading-relaxed text-muted sm:mt-6 sm:text-lg">{t.description}</p>

        <div className="mt-7 flex flex-col gap-x-6 gap-y-4 sm:flex-row sm:items-center">
          <ButtonLink href={installHref("chrome", dict.locale)} size="lg" className="w-full sm:w-auto">
            {cta.chromeLong}
          </ButtonLink>
          <a
            href={installHref("firefox", dict.locale)}
            className="group inline-flex min-h-6 items-center gap-1.5 self-start text-[15px] font-medium text-fg-2 transition-colors duration-150 hover:text-fg sm:self-auto"
          >
            {t.firefox}
            <ArrowRight className="size-4 text-muted transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
          </a>
        </div>
        {cta.note ? <p className="mt-3 text-[13px] text-muted">{cta.note}</p> : null}

        <ul className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13.5px] text-muted">
          {t.badges.map((badge) => (
            <li key={badge} className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-fg-2" aria-hidden="true" />
              {badge}
            </li>
          ))}
        </ul>

        <MobileShare t={t.mobile} />

        <figure className="mt-10 sm:mt-12">
          <div className="overflow-hidden rounded-lg border border-line-strong bg-panel">
            <ProductShot
              name={dict.locale === "hi" ? "library-hi" : "library"}
              alt={t.shotAlt}
              sizes="(min-width: 1264px) 1200px, calc(100vw - 3rem)"
              priority
              className="h-auto w-full"
            />
          </div>
          <figcaption className="mt-3 text-[13px] text-muted">{t.shotCaption}</figcaption>
        </figure>
      </div>
    </section>
  );
}
