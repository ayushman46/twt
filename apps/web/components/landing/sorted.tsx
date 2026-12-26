import type { CSSProperties } from "react";
import { AfterLoad } from "@/components/ui/after-load";
import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";
import { ProductShot, shotSize } from "./product-shot";

/** What a library looks like once it is sorted: the real screen, whole. */
export function Sorted({ t, locale }: { t: Dictionary["sorted"]; locale: Dictionary["locale"] }) {
  const name = locale === "hi" ? "library-hi" : "library";
  const { wide, narrow } = shotSize(name);
  const shape = { "--wide": `${wide.width}/${wide.height}`, "--narrow": `${narrow.width}/${narrow.height}` } as CSSProperties;
  return (
    <Section id="features" labelledBy="features-title">
      <SectionHeading id="features-title" title={t.title} description={t.body} />
      <Reveal className="mt-10 sm:mt-14">
        <div className="sheet overflow-hidden">
          <div className="aspect-(--narrow) sm:aspect-(--wide)" style={shape}>
            <AfterLoad>
              <ProductShot name={name} alt={t.alt} sizes="(min-width: 1264px) 1200px, calc(100vw - 3rem)" className="size-full" />
            </AfterLoad>
          </div>
        </div>
      </Reveal>
    </Section>
  );
}
