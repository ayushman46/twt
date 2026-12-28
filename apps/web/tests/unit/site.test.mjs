/**
 * What the site says and shows, checked without a build: components are rendered
 * to HTML, and the capture and release scripts' rules are called directly.
 *
 *   node ../extension/node_modules/vitest/vitest.mjs run --config tests/unit/vitest.config.mjs tests/unit/site.test.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyShare, filesOf, hasRightMargin, imageFiles, layoutProblems, MAX_EMPTY, MIN_DETAIL, sharpShare, SHOTS } from "../../scripts/product-shots.mjs";
import { releaseNotes } from "../../scripts/release-notes.mjs";

const web = join(import.meta.dirname, "../..");
const nav = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", async (original) => ({ ...(await original()), usePathname: () => nav.path }));

/** Text as a reader sees it: tags out, entities back, spaces collapsed. */
const text = (html) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");
const html = (type, props) => renderToStaticMarkup(createElement(type, props));

const guide = async (locale) => html((await import("@/components/install/install-guide")).InstallGuide, { locale });
const dictionary = async (locale) => (locale === "hi" ? (await import("@/lib/i18n/hi")).hi : (await import("@/lib/i18n/en")).en);
const LOCALES = ["en", "hi"];

describe("install guide", () => {
  it("shows release notes in the page's language only", async () => {
    const info = JSON.parse(readFileSync(join(web, "public/downloads/version.json"), "utf8"));
    expect(info.notesHi).toMatch(/[\u0900-\u097f]/);
    const [en, hi] = [text(await guide("en")), text(await guide("hi"))];
    expect(en).toContain(info.notes);
    expect(en).not.toContain(info.notesHi);
    expect(hi).toContain(info.notesHi);
    expect(hi).not.toContain(info.notes);
  });

  it("says where to unzip, and to use the same folder for an update", async () => {
    const [en, hi] = [text(await guide("en")), text(await guide("hi"))];
    for (const page of [en, hi]) {
      // Not in Documents on Windows: where OneDrive has moved it, the folder picker opens another one. Nothing is said of it: the path is not in there.
      expect(page).toMatch(/C:\\Users\\(<|&lt;)you(>|&gt;)\\twtdash/);
      expect(page).not.toContain("Documents\\twtdash");
      expect(page).not.toContain("OneDrive");
      expect(page).not.toContain("\\\\");
      expect(page).toContain("Replace the files in the destination");
      expect(page).toMatch(/Mac:/);
    }
    expect(en).toMatch(/the folder you loaded twtdash from before/);
    expect(en).toMatch(/Library looks empty\?.*Don’t remove the old twtdash card/);
    expect(hi).toMatch(/लाइब्रेरी ख़ाली दिख रही है\?/);
  });

  it("says before the first click that it is added by hand, and in how many steps", async () => {
    const { Hero } = await import("@/components/landing/hero");
    for (const [locale, said, steps] of [
      ["en", "You add it by hand from a zip file. The guide shows each of the five steps.", "The 5 steps"],
      ["hi", "इसे ज़िप फ़ाइल से ख़ुद जोड़ना होता है। गाइड में पांचों स्टेप दिखाए गए हैं।", "कुल 5 स्टेप"],
    ]) {
      expect(text(html(Hero, { dict: await dictionary(locale) }))).toContain(said);
      // The line that opens the steps on a phone, which reads the same when they are open.
      expect(text(await guide(locale))).toContain(steps);
    }
  });

  it("says that Chrome may warn about twtdash and what to check, and what to do when x.com is off limits", async () => {
    for (const locale of LOCALES) {
      const page = await guide(locale);
      expect(text(page)).toContain("Review 1 extension that may be unsafe");
      expect(text(page)).toMatch(locale === "hi" ? /गंभीरता से लें.*आपका फ़ैसला है/ : /Take that seriously\..*is your choice\./);
      const sync = text(page.slice(page.indexOf('id="first-sync"'), page.indexOf('id="update"')));
      expect(sync).toMatch(/Site access/);
      expect(sync).toMatch(locale === "hi" ? /टूलबार में पहले से न हो/ : /not already in your toolbar/);
      const firefox = text(page.slice(page.indexOf('id="firefox"'), page.indexOf('id="permissions"')));
      expect(firefox).toContain(locale === "hi" ? "पूरा बैकअप" : "Full backup");
    }
  });

  it("asks for a backup before the update steps, not after them", async () => {
    for (const locale of LOCALES) {
      const page = await guide(locale);
      const update = page.slice(page.indexOf('id="update"'), page.indexOf('id="permissions"'));
      const backup = update.search(/Full backup|पूरा बैकअप/);
      expect(backup).toBeGreaterThan(0);
      expect(backup).toBeLessThan(update.indexOf("<ol"));
    }
  });

  it("step 1 is a filled download button, with the checksum folded away under #verify", async () => {
    for (const locale of LOCALES) {
      const page = await guide(locale);
      const step = page.slice(page.indexOf('id="chrome"'), page.indexOf('id="chrome"') + 6000);
      const button = step.match(/<a [^>]*href="\/downloads\/twtdash-chrome\.zip"[^>]*>[\s\S]*?<\/a>/)[0];
      expect(button).toMatch(/bg-ink/);
      expect(button).toMatch(/download/);
      expect(text(button.match(/<span class="off-edge">[\s\S]*?<\/span>/)[0])).toBe(locale === "hi" ? "Chrome के लिए डाउनलोड करें" : "Download for Chrome");
      expect(text(button.match(/<span class="on-edge">[\s\S]*?<\/span>/)[0])).toBe(locale === "hi" ? "Edge के लिए डाउनलोड करें" : "Download for Edge");
      expect(step).toMatch(/<div id="verify"><details class="group"><summary/);
    }
  });

  it("promises no speed for a sync, and says what to do when one stops, with a way to report trouble", async () => {
    for (const locale of LOCALES) {
      const page = await guide(locale);
      const sync = page.slice(page.indexOf('id="first-sync"'), page.indexOf('id="update"'));
      expect(text(sync)).toMatch(locale === "hi" ? /जो आ चुका है वह रहता है। इसे दोबारा चलाएं और GitHub Issues पर बताएं/ : /If sync stops early or misses posts, what came in is kept\. Run it again, and tell us on GitHub Issues\./);
      expect(sync).toContain("/issues");
      const { how } = await dictionary(locale);
      expect(text(page) + JSON.stringify(how.steps)).not.toMatch(/1,000/);
    }
  });

  it("helps with the two things that go wrong when the folder is loaded, and leaves pinning for later", async () => {
    for (const [locale, title, pin] of [
      ["en", "Something not right?", "Pin twtdash"],
      ["hi", "कुछ ठीक नहीं लग रहा?", "twtdash को पिन करें"],
    ]) {
      const page = await guide(locale);
      const [chrome, sync] = [page.slice(page.indexOf('id="chrome"'), page.indexOf('id="first-sync"')), page.slice(page.indexOf('id="first-sync"'), page.indexOf('id="update"'))].map(text);
      expect(chrome).toContain(title);
      // Chrome's own words, as in its en-US strings.
      expect(chrome).toContain("“Manifest file is missing or unreadable”");
      expect(chrome).not.toContain(pin);
      expect(sync).toContain(pin);
    }
  });

  it("has one download button before the first sync, and ends the steps with what success looks like: the app's own welcome tab", async () => {
    const app = (file, key) => readFileSync(join(web, "../extension/src/i18n", file), "utf8").match(new RegExp(`'${key}': '([^']+)'`))[1].normalize("NFC");
    for (const [locale, file, done] of [["en", "en.ts", /It worked if twtdash opens in a new tab/], ["hi", "locales/hi.ts", /नए टैब में twtdash खुल जाए, तो काम हो गया/]]) {
      const page = await guide(locale);
      const before = page.slice(0, page.indexOf('id="first-sync"'));
      expect(before.match(/href="\/downloads\/[^"]+"/g)).toHaveLength(1);
      const steps = text(before.slice(before.indexOf('id="chrome"'))).normalize("NFC");
      expect(steps).toMatch(done);
      for (const key of ["welcome.title", "welcome.sync", "welcome.demo"]) expect(steps).toContain(app(file, key));
      expect(steps).toMatch(/twtdash stops working|twtdash चलना बंद हो जाता है/);
      // Windows and Mac each read their own way to unzip.
      expect(before).toMatch(/<p class="off-mac"><strong[^>]*>Windows:/);
      expect(before).toMatch(/<p class="off-windows"><strong[^>]*>Mac:/);
      expect(before).toContain(`href="${locale === "hi" ? "/hi" : ""}/#try"`.replace("/hi/#", "/hi#"));
    }
  });

  it("tells people in Firefox and Safari what won't work, in the page before any script runs", async () => {
    for (const locale of LOCALES) {
      const page = await guide(locale);
      const { browser } = await dictionary(locale);
      for (const [name, words] of Object.entries(browser)) expect(page).toMatch(new RegExp(`class="on-${name}[^>]*>[\\s\\S]*?${words.slice(0, 20)}`));
    }
  });

  it("says before the steps that Firefox forgets twtdash, and promises no .xpi", async () => {
    for (const [locale, limit] of [
      ["en", /Firefox removes twtdash and its library each time it restarts/],
      ["hi", /Firefox हर रीस्टार्ट पर twtdash और उसकी लाइब्रेरी को हटा देता है/],
    ]) {
      const page = await guide(locale);
      expect(text(page.slice(0, page.indexOf('id="chrome"')))).toMatch(limit);
      expect(page).not.toContain(".xpi");
    }
  });
});

describe("header button", () => {
  const button = async (path, zip = "/downloads/twtdash-chrome.zip") => {
    nav.path = path;
    const { SiteHeader } = await import("@/components/site/site-header");
    const locale = path.startsWith("/hi") ? "hi" : "en";
    const t = { ...(await dictionary(locale)).header, cta: "CTA", download: "CTA" };
    return html(SiteHeader, { locale, t, chromeHref: "/install?start=chrome#chrome", chromeZip: zip }).match(/<a [^>]*>CTA<\/a>/)[0];
  };
  it("downloads on the install guide, and leads to the guide everywhere else", async () => {
    for (const path of ["/install", "/hi/install"]) expect(await button(path)).toMatch(/href="\/downloads\/twtdash-chrome\.zip"[^>]*download|download[^>]*href="\/downloads\/twtdash-chrome\.zip"/);
    for (const path of ["/", "/privacy", "/hi"]) expect(await button(path)).toContain('href="/install?start=chrome#chrome"');
    // With a store listing the button is the listing's, on every page.
    expect(await button("/install", null)).toContain('href="/install?start=chrome#chrome"');
  });
});

describe("footer", () => {
  const footer = async () => {
    vi.resetModules();
    const { SiteFooter } = await import("@/components/site/site-footer");
    return html(SiteFooter, { locale: "en", t: (await dictionary("en")).footer, homeAria: "home" });
  };
  afterEach(() => {
    vi.doUnmock("@/lib/site");
    vi.resetModules();
  });
  it("names nobody until the owner's details are set, then shows the name and email", async () => {
    vi.doMock("@/lib/site", async (original) => ({ ...(await original()), PUBLISHER_NAME: "", SUPPORT_EMAIL: "" }));
    expect(await footer()).not.toContain("data-maker");
    vi.doMock("@/lib/site", async (original) => ({ ...(await original()), PUBLISHER_NAME: "TEST NAME", SUPPORT_EMAIL: "test@example.com" }));
    const page = await footer();
    expect(text(page)).toContain("Made by TEST NAME · test@example.com");
    expect(page).toContain('href="mailto:test@example.com"');
  });
});

describe("what is known about sync", () => {
  const SAID = { en: "It has only been tried on a test copy of X, not with a real X account.", hi: "इसे सिर्फ़ X जैसी एक टेस्ट साइट पर आज़माया गया है, किसी असली X अकाउंट के साथ नहीं।" };
  it("is said beside the first install button and before the install steps, with what to do about it", async () => {
    const { Hero } = await import("@/components/landing/hero");
    for (const locale of LOCALES) {
      const dict = await dictionary(locale);
      const page = await guide(locale);
      for (const part of [html(Hero, { dict }), page.slice(0, page.indexOf('id="chrome"'))]) {
        expect(part).toContain("data-sync-status");
        expect(text(part)).toContain(SAID[locale]);
        expect(text(part)).toMatch(/Look at the sample posts first.*you keep the posts it has copied|पहले सैंपल पोस्ट देख लें.*जो पोस्ट कॉपी हो चुकी हैं, वे रहती हैं/);
        expect(part).toMatch(/href="https:\/\/github\.com\/[^"]+#what-has-been-tested"/);
      }
      // The question about it says the same.
      expect(dict.faq.items[2].text).toContain(SAID[locale]);
      // Once on the home page in these words: the button at the end doesn't repeat the small print.
      const home = html((await import("@/components/landing/landing-page")).LandingPage, { dict });
      expect(home.match(/data-sync-status/g)).toHaveLength(1);
      // Nothing about how it is run or by whom.
      expect(dict.syncStatus.text).not.toMatch(/\b(we|our|key|server)\b/i);
    }
    expect(readFileSync(join(web, "../../README.md"), "utf8")).toMatch(/^## What has been tested$/m);
    expect(readFileSync(join(web, "../../release/INSTALL.md"), "utf8")).toContain(SAID.en);
  });
});

describe("what the pages promise", () => {
  const answer = (item) => text(renderToStaticMarkup(item.a ?? item.text));

  it("phone bookmarks: says that a sync brings them in", async () => {
    // The third step says it, and so does the last step of the guide's first sync.
    for (const [locale, sync, step] of [
      ["en", /For ones you save on your phone, press Sync again/, /ones you bookmark on your phone, click the twtdash icon and choose Sync/],
      ["hi", /फ़ोन पर सेव की हुई पोस्ट के लिए दोबारा सिंक करें/, /फ़ोन पर किए बुकमार्क के लिए twtdash आइकन पर क्लिक करके सिंक करें दबाएं/],
    ]) {
      expect((await dictionary(locale)).how.steps[2].body).toMatch(sync);
      expect(text(await guide(locale))).toMatch(step);
    }
  });

  it("five questions: the obvious one first, then the X account, promising nothing about X", async () => {
    for (const locale of LOCALES) {
      const { items } = (await dictionary(locale)).faq;
      expect(items.map((i) => i.id)).toEqual(["why", "x-account", "coverage", "switching", "leaving"]);
      for (const item of items) expect(answer(item).replace(/\s+/g, "")).toBe(item.text.replace(/\s+/g, ""));
      expect(items[1].text).toMatch(/can’t promise how X will treat|वादा हम नहीं कर सकते/);
      expect(items[2].text).toMatch(/If X stops loading older ones, twtdash can’t reach them|उन तक नहीं पहुंच सकता/);
      expect(items[0].text).toMatch(/^(If X’s own search is enough for you, you don’t need twtdash\.|अगर X की अपनी सर्च से आपका काम चल जाता है, तो twtdash की ज़रूरत नहीं।)/);
    }
  });

  it("the first doubt is answered under the live search, with a link to the open question", async () => {
    const { Hero } = await import("@/components/landing/hero");
    for (const [locale, said] of [["en", /X has bookmark search too\./], ["hi", /X में भी बुकमार्क सर्च है।/]]) {
      const page = html(Hero, { dict: await dictionary(locale) });
      expect(text(page)).toMatch(said);
      expect(page).toContain('href="#why"');
    }
  });

  it("switching from another tool: says which files work, and names no tool", async () => {
    const importer = readFileSync(join(web, "../extension/src/i18n/en.ts"), "utf8");
    expect(importer).toMatch(/A \.csv, \.tsv or \.txt file with links to posts/);
    for (const locale of LOCALES) {
      const item = (await dictionary(locale)).faq.items.find((i) => i.id === "switching");
      expect(item.text).toMatch(/\.csv, \.tsv (or|या) \.txt/);
      for (const said of [item.q + item.text, text(await guide(locale))]) expect(said).not.toMatch(/Dewey|Tweetsmash|XSaved|Readwise|Raindrop|Pocket/i);
    }
  });

  it("says before the install button's click that twtdash scrolls the bookmarks page, and what the browser will warn about", async () => {
    for (const [locale, scrolls, warns] of [
      ["en", /opens your bookmarks page on X and scrolls through it/, /can read and change data on x\.com/],
      ["hi", /X पर आपका बुकमार्क पेज खोलकर उसे स्क्रॉल करता है/, /x\.com पर डेटा पढ़ और बदल सकता है/],
    ]) {
      const words = (await dictionary(locale)).how.steps.map((s) => s.body).join(" ");
      expect(words).toMatch(scrolls);
      expect(words).toMatch(warns);
    }
  });

  it("the home page and the guide claim nothing that has not been shown", async () => {
    const claims = {
      en: /unlimited|all (of )?your bookmarks|find anything|instantly|in seconds|\bminutes?\b|\d ?%|accura|better than|unlike X|X (can’t|doesn’t|lacks)|tested (on|with)|open.source|WhatsApp|Made for India|₹|Web Store|Add-ons|coming soon|opens soon|isn’t on sale|when it opens|\byet\b/i,
      hi: /जितने चाहें|तुरंत|मिनट|पल भर|\d ?%|ओपन.सोर्स|WhatsApp|₹|Web Store|जल्द|बिक्री|शुरू होगा/,
    };
    const { LandingPage } = await import("@/components/landing/landing-page");
    for (const locale of LOCALES) {
      const dict = await dictionary(locale);
      const page = text(html(LandingPage, { dict }));
      // The question about getting all bookmarks is answered with the limit; the sample posts are not twtdash's words.
      const demo = text(html((await import("@/components/landing/hero")).Hero, { dict }));
      const words = page.replace(demo, "").replace(dict.faq.items[2].q, "") + JSON.stringify([dict.hero, dict.send, dict.meta, { ...dict.demo, suggestions: 0 }]);
      expect(words.match(claims[locale])?.[0], locale).toBeUndefined();
      // Every page, its title and description, and the share cards: nothing about how much, how fast or how few clicks.
      const speed = { en: /unlimited (bookmarks|posts)|synced in|one click(?! away)|usually a few|few minutes|searches? instantly|right away|in seconds/i, hi: /जितने चाहें|एक क्लिक में|कुछ मिनट|कुछ ही|तुरंत|पल भर/ };
      const elsewhere = text(await guide(locale)) + page + JSON.stringify([dict.meta, dict.footer, dict.demo]) + readFileSync("scripts/share-cards.mjs", "utf8") + readFileSync("lib/og.tsx", "utf8");
      expect(elsewhere.match(speed[locale])?.[0], locale).toBeUndefined();
      // The store is named once, to say that twtdash is not in it.
      const install = text(await guide(locale)).replace(/Nothing is sent/g, "").replace(/because it is not in the Chrome Web Store\.|क्योंकि यह Chrome Web Store में नहीं है।/, "");
      expect(install.match(/two minutes|about \d+ minutes|usually a few|takes a minute|दो मिनट|एक मिनट|कुछ मिनट|WhatsApp|Web Store|isn’t available yet/i)?.[0], locale).toBeUndefined();
    }
  });

  it("the FAQ and the guide say what X's rules mean for the account, before the sync steps", async () => {
    const rule = {
      en: "twtdash scrolls your X bookmarks page to read it; X’s rules restrict automation, and those rules apply to your account.",
      hi: "twtdash आपका X बुकमार्क पेज पढ़ने के लिए उसे स्क्रॉल करता है; X के नियम ऑटोमेशन पर रोक-टोक लगाते हैं, और वे नियम आपके अकाउंट पर लागू हैं।",
    };
    for (const locale of LOCALES) {
      expect((await dictionary(locale)).faq.items.find((i) => i.id === "x-account").text.startsWith(rule[locale]), locale).toBe(true);
      const page = await guide(locale);
      const sync = page.slice(page.indexOf('id="first-sync"'));
      expect(sync.indexOf(rule[locale]), locale).toBeGreaterThan(0);
      expect(sync.indexOf(rule[locale]), locale).toBeLessThan(sync.indexOf("<ol"));
    }
  });

  it("image descriptions name nothing that is not in the pictures", async () => {
    for (const locale of LOCALES) {
      const { use } = await dictionary(locale);
      expect(use.items.find((p) => p.shot?.startsWith("shelf")).alt).not.toMatch(/Export|एक्सपोर्ट|tabs|टैब/);
    }
  });
});

describe("a public tracker is the only contact", () => {
  const WARNING = { en: /GitHub Issues is public\. Don[’']t post an API key, license key, email address or the details of a security problem/, hi: /GitHub Issues सबको दिखता है। वहां API key, लाइसेंस key, ईमेल पता या सुरक्षा/ };
  const page = async (path) => html((await import(path)).default);
  afterEach(() => {
    vi.doUnmock("@/lib/site");
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it("the terms say so for questions, and send security reports elsewhere", async () => {
    const terms = await page("@/app/(en)/terms/page");
    const section = (id, next) => terms.slice(terms.indexOf(`id="${id}"`), terms.indexOf(`id="${next}"`));
    expect(text(terms.slice(terms.indexOf('id="contact"')))).toMatch(WARNING.en);
    const rules = section("acceptable-use", "ai-output");
    expect(rules).toContain("/security/policy");
    expect(rules).not.toContain("/issues");
  });

  it("so do the install guides and both privacy pages", async () => {
    for (const locale of LOCALES) {
      expect(text(await guide(locale))).toMatch(WARNING[locale]);
    }
    expect(text(await page("@/app/(en)/privacy/page"))).toMatch(WARNING.en);
    expect(text(await page("@/app/hi/privacy/page"))).toMatch(WARNING.hi);
  });

  it("SECURITY.md and security.txt ask for no public details", () => {
    expect(readFileSync(join(web, "../../SECURITY.md"), "utf8")).toMatch(/Please don't put the details in a public issue/);
    const txt = readFileSync(join(web, "public/.well-known/security.txt"), "utf8");
    expect(txt).toMatch(/^Contact: https:\/\/\S+\/security\/policy$/m);
    expect(txt).toMatch(/^Expires: \d{4}-\d\d-\d\dT/m);
  });
});

describe("the download check", () => {
  it("tells both languages to trust the source, not the sender, and to compare the checksum", async () => {
    const [en, hi] = [text(await guide("en")), text(await guide("hi"))];
    expect(en).toMatch(/Only load extensions you trust, and download twtdash from this site only, not from a file or link someone sent you\..*compare the checksum in step 1/);
    expect(hi).toMatch(/सिर्फ़ वही एक्सटेंशन लोड करें जिन पर आपको भरोसा हो, और twtdash सिर्फ़ इसी साइट से डाउनलोड करें.*स्टेप 1 का चेकसम/);
    expect(hi).not.toMatch(/कम सुरक्षित नहीं/);
  });
  it("links a copy of the checksum outside this site, and says what a match can't prove", async () => {
    for (const [locale, limit] of [["en", /can’t prove that this site itself wasn’t tampered with/], ["hi", /साबित नहीं होता कि ख़ुद इस साइट से छेड़छाड़ नहीं हुई/]]) {
      const page = await guide(locale);
      expect(page).toMatch(/href="https:\/\/github\.com\/[^"]+\/public\/downloads\/version\.json"/);
      expect(text(page)).toMatch(limit);
    }
  });
});

describe("the live search on the home page", () => {
  const load = async (locale) => {
    const [{ DEMO_POSTS }, { indexPosts, markWords, search }, { categoryNames }] = await Promise.all([import("@/components/landing/demo/posts"), import("@/components/landing/demo/search"), import("@/lib/i18n/categories")]);
    const index = indexPosts(DEMO_POSTS, categoryNames(locale));
    return { posts: DEMO_POSTS, markWords, find: (query) => search(DEMO_POSTS, index, query) };
  };
  /** What each half-memory is about, in words only that post has. */
  const MEANT = [
    ["2017 attention paper", "045", /^The 2017 paper that started it all/],
    ["postgres diff", "006", /diffs two Postgres schemas/],
    ["annual pricing", "013", /testing annual-first pricing/],
    ["earnings cash flow", "020", /Earnings season cheat sheet.*cash flow/],
  ];

  it("each half-memory finds the post it describes, and only that one, in both languages", async () => {
    for (const locale of LOCALES) {
      const { demo } = await dictionary(locale);
      const { find, markWords } = await load(locale);
      expect(demo.suggestions.map((s) => s.query)).toEqual(MEANT.map(([query]) => query));
      expect(demo.initial).toBe(MEANT[0][0]);
      for (const [query, id, words] of MEANT) {
        const { posts, terms, partial } = find(query);
        expect(posts.map((p) => p.id), `${query} (${locale})`).toEqual([id]);
        expect(partial).toBeFalsy();
        expect(posts[0].text).toMatch(words);
        const marked = [posts[0].text, posts[0].title ?? ""].flatMap((t) => markWords(t, terms)).filter((run) => run.hit).map((run) => run.text.toLowerCase());
        for (const word of query.split(" ")) expect(marked.some((m) => m.includes(word)), `${query}: ${word} is marked`).toBe(true);
      }
    }
  });

  it("the note under the first one is true: the word is in the link's title, not in the post", async () => {
    const { find } = await load("en");
    const [post] = find("2017 attention paper").posts;
    expect(post.text).not.toMatch(/attention/i);
    expect(post.title).toMatch(/Attention/);
    expect((await dictionary("en")).demo.suggestions[0].note).toBe("The post never says “attention”. The title of the paper it links to does.");
  });

  it("forgives a typing slip", async () => {
    expect((await load("en")).find("2017 attention papper").posts.map((p) => p.id)).toEqual(["045"]);
  });

  it("the sample posts are in English, and none is about India", async () => {
    const { posts } = await load("en");
    expect(posts).toHaveLength(64);
    for (const p of posts) {
      expect(p.lang).toBe("en");
      expect(`${p.name} ${p.handle} ${p.text} ${p.title ?? ""} ${p.tags.join(" ")}`).not.toMatch(/[\u0900-\u0dff]|india|bengaluru|bangalore|\bIPL\b|UPSC|NPTEL|nifty|kirana|₹|\bVisa\b/i);
    }
  });
});

describe("the price", () => {
  const FREE = {
    en: "Free, with limits.Sync, sorting, search, Recall, Shelf and export cost nothing. Optional AI works with your own NVIDIA key.",
    hi: "मुफ़्त, कुछ सीमाओं के साथ।",
  };
  it("is nothing: the public pages advertise no paid plan, amount or checkout", async () => {
    const { Pricing } = await import("@/components/landing/pricing");
    const { LandingPage } = await import("@/components/landing/landing-page");
    for (const locale of LOCALES) {
      const dict = await dictionary(locale);
      expect(text(html(Pricing, { t: dict.pricing }))).toContain(FREE[locale]);
      const home = html(LandingPage, { dict });
      expect(home).not.toMatch(/twtdash Pro|\bPro\b|[$₹]\d|data-pro|lemonsqueezy\.com|checkout/i);
      expect(home.match(/"@type":"Offer"[^}]*/g)).toEqual(['"@type":"Offer","name":"Free","price":"0","priceCurrency":"USD"']);
      expect(await guide(locale)).not.toMatch(/\bPro\b|[$₹]\d|checkout/);
      expect(JSON.stringify([dict.header, dict.footer])).not.toMatch(/pricing/i);
    }
  });
  it("comes with the limits: no phone, one browser, updates by hand, words and not meaning", async () => {
    const { Pricing } = await import("@/components/landing/pricing");
    for (const [locale, said] of [
      ["en", [/desktop browser/, /one browser/, /new version; you replace the files/, /doesn’t search by meaning/]],
      ["hi", [/कंप्यूटर के ब्राउज़र/, /एक ही ब्राउज़र/, /फ़ाइलें आप बदलते हैं/, /मतलब से नहीं खोजता/]],
    ]) {
      const page = text(html(Pricing, { t: (await dictionary(locale)).pricing }));
      for (const limit of said) expect(page).toMatch(limit);
    }
  });
  it("old pricing addresses lead to the price on the home page", async () => {
    const { default: config } = await import("../../next.config.ts");
    const to = Object.fromEntries((await config.redirects()).map((r) => [r.source, r.destination]));
    expect(to).toEqual({ "/pricing": "/#pricing", "/hi/pricing": "/hi#pricing" });
  });
  it("the terms and privacy pages sell nothing, and still say what happens to a license key from an older version", async () => {
    const terms = text(html((await import("@/app/(en)/terms/page")).default));
    expect(terms).toMatch(/twtdash is free\./);
    expect(terms).not.toMatch(/\$\d+ per|₹|buyers in India|priority support|early access|Pro costs|refund|renew|billing|checkout|merchant of record/i);
    for (const page of [await import("@/app/(en)/privacy/page"), await import("@/app/hi/privacy/page")]) {
      const words = html(page.default);
      expect(words).toContain('id="license-keys"');
      for (const fact of [/1\.2\.4/, /LemonSqueezy/, /NVIDIA/, /six hours|छह घंटे/, /30 (seconds|सेकंड)/, /ten minutes|दस मिनट/, /about a day|क़रीब एक दिन/]) expect(text(words)).toMatch(fact);
      expect(text(words)).not.toMatch(/[$₹]\d|refund|merchant of record|billing|payment|भुगतान|बिलिंग|पेमेंट/i);
    }
  });
  it("needs nothing remembered: the privacy pages no longer speak of a currency choice", async () => {
    for (const page of [await import("@/app/(en)/privacy/page"), await import("@/app/hi/privacy/page")]) expect(text(html(page.default))).not.toMatch(/switch the currency|मुद्रा|on sale|बिक्री/);
    const { HEAD_SCRIPT } = await import("@/lib/head-script");
    expect(HEAD_SCRIPT).not.toMatch(/localStorage|timeZone|currency|languages/);
  });
});

describe("the English share card", () => {
  it("is drawn even when the font can't be fetched at build time", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    try {
      const { renderOgImage } = await import("@/lib/og");
      const png = Buffer.from(await (await renderOgImage()).arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe("PNG");
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60_000);
});

describe("structured data and link previews", () => {
  it("uses the properties a SoftwareApplication has, and links the install page as such", async () => {
    const { LandingPage } = await import("@/components/landing/landing-page");
    for (const locale of LOCALES) {
      const json = html(LandingPage, { dict: await dictionary(locale) }).match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
      const app = JSON.parse(json)["@graph"].find((n) => n["@type"] === "SoftwareApplication");
      expect(app.installUrl).toMatch(locale === "hi" ? /\/hi\/install$/ : /[^i]\/install$/);
      expect(app.softwareRequirements).toMatch(/desktop browser/);
      expect(app.inLanguage).toHaveLength(10);
      for (const wrong of ["availableLanguage", "browserRequirements", "downloadUrl", "aggregateRating", "review"]) expect(app).not.toHaveProperty(wrong);
    }
  });
  it("names the other language of a page that has one, and says in the title where twtdash can be installed", async () => {
    const [install, terms, hindi] = [await import("@/app/(en)/install/page"), await import("@/app/(en)/terms/page"), await import("@/app/hi/privacy/page")].map((p) => p.metadata);
    expect(install.openGraph.alternateLocale).toEqual(["hi_IN"]);
    expect(hindi.openGraph.alternateLocale).toEqual(["en_US"]);
    expect(terms.openGraph).not.toHaveProperty("alternateLocale");
    expect(install.title).toMatch(/Chrome.*Firefox/);
  });
});

describe("language tags", () => {
  it("name a language, not a country", async () => {
    const { homeMetadata } = await import("@/lib/metadata");
    const en = homeMetadata(await dictionary("en"));
    expect(en.alternates.languages).toEqual({ en: "/", hi: "/hi", "x-default": "/" });
    expect(en.openGraph.locale).toBe("en_US");
    expect(en.keywords ?? (await dictionary("en")).meta.keywords).not.toContain("Hindi bookmark manager");
    const sitemap = (await import("@/app/sitemap")).default();
    for (const page of sitemap.filter((p) => p.alternates)) expect(Object.keys(page.alternates.languages)).toEqual(["en", "hi", "x-default"]);
  });
});

describe("the source code", () => {
  it("is offered for reading, never called open source, as the LICENSE has it", async () => {
    expect(readFileSync(join(web, "../../LICENSE"), "utf8")).toMatch(/View the source code on GitHub/);
    const { BRAND } = await import("@twtdash/shared");
    const { SiteFooter } = await import("@/components/site/site-footer");
    for (const locale of LOCALES) {
      const dict = await dictionary(locale);
      const page = html((await import("@/components/landing/privacy-section")).PrivacySection, { t: dict.trust, locale });
      expect(page).toContain(`href="${BRAND.repoUrl}"`);
      expect(text(page)).toMatch(/Read the source on GitHub|GitHub पर सोर्स कोड पढ़ें/);
      expect(text(page)).not.toMatch(/open.source|ओपन.सोर्स/i);
      expect(page).toContain(`href="${locale === "hi" ? "/hi" : ""}/privacy#permissions"`);
      const footer = html(SiteFooter, { locale, t: dict.footer, homeAria: "home" });
      expect(footer).toContain(`href="${BRAND.repoUrl}"`);
      expect(footer).toContain(`href="${locale === "hi" ? "/hi" : ""}/install#update"`);
      // What a sceptic can check: the code, the permissions, the test results and this release's checksum.
      expect(page).toContain(`href="${BRAND.repoUrl}#what-has-been-tested"`);
      expect(page).toContain(`href="${locale === "hi" ? "/hi" : ""}/install#verify"`);
      expect(text(page)).toContain(JSON.parse(readFileSync(join(web, "public/downloads/version.json"), "utf8")).version);
      expect(text(page)).toMatch(/SHA-256/);
      expect(text(page)).toMatch(/only been tried on a test copy of X, not with a real X account|किसी असली X अकाउंट के साथ नहीं/);
      expect(text(page)).not.toMatch(/\{\w+\}/);
    }
  });
});

describe("what leaves the device", () => {
  it("phones fold away only the rows about things one has to use first", async () => {
    const { PrivacySection } = await import("@/components/landing/privacy-section");
    for (const locale of LOCALES) {
      const { trust } = await dictionary(locale);
      const { rows, more } = trust.leaves;
      const optional = rows.map((r) => /^(If|अगर) /.test(r.when));
      expect(optional).toEqual([false, false, false, true, true, true, true, true]);
      const page = html(PrivacySection, { t: trust, locale });
      const fold = page.slice(page.indexOf("<details"), page.indexOf("</details>"));
      expect(text(fold)).toContain(more(5));
      expect(page.match(/scope="row"/g)).toHaveLength(8);
      expect(fold.match(/scope="row"/g)).toHaveLength(5);
    }
  });
});

describe("share cards", () => {
  it("the prepared ones are real 1200×630 pictures of a sensible size", () => {
    for (const name of ["home-hi", "install-en", "install-hi"]) {
      const png = readFileSync(join(web, `public/media/share/${name}.png`));
      expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
      expect(png.length).toBeLessThan(300_000);
    }
  });
  it("Hindi pages show a Hindi picture, described in Hindi; its headline is the page's own", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(web);
    vi.resetModules();
    for (const [load, card] of [[() => import("@/app/hi/page"), "home-hi"], [() => import("@/app/hi/install/page"), "install-hi"], [() => import("@/app/hi/privacy/page"), "home-hi"]]) {
      const { metadata } = await load();
      for (const images of [metadata.openGraph.images, metadata.twitter.images]) {
        expect(images[0].url).toBe(`/media/share/${card}.png`);
        expect(images[0].alt).toMatch(/[\u0900-\u097f]/);
      }
    }
    const { metadata } = await import("@/app/(en)/install/page");
    expect(metadata.openGraph.images[0].url).toBe("/media/share/install-en.png");
    const { hero } = await dictionary("hi");
    const script = readFileSync(join(web, "scripts/share-cards.mjs"), "utf8");
    for (const line of [hero.titleLine1, hero.titleLine2]) expect(script).toContain(line);
    vi.restoreAllMocks();
  });
});

describe("privacy policy", () => {
  const pages = async () => [await import("@/app/(en)/privacy/page"), await import("@/app/hi/privacy/page")].map((page) => text(html(page.default)));

  it("says what the update check really shows, and names the switch that stops it", async () => {
    const label = (file) => readFileSync(join(web, "../extension/src/i18n", file), "utf8").match(/'settings\.checkUpdates': '([^']+)'/)[1];
    const [en, hi] = await pages();
    expect(en).not.toMatch(/carries no identifier/);
    expect(en).toMatch(/adds the extension's ID to this request/);
    expect(hi).not.toMatch(/न कोई पहचान/);
    expect(hi).toMatch(/एक्सटेंशन की ID अपने-आप जोड़ता है/);
    expect(en).toContain(label("en.ts"));
    expect(hi.normalize("NFC")).toContain(label("locales/hi.ts").normalize("NFC"));
  });

  it("says that turning AI on asks before old posts are sent, and that a question is sent as typed", async () => {
    const [en, hi] = await pages();
    expect(en).toMatch(/asks before it sends any of them/);
    expect(en).toMatch(/question you type in Ask is sent as you wrote it/);
    expect(hi).toMatch(/भेजने से पहले twtdash पूछता है/);
    expect(hi).toMatch(/सवाल वैसा ही भेजा जाता है/);
  });

  it("says pictures come from X's servers only, as the extension's own policy makes sure", async () => {
    const [en, hi] = await pages();
    expect(en).toMatch(/can't load pictures from any other company's server/);
    expect(hi).toMatch(/किसी और कंपनी के सर्वर से तस्वीरें लोड नहीं कर सकता/);
    const config = readFileSync(join(web, "../extension/wxt.config.ts"), "utf8");
    expect(config.match(/"img-src ([^"]+)"/)[1].split(" ").filter((s) => s.includes("."))).toEqual(["https://*.twimg.com"]);
  });

  it("says what is saved about the X account, and that agreeing on Welcome comes first", async () => {
    const label = (file) => readFileSync(join(web, "../extension/src/i18n", file), "utf8").match(/'welcome\.sync': '([^']+)'/)[1].normalize("NFC");
    const [en, hi] = await pages();
    expect(en).toContain(`Until you press ${label("en.ts")} there, twtdash saves nothing from X`);
    expect(hi.normalize("NFC")).toContain(`जब तक आप वहां ${label("locales/hi.ts")} नहीं दबाते, twtdash X से कुछ भी सेव नहीं करता`.normalize("NFC"));
    expect(en).toMatch(/The handle and the number are stored in this browser.*The cookie itself is not kept/);
    expect(hi).toMatch(/हैंडल और नंबर इसी ब्राउज़र में सेव होते हैं.*कुकी ख़ुद न रखी जाती है/);
  });

  it("says that twtdash is in no store at the moment, and promises no date", async () => {
    const [en, hi] = await pages();
    expect(en.match(/twtdash isn't in any browser store at the moment/g)).toHaveLength(2);
    expect(hi.match(/twtdash अभी किसी ब्राउज़र स्टोर में नहीं है/g)).toHaveLength(2);
    for (const page of [en, hi]) expect(page).not.toMatch(/coming soon|will be (available|listed)|जल्द/i);
  });

  it("keeps store installs, website installs and NVIDIA's terms apart, in both languages", async () => {
    const [en, hi] = await pages();
    expect(en).toMatch(/Installed from a browser store.*doesn't ask our website for new versions.*no AI features.*Downloaded from this website.*once a day.*your own NVIDIA API key/);
    expect(hi).toMatch(/ब्राउज़र स्टोर से इंस्टॉल किया हुआ.*नहीं पूछता.*AI फ़ीचर नहीं हैं.*इस वेबसाइट से डाउनलोड किया हुआ.*दिन में एक बार.*अपनी NVIDIA API key/);
    expect(en).toMatch(/improve its products, including AI models/);
    expect(hi).toMatch(/प्रोडक्ट बेहतर बना सकता है, जिनमें AI मॉडल भी शामिल हैं/);
    expect(en).not.toMatch(/our service provider|needs no extra permission/);
    for (const page of [en, hi]) expect(page).toMatch(/Chrome Web Store User Data Policy.*Limited Use/);
  });

  it("says that imported files stay in the browser, and where notes go", async () => {
    const [en, hi] = await pages();
    expect(en).toContain("Files you import are read in your browser. Nothing is sent anywhere.");
    expect(en).toContain("Your notes are left out of copies and exported files unless you include them. A full backup always has them.");
    expect(hi).toMatch(/इंपोर्ट की जाने वाली फ़ाइलें आपके ब्राउज़र में पढ़ी जाती हैं। कहीं कुछ नहीं भेजा जाता।/);
    expect(hi).toMatch(/आपके नोट्स तभी जाते हैं जब आप उन्हें शामिल करें। पूरे बैकअप में वे हमेशा रहते हैं।/);
  });

  it("says what copying for an AI app and searching from the address bar do, and what is kept for them", async () => {
    const [en, hi] = await pages();
    expect(en).toMatch(/makes it in your browser and sends nothing.*goes to the company behind that app.*included only if you choose so when saving a file/);
    expect(hi).toMatch(/ब्राउज़र में ही बनाता है और कुछ नहीं भेजता.*कंपनी को जाता है.*तभी शामिल होते हैं जब आप फ़ाइल सेव करते समय यह चुनें/);
    const keyword = readFileSync(join(web, "../extension/wxt.config.ts"), "utf8").match(/omnibox: \{ keyword: '(\w+)' \}/)[1];
    expect(en).toContain(`When you type ${keyword}, a space and some words in the address bar`);
    expect(hi).toContain(`एड्रेस बार में ${keyword}, स्पेस और कुछ शब्द`);
    expect(en).toMatch(/which links on the Shelf you marked as read.*hint for your first search was shown/);
    expect(hi).toMatch(/शेल्फ़ के वे लिंक जिन्हें आपने पढ़ा हुआ मार्क किया.*पहली सर्च का सुझाव/);
  });

  it("names every host the extension may connect to, as do the home page and the README", async () => {
    const config = readFileSync(join(web, "../extension/wxt.config.ts"), "utf8");
    const line = config.match(/^\s*const hosts = \[(.+)\]\.filter/m)[1];
    // Every entry is an address written out, or the address of our own API. Another kind must be looked at here.
    expect(line.replace(/'https:\/\/[^']+'|new URL\(apiBase\)\.origin|!?flags\.\w+|''|[?:,\s]/g, "")).toBe("");
    const hosts = ["twtdash.vercel.app", ...[...line.matchAll(/'https:\/\/(?:\*\.)?([^']+)'/g)].map((m) => m[1])];
    expect(hosts).toEqual(expect.arrayContaining(["api.crossref.org", "api.datacite.org", "integrate.api.nvidia.com", "twimg.com"]));
    for (const page of await pages()) for (const host of hosts) expect(page).toContain(host);
    const said = [readFileSync(join(web, "../../README.md"), "utf8").split("## What leaves your browser")[1].split("\n## ")[0]];
    for (const locale of LOCALES) said.push(JSON.stringify((await dictionary(locale)).trust.leaves));
    for (const list of said) for (const name of ["Crossref", "DataCite", "NVIDIA", "twtdash.vercel.app"]) expect(list).toContain(name);
  });

  it("says what looking up authors sends, to whom and when, in both versions, and what is kept", async () => {
    const label = (file) => readFileSync(join(web, "../extension/src/i18n", file), "utf8").match(/'shelf\.citeLookUp': '([^']+)'/)[1].normalize("NFC");
    const [en, hi] = (await pages()).map((page) => page.normalize("NFC"));
    expect(en).toContain(`you can press “${label("en.ts")}”`);
    expect(hi).toContain(`“${label("locales/hi.ts")}”`);
    expect(en).toMatch(/Only then does twtdash send the DOIs.*IP address.*sends no name, email address, account, cookies, posts, notes.*after 30 days, but only when you press the button.*not part of a backup.*“Delete everything” removes them/);
    expect(hi).toMatch(/तभी twtdash.*DOI.*IP पता.*30 दिन.*बैकअप में नहीं/);
    expect(en).toMatch(/In both versions[^.]*Crossref and DataCite/);
    expect(en).toMatch(/We transfer data only when[^.]*Crossref and DataCite/);
    expect(en).toMatch(/All network requests twtdash makes use HTTPS[^.]*\.?[^.]*Crossref and DataCite/);
    expect(text(html((await import("@/app/(en)/terms/page")).default))).toMatch(/Crossref and DataCite/);
    const elsewhere = [readFileSync(join(web, "../../README.md"), "utf8"), readFileSync(join(web, "../../release/INSTALL.md"), "utf8")];
    for (const file of elsewhere) expect(file).toMatch(/Crossref and DataCite/);
    for (const locale of LOCALES) elsewhere.push(JSON.stringify((await dictionary(locale)).use));
    for (const said of elsewhere) expect(said).not.toMatch(/without authors|does not know who wrote|लेखक के नाम के बिना/);
  });

  it("has the same sections in both languages, but for the rights outside India", async () => {
    const ids = async (path) => [...html((await import(path)).default).matchAll(/<h[23] id="([^"]+)"/g)].map((m) => m[1]);
    expect(await ids("@/app/hi/privacy/page")).toEqual((await ids("@/app/(en)/privacy/page")).filter((id) => id !== "your-rights"));
  });

  it("doesn't promise to delete what people post on a public tracker", async () => {
    const [en, hi] = await pages();
    expect(en).toMatch(/stays public until it is edited or deleted on GitHub/);
    expect(hi).toMatch(/सपोर्ट GitHub Issues पर है/);
  });

  it("INSTALL.md lists what is sent with AI off", () => {
    const install = readFileSync(join(web, "../../release/INSTALL.md"), "utf8");
    expect(install).not.toMatch(/Nothing is sent anywhere/);
    for (const fact of [/load from X/, /once a day for a new version/, /speech service/]) expect(install).toMatch(fact);
    // The published build has no paid plan.
    expect(install).not.toMatch(/Pro license/);
  });

  it("INSTALL.md makes no promise about how fast a sync is", () => {
    const install = readFileSync(join(web, "../../release/INSTALL.md"), "utf8");
    expect(install).not.toMatch(/per 1,?000/);
    expect(install).not.toMatch(/few minutes/);
    expect(install).toMatch(/the more you have, the longer it takes/);
  });

  it("sends people who withdraw AI consent to the setting the app really has", async () => {
    // Read, not imported: the app's string files start its storage code, which needs a browser.
    const label = (file) => readFileSync(join(web, "../extension/src/i18n", file), "utf8").match(/'settings\.aiFeatures': '([^']+)'/)[1];
    const [en, hi] = [await import("@/app/(en)/privacy/page"), await import("@/app/hi/privacy/page")].map((page) => text(html(page.default)));
    expect(en).toContain(`Settings → ${label("en.ts")}`);
    expect(hi.normalize("NFC")).toContain(`सेटिंग्स → ${label("locales/hi.ts")}`.normalize("NFC"));
  });
});

describe("release notes for version.json", () => {
  const previous = { version: "1.1.0", notes: "New look", notesHi: "नया रूप" };
  it("keeps both languages while the version stays the same", () => {
    expect(releaseNotes({ version: "1.1.0", previous })).toEqual({ notes: "New look", notesHi: "नया रूप" });
  });
  it("starts fresh for a new version, and never pairs new English with old Hindi", () => {
    expect(releaseNotes({ version: "1.2.0", previous })).toEqual({ notes: "" });
    expect(releaseNotes({ version: "1.1.0", previous, notes: "Faster" })).toEqual({ notes: "Faster" });
    expect(releaseNotes({ version: "1.2.0", previous, notes: "Faster", notesHi: "तेज़" })).toEqual({ notes: "Faster", notesHi: "तेज़" });
  });
});

describe("product images", () => {
  it("public/media/product holds exactly the images the site uses", async () => {
    expect(readdirSync(join(web, "public/media/product")).sort()).toEqual(imageFiles());
    expect(imageFiles()).toHaveLength(48);
    const used = new Set(["library", "library-hi"]);
    for (const locale of LOCALES) for (const p of (await dictionary(locale)).use.items) if (p.shot) used.add(p.shot);
    expect([...used].sort()).toEqual(SHOTS.map((s) => s.name).sort());
    expect(Object.keys(JSON.parse(readFileSync(join(web, "lib/product-shots.json"), "utf8")))).toEqual(SHOTS.map((s) => s.name));
    expect(filesOf("recall")).toContain("recall-narrow-light-2x.webp");
  });

  const card = (label, left, top, right, bottom) => ({ label, left, top, right, bottom });
  const screen = (tiles, more = {}) => ({ main: { left: 0, top: 0, right: 788, bottom: 760 }, tiles, covered: [], overhang: [], pictures: [], loading: 0, ...more });
  const good = [card("ipl", 32, 100, 392, 288), card("upsc", 404, 100, 764, 268), card("tea", 404, 280, 764, 622)];
  const wall = { wall: true };

  it("accepts a wall that is laid out properly", () => expect(layoutProblems(screen(good), wall)).toEqual([]));
  it("refuses a blank screen", () => {
    expect(layoutProblems(screen([]), wall).join()).toMatch(/blank/);
    expect(layoutProblems({ main: null }).join()).toMatch(/no <main>/);
  });
  it("refuses cards that are cut off, overlap, touch or lie under something", () => {
    expect(layoutProblems(screen([good[0], card("upsc", 425, 100, 812, 268)]), wall).join()).toMatch(/clipped: "upsc"/);
    expect(layoutProblems(screen([...good.slice(0, 2), card("tea", 404, 254, 764, 596)]), wall).join()).toMatch(/overlap: "upsc" and "tea"/);
    expect(layoutProblems(screen([...good.slice(0, 2), card("tea", 404, 268, 764, 596)]), wall).join()).toMatch(/no gap/);
    expect(layoutProblems(screen(good, { covered: ["tea"] }), wall).join()).toMatch(/covered/);
    expect(layoutProblems(screen(good, { overhang: ["Save"] }), wall).join()).toMatch(/clipped: "Save"/);
  });
  it("waits for photos and for parts that are loading", () => {
    expect(layoutProblems(screen(good, { pictures: ["/demo/tea.webp"], loading: 2 }), wall)).toHaveLength(2);
  });

  /** A grey picture with a page tone of 17, and boxes of another tone drawn on it. */
  const picture = (width, height, boxes) => {
    const px = new Uint8Array(width * height).fill(17);
    for (const [x0, y0, x1, y1, tone] of boxes) for (let y = y0; y < y1; y++) px.fill(tone, y * width + x0, y * width + x1);
    return px;
  };
  it("refuses a picture that is mostly one empty band", () => {
    expect(emptyShare(picture(400, 500, [[20, 10, 380, 60, 200]]), 400, 500)).toBeGreaterThan(MAX_EMPTY);
    expect(emptyShare(picture(400, 500, [[20, 10, 380, 400, 200]]), 400, 500)).toBeLessThan(0.25);
  });
  it("refuses a picture where a card runs into the right edge, even a card of nearly the page's tone", () => {
    expect(hasRightMargin(picture(1576, 1504, [[64, 280, 1528, 1200, 26]]), 1576, 1504)).toBe(true);
    expect(hasRightMargin(picture(1576, 1504, [[64, 280, 1576, 1200, 26]]), 1576, 1504)).toBe(false);
  });
  it("tells a frame full of cards from a blurred one with a word on it", () => {
    const cards = Array.from({ length: 36 }, (_, i) => [20 + (i % 6) * 60, 10 + Math.floor(i / 6) * 60, 60 + (i % 6) * 60, 50 + Math.floor(i / 6) * 60, 200]);
    expect(sharpShare(picture(400, 400, cards), 400, 400)).toBeGreaterThan(MIN_DETAIL);
    expect(sharpShare(picture(400, 400, [[180, 190, 220, 210, 255]]), 400, 400)).toBeLessThan(0.1);
  });
});
