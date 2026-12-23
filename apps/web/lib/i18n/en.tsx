import Link from "next/link";
import { BRAND } from "@twtdash/shared";
import { BROWSERS, CONTACT, PUBLISHER_NAME, SUPPORT_EMAIL, SUPPORT_URL } from "@/lib/site";
import type { Dictionary } from "./types";

const link = "link-inline";
const browsersList = `${BROWSERS.slice(0, -1).join(", ")} or ${BROWSERS.at(-1)}`;

/** Support line: GitHub Issues, plus the private email once lib/site.ts has one. */
const askUs = SUPPORT_EMAIL ? (
  <>
    Ask on{" "}
    <a href={SUPPORT_URL} className={link}>
      {BRAND.supportLabel}
    </a>{" "}
    or email{" "}
    <a href={CONTACT.href} className={link}>
      {CONTACT.label}
    </a>
  </>
) : (
  <>
    Ask on{" "}
    <a href={BRAND.supportUrl} className={link}>
      {BRAND.supportLabel}
    </a>
  </>
);

export const en: Dictionary = {
  locale: "en",
  numberLocale: "en-US",
  meta: {
    title: `${BRAND.name} — Search and organize your X (Twitter) bookmarks`,
    titleTemplate: `%s · ${BRAND.name}`,
    description:
      "twtdash turns your X (Twitter) bookmarks into a fast, sorted, searchable library that stays in your browser. Free, private, in English and Hindi.",
    keywords: [
      "X bookmarks",
      "Twitter bookmarks",
      "bookmark manager",
      "organize X bookmarks",
      "search Twitter bookmarks",
      "export X bookmarks",
      "Hindi bookmark manager",
      "browser extension",
      "local-first",
    ],
    ogAlt: "twtdash: find anything you saved on X. A screenshot of the twtdash library, with saved posts sorted into categories.",
    install: {
      title: "Install",
      description:
        "Install twtdash in Chrome, Edge, Brave, Arc, Opera or Firefox, then run your first sync of your X bookmarks in a couple of clicks.",
    },
  },
  shell: { skipToContent: "Skip to content" },
  header: {
    nav: [
      { href: "/#features", label: "Features" },
      { href: "/#privacy", label: "Privacy" },
      { href: "/#pricing", label: "Pricing" },
      { href: "/#faq", label: "FAQ" },
    ],
    installGuide: { href: "/install", label: "Install guide" },
    homeAria: "twtdash home",
    openMenu: "Open menu",
    closeMenu: "Close menu",
    mainNav: "Main",
    mobileNav: "Mobile",
    language: "Language",
  },
  installCta: {
    store: { chrome: "Add to Chrome", chromeLong: "Add to Chrome — it’s free", firefox: "Add to Firefox" },
    manual: {
      chrome: "Download for Chrome",
      chromeShort: "Download for Chrome",
      firefox: "Download for Firefox",
      note: "Manual install · 2 minutes",
    },
  },
  footer: {
    tagline: BRAND.tagline,
    publisher: PUBLISHER_NAME ? `twtdash is published by ${PUBLISHER_NAME}.` : undefined,
    columns: [
      {
        title: "Product",
        links: [
          { href: "/#features", label: "Features" },
          { href: "/#india", label: "Made for India" },
          { href: "/#pricing", label: "Pricing" },
          { href: "/#faq", label: "FAQ" },
        ],
      },
      {
        title: "Get started",
        links: [
          { href: "/install", label: "Install" },
          { href: "/install#first-sync", label: "First sync" },
          { href: "/hi", label: "हिन्दी में देखें", hrefLang: "hi" },
          { href: SUPPORT_URL, label: "Contact" },
        ],
      },
      {
        title: "Legal",
        links: [
          { href: "/privacy", label: "Privacy" },
          { href: "/terms", label: "Terms" },
        ],
      },
    ],
    rights: `© 2026 ${PUBLISHER_NAME || BRAND.name}. All rights reserved.`,
    disclaimer: "twtdash is not affiliated with or endorsed by X Corp.",
  },
  hero: {
    titleLine1: "Find anything",
    titleLine2: "you saved on X.",
    description:
      "twtdash turns your X bookmarks into a library that is sorted for you and searchable in seconds. It lives in your browser, and it’s free.",
    firefox: "Get it for Firefox (temporary add-on: reload it after each restart)",
    badges: ["Free forever", "No account", "Stays in your browser", "English and हिन्दी"],
    mobile: {
      text: "On your phone? twtdash runs in desktop browsers. Send yourself the link.",
      whatsapp: "WhatsApp",
      copy: "Copy link",
      copied: "Link copied",
      shareText: "twtdash: sort and search all your X bookmarks. Install it on your laptop:",
    },
    shotAlt:
      "The twtdash library: a sidebar with All bookmarks, Unread, Starred, Recall, Shelf and a list of categories, a search bar, and a grid of saved posts, each labelled with its category.",
    shotCaption: "The real twtdash dashboard, shown with sample posts.",
  },
  video: {
    title: "See it in action",
    description: "The 25-second launch film, cut from the real dashboard. It plays without sound until you turn it on.",
    play: "Play the film",
    label: "twtdash launch video",
  },
  problem: {
    title: "You saved it for later. Later never came.",
    body: "A thread for the weekend, a tool to try, a job to apply for. On X they all land in one long list, and the one you need is always a few hundred posts down. twtdash turns that list into a library.",
    stepsLabel: "How it works",
    steps: [
      {
        title: "Install it",
        body: `Add twtdash to ${browsersList}. There’s no account to create.`,
      },
      {
        title: "Sync once",
        body: "Click Sync bookmarks. twtdash opens your X bookmarks and scrolls through them for you. It never asks for your X password.",
      },
      {
        title: "Find anything",
        body: "Every post is sorted and searchable, and new bookmarks show up as you save them.",
      },
    ],
    guide: "See the install guide",
  },
  benefits: {
    title: "A library, not a list",
    description: "Four things you can do an hour from now that you can’t do on X today.",
    items: [
      {
        shot: "search",
        title: "Find it in seconds",
        body: () =>
          "Type a few words and twtdash searches the full text of everything you’ve saved, as you type. Remember only who posted it, or that it had a video? That works too.",
        points: ["Filter by author, date, likes or language", "Only posts with links, images, video or threads", "Ctrl/⌘ K jumps to anything"],
        alt: "twtdash search: a query typed into the search bar, filter chips for Images, Videos, Links, Threads and Long reads, and the matching posts with the search words highlighted.",
      },
      {
        shot: "category",
        title: "Sorted before you ask",
        body: (n) =>
          `Every post is filed into one of ${n} categories on your device, from AI and Programming to Finance and Sports. There’s nothing to set up.`,
        points: ["Add your own categories with your own keywords", "X Premium folders come in as collections", "Tags, stars, notes and archive"],
        alt: "The AI & ML category in twtdash: saved posts about AI in a two-column grid, each with its tags and like counts.",
      },
      {
        shot: "recall",
        title: "Actually read what you saved",
        body: () =>
          "Recall brings a few saved posts back each day and spaces them out, so the good ones stick. It takes about five minutes.",
        points: ["Rate each post: again, good or mastered", "See what’s coming up this week", "A key for every action"],
        alt: "twtdash Recall: today’s first saved post shown large, with its author, date and picture, and a progress bar that reads 1 of 10.",
      },
      {
        shot: "shelf",
        title: "Every link, already pulled out",
        body: () =>
          "The repos, papers, videos, courses, books and tools inside your bookmarks, found on your device and collected in one place.",
        points: ["Grouped by type, with counts", "See which posts shared each link", "Export the whole list"],
        alt: "twtdash Shelf: the links found inside saved posts, with a count of links and posts, tabs for articles, books, apps and tools, code, research, courses and videos, a search box and an Export button.",
      },
    ],
    more: {
      title: "Also included, also free",
      items: [
        { title: "Real-time capture", body: "Bookmark a post on X and it’s in twtdash right away." },
        { title: "Four ways to browse", body: "Cards, list, table or a media gallery. Quick even with 10,000+ posts." },
        { title: "Insights", body: "What you save, when you save it, and who you save most." },
        { title: "Export", body: "Markdown, CSV or JSON, for Obsidian, Notion or a spreadsheet." },
        { title: "Ask your bookmarks", body: "Optional AI: ask a question, get an answer from your own saved posts, with sources." },
        { title: "Wrapped", body: "Your year in bookmarks, as a story you can share." },
      ],
    },
  },
  india: {
    title: "Made for how India uses X",
    description: "Your language, your numbers and your budget.",
    shotAlt:
      "twtdash with the interface in Hindi, showing saved posts written in Hindi: an IPL post filed under Sports and a UPSC post under Learning, with counts such as 8.6 हज़ार and 4.6 लाख.",
    points: [
      { title: "The whole app in हिन्दी", body: () => "Every screen, menu and message. Eight more Indian languages are in beta." },
      { title: "Understands Hinglish", body: () => "Sorting reads Hindi, Hinglish and English, so a cricket post lands in Sports, not Other." },
      { title: "Lakh and crore", body: () => "Counts read the way you say them, in thousands, lakh and crore." },
      { title: "Search by voice", body: () => "Tap the mic and say what you’re looking for, in Hindi or English." },
      { title: "Priced in rupees", body: (price) => `Free forever. Pro, if you ever want it, is ${price} a month.` },
    ],
    languagesLabel: "Languages",
    beta: "beta",
  },
  trust: {
    title: "Private by default: your library stays in your browser",
    description: "No account, no cloud copy, nothing to sell. Posts leave your browser only if you turn on AI or voice search, and the table below lists exactly what goes where.",
    facts: [
      {
        title: "Stored on your device",
        body: "Your library lives in your browser’s own storage. No twtdash server holds a copy, so we can’t read it or lose it.",
      },
      { title: "No account, no analytics, no ads", body: "Not in the extension, and not on this website." },
      { title: "Never asks for your X password", body: "It works with the X tab you’re already signed in to. No X API key either." },
      {
        title: "Runs only on x.com",
        body: (
          <>
            The extension reads pages on x.com and twitter.com, and nowhere else.{" "}
            <Link href="/privacy#permissions" className={link}>
              Every permission, in plain words
            </Link>
            .
          </>
        ),
      },
      {
        title: "A download you can check",
        body: (
          <>
            Each file has a SHA-256 checksum on the{" "}
            <Link href="/install#verify" className={link}>
              install page
            </Link>
            , so you can confirm it’s the one we published.
          </>
        ),
      },
      {
        title: "Leave whenever you like",
        body: "Export everything as Markdown, CSV or JSON. Remove the extension and your library is gone from the device.",
      },
    ],
    leaves: {
      title: "What leaves your device",
      caption: "Everything twtdash ever sends over the internet, and when.",
      columns: ["When", "What is sent", "Where it goes"],
      rows: [
        { when: "By default", what: "Nothing from your library", where: "Nowhere" },
        { when: "Once a day", what: "A request for the latest version number. It carries nothing about you.", where: "This website" },
        {
          when: "If you turn on AI with your own free NVIDIA key",
          what: "For the posts being sorted or asked about: their text, author, links and link titles, any quoted post, media descriptions, and your category names",
          where: "NVIDIA, straight from your browser",
        },
        {
          when: "If you use Pro",
          what: "The same post details, with your license key",
          where: "NVIDIA, through the twtdash API, which doesn’t store them",
        },
        { when: "If you use voice search", what: "Your voice, while you speak", where: "Your browser’s own speech service" },
      ],
    },
    release: (version, date) => `Current release: twtdash ${version}, published ${date}.`,
    links: { privacy: "Read the privacy policy", verify: "Verify your download" },
  },
  pricing: {
    title: "Free forever. Pro only if you want AI without the setup.",
    description:
      "Everything in twtdash is free, including AI with your own free NVIDIA key. Pro adds hosted AI, so you never have to manage a key.",
    periodLabel: "Billing period",
    monthly: "Monthly",
    yearly: "Yearly",
    currencyLabel: "Currency",
    perMonth: "/ month",
    perYear: "/ year",
    yearlyNote: (perMonth) => `That’s ${perMonth}/month, billed yearly`,
    monthlyNote: (perYear, pct) => `Or ${perYear}/year and save ${pct}%`,
    free: {
      name: "Free",
      tagline: "For everyone who bookmarks on X.",
      forever: "forever",
      aiBanner: "Includes AI with your free NVIDIA key",
      aiBannerNote: "Ask, AI sorting and summaries. No credit card.",
      features: [
        "Unlimited bookmarks, synced in one click",
        "Search, categories, tags and collections",
        "Recall, Shelf, Insights and Wrapped",
        "Export to Markdown, CSV or JSON",
        "English, हिन्दी and 8 Indian languages (beta)",
        "AI sorting, summaries and Ask with your own NVIDIA key",
      ],
    },
    pro: {
      name: "Pro",
      badge: "No API key needed",
      tagline: "Hosted AI, zero setup.",
      cta: "Get twtdash Pro",
      soon: "Pro checkout opens soon",
      soonNote: "Pro isn’t on sale yet. Everything in Free works today, including AI with your own free NVIDIA key.",
      features: [
        "Everything in Free",
        "Hosted AI, with no key to create or manage",
        "AI sorting, auto-tags and one-line summaries",
        "Ask your bookmarks without a key",
        "Priority support",
        "Early access to new features",
      ],
      fine: "When checkout opens: your license key will arrive by email, and you paste it into twtdash to unlock Pro. Cancel anytime; refunds within 14 days.",
    },
  },
  faq: {
    title: "Questions and answers",
    description: <>Can’t find what you need? {askUs}.</>,
    items: [
      {
        q: "Is twtdash safe to use?",
        text: "Yes. twtdash only runs on x.com and twitter.com. There it reads the posts X loads for you, and saves only the ones you bookmark (or like, if you turn that on), on your device. No twtdash server holds your library, there are no analytics or ads, and AI features stay off until you turn them on. Every permission is explained in plain words on the privacy page.",
        a: (
          <>
            Yes. twtdash only runs on x.com and twitter.com. There it reads the posts X loads for you, and saves only the
            ones you bookmark (or like, if you turn that on), on your device. No twtdash server holds your library, there are
            no analytics or ads, and AI features stay off until you turn them on. Every permission is{" "}
            <Link href="/privacy#permissions" className={link}>
              explained in plain words
            </Link>
            .
          </>
        ),
      },
      {
        q: "Does it need my X password?",
        text: "No. twtdash never asks for your X password, an X API key or any other login. It works with the X session you already have in your browser: if you can see your bookmarks on x.com, twtdash can sync them.",
        a: (
          <>
            No. twtdash never asks for your X password, an X API key or any other login. It works with the X session you
            already have in your browser: if you can see your bookmarks on x.com, twtdash can sync them.
          </>
        ),
      },
      {
        q: "Where is my data stored?",
        text: "In your browser’s own storage (IndexedDB), on your device. Nothing is uploaded to twtdash. Because your library is local, removing the extension deletes it, so export a backup first if you want to keep it.",
        a: (
          <>
            In your browser’s own storage (IndexedDB), on your device. Nothing is uploaded to twtdash. Because your library is
            local, removing the extension deletes it, so export a backup first if you want to keep it. Details are in the{" "}
            <Link href="/privacy" className={link}>
              privacy policy
            </Link>
            .
          </>
        ),
      },
      {
        id: "languages",
        q: "Does twtdash work in Hindi and other Indian languages?",
        text: "Yes. The whole extension is available in English and Hindi, with Bengali, Marathi, Telugu, Tamil, Gujarati, Kannada, Malayalam and Punjabi in beta. Sorting understands Hindi and Hinglish posts, you can search by voice, and counts use lakh and crore. This site is also available in Hindi.",
        a: (
          <>
            Yes. The whole extension is available in English and हिन्दी, with বাংলা, मराठी, తెలుగు, தமிழ், ગુજરાતી, ಕನ್ನಡ,
            മലയാളം and ਪੰਜਾਬੀ in beta. Sorting understands Hindi and Hinglish posts, you can search by voice, and counts use
            lakh and crore. This site is also available{" "}
            <a href="/hi" hrefLang="hi" lang="hi" className={link}>
              in हिन्दी
            </a>
            .
          </>
        ),
      },
      {
        id: "mobile",
        q: "Can I use it on my phone?",
        text: "Not today. twtdash is an extension for desktop browsers: Chrome, Edge, Brave, Arc, Opera and Firefox on your laptop or PC. Open this page on your computer to install it. Posts you bookmark in the X app on your phone show up there too.",
        a: (
          <>
            Not today. twtdash is an extension for desktop browsers: Chrome, Edge, Brave, Arc, Opera and Firefox on your
            laptop or PC. Open this page on your computer to install it. Posts you bookmark in the X app on your phone show up
            there too.
          </>
        ),
      },
      {
        id: "nvidia-key",
        q: "Is the AI really free? How do I get an NVIDIA key?",
        text: "Yes. twtdash works fully without AI. If you want AI sorting, summaries and Ask, they are free with your own NVIDIA API key, which takes about a minute to create and needs no credit card: sign in at build.nvidia.com, open any model, click Get API Key, then paste the key into twtdash under Settings, AI features. Requests then go straight from your browser to NVIDIA.",
        a: (
          <>
            Yes. twtdash works fully without AI. If you want AI sorting, summaries and Ask, they are free with your own NVIDIA
            API key. It takes about a minute and needs no credit card:
            <span className="mt-3 block">
              <strong className="font-medium text-fg-2">1.</strong> Go to{" "}
              <a href="https://build.nvidia.com" className={link} rel="noopener">
                build.nvidia.com
              </a>{" "}
              and sign in with a free NVIDIA account.
            </span>
            <span className="mt-1.5 block">
              <strong className="font-medium text-fg-2">2.</strong> Open any model and click{" "}
              <strong className="font-medium text-fg-2">Get API Key</strong>. Copy the key. It starts with{" "}
              <code className="font-mono text-fg-2">nvapi-</code>.
            </span>
            <span className="mt-1.5 block">
              <strong className="font-medium text-fg-2">3.</strong> In twtdash, open{" "}
              <strong className="font-medium text-fg-2">Settings → AI features</strong>, choose{" "}
              <strong className="font-medium text-fg-2">Free NVIDIA key</strong> and paste it.
            </span>
            <span className="mt-3 block">
              Requests then go straight from your browser to NVIDIA. Pro is for people who would rather not manage a key.
            </span>
          </>
        ),
      },
      {
        q: "What happens if X changes its website?",
        text: "X updates its site from time to time. twtdash reads X’s own page data rather than what is drawn on screen, which keeps it resilient. When something does change, we publish an update on the install page and the extension tells you when one is available. Everything you have already synced stays safe in your browser.",
        a: (
          <>
            X updates its site from time to time. twtdash reads X’s own page data rather than what’s drawn on screen, which
            keeps it resilient. When something does change, we publish an update on the{" "}
            <Link href="/install#update" className={link}>
              install page
            </Link>{" "}
            and the extension tells you when one is available. Everything you’ve already synced stays safe in your browser.
          </>
        ),
      },
      {
        q: "What is the refund policy for Pro?",
        text: "If Pro isn’t right for you, contact us within 14 days of your purchase for a full refund. You can cancel anytime and keep Pro until the end of the period you have paid for.",
        a: (
          <>
            If Pro isn’t right for you, contact us {CONTACT.kind === "email" ? "at" : "on"}{" "}
            <a href={CONTACT.href} className={link}>
              {CONTACT.label}
            </a>{" "}
            within 14 days of your purchase for a full refund. You can cancel anytime and keep Pro until the end of the period
            you’ve paid for.
          </>
        ),
      },
    ],
  },
  cta: {
    title: "Stop losing good posts in a long list",
    body: "Install twtdash, sync once, and everything you’ve ever bookmarked is sorted, searchable and yours.",
    footnote: "Free forever · No account · Stays in your browser",
  },
};
