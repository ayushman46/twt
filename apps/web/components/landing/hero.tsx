import clsx from "clsx";
import { DEFAULT_CATEGORIES } from "@twtdash/shared";
import type { Dictionary } from "@/lib/i18n/types";
import { categoryNames } from "@/lib/i18n/categories";
import { DEMO_POSTS } from "./demo/posts";
import { InstallCta } from "./install-cta";
import { LiveSearch } from "./live-search";

/**
 * The promise, then the product itself: a working search over sample posts.
 * Nothing here waits for a script or an image; the headline is the LCP.
 */
export function Hero({ dict }: { dict: Dictionary }) {
  const t = dict.hero;
  const hindi = dict.locale === "hi";
  const names = categoryNames(dict.locale);
  const used = new Set(DEMO_POSTS.map((p) => p.category));
  const categories = DEFAULT_CATEGORIES.filter((c) => used.has(c.id)).map((c) => ({ id: c.id, name: names[c.id] ?? c.name }));

  return (
    <section aria-labelledby="hero-title" className="container-page pb-14 pt-8 sm:pb-20 sm:pt-14 lg:pb-12">
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,23.75rem)] lg:items-end xl:gap-x-12 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <h1
          id="hero-title"
          className={clsx(
            "font-semibold text-fg",
            // Devanagari needs more line height (app/globals.css) and runs longer, so the Hindi headline is set smaller.
            hindi
              ? "text-[clamp(1.875rem,9.4vw,2.5rem)] sm:text-[3.5rem] xl:text-[4.5rem]"
              : "text-[clamp(2.1rem,11.8vw,3.25rem)] leading-[0.98] tracking-[-0.05em] sm:text-[4.75rem] sm:leading-[0.95] xl:text-[6.25rem]",
          )}
        >
          <span className="block">{t.titleLine1} </span>
          <span className="block">{t.titleLine2}</span>
        </h1>
        <div className="lg:pb-1.5">
          <p className="max-w-xl text-pretty text-[17px] leading-relaxed text-fg-2">{t.description}</p>
          <div className="mt-6">
            <InstallCta dict={dict} />
          </div>
        </div>
      </div>

      <div className="mt-8 sm:mt-12">
        <LiveSearch t={dict.demo} categories={categories} />
        <p className="mt-3 max-w-3xl text-pretty text-[13.5px] leading-relaxed text-muted lg:ml-[208px] lg:max-w-none">{dict.demo.caption}</p>
      </div>
    </section>
  );
}
