import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading, h3Class } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";
import { ProductShot } from "./product-shot";

/** What people do with a library: two things shown on the real screens, the others in words. */
export function Use({ t }: { t: Dictionary["use"] }) {
  return (
    <Section id="use" labelledBy="use-title">
      <SectionHeading id="use-title" title={t.title} />
      <div className="mt-10 grid grid-cols-1 gap-x-6 gap-y-12 sm:mt-14 md:grid-cols-2">
        {t.items.map((item) => (
          <Reveal key={item.title} className={item.shot ? "flex flex-col" : "border-t border-line-strong pt-5"}>
            <h3 className={h3Class}>{item.title}</h3>
            <p className={`mt-3 max-w-lg text-pretty text-[15.5px] leading-relaxed text-fg-2 ${item.shot ? "mb-6" : ""}`}>{item.body}</p>
            {item.shot ? (
              // Cropped from the top left, so the screen is shown at close to its real size.
              <div className="sheet aspect-[430/440] overflow-hidden sm:aspect-[5/4] md:mt-auto">
                <ProductShot name={item.shot} alt={item.alt ?? ""} sizes="(min-width: 1264px) 590px, (min-width: 768px) 48vw, calc(100vw - 3rem)" className="size-full object-cover object-left-top" />
              </div>
            ) : null}
          </Reveal>
        ))}
      </div>
    </Section>
  );
}
