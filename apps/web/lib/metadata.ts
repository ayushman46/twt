import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import { BRAND } from "@twtdash/shared";
import { LOCALE_META, LOCALES, languageAlternates, localePath, type Locale, type TranslatedPath } from "./i18n/config";
import type { Dictionary } from "./i18n/types";
import { OG_IMAGE_ALT, SITE_URL } from "./site";

/**
 * The English home card is drawn at build time (lib/og.tsx). The others are
 * prepared (scripts/share-cards.mjs): Satori can't shape Devanagari.
 */
export function shareCard(kind: "home" | "install", locale: Locale): string | null {
  if (kind === "home" && locale === "en") return null;
  const name = `${kind}-${locale}.png`;
  return existsSync(join(process.cwd(), "public", "media", "share", name)) ? `/media/share/${name}` : null;
}

function ogImages(alt: string, card: string | null) {
  return {
    og: [{ url: card ?? "/opengraph-image", width: 1200, height: 630, alt }],
    twitter: [{ url: card ?? "/twitter-image", alt }],
  };
}

/** The page's language, and the other one it can be read in. */
const ogLocales = (locale: Locale, translated: boolean) => ({
  locale: LOCALE_META[locale].ogLocale,
  ...(translated ? { alternateLocale: LOCALES.filter((l) => l !== locale).map((l) => LOCALE_META[l].ogLocale) } : {}),
});

/** Site-wide metadata for a root layout (one per language). */
export function rootMetadata(dict: Dictionary): Metadata {
  const { locale, meta } = dict;
  return {
    metadataBase: new URL(SITE_URL),
    title: { default: meta.title, template: meta.titleTemplate },
    description: meta.description,
    applicationName: BRAND.name,
    keywords: meta.keywords,
    openGraph: {
      type: "website",
      siteName: BRAND.name,
      title: meta.title,
      description: meta.description,
      url: localePath(locale, "/"),
      ...ogLocales(locale, true),
    },
    twitter: { card: "summary_large_image", title: meta.title, description: meta.description },
    formatDetection: { telephone: false, email: false, address: false },
  };
}

/** Home page metadata: canonical + hreflang alternates. */
export function homeMetadata(dict: Dictionary): Metadata {
  const images = ogImages(dict.meta.ogAlt, shareCard("home", dict.locale));
  return {
    alternates: { canonical: localePath(dict.locale, "/"), languages: languageAlternates("/") },
    openGraph: {
      type: "website",
      siteName: BRAND.name,
      title: dict.meta.title,
      description: dict.meta.description,
      url: localePath(dict.locale, "/"),
      ...ogLocales(dict.locale, true),
      images: images.og,
    },
    twitter: { card: "summary_large_image", title: dict.meta.title, description: dict.meta.description, images: images.twitter },
  };
}

/**
 * Metadata for secondary pages. A page that sets `openGraph`/`twitter`
 * replaces the root layout's objects wholesale, so the shared image and site
 * fields are repeated here. Pass `translated` for pages that also exist in
 * the other language so hreflang alternates are emitted.
 */
export function pageMetadata({
  title,
  description,
  path,
  locale = "en",
  translated,
  ogAlt = OG_IMAGE_ALT,
  card = "home",
}: {
  title: string;
  description: string;
  path: string;
  locale?: Locale;
  translated?: Exclude<TranslatedPath, "/">;
  /** Describes the picture that `card` shows, in the page's language. */
  ogAlt?: string;
  card?: "home" | "install";
}): Metadata {
  const fullTitle = `${title} · ${BRAND.name}`;
  const url = localePath(locale, path);
  const images = ogImages(ogAlt, shareCard(card, locale));
  return {
    title,
    description,
    alternates: { canonical: url, ...(translated ? { languages: languageAlternates(translated) } : {}) },
    openGraph: {
      type: "website",
      siteName: BRAND.name,
      ...ogLocales(locale, Boolean(translated)),
      url,
      title: fullTitle,
      description,
      images: images.og,
    },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: images.twitter },
  };
}
