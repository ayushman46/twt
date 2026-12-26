import { BRAND } from "@twtdash/shared";

/** Public, build-time configuration (NEXT_PUBLIC_* values are inlined at build). */

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || BRAND.website).replace(/\/+$/, "");

/**
 * Pro checkout (LemonSqueezy). Empty until NEXT_PUBLIC_CHECKOUT_URL is set:
 * the pricing card then shows "Pro checkout opens soon" instead of a button
 * that links nowhere. It also needs a SUPPORT_EMAIL (below).
 */
const CHECKOUT = process.env.NEXT_PUBLIC_CHECKOUT_URL?.trim() || "";

export const CHROME_STORE_URL = process.env.NEXT_PUBLIC_CHROME_STORE_URL?.trim() || "";
export const FIREFOX_ADDON_URL = process.env.NEXT_PUBLIC_FIREFOX_ADDON_URL?.trim() || "";

export const DOWNLOADS = {
  chrome: "/downloads/twtdash-chrome.zip",
  firefox: "/downloads/twtdash-firefox.zip",
} as const;

export const SUPPORT_URL = BRAND.supportUrl;
export const SUPPORT_LABEL = BRAND.supportUrl.replace(/^https?:\/\//, "");

/* -------------------------------------------------------------------------- */
/* Publisher and support details: PLACEHOLDERS FOR THE OWNER TO FILL IN        */
/* -------------------------------------------------------------------------- */
/*
 * Leave a value as "" until it is real. Nothing on the site invents these:
 * each one is rendered only when it is set, and the pages fall back to the
 * public GitHub Issues channel when it is empty.
 */

/** Legal name of the person or business that publishes twtdash, e.g. as on an invoice. */
export const PUBLISHER_NAME = "";

/** A private inbox for support and privacy requests (people shouldn't have to post personal details on GitHub). */
export const SUPPORT_EMAIL = "";

/** Grievance contact for India's DPDP Act 2023: the person who answers privacy complaints. */
export const GRIEVANCE_OFFICER: { name: string; email: string } = { name: "", email: "" };

/** Where to send a private request: the support email when set, else the public issue tracker. */
export const CONTACT = SUPPORT_EMAIL
  ? ({ kind: "email", href: `mailto:${SUPPORT_EMAIL}`, label: SUPPORT_EMAIL } as const)
  : ({ kind: "issues", href: SUPPORT_URL, label: BRAND.supportLabel } as const);

/** What everybody must know before writing on GitHub Issues. */
export const ISSUES_ARE_PUBLIC = {
  en: `GitHub Issues is public. Don’t post a license key, order number, email address or the details of a security problem there: ${
    SUPPORT_EMAIL ? "email us instead." : "open an issue that only asks for a private contact."
  }`,
  hi: `GitHub Issues सबको दिखता है। वहां लाइसेंस key, ऑर्डर नंबर, ईमेल पता या सुरक्षा की किसी कमी का ब्योरा न लिखें: ${
    SUPPORT_EMAIL ? "इसके लिए हमें ईमेल करें।" : "बस इतना लिखें कि आपको निजी तौर पर बात करनी है।"
  }`,
};

/** The same, to put right after a CONTACT link. Empty once CONTACT is a private inbox. */
export const contactNote = (locale: "en" | "hi") => (CONTACT.kind === "issues" ? ` ${ISSUES_ARE_PUBLIC[locale]}` : "");

/** How to report a security problem: the repository's SECURITY.md, as GitHub shows it. */
export const SECURITY_URL = `${BRAND.repoUrl}/security/policy`;

/**
 * Checkout links, empty until Pro can be sold. Buyers need a private place to
 * ask for a refund, so a checkout address without a SUPPORT_EMAIL opens nothing.
 */
export const CHECKOUT_URL = SUPPORT_EMAIL ? CHECKOUT : "";

/** Checkout for Indian visitors paying in rupees (falls back to the default checkout). */
export const CHECKOUT_URL_INR = SUPPORT_EMAIL ? process.env.NEXT_PUBLIC_CHECKOUT_URL_INR?.trim() || CHECKOUT : "";

/** True when Pro can actually be bought from the site. */
export const CHECKOUT_LIVE = Boolean(CHECKOUT_URL || CHECKOUT_URL_INR);

/* -------------------------------------------------------------------------- */

export const LEGAL_EFFECTIVE_DATE = "December 26, 2026";
/** ISO date the privacy policy and terms were last changed (for <time dateTime>). */
export const LEGAL_EFFECTIVE_ISO = "2026-12-26";

export const BROWSERS = ["Chrome", "Edge", "Brave", "Arc", "Opera", "Firefox"] as const;

export const OG_IMAGE_ALT = "twtdash: find anything you saved on X. A search for “learn” over saved posts, with the matching words highlighted.";

/** Store listings are live: install CTAs say "Add to Chrome"; otherwise they are honest manual downloads. */
export function storeLive(browser: "chrome" | "firefox"): boolean {
  return Boolean(browser === "chrome" ? CHROME_STORE_URL : FIREFOX_ADDON_URL);
}

/** Install CTA target for a locale: the store listing when live, else that language's install guide, which starts the Chrome download (components/install/auto-download.tsx). */
export function installHref(browser: "chrome" | "firefox", locale: "en" | "hi" = "en"): string {
  const store = browser === "chrome" ? CHROME_STORE_URL : FIREFOX_ADDON_URL;
  return store || `${locale === "hi" ? "/hi" : ""}/install${browser === "chrome" ? "?start=chrome" : ""}#${browser}`;
}
