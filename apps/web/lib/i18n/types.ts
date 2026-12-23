import type { ReactNode } from "react";
import type { Locale } from "./config";

/**
 * Copy for the whole marketing site in one language. Server components read
 * it directly; client components only receive the plain-string slices they
 * need (functions and JSX stay on the server).
 */

export type NavLink = { href: string; label: string; hrefLang?: string };

export interface HeaderCopy {
  nav: NavLink[];
  installGuide: NavLink;
  homeAria: string;
  /** Header CTA, short and long (mobile menu). Chosen from `installCta` by components/site/site-shell.tsx. */
  cta: string;
  ctaLong: string;
  openMenu: string;
  closeMenu: string;
  mainNav: string;
  mobileNav: string;
  language: string;
}

/** One of the real dashboard captures in public/media/product (see scripts/capture-product.mjs). */
type BaseShot = "library" | "search" | "category" | "recall" | "shelf";
/** `-hi` captures show the same screen with the interface in Hindi; "india-hi" is the India section's image. */
export type ShotName = BaseShot | `${BaseShot}-hi` | "india-hi";

export interface Dictionary {
  locale: Locale;
  /** Locale for Intl number formatting. */
  numberLocale: string;
  meta: {
    title: string;
    titleTemplate: string;
    description: string;
    keywords: string[];
    ogAlt: string;
    install: { title: string; description: string };
  };
  shell: { skipToContent: string };
  header: Omit<HeaderCopy, "cta" | "ctaLong">;
  /**
   * Install buttons. Until a store listing is live (lib/site.ts storeLive), every
   * CTA is an honest manual download with a short note, never "Add to Chrome".
   */
  installCta: {
    store: { chrome: string; chromeLong: string; firefox: string };
    manual: { chrome: string; chromeShort: string; firefox: string; note: string };
  };
  footer: {
    tagline: string;
    /** "Published by …" line, only when PUBLISHER_NAME is set. */
    publisher?: string;
    columns: Array<{ title: string; links: NavLink[] }>;
    rights: string;
    disclaimer: string;
  };
  hero: {
    /** The one promise. Two short lines on desktop. */
    titleLine1: string;
    titleLine2: string;
    description: string;
    /** Text link next to the primary button. */
    firefox: string;
    badges: string[];
    mobile: { text: string; whatsapp: string; copy: string; copied: string; shareText: string };
    /** Alt text and visible caption for the capture of the real dashboard. */
    shotAlt: string;
    shotCaption: string;
  };
  /** Launch video (public/media/twtdash-launch.mp4). The block is left out while the file is missing. */
  video: { title: string; description: string; play: string; label: string };
  /** The problem, then how twtdash solves it in three steps. */
  problem: {
    title: ReactNode;
    body: string;
    stepsLabel: string;
    steps: Array<{ title: string; body: string }>;
    guide: string;
  };
  /** Benefits, each shown with a real capture. */
  benefits: {
    title: ReactNode;
    description: string;
    items: Array<{ shot: ShotName; title: string; body: (n: number) => string; points: string[]; alt: string }>;
    more: { title: string; items: Array<{ title: string; body: string }> };
  };
  india: {
    title: ReactNode;
    description: string;
    shotAlt: string;
    points: Array<{ title: string; body: (price: string) => string }>;
    languagesLabel: string;
    beta: string;
  };
  /** Privacy and trust: verifiable facts only. */
  trust: {
    title: ReactNode;
    description: string;
    facts: Array<{ title: string; body: ReactNode }>;
    leaves: {
      title: string;
      caption: string;
      columns: [string, string, string];
      rows: Array<{ when: string; what: string; where: string }>;
    };
    release: (version: string, date: string) => string;
    links: { privacy: string; verify: string };
  };
  pricing: {
    title: ReactNode;
    description: string;
    periodLabel: string;
    monthly: string;
    yearly: string;
    currencyLabel: string;
    perMonth: string;
    perYear: string;
    yearlyNote: (perMonth: string) => string;
    monthlyNote: (perYear: string, pct: number) => string;
    free: {
      name: string;
      tagline: string;
      forever: string;
      aiBanner: string;
      aiBannerNote: string;
      features: string[];
    };
    pro: {
      name: string;
      badge: string;
      tagline: string;
      cta: string;
      /** Shown instead of the checkout button while NEXT_PUBLIC_CHECKOUT_URL is unset. */
      soon: string;
      soonNote: string;
      features: string[];
      fine: string;
    };
  };
  faq: {
    title: ReactNode;
    description: ReactNode;
    /** `text` is the same answer as plain text, for FAQPage structured data. */
    items: Array<{ q: string; a: ReactNode; text: string; id?: string }>;
  };
  cta: { title: ReactNode; body: string; footnote: string };
}
