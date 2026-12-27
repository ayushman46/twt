import clsx from "clsx";
import { DEFAULT_CATEGORIES } from "@twtdash/shared";
import type { Dictionary } from "@/lib/i18n/types";
import { categoryNames } from "@/lib/i18n/categories";
import { DEMO_POSTS } from "./demo/posts";
import { indexPosts, search } from "./demo/search";
import { InstallCta } from "./install-cta";
import { LiveSearch } from "./live-search";

/**
 * The promise, then the product itself: a working search over sample posts.
 * Nothing here waits for a script or an image; the headline is the LCP.
 */
export function Hero({ dict }: { dict: Dictionary }) {
  const t = dict.hero;
  const hindi = dict.locale === "hi";
  // Said here, on the server: the search itself gets only the words it shows.
  const { caption, ...demo } = dict.demo;
  const names = categoryNames(dict.locale);
  const categories = DEFAULT_CATEGORIES.map((c) => ({ id: c.id, name: names[c.id] ?? c.name, count: DEMO_POSTS.filter((p) => p.category === c.id).length })).filter((c) => c.count);
  const labels = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const { posts, terms } = search(DEMO_POSTS, indexPosts(DEMO_POSTS, labels), demo.initial);
  // The searched-but-not-shown part of a post stays on the server.
  const first = { posts: posts.map((post) => ({ ...post, more: undefined })), terms };

  return (
    <section aria-labelledby="hero-title" className="container-page pb-14 pt-8 sm:pb-20 sm:pt-14 lg:pb-10 lg:pt-8">
      <div className="hero-head grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,23.75rem)] lg:items-end xl:gap-x-12 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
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
            <InstallCta dict={dict} sendNote={dict.send.note} full />
          </div>
        </div>
      </div>

      {/* The install guide links here: a way to try twtdash before installing it. */}
      <div id="try" className="mt-7 sm:mt-10 lg:mt-7">
        <p className="mb-3 text-pretty text-[14.5px] leading-relaxed text-fg-2 lg:ml-[208px]">{caption.replace("{total}", String(DEMO_POSTS.length))}</p>
        <LiveSearch t={demo} categories={categories} total={DEMO_POSTS.length} first={first} />
        <p className="mt-3 text-pretty text-[14.5px] leading-relaxed text-fg-2 lg:ml-[208px]">
          {t.enough.text}{" "}
          <a href="#why" className="link-inline whitespace-nowrap">
            {t.enough.link}
          </a>
        </p>
      </div>
    </section>
  );
}
