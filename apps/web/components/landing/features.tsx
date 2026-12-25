import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { CATEGORY_COUNT } from "@/lib/categories";
import type { Dictionary } from "@/lib/i18n/types";
import { ProductShot } from "./product-shot";

const h3 = "text-balance text-[1.375rem] font-semibold leading-tight tracking-[-0.025em] text-fg sm:text-[1.75rem]";
const body = "text-pretty text-[15.5px] leading-relaxed text-fg-2";

/** What X's own bookmarks page doesn't do, shown on the real screens. */
export function Features({ t, locale }: { t: Dictionary["features"]; locale: Dictionary["locale"] }) {
  return (
    <Section id="features" labelledBy="features-title">
      <SectionHeading id="features-title" title={t.title} />

      <Reveal className="mt-10 sm:mt-14">
        <div className="grid grid-cols-1 gap-x-12 gap-y-3 lg:grid-cols-12">
          <h3 className={`${h3} lg:col-span-5`}>{t.library.title}</h3>
          <p className={`${body} max-w-2xl lg:col-span-7 lg:pt-1.5`}>{t.library.body(CATEGORY_COUNT)}</p>
        </div>
        <div className="sheet mt-6 overflow-hidden">
          <ProductShot
            name={locale === "hi" ? "library-hi" : "library"}
            alt={t.library.alt}
            sizes="(min-width: 1264px) 1200px, calc(100vw - 3rem)"
            className="h-auto w-full"
          />
        </div>
      </Reveal>

      <div className="mt-14 grid grid-cols-1 gap-x-6 gap-y-14 sm:mt-20 md:grid-cols-2">
        {t.pair.map((item) => (
          <Reveal key={item.shot} className="flex flex-col">
            <h3 className={h3}>{item.title}</h3>
            <p className={`${body} mb-6 mt-3 max-w-lg`}>{item.body}</p>
            {/* Cropped from the top left, so the screen is shown at close to its real size. */}
            <div className="sheet aspect-[430/440] overflow-hidden sm:aspect-[5/4] md:mt-auto">
              <ProductShot name={item.shot} alt={item.alt} sizes="(min-width: 1264px) 590px, (min-width: 768px) 48vw, calc(100vw - 3rem)" className="size-full object-cover object-left-top" />
            </div>
          </Reveal>
        ))}
      </div>

      <div className="mt-14 grid grid-cols-1 gap-x-12 gap-y-5 sm:mt-20 lg:grid-cols-12">
        <h3 className={`${h3} lg:col-span-4`}>{t.more.title}</h3>
        <dl className="border-t border-line-strong lg:col-span-8">
          {t.more.items.map((item) => (
            <div key={item.title} className="grid grid-cols-1 gap-x-8 gap-y-0.5 border-b border-line py-3.5 sm:grid-cols-[13rem_minmax(0,1fr)]">
              <dt className="text-[15px] font-medium leading-relaxed text-fg">{item.title}</dt>
              <dd className="text-pretty text-[15px] leading-relaxed text-muted">{item.body}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}
