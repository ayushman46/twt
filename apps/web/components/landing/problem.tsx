import type { CSSProperties } from "react";
import { AfterLoad } from "@/components/ui/after-load";
import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading, h3Class } from "@/components/ui/section-heading";
import { CATEGORY_COUNT } from "@/lib/categories";
import type { Dictionary } from "@/lib/i18n/types";
import { ProductShot, shotSize } from "./product-shot";

/** Why saved posts are lost, in two sentences, and the answer: the whole library, sorted. */
export function Problem({ t, library, locale }: { t: Dictionary["problem"]; library: Dictionary["features"]["library"]; locale: Dictionary["locale"] }) {
  const name = locale === "hi" ? "library-hi" : "library";
  const { wide, narrow } = shotSize(name);
  const shape = { "--wide": `${wide.width}/${wide.height}`, "--narrow": `${narrow.width}/${narrow.height}` } as CSSProperties;
  return (
    <Section labelledBy="problem-title">
      <SectionHeading id="problem-title" title={t.title} description={t.body} />
      <Reveal className="mt-10 sm:mt-14">
        <div className="sheet overflow-hidden">
          <div className="aspect-(--narrow) sm:aspect-(--wide)" style={shape}>
            <AfterLoad>
              <ProductShot name={name} alt={library.alt} sizes="(min-width: 1264px) 1200px, calc(100vw - 3rem)" className="size-full" />
            </AfterLoad>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-x-12 gap-y-1 lg:grid-cols-12">
          <h3 className={`${h3Class} lg:col-span-5`}>{library.title}</h3>
          <p className="max-w-2xl text-pretty text-[15.5px] leading-relaxed text-fg-2 lg:col-span-7 lg:pt-1">{library.body(CATEGORY_COUNT)}</p>
        </div>
      </Reveal>
    </Section>
  );
}
