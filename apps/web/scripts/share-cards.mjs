#!/usr/bin/env node
/**
 * The share cards Satori can't draw (it doesn't shape Devanagari) or that differ from the home page's.
 *   node apps/web/scripts/share-cards.mjs http://localhost:3407
 * Writes apps/web/public/media/share/{home-hi,install-en,install-hi}.png, 1200×630. The cards are set in the
 * fonts the site itself serves: each is drawn inside the site's own Hindi page, so nothing is downloaded.
 * Look at the vowel signs before committing a card; nothing here can judge them.
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const puppeteer = createRequire(join(web, "../extension/package.json"))("puppeteer-core");
const sharp = createRequire(join(web, "package.json"))("sharp");
const BASE = (process.argv[2] ?? "").replace(/\/+$/, "");
if (!/^http:\/\/localhost:\d+$/.test(BASE)) throw new Error("Give the address of a local build of the site, e.g. http://localhost:3407");
const OUT = join(web, "public/media/share");

/** The Hindi headline is the one of lib/i18n/hi.tsx (hero): change it there first. The alt texts in meta.ogAlt and meta.install.ogAlt repeat these words. */
const CARDS = [
  { file: "home-hi", lang: "hi", lines: ["X पर सेव की हुई पोस्ट", "अब आसानी से मिलेगी।"], size: 92, sub: "आपके X बुकमार्क, छंटे हुए और खोजने लायक। मुफ़्त, और आपके ब्राउज़र में ही।" },
  { file: "install-en", lang: "en", lines: ["Install twtdash"], size: 118, sub: "On a computer, in Chrome, Edge, Brave, Arc, Opera or Firefox. Free, with no account." },
  { file: "install-hi", lang: "hi", lines: ["twtdash इंस्टॉल करें"], size: 104, sub: "कंप्यूटर पर, Chrome, Edge, Brave, Arc, Opera या Firefox में। मुफ़्त, और अकाउंट भी नहीं बनाना।" },
];

/** Runs in the page. Colours as in lib/og.tsx. */
function draw({ lang, lines, size, sub }) {
  const root = getComputedStyle(document.documentElement);
  const font = [root.getPropertyValue("--font-geist"), root.getPropertyValue("--font-deva")].filter(Boolean).join(", ");
  const el = (tag, css, text = "") => Object.assign(document.createElement(tag), { style: css, textContent: text });
  const card = el("div", `position:fixed;inset:0;z-index:9999;width:1200px;height:630px;box-sizing:border-box;padding:64px;display:flex;flex-direction:column;justify-content:space-between;background:#EBEAE7;color:#141414;font-family:${font}`);
  card.id = "share-card";
  card.lang = lang;
  const name = el("div", "display:flex;align-items:center;gap:16px;font-size:38px;font-weight:600;letter-spacing:-1px");
  name.innerHTML =
    '<svg width="52" height="52" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#3D5BD9"/><path transform="translate(-2 0)" d="M44 24h44a7 7 0 0 1 7 7v71.2a3.2 3.2 0 0 1-5 2.6L66 88 42 104.8a3.2 3.2 0 0 1-5-2.6V31a7 7 0 0 1 7-7z" fill="#fff"/><rect x="52" y="49" width="24" height="9" rx="4.5" fill="#3D5BD9"/></svg>twtdash';
  const words = el("div", "");
  for (const line of lines) words.append(el("div", `font-size:${size}px;font-weight:600;line-height:${lang === "hi" ? 1.32 : 1};letter-spacing:${lang === "hi" ? 0 : "-0.05em"};white-space:nowrap`, line));
  words.append(el("div", `margin-top:28px;max-width:980px;font-size:32px;line-height:${lang === "hi" ? 1.55 : 1.4};color:#3B3B39`, sub));
  card.append(name, words);
  document.body.append(card);
  return font;
}

mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630 });
  for (const card of CARDS) {
    // Twice: the site's fonts are `display: optional`, so they are only sure to be used once they are in the cache.
    for (let i = 0; i < 2; i++) await page.goto(`${BASE}/hi`, { waitUntil: "networkidle0" });
    const font = await page.evaluate(draw, card);
    const { loaded, over } = await page.evaluate(async (families) => {
      const loaded = [];
      for (const f of families.split(",")) loaded.push(...(await document.fonts.load(`600 40px ${f}`, "aक")).map((x) => x.family));
      await document.fonts.ready;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      // Measured only now: in a stand-in font the words have another width.
      const over = [...document.querySelectorAll("#share-card div")].filter((d) => d.scrollWidth > d.clientWidth + 1 || d.getBoundingClientRect().right > 1137);
      return { loaded, over: over.map((d) => d.textContent) };
    }, font);
    if (!loaded.some((f) => /devanagari/i.test(f)) || !loaded.some((f) => /geist/i.test(f))) throw new Error(`The site's fonts didn't load (${loaded.join(", ")})`);
    if (over.length) throw new Error(`${card.file}: too wide: ${over.join(" / ")}`);
    const shot = await page.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } });
    const { size } = await sharp(shot).png({ palette: true, colours: 64, compressionLevel: 9 }).toFile(join(OUT, `${card.file}.png`));
    if (size > 300_000) throw new Error(`${card.file}.png has ${size} bytes`);
    console.log(`${card.file}.png ${size} bytes`);
  }
} finally {
  await browser.close();
}
