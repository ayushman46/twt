import type { MetadataRoute } from "next";
import { languageAlternates, localePath, type TranslatedPath } from "@/lib/i18n/config";
import { RELEASE } from "@/lib/release";
import { LEGAL_EFFECTIVE_ISO, SITE_URL } from "@/lib/site";

const absolute = (path: string) => `${SITE_URL}${path}`;

/** hreflang alternates (en-IN, hi-IN, x-default) for a page that exists in both languages. */
function languages(path: TranslatedPath) {
  return Object.fromEntries(Object.entries(languageAlternates(path)).map(([lang, href]) => [lang, absolute(href)]));
}

export default function sitemap(): MetadataRoute.Sitemap {
  // The product pages change with each release; the legal pages on their effective date.
  const released = new Date(RELEASE.released);
  const legal = new Date(LEGAL_EFFECTIVE_ISO);
  // Pages that exist in English and हिन्दी: list both, each with the full set of alternates.
  const translated = [
    { path: "/" as const, changeFrequency: "weekly" as const, priority: 1, lastModified: released },
    { path: "/install" as const, changeFrequency: "monthly" as const, priority: 0.8, lastModified: released },
    { path: "/privacy" as const, changeFrequency: "yearly" as const, priority: 0.4, lastModified: legal },
  ].flatMap(({ path, changeFrequency, priority, lastModified }) =>
    (["en", "hi"] as const).map((locale) => ({
      url: absolute(localePath(locale, path)),
      lastModified,
      changeFrequency,
      priority,
      alternates: { languages: languages(path) },
    })),
  );
  return [
    ...translated,
    { url: absolute("/terms"), lastModified: legal, changeFrequency: "yearly", priority: 0.4 },
  ];
}
