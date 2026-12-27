import { h3Class } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";

/**
 * What twtdash costs: nothing. One line that closes the three steps, as the first screen has said it already.
 * The id stays "pricing": the extension and older links point at it.
 */
export function Pricing({ t }: { t: Dictionary["pricing"] }) {
  return (
    <section id="pricing" aria-labelledby="pricing-title" className="container-page pb-14 sm:pb-20 lg:pb-24">
      <div className="grid grid-cols-1 gap-x-12 gap-y-2 border-t border-line-strong pt-6 lg:grid-cols-3 lg:items-baseline">
        <h2 id="pricing-title" className={h3Class}>
          {t.title}
        </h2>
        <p className="max-w-2xl text-pretty text-[15.5px] leading-relaxed text-fg-2 lg:col-span-2">{t.description}</p>
      </div>
    </section>
  );
}
