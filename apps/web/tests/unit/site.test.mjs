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
      expect(page).toContain("Documents\\twtdash");
      expect(page).not.toContain("\\\\");
      expect(page).toContain("Replace the files in the destination");
      expect(page).toMatch(/Mac:/);
    }
    expect(en).toMatch(/the folder you loaded twtdash from before/);
    expect(en).toMatch(/Library looks empty\?.*Don’t remove the old twtdash card/);
    expect(hi).toMatch(/लाइब्रेरी ख़ाली दिख रही है\?/);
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
      expect(text(button)).toBe(locale === "hi" ? "Chrome के लिए डाउनलोड करें" : "Download for Chrome");
      expect(step).toMatch(/<div id="verify"><details class="group"><summary/);
    }
  });

  it("says next to the download buttons that Firefox forgets twtdash, and promises no .xpi", async () => {
    for (const [locale, limit] of [
      ["en", /Firefox removes twtdash each time it restarts/],
      ["hi", /Firefox हर रीस्टार्ट पर twtdash को हटा देता है/],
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
    const t = { ...(await dictionary(locale)).header, cta: "CTA" };
    return html(SiteHeader, { locale, t, chromeHref: "/install#chrome", chromeZip: zip }).match(/<a [^>]*>CTA<\/a>/)[0];
  };
  it("downloads on the install guide, and leads to the guide everywhere else", async () => {
    for (const path of ["/install", "/hi/install"]) expect(await button(path)).toMatch(/href="\/downloads\/twtdash-chrome\.zip"[^>]*download|download[^>]*href="\/downloads\/twtdash-chrome\.zip"/);
    for (const path of ["/", "/privacy", "/hi"]) expect(await button(path)).toContain('href="/install#chrome"');
    // With a store listing the button is the listing's, on every page.
    expect(await button("/install", null)).toContain('href="/install#chrome"');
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

describe("what the pages promise", () => {
  const answer = (item) => text(renderToStaticMarkup(item.a));

  it("refunds: the FAQ covers renewals, as the terms do, and links to them", async () => {
    expect(text(readFileSync(join(web, "app/(en)/terms/page.tsx"), "utf8"))).toMatch(/initial purchase or of a renewal charge/);
    for (const [locale, renewal] of [
      ["en", /within 14 days of your purchase or of a renewal charge/],
      ["hi", /ख़रीदने या रिन्यू का पैसा कटने के 14 दिन के अंदर/],
    ]) {
      const item = (await dictionary(locale)).faq.items.find((i) => /refund|रिफ़ंड/.test(i.q));
      expect(item.text).toMatch(renewal);
      expect(answer(item)).toMatch(renewal);
      expect(renderToStaticMarkup(item.a)).toContain('href="/terms#refunds"');
    }
  });

  it("phone bookmarks: says that a sync brings them in", async () => {
    // The FAQ says it, and so does the last step of the guide's first sync.
    for (const [locale, sync, step] of [
      ["en", /X app are added the next time you click Sync/, /ones you bookmark on your phone, click the twtdash icon and choose Sync/],
      ["hi", /X ऐप में किए गए बुकमार्क तब जुड़ते हैं.*“सिंक करें”/, /फ़ोन पर किए बुकमार्क के लिए twtdash आइकन पर क्लिक करके सिंक करें दबाएं/],
    ]) {
      const item = (await dictionary(locale)).faq.items.find((i) => i.id === "mobile");
      expect(item.text).toMatch(sync);
      expect(answer(item)).toMatch(sync);
      expect(text(await guide(locale))).toMatch(step);
    }
  });

  it("explains the Hindi word that the English page opens on", async () => {
    const { demo } = await dictionary("en");
    expect(demo.initial).toBe("padhai");
    expect(demo.caption).toMatch(/^“Padhai” is Hindi for study/);
  });

  it("image descriptions name nothing that is not in the pictures", async () => {
    for (const locale of LOCALES) {
      const { india, features } = await dictionary(locale);
      expect(india.shotAlt).not.toMatch(/लाख|हज़ार/);
      expect(features.pair.find((p) => p.shot.startsWith("shelf")).alt).not.toMatch(/Export|एक्सपोर्ट|tabs|टैब/);
    }
  });
});

describe("privacy policy", () => {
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
    expect(imageFiles()).toHaveLength(56);
    const used = new Set(["library", "library-hi", "india-hi"]);
    for (const locale of LOCALES) for (const p of (await dictionary(locale)).features.pair) used.add(p.shot);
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
