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
  /**
   * Half-memories, and the search each one makes. Every search finds one post, the one described: tests/demo-search.mjs
   * and tests/unit/site.test.mjs hold them to that. `note` is shown under that post. The first three are also offered
   * when nothing matches.
   */
  suggestions: Array<{ label: string; query: string; note?: string }>;
  categories: string;
  all: string;
  /** {n}, {total} and {words} are filled in by the component. */
  count: string;
  also: string;
  /** Under the count when no post has every word that was typed. */
  partial: string;
  /** Small screens show three posts until this is tapped. {n} is the number of posts. */
  showAll: string;
  /** {query} is what was typed. */
  none: string;
  noneHint: string;
  /** The posts could not be fetched. */
  failed: string;
  /** Above the box: an invitation, and what the visitor is looking at. */
  caption: string;
}

/** One of the real dashboard captures in public/media/product (see scripts/product-shots.mjs). */
type BaseShot = "library" | "recall" | "shelf";
/** `-hi` captures show the same screen with the interface in Hindi. */
export type ShotName = BaseShot | `${BaseShot}-hi`;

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
    install: { title: string; description: string; ogAlt: string };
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
    /** Under the search: the first doubt most people have, answered before they scroll. The link opens at the FAQ. */
    enough: { text: string; link: string };
  };
  /**
   * What has and has not been shown about sync, and what to do about it. Next to the first install button and on the
   * install guide: people read it before they decide, not after.
   */
  syncStatus: { text: string; link: string };
  demo: DemoCopy;
  /** Phones can't install the extension: their primary action sends the link to a computer. `note` is the home page's, next to the live search. */
  send: { text: string; note: string; byHand: string; cta: string; subject: string; email: string; copy: string; copied: string; copyFailed: string; here: string; shareText: string; onComputer: string };
  /** Launch video (public/media/twtdash-launch.mp4). The block is left out while the file is missing. */
  video: { title: string; description: string; play: string; label: string };
  /** The library picture: posts sorted into topics. */
  sorted: { title: ReactNode; body: string; alt: string };
  /** What people do with a library: two things shown with a real capture, the rest in the description. */
  use: { title: ReactNode; description: string; items: Array<{ title: string; body: string; shot: ShotName; alt: string }> };
  /** The three real steps, without promising how long they take. */
  how: { title: ReactNode; steps: Array<{ title: string; body: string }>; guide: string };
  /** Privacy and trust: verifiable facts only. */
  trust: {
    title: ReactNode;
    description: string;
    leaves: {
      title: string;
      caption: string;
      columns: [string, string, string];
      rows: Array<{ when: string; what: string; where: string }>;
      /** Phones: the line that opens the rows about things one has to use first. */
      more: (n: number) => string;
    };
    /** What a sceptic can check without us. {version} and {date} come from the release. */
    check: { title: string; privacy: string } & Record<"source" | "permissions" | "tests" | "download", { link: string; body: string }>;
  };
  pricing: {
    title: ReactNode;
    description: string;
    /** The limits, said before the questions: what someone would otherwise find out after installing. */
    limits: string[];
  };
  faq: {
    title: ReactNode;
    description: ReactNode;
    /** `a` is only given when the answer has a link in it; `text` is the same answer as plain text, for FAQPage structured data too. */
    items: Array<{ id: string; q: string; text: string; a?: ReactNode }>;
  };
  cta: { title: ReactNode; body: string };
}
