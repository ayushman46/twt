import { BRAND, PRICING } from "@twtdash/shared";
import { LOCALE_META, localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { launchVideo } from "@/lib/launch-video";
import { RELEASE } from "@/lib/release";
import { BROWSERS, PUBLISHER_NAME, SITE_URL } from "@/lib/site";
import { Faq } from "./faq";
import { Features } from "./features";
import { FinalCta } from "./final-cta";
import { Hero } from "./hero";
import { How } from "./how";
import { India } from "./india";
import { LaunchVideo } from "./launch-video";
import { Pricing } from "./pricing";
import { PrivacySection } from "./privacy-section";
import { Problem } from "./problem";
import { shotSize } from "./product-shot";

const absolute = (path: string) => `${SITE_URL}${path}`;

/**
 * Structured data for the home page: the app itself (with its real price
 * points and release) and the FAQ. No ratings or review counts: there are
 * none to report yet, and inventing them is not an option.
 */
function structuredData(dict: Dictionary) {
  const url = absolute(localePath(dict.locale, "/"));
  const hero = dict.locale === "hi" ? "library-hi" : "library";
  const video = launchVideo(dict.locale);
  const offers = [
    { "@type": "Offer", name: "Free", price: "0", priceCurrency: "INR" },
    { "@type": "Offer", name: "Free", price: "0", priceCurrency: "USD" },
    { "@type": "Offer", name: "Pro (monthly, India)", price: String(PRICING.inr.monthly), priceCurrency: "INR", eligibleRegion: "IN" },
    { "@type": "Offer", name: "Pro (yearly, India)", price: String(PRICING.inr.yearly), priceCurrency: "INR", eligibleRegion: "IN" },
    { "@type": "Offer", name: "Pro (monthly)", price: String(PRICING.pro.monthly), priceCurrency: "USD" },
    { "@type": "Offer", name: "Pro (yearly)", price: String(PRICING.pro.yearly), priceCurrency: "USD" },
  ];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: BRAND.name,
        url: `${SITE_URL}/`,
        inLanguage: ["en-IN", "hi-IN"],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${url}#app`,
        name: BRAND.name,
        description: dict.meta.description,
        url,
        image: absolute("/opengraph-image"),
        screenshot: {
          "@type": "ImageObject",
          url: absolute(`/media/product/${hero}-wide-dark-2x.webp`),
          width: shotSize(hero).wide.width * 2,
          height: shotSize(hero).wide.height * 2,
          caption: dict.features.library.alt,
        },
        inLanguage: LOCALE_META[dict.locale].hreflang,
        availableLanguage: ["en", "hi", "bn", "mr", "te", "ta", "gu", "kn", "ml", "pa"],
        applicationCategory: "BrowserApplication",
        applicationSubCategory: "Browser extension",
        operatingSystem: "Windows, macOS, Linux, ChromeOS",
        browserRequirements: `Requires a desktop browser: ${BROWSERS.join(", ")}`,
        softwareVersion: RELEASE.version,
        datePublished: RELEASE.released,
        downloadUrl: absolute(localePath(dict.locale, "/install")),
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
 * every section: promise and live search → (video) → problem, with the library as
 * the answer → what X lacks → India → three steps → privacy table →
 * pricing → FAQ → install.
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
      <Problem t={dict.problem} library={dict.features.library} locale={dict.locale} />
      <Features t={dict.features} />
      <India t={dict.india} numberLocale={dict.numberLocale} />
      <How t={dict.how} locale={dict.locale} />
      <PrivacySection t={dict.trust} locale={dict.locale} />
      <Pricing dict={dict} />
      <Faq t={dict.faq} />
      <FinalCta dict={dict} />
    </>
  );
}
