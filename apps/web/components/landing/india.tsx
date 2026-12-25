import { PRICING } from "@twtdash/shared";
import { Reveal } from "@/components/ui/reveal";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { UI_LANGUAGES } from "@/lib/i18n/languages";
import type { Dictionary } from "@/lib/i18n/types";
import { DEMO_POSTS } from "./demo/posts";
import { markWords, toTerms } from "./demo/search";
import { ProductShot } from "./product-shot";

/** Search across Hindi, Hinglish and English, shown with real results, then the app running in Hindi. */
export function India({ t, numberLocale }: { t: Dictionary["india"]; numberLocale: string }) {
  const price = new Intl.NumberFormat(numberLocale === "hi-IN" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(PRICING.inr.monthly);

  return (
    <Section id="india" labelledBy="india-title">
      <SectionHeading id="india-title" title={t.title} description={t.description} />

      <div className="sheet mt-10 sm:mt-14">
        <table className="block w-full text-left md:table">
          <thead className="sr-only md:not-sr-only md:table-header-group">
            <tr className="text-[13px] text-muted">
              <th scope="col" className="w-[32%] px-8 pb-2 pt-6 font-normal">
                {t.typed}
              </th>
              <th scope="col" className="px-8 pb-2 pt-6 font-normal">
                {t.found}
              </th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {t.examples.map(({ query, lang, post: id }) => {
              const post = DEMO_POSTS.find((p) => p.id === id);
              if (!post) throw new Error(`No demo post "${id}"`);
              return (
                <tr key={query} className="block border-t border-line px-5 py-6 first:border-t-0 md:table-row md:p-0 md:first:border-t">
                  <th scope="row" lang={lang} className="block align-top text-[1.75rem] font-semibold leading-tight tracking-[-0.035em] text-fg md:table-cell md:px-8 md:py-7 md:text-[2.25rem]">
                    {query}
                  </th>
                  <td lang={post.lang} className="mt-3 block text-pretty align-top text-[16px] leading-relaxed text-fg-2 md:mt-0 md:table-cell md:px-8 md:py-8 md:text-[17px]">
                    {markWords(post.text, toTerms(query)).map((run, i) => (run.hit ? <mark key={i}>{run.text}</mark> : run.text))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-12 grid grid-cols-1 items-start gap-x-12 gap-y-10 sm:mt-16 lg:grid-cols-12">
        <Reveal className="lg:col-span-7">
          <div className="sheet aspect-[430/440] overflow-hidden sm:aspect-[16/10]">
            <ProductShot
              name="india-hi"
              alt={t.shotAlt}
              sizes="(min-width: 1264px) 680px, (min-width: 1024px) 56vw, calc(100vw - 3rem)"
              className="size-full object-cover object-left-top"
            />
          </div>
        </Reveal>
        <div className="lg:col-span-5">
          <dl className="border-t border-line-strong">
            {t.points.map((point) => (
              <div key={point.title} className="border-b border-line py-4">
                <dt className="text-[17px] font-semibold tracking-[-0.015em] text-fg">{point.title}</dt>
                <dd className="mt-0.5 text-pretty text-[15px] leading-relaxed text-muted">{point.body(price)}</dd>
              </div>
            ))}
          </dl>
          <h3 className="mt-7 text-[13px] text-muted">{t.languagesLabel}</h3>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[16px] leading-8 text-fg">
            {UI_LANGUAGES.map((l) => (
              <li key={l.code} className="whitespace-nowrap">
                <span lang={l.code}>{l.native}</span>
                {l.beta ? <span className="ml-1 text-[12px] text-muted">{t.beta}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}
