import { PRICING } from "@twtdash/shared";
import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { UI_LANGUAGES } from "@/lib/i18n/languages";
import type { Dictionary } from "@/lib/i18n/types";
import { ProductShot } from "./product-shot";

type T = Dictionary["india"];

/** India-first, shown with the real dashboard running in Hindi. */
export function BuiltForIndia({ t, numberLocale }: { t: T; numberLocale: string }) {
  const price = new Intl.NumberFormat(numberLocale === "hi-IN" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(PRICING.inr.monthly);

  return (
    <Section id="india" labelledBy="india-title">
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
        <div className="lg:col-span-5">
          <SectionHeading id="india-title" title={t.title} description={t.description} />
          <dl className="mt-8 border-t border-line">
            {t.points.map((point) => (
              <div key={point.title} className="border-b border-line py-4">
                <dt className="text-[15px] font-semibold tracking-[-0.01em] text-fg">{point.title}</dt>
                <dd className="mt-1 text-pretty text-[14.5px] leading-relaxed text-muted">{point.body(price)}</dd>
              </div>
            ))}
          </dl>
        </div>

        <Reveal className="lg:col-span-7">
          <div className="aspect-[430/440] overflow-hidden rounded-lg border border-line-strong bg-panel sm:aspect-[16/10]">
            <ProductShot
              name="india-hi"
              alt={t.shotAlt}
              sizes="(min-width: 1264px) 680px, (min-width: 1024px) 56vw, calc(100vw - 3rem)"
              className="size-full object-cover object-left-top"
            />
          </div>
          <div className="mt-5">
            <h3 className="text-[13px] font-medium text-muted">{t.languagesLabel}</h3>
            {/*
              Ten scripts in one list: the browser has to find a system font for each, which is the most
              expensive layout work on the page. A fixed grid gives the list a known height, so it can be
              skipped (content-visibility, .lang-grid in globals.css) until it nears the screen without
              moving anything below it.
            */}
            <ul className="lang-grid mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
              {UI_LANGUAGES.map((l) => (
                <li key={l.code} className="flex h-7 items-center justify-between gap-1.5 overflow-hidden rounded-md border border-line px-2 text-[13px] text-fg-2">
                  <span lang={l.code} className="truncate">
                    {l.native}
                  </span>
                  {l.beta ? <span className="shrink-0 text-[11.5px] text-muted">{t.beta}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
      </div>
    </Section>
  );
}
