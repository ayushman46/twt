import Link from "next/link";
import { BRAND } from "@twtdash/shared";
import { CONTACT, contactNote, PUBLISHER_NAME, SUPPORT_EMAIL, SUPPORT_URL } from "@/lib/site";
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
    ogAlt: "twtdash: find anything you saved on X. A search for “learn” over saved posts, with the matching words highlighted.",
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
      { href: "/#how", label: "How it works" },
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
      note: "Manual install · 2 minutes",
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
    description: "twtdash turns your X bookmarks into a library that sorts itself, searches instantly and stays in your browser. It’s free, with no account.",
    firefox: "Firefox: temporary add-on",
    otherBrowsers: "Also for Edge, Brave, Arc and Opera.",
    otherBrowsersEdge: "Also for Chrome, Brave, Arc and Opera.",
  },
  demo: {
    initial: "padhai",
    label: "Search the sample posts",
    placeholder: "Search {total} sample posts",
    clear: "Clear search",
    tryLabel: "Try",
    suggestions: ["padhai", "naukri", "cricket", "sleep", "upsc"],
    categories: "Categories",
    all: "All posts",
    count: "{n} of {total} posts",
    also: "also matching {words}",
    means: "{word} is Hindi for {meaning}",
    meanings: { padhai: "study", naukri: "job", neend: "sleep", chai: "tea", kitab: "book", aadat: "habit", gaana: "song" },
    partial: "No post contains all of these words, so these match some of them.",
    showAll: "Show all {n} posts",
    none: "No sample post mentions “{query}”.",
    noneHint: "These are only {total} made-up posts. In twtdash you search your own. Here, try:",
    failed: "The sample posts didn’t load. Check your connection, then reload this page.",
    caption: "twtdash’s own search, running on sample posts by made-up people.",
  },
  send: {
    text: "twtdash installs in a desktop browser, so open it on your laptop or PC.",
    cta: "Send the link to my computer",
    subject: "Install twtdash on this computer",
    whatsapp: "WhatsApp",
    copy: "Copy link",
    copied: "Link copied",
    whatsappLong: "Send it on WhatsApp",
    here: "Do this on your computer",
    shareText: "twtdash: search and sort everything I saved on X. Install it on the laptop:",
    onComputer: "See the install guide",
  },
  video: {
    title: "See it in action",
    description: "One saved post, one word you still remember. Half a minute, without sound until you turn it on.",
    play: "Play the film",
    label: "twtdash launch video",
  },
  problem: {
    title: "You saved it for later. Later never came.",
    body: "A thread for the weekend, a tool to try, a job to apply for. On X they all land in one long list, and the one you need is always a few hundred posts down.",
  },
  how: {
    title: "Set up once, in three steps",
    steps: [
      {
        title: "Download it and load it yourself",
        body: "twtdash isn’t in the Chrome Web Store yet, so you unzip a folder and point your browser at it. The guide shows every click. There’s no account to create.",
        time: "About 2 minutes",
      },
      {
        title: "Sync your bookmarks",
        body: "Click Sync bookmarks. twtdash opens your X bookmarks and scrolls through them for you; keep that tab in front until it’s done. You can stop any time and keep what came in. It never asks for your X password.",
        time: "Usually a few minutes",
      },
      {
        title: "Search, or just browse",
        body: "Your posts are already sorted into categories, and easy to move if one is off. From then on, a post you bookmark on X in this browser shows up in twtdash as you save it.",
        time: "From then on",
      },
    ],
    guide: "Read the install guide",
  },
  features: {
    title: "What X’s bookmarks page doesn’t do",
    library: {
      title: "It sorts itself",
      body: (n) =>
        `Posts are sorted automatically into ${n} categories, on your device, whether they’re written in English, Hindi or Hinglish. When one lands in the wrong place, it’s easy to move. Add categories of your own, or bring in your X Premium folders as collections.`,
      alt: "The twtdash library: a sidebar with Home, Unread, Starred, Recall, Shelf and a list of categories, a search bar, and a wall of saved posts, each labelled with its category.",
    },
    pair: [
      {
        shot: "recall",
        title: "It brings the good ones back",
        body: "Recall shows you a few saved posts a day and spaces them out, so you read what you saved and remember it. It takes about five minutes.",
        alt: "twtdash Recall: today’s first saved post shown large, with how long ago it was saved and its picture, under a progress bar that reads 1 of 10.",
      },
      {
        shot: "shelf",
        title: "It pulls out every link",
        body: "The repos, papers, videos, courses, books and tools inside your bookmarks, collected on one shelf and grouped by type.",
        alt: "twtdash Shelf: the links found inside saved posts, grouped under headings such as Articles, each with its title, source and date. Above them are a search box and an “All kinds” menu.",
      },
    ],
    more: {
      title: "Also included, and free",
      items: [
        { title: "Export", body: "Your whole library as Markdown, CSV or JSON, for Obsidian, Notion or a spreadsheet." },
        { title: "Filters", body: "By person, date, likes or language, or only posts with links, images, video or threads." },
        { title: "Notes, tags and stars", body: "Keep the reason you saved a post next to the post." },
        { title: "Four ways to browse", body: "Cards, list, table or a media gallery. Quick even with 10,000+ posts." },
        { title: "Ask your bookmarks", body: "Optional AI: ask a question, get an answer from your own saved posts, with sources." },
        { title: "Insights and Wrapped", body: "What you save, when you save it, and your year in bookmarks." },
      ],
    },
  },
  india: {
    title: "Type naukri. Find “hiring”.",
    description:
      "You save posts in English, Hindi and Hinglish, and rarely remember which. twtdash matches everyday words across all three. These are real results from the sample posts above.",
    typed: "You type",
    found: "twtdash finds",
    examples: [
      { query: "naukri", lang: "hi-Latn", post: "051" },
      { query: "नींद", lang: "hi", post: "028" },
      { query: "upsc", lang: "en", post: "in-03" },
    ],
    shotAlt:
      "twtdash with the interface in Hindi and a search for posts written in Hindi: an IPL post filed under Sports, a UPSC post filed under Learning, and a ginger tea recipe with its pictures.",
    points: [
      { title: "The whole app in हिन्दी", body: () => "Every screen, menu and message, not just the front page." },
      { title: "Lakh and crore", body: () => "Counts read the way you say them." },
      { title: "Search by voice", body: () => "Tap the mic and say what you’re looking for, in Hindi or English." },
      { title: "Priced in rupees", body: (price) => `Free forever. Pro, when it opens, is ${price} a month.` },
    ],
    languagesLabel: "Languages",
    beta: "beta",
  },
  trust: {
    title: "Your library stays in your browser. Here is everything that doesn’t.",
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
      caption: "Everything twtdash sends over the internet, and when. Your private notes, tags and collection names are never added to it.",
      columns: ["When", "What is sent", "Where it goes"],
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
          where: "NVIDIA: straight from your browser with your own free key, or through the twtdash API with Pro",
        },
        {
          when: "If you use Ask",
          what: "Your question, up to three earlier questions and answers from the same chat, and up to 12 matching posts: ID, text, author, link titles, any quoted post, category and the date you saved them.",
          where: "NVIDIA, the same way",
        },
        { when: "If you translate a post", what: "The text of that post", where: "NVIDIA, the same way" },
        {
          when: "If you use Pro",
          what: "Your license key. Our API doesn’t store your posts or questions; it keeps sorting results for up to ten minutes, so a retry works.",
          where: "The twtdash API, which checks the key with LemonSqueezy, our payment provider",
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
        id: "x-account",
        q: "Can using twtdash affect my X account?",
        text: "twtdash never posts, likes, follows or deletes anything on X. During a sync it opens your own bookmarks page and scrolls it, and reads what X loads for you. If X asks it to slow down, it waits and presses X’s own Retry button. twtdash is not affiliated with X, X’s rules apply to your account, and we can’t promise how X will treat any tool.",
        a: (
          <>
            twtdash never posts, likes, follows or deletes anything on X. During a sync it opens your own bookmarks page and
            scrolls it, and reads what X loads for you. If X asks it to slow down, it waits and presses X’s own Retry button.
            <span className="mt-3 block">
              twtdash is not affiliated with X, X’s rules apply to your account, and we can’t promise how X will treat any
              tool.
            </span>
          </>
        ),
      },
      {
        id: "why",
        q: "X already has bookmarks. Why use this?",
        text: "X keeps the list; twtdash helps you find things in it and use them. Search matches English, Hindi and Hinglish, and forgives small typos. Posts sort themselves into categories, and you can add your own notes, tags and collections. Recall brings a few old saves back each day, and you can export everything as Markdown, CSV or JSON. You go on bookmarking on X as you do now.",
        a: (
          <>
            X keeps the list; twtdash helps you find things in it and use them. Search matches English, Hindi and Hinglish, and
            forgives small typos. Posts sort themselves into categories, and you can add your own notes, tags and collections.
            Recall brings a few old saves back each day, and you can export everything as Markdown, CSV or JSON. You go on
            bookmarking on X as you do now.
          </>
        ),
      },
      {
        id: "manual-install",
        q: "Why do I have to install it by hand?",
        text: "Because twtdash isn’t in the Chrome Web Store yet. Until it is, you download a zip, unzip it and load the folder with Chrome’s Developer mode, which takes about 2 minutes. Two honest downsides: it doesn’t update by itself (twtdash tells you when a new version is out), and in Firefox it is a temporary add-on that you load again after each restart. Every download has a SHA-256 checksum on the install page, so you can check the file.",
        a: (
          <>
            Because twtdash isn’t in the Chrome Web Store yet. Until it is, you download a zip, unzip it and load the folder
            with Chrome’s Developer mode, which takes about 2 minutes. Two honest downsides: it doesn’t update by itself
            (twtdash tells you when a new version is out), and in Firefox it is a temporary add-on that you load again after
            each restart. Every download has a{" "}
            <Link href="/install#verify" className={link}>
              SHA-256 checksum
            </Link>{" "}
            on the install page, so you can check the file.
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
        text: "In your browser’s own storage (IndexedDB), on your device. Your library is never uploaded to twtdash. Because your library is local, removing the extension deletes it, so export a backup first if you want to keep it.",
        a: (
          <>
            In your browser’s own storage (IndexedDB), on your device. Your library is never uploaded to twtdash. Because your library is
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
        text: "Not today. twtdash is an extension for desktop browsers: Chrome, Edge, Brave, Arc, Opera and Firefox on your laptop or PC. Open this page on your computer to install it. Bookmarks you make in the X app are added the next time you click Sync in twtdash on your computer.",
        a: (
          <>
            Not today. twtdash is an extension for desktop browsers: Chrome, Edge, Brave, Arc, Opera and Firefox on your
            laptop or PC. Open this page on your computer to install it. Bookmarks you make in the X app are added the next time
            you click Sync in twtdash on your computer.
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
        text: "If Pro isn’t right for you, contact us within 14 days of your purchase or of a renewal charge for a full refund of that payment. You can cancel anytime and keep Pro until the end of the period you have paid for." + contactNote("en"),
        a: (
          <>
            If Pro isn’t right for you, contact us {CONTACT.kind === "email" ? "at" : "on"}{" "}
            <a href={CONTACT.href} className={link}>
              {CONTACT.label}
            </a>{" "}
            within 14 days of your purchase or of a renewal charge for a full refund of that payment. You can cancel anytime
            and keep Pro until the end of the period you’ve paid for.{contactNote("en")} The full wording is in the{" "}
            <Link href="/terms#refunds" className={link}>
              terms
            </Link>
            .
          </>
        ),
      },
    ],
  },
  cta: {
    title: "The post you’re thinking of is still in there.",
    body: "Install twtdash, sync once, and search for it.",
  },
};
