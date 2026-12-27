import { BRAND } from "@twtdash/shared";
import { LOCALE_META, localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { launchVideo } from "@/lib/launch-video";
import { shareCard } from "@/lib/metadata";
import { RELEASE } from "@/lib/release";
import { BROWSERS, PUBLISHER_NAME, SITE_URL } from "@/lib/site";
import { Faq } from "./faq";
import { FinalCta } from "./final-cta";
import { Hero } from "./hero";
import { How } from "./how";
import { LaunchVideo } from "./launch-video";
import { Pricing } from "./pricing";
import { PrivacySection } from "./privacy-section";
import { shotSize } from "./product-shot";
import { Sorted } from "./sorted";
import { Use } from "./use";

const absolute = (path: string) => `${SITE_URL}${path}`;

/**
 * Structured data for the home page: the app itself (free, with its real
 * release) and the FAQ. No ratings or review counts: there are
 * none to report yet, and inventing them is not an option.
 */
function structuredData(dict: Dictionary) {
  const url = absolute(localePath(dict.locale, "/"));
  const hero = dict.locale === "hi" ? "library-hi" : "library";
  const video = launchVideo(dict.locale);
  const offers = [{ "@type": "Offer", name: "Free", price: "0", priceCurrency: "USD" }];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: BRAND.name,
        url: `${SITE_URL}/`,
        inLanguage: ["en", "hi"],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${url}#app`,
        name: BRAND.name,
        description: dict.meta.description,
        url,
        image: absolute(shareCard("home", dict.locale) ?? "/opengraph-image"),
        screenshot: {
          "@type": "ImageObject",
          url: absolute(`/media/product/${hero}-wide-dark-2x.webp`),
          width: shotSize(hero).wide.width * 2,
          height: shotSize(hero).wide.height * 2,
          caption: dict.sorted.alt,
        },
        // The languages of the app itself (the last eight are in beta).
        inLanguage: ["en", "hi", "bn", "mr", "te", "ta", "gu", "kn", "ml", "pa"],
        applicationCategory: "BrowserApplication",
        applicationSubCategory: "Browser extension",
        operatingSystem: "Windows, macOS, Linux, ChromeOS",
        softwareRequirements: `Requires a desktop browser: ${BROWSERS.join(", ")}`,
        softwareVersion: RELEASE.version,
        datePublished: RELEASE.released,
        installUrl: absolute(localePath(dict.locale, "/install")),
        isAccessibleForFree: true,
        offers,
        ...(PUBLISHER_NAME ? { publisher: { "@type": "Organization", name: PUBLISHER_NAME, url: `${SITE_URL}/` } } : {}),
        ...(video
          ? {
              subjectOf: {
                "@type": "VideoObject",
                name: dict.video.label,
                description: dict.meta.description,
                contentUrl: absolute(video.src),
                uploadDate: RELEASE.released,
                ...(video.poster ? { thumbnailUrl: absolute(video.poster) } : {}),
              },
            }
          : {}),
      },
      {
        "@type": "FAQPage",
        "@id": `${url}#faq`,
        inLanguage: LOCALE_META[dict.locale].hreflang,
        mainEntity: dict.faq.items.map((item) => ({
          "@type": "Question",
          name: item.q,
          acceptedAnswer: { "@type": "Answer", text: item.text },
        })),
      },
    ],
  };
}

/**
 * The whole landing page, in one language. English (/) and हिन्दी (/hi) share
 * every section: promise and live search → (video) → sorting → use → what
 * leaves the browser → three steps → price → questions → install. Privacy
 * comes before the steps: people decide on it first.
 */
export function LandingPage({ dict }: { dict: Dictionary }) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData(dict)).replace(/</g, "\\u003c") }}
      />
      <Hero dict={dict} />
      <LaunchVideo t={dict.video} locale={dict.locale} />
      <Sorted t={dict.sorted} locale={dict.locale} />
      <Use t={dict.use} />
      <PrivacySection t={dict.trust} locale={dict.locale} />
      <How t={dict.how} locale={dict.locale} />
      <Pricing t={dict.pricing} />
      <Faq t={dict.faq} />
      <FinalCta dict={dict} />
    </>
  );
}
