import { BRAND } from "@twtdash/shared";
import { CONTACT, OG_IMAGE_ALT, PUBLISHER_NAME, SUPPORT_EMAIL, SUPPORT_URL } from "@/lib/site";
import type { Dictionary } from "./types";

const link = "link-inline";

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
    title: `${BRAND.name}: your X bookmarks, sorted and searchable`,
    titleTemplate: `%s · ${BRAND.name}`,
    description:
      "A free browser extension that turns your X (Twitter) bookmarks into a library: sorted by topic, searchable, and kept in your own browser.",
    keywords: [
      "X bookmarks",
      "Twitter bookmarks",
      "bookmark manager",
      "organize X bookmarks",
      "search Twitter bookmarks",
      "export X bookmarks",
      "browser extension",
      "local-first",
    ],
    ogAlt: OG_IMAGE_ALT,
    install: {
      title: "Install in Chrome, Edge, Brave or Firefox",
      description:
        "Install twtdash from a zip, step by step with pictures: Chrome, Edge, Brave, Arc, Opera or Firefox. Then look around with sample posts, or sync your X bookmarks.",
      ogAlt: "Install twtdash. On a computer, in Chrome, Edge, Brave, Arc, Opera or Firefox.",
    },
  },
  shell: { skipToContent: "Skip to content" },
  header: {
    nav: [
      { href: "/#features", label: "Features" },
      { href: "/#privacy", label: "Privacy" },
      { href: "/#how", label: "How it works" },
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
  browser: {
    firefox: "You’re in Firefox, which removes twtdash at every restart. For daily use, open this page in Chrome or Edge.",
    safari: "twtdash doesn’t run in Safari. Open this page in Chrome or Edge.",
  },
  installCta: {
    store: { chrome: "Add to Chrome", chromeLong: "Add to Chrome — it’s free", firefox: "Add to Firefox" },
    manual: {
      chrome: "Download for Chrome",
      chromeShort: "Download for Chrome",
      edge: "Download for Edge",
      edgeShort: "Download for Edge",
      guide: "Install on Chrome",
      note: "You install it by hand, from a zip.",
    },
  },
  footer: {
    tagline: BRAND.tagline,
    publisher: PUBLISHER_NAME ? `Made by ${PUBLISHER_NAME}` : undefined,
    columns: [
      {
        title: "Product",
        links: [
          { href: "/#features", label: "Features" },
          { href: "/#how", label: "How it works" },
          { href: "/#faq", label: "FAQ" },
        ],
      },
      {
        title: "Get started",
        links: [
          { href: "/install", label: "Install" },
          { href: "/install#first-sync", label: "First sync" },
          { href: "/install#update", label: "Release notes" },
          { href: "/hi", label: "हिन्दी में देखें", hrefLang: "hi" },
          { href: SUPPORT_URL, label: "Contact" },
        ],
      },
      {
        title: "Legal",
        links: [
          { href: "/privacy", label: "Privacy" },
          { href: "/terms", label: "Terms" },
          { href: BRAND.repoUrl, label: "Source code" },
        ],
      },
    ],
    rights: `© 2026 ${PUBLISHER_NAME || BRAND.name}. All rights reserved.`,
    disclaimer: "twtdash is not affiliated with or endorsed by X Corp.",
  },
  hero: {
    titleLine1: "Find the post",
    titleLine2: "you saved on X.",
    description: "twtdash is a free browser extension that keeps your X bookmarks in your own browser, sorted by topic. It finds a post by its words, its author or the title of the page it links to.",
    firefox: "Firefox: temporary add-on",
    otherBrowsers: "Also for Edge, Brave, Arc and Opera.",
    otherBrowsersEdge: "Also for Chrome, Brave, Arc and Opera.",
    enough: { text: "X has bookmark search too.", link: "What twtdash adds" },
  },
  syncStatus: {
    text: "Sync copies your bookmarks from X. It has only been tried on a test copy of X, not with a real X account. Look at the sample posts first. If sync stops, you keep the posts it has copied.",
    link: "What was tested",
  },
  demo: {
    initial: "2017 attention paper",
    label: "Search the sample posts",
    placeholder: "Search {total} sample posts",
    clear: "Clear search",
    tryLabel: "You remember…",
    suggestions: [
      { label: "the 2017 attention paper", query: "2017 attention paper", note: "The post never says “attention”. The title of the paper it links to does." },
      { label: "the Postgres diff tool", query: "postgres diff" },
      { label: "the annual pricing test", query: "annual pricing" },
      { label: "earnings and cash flow", query: "earnings cash flow" },
    ],
    categories: "Categories",
    all: "All posts",
    count: "{n} of {total} posts",
    also: "also matching {words}",
    partial: "No post contains all of these words, so these match some of them.",
    showAll: "Show all {n} posts",
    none: "No sample post mentions “{query}”.",
    noneHint: "These are only {total} made-up posts. In twtdash you search your own. Here, try:",
    failed: "The sample posts didn’t load. Check your connection, then reload this page.",
    caption: "Try twtdash’s search, on {total} made-up posts.",
  },
  send: {
    text: "twtdash runs in a desktop browser, so open this page on your laptop or PC.",
    note: "twtdash runs in a desktop browser. You can try the search here first.",
    byHand: "You add it by hand from a zip file. The guide shows each of the five steps.",
    cta: "Send this to my computer",
    subject: "Install twtdash on this computer",
    email: "Email it to me",
    copy: "Copy link",
    copied: "Link copied",
    copyFailed: "The link could not be copied. This is the address:",
    here: "Do this on your computer",
    shareText: "twtdash: a library made from my X bookmarks. Install it on the computer:",
    onComputer: "See the install guide",
  },
  video: {
    title: "See it in action",
    description: "One saved post, one word you still remember. Half a minute, without sound until you turn it on.",
    play: "Play the film",
    label: "twtdash launch video",
  },
  sorted: {
    title: "It sorts itself.",
    body: "Each post goes into a topic, such as AI, design or finance, on your device. Some will land in the wrong one: move them, add topics of your own, or save a search to the sidebar.",
    alt: "The twtdash library: a sidebar with Home, Unread, Starred, Recall, Shelf and a list of categories, a search bar, and a wall of saved posts, each labelled with its category.",
  },
  use: {
    title: "Use what you saved.",
    description: "Copy posts as a list, with authors and links, into an email or a document. Export to Markdown or CSV: your private notes stay out unless you include them.",
    items: [
      {
        shot: "shelf",
        title: "A reading list",
        body: "Shelf lists the links in your saved posts by type, those shared by most people first. Cite them in BibTeX or RIS; for papers on arXiv, on SSRN or with a DOI, twtdash can look up the authors.",
        alt: "twtdash Shelf: the links found inside saved posts, grouped under headings such as Articles, each with its title, source and date. Above them are a search box and an “All kinds” menu.",
      },
      {
        shot: "recall",
        title: "A few old posts a day",
        body: "Recall brings back posts you saved and may have forgotten.",
        alt: "twtdash Recall: today’s first saved post shown large, with how long ago it was saved and its picture, under a progress bar that reads 1 of 10.",
      },
    ],
  },
  how: {
    title: "Three steps to start.",
    steps: [
      {
        title: "Download and load it",
        body: "Unzip it, turn on Developer mode on your browser’s extensions page, and choose the folder. The browser will say twtdash can read and change data on x.com: it needs that to read your bookmarks page and scroll it for you.",
      },
      {
        title: "Sync your bookmarks",
        body: "twtdash opens your bookmarks page on X and scrolls through it. Keep that tab in front until it is done. You can stop and run it again. It never asks for your X password.",
      },
      {
        title: "Search",
        body: "Posts you bookmark in this browser are added as you save them. For ones you save on your phone, press Sync again.",
      },
    ],
    guide: "Read the install guide",
  },
  trust: {
    title: "Your library stays in your browser. Here is what leaves it.",
    description: "There is no twtdash account, no analytics and no ads. AI features are off until you turn them on.",
    leaves: {
      title: "What leaves your device",
      caption: "Everything twtdash sends over the internet, and when. Your private notes, tags and collection names are never added to it.",
      columns: ["When", "What is sent", "Where it goes"],
      more: (n) => `${n === 5 ? "Five" : n} more, only if you use them`,
      rows: [
        { when: "When you sync", what: "Nothing new: twtdash opens your own X bookmarks page and scrolls it for you", where: "X" },
        {
          when: "When you look at saved posts",
          what: "Requests for their pictures, profile photos and videos. Like any web page, they show your IP address and which image is being loaded.",
          where: "X’s media servers (pbs.twimg.com, video.twimg.com)",
        },
        {
          when: "Once a day, while twtdash is open",
          what: "A request for the latest version number. It carries your IP address and the extension’s ID, and nothing from your library. You can turn it off in Settings.",
          where: "This website (twtdash.vercel.app)",
        },
        {
          when: "If you turn on AI sorting",
          what: "The posts being sorted: ID, text, author, links and link titles, any quoted post and a short description of the media. Also the names, descriptions and keywords of your categories. twtdash asks before it sends posts you had already saved.",
          where: "NVIDIA, straight from your browser, with your own free key",
        },
        {
          when: "If you use Ask",
          what: "Your question, up to three earlier questions and answers from the same chat, and up to 12 matching posts: ID, text, author, link titles, any quoted post, category and the date you saved them.",
          where: "NVIDIA, the same way",
        },
        { when: "If you translate a post", what: "The text of that post", where: "NVIDIA, the same way" },
        {
          when: "If you look up a paper’s authors",
          what: "The paper’s DOI, or the one made from its arXiv, ACL Anthology or SSRN number. Like any web request, it shows your IP address.",
          where: "Crossref and DataCite, two public registries of papers",
        },
        { when: "If you use voice search", what: "Your voice, while you speak", where: "Your browser’s own speech service" },
      ],
    },
    check: {
      title: "Check it yourself",
      source: {
        link: "Read the source on GitHub",
        body: "It is public to read, not to reuse. It names the only servers twtdash’s own pages may contact; your browser blocks the rest.",
      },
      permissions: {
        link: "Every permission in plain words",
        body: "Storage on your device, and x.com and twitter.com. Your browser asks about NVIDIA only if you turn AI on.",
      },
      tests: {
        link: "What was tested, with the results",
        body: "Search, updates, accessibility and sync. Sync has only been tried on a test copy of X, not with a real X account.",
      },
      download: {
        link: "Check the download",
        body: "Version {version}, {date}. Compare its SHA-256 checksum with the copy on GitHub.",
      },
      privacy: "Privacy policy",
    },
  },
  pricing: {
    title: "Free, with limits.",
    description: "Sync, sorting, search, Recall, Shelf and export cost nothing. Optional AI works with your own NVIDIA key.",
    limits: [
      "It runs only in a desktop browser: not on a phone, and not in Safari. A work computer may block it.",
      "It doesn’t sync between computers. The library lives in one browser, and a backup file moves it.",
      "It doesn’t update itself. It tells you about a new version; you replace the files.",
      "It doesn’t search by meaning. It forgives a typing slip and knows some related words, but can miss a post that says the same thing in others.",
    ],
  },
  faq: {
    title: "Questions and answers",
    description: <>Can’t find what you need? {askUs}.</>,
    items: [
      {
        id: "why",
        q: "X already has bookmark search. Why use this?",
        text: "If X’s own search is enough for you, you don’t need twtdash. With a few hundred bookmarks it may well be. twtdash also sorts them by topic, searches the titles of linked pages, makes a reading list of the links, keeps your notes and tags, and exports all of it.",
      },
      {
        id: "x-account",
        q: "Can it affect my X account?",
        text: "twtdash scrolls your X bookmarks page to read it; X’s rules restrict automation, and those rules apply to your account. It never posts, likes, follows or deletes anything. It is not affiliated with X, and we can’t promise how X will treat any tool.",
      },
      {
        id: "coverage",
        q: "Does it get all my bookmarks?",
        text: "It is built to save every bookmark X loads while it scrolls. It has only been tried on a test copy of X, not with a real X account. If X stops loading older ones, twtdash can’t reach them. When it can tell that the list is unfinished, it says so.",
      },
      {
        id: "switching",
        q: "Can I switch from another tool?",
        text: "Yes, if it can give you a .csv, .tsv or .txt file with links to your posts on X. You can also paste the links. Text, dates, tags, collections and notes come along if the file has columns for them. twtdash shows what it found before it adds anything, and you can undo the import. Every tool writes its files differently, so check that preview. A post that comes as a link alone stays one until a sync finds it.",
      },
      {
        id: "leaving",
        q: "What if I stop using it?",
        text: "Save a full backup first: it always has your notes, and other exports leave them out unless you include them. Removing the extension deletes the library from your browser. Your bookmarks on X are not touched.",
      },
    ],
  },
  cta: {
    title: "Think of a post you saved.",
    body: "Look for it on X. If you can’t find it, install twtdash, sync your bookmarks and search again.",
  },
};
