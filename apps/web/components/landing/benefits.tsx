import clsx from "clsx";
import { Check } from "lucide-react";
import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { CATEGORY_COUNT } from "@/lib/categories";
import type { Dictionary } from "@/lib/i18n/types";
import { ProductShot } from "./product-shot";

type T = Dictionary["benefits"];

/**
 * What you get, each shown with a capture of the real screen (no drawn
 * mock-ups). Rows alternate sides on desktop; on phones the copy comes first.
 */
export function Benefits({ t }: { t: T }) {
  return (
    <Section id="features" labelledBy="features-title">
      <SectionHeading id="features-title" title={t.title} description={t.description} />

      <div className="mt-12 flex flex-col gap-14 sm:mt-14 sm:gap-16">
        {t.items.map((item, i) => (
          <Reveal key={item.shot} className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12 lg:gap-12">
            <div className={clsx("lg:col-span-4", i % 2 === 1 && "lg:order-2")}>
              <h3 className="text-balance text-[1.375rem] font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-[1.5rem]">{item.title}</h3>
              <p className="mt-3 text-pretty text-[15.5px] leading-relaxed text-muted">{item.body(CATEGORY_COUNT)}</p>
              <ul className="mt-5 flex flex-col gap-2.5 text-[14px] text-fg-2">
                {item.points.map((point) => (
                  <li key={point} className="flex gap-2.5">
                    <Check className="mt-[3px] size-4 shrink-0 text-muted" aria-hidden="true" />
                    {point}
                  </li>
                ))}
              </ul>
            </div>
            <div className={clsx("lg:col-span-8", i % 2 === 1 && "lg:order-1")}>
              {/* The capture is about as wide as this slot and cropped from the top, so the UI is shown at close to its real size. */}
              <div className="aspect-[430/440] overflow-hidden rounded-lg border border-line-strong bg-panel sm:aspect-[3/2]">
                <ProductShot
                  name={item.shot}
                  alt={item.alt}
                  sizes="(min-width: 1264px) 780px, (min-width: 1024px) 64vw, calc(100vw - 3rem)"
                  className="size-full object-cover object-left-top"
                />
              </div>
            </div>
          </Reveal>
        ))}
      </div>

      <div className="mt-16 sm:mt-20">
        <h3 className="text-[15.5px] font-semibold tracking-[-0.01em] text-fg">{t.more.title}</h3>
        <ul className="mt-5 grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {t.more.items.map((item) => (
            <li key={item.title} className="bg-bg px-5 py-4 sm:p-5">
              <p className="text-[14.5px] font-medium text-fg">{item.title}</p>
              <p className="mt-1 text-pretty text-[14px] leading-relaxed text-muted">{item.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
