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
  /** Header CTA. Chosen from `installCta` by components/site/site-shell.tsx. */
  cta: ReactNode;
  /** The same button on the install guide, where it downloads in every browser. */
  download: ReactNode;
  openMenu: string;
  closeMenu: string;
  mainNav: string;
  mobileNav: string;
  language: string;
}

/** Copy for the live search on the home page (components/landing/live-search.tsx). Plain strings: it is a client component. */
export interface DemoCopy {
  /** What is typed in the box before the visitor touches it. */
  initial: string;
  label: string;
  placeholder: string;
  clear: string;
  tryLabel: string;
  /** The first three are also offered when nothing matches. */
  suggestions: string[];
  categories: string;
  all: string;
  /** {n}, {total} and {words} are filled in by the component. */
  count: string;
  also: string;
  /** After the count instead of `also`, for the words in `meanings`: {word} and {meaning}. */
  means: string;
  meanings: Record<string, string>;
  /** Under the count when no post has every word that was typed. */
  partial: string;
  /** Small screens show three posts until this is tapped. {n} is the number of posts. */
  showAll: string;
  /** {query} is what was typed. */
  none: string;
  noneHint: string;
  /** The posts could not be fetched. */
  failed: string;
  caption: string;
}

/** One of the real dashboard captures in public/media/product (see scripts/product-shots.mjs). */
type BaseShot = "library" | "recall" | "shelf";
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
  header: Omit<HeaderCopy, "cta" | "download">;
  /** For browsers that can't keep twtdash (components/site/browser-notice.tsx). */
  browser: { firefox: string; safari: string };
  /**
   * Install buttons. Until a store listing is live (lib/site.ts storeLive), every
   * CTA is an honest manual download with a short note, never "Add to Chrome".
   */
  installCta: {
    store: { chrome: string; chromeLong: string; firefox: string };
    manual: { chrome: string; chromeShort: string; edge: string; edgeShort: string; guide: string; note: string };
  };
  footer: {
    tagline: string;
    /** "Made by …" line, only when PUBLISHER_NAME is set. */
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
    /** Text link under the primary button. */
    firefox: string;
    otherBrowsers: string;
    /** The same, for someone in Edge. */
    otherBrowsersEdge: string;
  };
  demo: DemoCopy;
  /** Phones can't install the extension: their primary action sends the link to a computer. */
  send: { text: string; cta: string; subject: string; whatsapp: string; copy: string; copied: string; whatsappLong: string; here: string; shareText: string; onComputer: string };
  /** Launch video (public/media/twtdash-launch.mp4). The block is left out while the file is missing. */
  video: { title: string; description: string; play: string; label: string };
  problem: { title: ReactNode; body: string };
  /** The three real steps, with how long each one takes. */
  how: { title: ReactNode; steps: Array<{ title: string; body: string; time: string }>; guide: string };
  /** What twtdash adds to X's bookmarks page, each shown with a real capture. */
  features: {
    title: ReactNode;
    library: { title: string; body: (n: number) => string; alt: string };
    pair: Array<{ shot: ShotName; title: string; body: string; alt: string }>;
    more: { title: string; items: Array<{ title: string; body: string }> };
  };
  india: {
    title: ReactNode;
    description: string;
    typed: string;
    found: string;
    /** Real results from the live search's posts (by id in components/landing/demo/posts.ts). */
    examples: Array<{ query: string; lang: string; post: string }>;
    shotAlt: string;
    points: Array<{ title: string; body: (price: string) => string }>;
    languagesLabel: string;
    beta: string;
  };
  /** Privacy and trust: verifiable facts only. */
  trust: {
    title: ReactNode;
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
  cta: { title: ReactNode; body: string };
}
