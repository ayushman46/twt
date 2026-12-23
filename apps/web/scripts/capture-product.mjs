#!/usr/bin/env node
/**
 * Regenerate the product images the website shows (hero, benefit rows, the
 * India section and the share card) from the real dashboard.
 *
 *   node apps/web/scripts/capture-product.mjs [--skip-build] [--only=library,search] [--offline]
 *
 * What it does:
 *   1. builds the extension's preview harness (the real dashboard with a fake
 *      extension API; apps/extension/bench/e2e/lib/server.mjs `buildPreview`);
 *   2. opens it with the built-in sample library (`?demo`) in headless Chrome;
 *   3. screenshots each screen below in dark and light, as a desktop window
 *      ("wide") and a narrow window ("narrow", shown to phones);
 *   4. writes WebP files to apps/web/public/media/product/
 *        <shot>-<wide|narrow>-<dark|light>-<1x|2x>.webp
 *      plus lib/product-shots.json (pixel sizes, read by components/landing/product-shot.tsx)
 *      and assets/og-product.png (the screenshot inside the Open Graph image).
 *
 * Nothing is drawn by hand: every pixel is the app rendering its own sample
 * posts. The only change made for the camera is hiding the "You're exploring
 * sample data" banner; the site says "shown with sample posts" under the image instead.
 *
 * Run it again whenever the dashboard's look changes, then rebuild the site.
 *
 * Options:
 *   --skip-build   reuse the last preview build in the scratch folder
 *   --only=a,b     capture only these shots (the manifest keeps the others)
 *   --offline      don't fetch the sample photos (picsum.photos); neutral placeholders are drawn instead
 * Environment:
 *   CAPTURE_SCRATCH  scratch folder for the build and browser profile (default: <tmp>/twtdash-capture)
 *   CHROME_PATH      Chrome executable (default: the Windows install path)
 *
 * Dependencies are borrowed: puppeteer-core from apps/extension, sharp from apps/web (it ships with Next.js).
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const extRoot = resolve(webRoot, "../extension");
const outDir = join(webRoot, "public/media/product");
const manifestFile = join(webRoot, "lib/product-shots.json");
const ogFile = join(webRoot, "assets/og-product.png");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const only = args
  .find((a) => a.startsWith("--only="))
  ?.slice(7)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const scratch = process.env.CAPTURE_SCRATCH || join(tmpdir(), "twtdash-capture");
mkdirSync(scratch, { recursive: true });
// bench/e2e/lib/env.mjs reads QA_SCRATCH when it is imported: keep this run in its own folder.
process.env.QA_SCRATCH = scratch;

const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const puppeteer = createRequire(join(extRoot, "package.json"))("puppeteer-core");
const sharp = createRequire(join(webRoot, "package.json"))("sharp");
const { buildPreview, serveStatic } = await import(pathToFileURL(join(extRoot, "bench/e2e/lib/server.mjs")).href);

/** What the "search" capture has typed into the search bar. */
const SEARCH_QUERY = "free";

/**
 * The screens the site shows. `clip: "main"` keeps only the content column
 * (no sidebar) in the wide capture, so the UI stays readable in a half-width slot.
 */
const SCREENS = [
  { name: "library", hash: "#/library/all" },
  { name: "search", hash: `#/library/all?q=${encodeURIComponent(SEARCH_QUERY)}`, clip: "main" },
  { name: "category", hash: "#/library/category/ai", clip: "main" },
  { name: "recall", hash: "#/recall", clip: "main" },
  { name: "shelf", hash: "#/shelf", clip: "main" },
];
/** Every screen in English and again with the interface in Hindi ("<name>-hi"), plus the India section's image. */
const SHOTS = [
  ...SCREENS,
  ...SCREENS.map((s) => ({ ...s, name: `${s.name}-hi`, lang: "hi" })),
  // Hindi interface, searching for posts written in Hindi (the `lang:` operator).
  { name: "india-hi", hash: `#/library/all?q=${encodeURIComponent("lang:hi")}`, lang: "hi", clip: "main" },
];
const FORMATS = {
  wide: { width: 1280, height: 800 },
  narrow: { width: 430, height: 640 },
};
/**
 * Clipped shots sit in a slot about 780px wide. The window is resized until the
 * content column is that wide (whatever the sidebar is doing at that size), so
 * the UI is shown at close to its real size instead of being shrunk to fit.
 */
const CLIPPED_COLUMN = { width: 788, height: 760 };
const THEMES = ["dark", "light"];
/** Hosts the sample library loads photos from. Everything else off-machine is blocked. */
const PHOTO_HOSTS = /(^|\.)picsum\.photos$/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function placeholderSvg(theme) {
  const fill = theme === "dark" ? "#222226" : "#ebebe7";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="100%" height="100%" fill="${fill}"/></svg>`;
}

async function capture(browser, base, shot, format, theme) {
  const page = await browser.newPage();
  const clipped = Boolean(shot.clip) && format === "wide";
  let { width, height } = clipped ? { width: CLIPPED_COLUMN.width + 272, height: CLIPPED_COLUMN.height } : FORMATS[format];
  await page.setViewport({ width, height, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([
    { name: "prefers-color-scheme", value: theme },
    { name: "prefers-reduced-motion", value: "reduce" },
  ]);
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.protocol === "data:" || url.protocol === "blob:" || ["127.0.0.1", "localhost"].includes(url.hostname)) return void req.continue();
    if (req.resourceType() === "image") {
      if (!flag("offline") && PHOTO_HOSTS.test(url.hostname)) return void req.continue();
      return void req.respond({ status: 200, contentType: "image/svg+xml", body: placeholderSvg(theme) });
    }
    return void req.abort("blockedbyclient");
  });
  // Settings live in the preview's storage shim (apps/extension/preview/browser-shim.ts).
  await page.evaluateOnNewDocument(
    (language, theme) => {
      try {
        localStorage.setItem("__twtdash_preview_storage", JSON.stringify({ settings: { language, theme } }));
      } catch {
        /* the capture still runs in the default language */
      }
    },
    shot.lang ?? "en",
    theme,
  );

  await page.goto(`${base}?demo&sync=synced&theme=${theme}${shot.hash}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.waitForFunction(() => (document.querySelector("#root")?.children.length ?? 0) > 0, { timeout: 60_000 });
  await page.waitForFunction(() => performance.getEntriesByName("data:complete").length > 0, { timeout: 60_000 }).catch(() => undefined);
  await page.waitForFunction(() => !document.querySelector("main .skeleton"), { timeout: 15_000 }).catch(() => undefined);
  // The banner about sample data is replaced by a caption on the website.
  await page.addStyleTag({ content: "[data-demo-banner]{display:none!important} *{caret-color:transparent!important}" });
  if (clipped) {
    // The sidebar changes width at some window sizes: converge on the window that gives the wanted column.
    for (let i = 0; i < 4; i++) {
      const column = await page.evaluate((selector) => Math.round(document.querySelector(selector)?.getBoundingClientRect().width ?? 0), shot.clip);
      if (!column || Math.abs(column - CLIPPED_COLUMN.width) <= 2) break;
      width += CLIPPED_COLUMN.width - column;
      await page.setViewport({ width, height, deviceScaleFactor: 2 });
      await sleep(400);
    }
  }
  await page.evaluate(() => document.fonts.ready);
  await page
    .waitForFunction(() => [...document.images].every((img) => img.complete), { timeout: 20_000 })
    .catch(() => console.warn(`  ! ${shot.name} ${format} ${theme}: some images had not loaded after 20 s`));
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await sleep(600);

  let clip;
  if (clipped) {
    const box = await page.evaluate((selector) => {
      const r = document.querySelector(selector)?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    }, shot.clip);
    if (!box) throw new Error(`${shot.name}: no <${shot.clip}> element to clip to`);
    const x = Math.max(0, Math.round(box.x));
    const y = Math.max(0, Math.round(box.y));
    clip = { x, y, width: Math.min(width - x, Math.round(box.width)), height: height - y };
  }
  const png = await page.screenshot({ type: "png", ...(clip ? { clip } : {}) });
  await page.close();
  return Buffer.from(png);
}

async function writeVariants(name, format, theme, png) {
  const meta = await sharp(png).metadata();
  const cssWidth = Math.round(meta.width / 2);
  const cssHeight = Math.round(meta.height / 2);
  const stem = join(outDir, `${name}-${format}-${theme}`);
  const webp = { quality: 82, effort: 6, smartSubsample: true };
  const two = await sharp(png).webp(webp).toFile(`${stem}-2x.webp`);
  const one = await sharp(png).resize({ width: cssWidth, kernel: "lanczos3" }).webp(webp).toFile(`${stem}-1x.webp`);
  console.log(`  ${name}-${format}-${theme}: ${cssWidth}×${cssHeight}, ${Math.round(one.size / 1024)} KB / ${Math.round(two.size / 1024)} KB`);
  return { width: cssWidth, height: cssHeight };
}

const built = buildPreview({ skip: flag("skip-build"), quiet: true });
console.log(built.skipped ? `Using the preview build in ${built.outDir}` : `Built the preview in ${(built.ms / 1000).toFixed(1)} s`);
const server = await serveStatic(built.outDir, 5380, 5389);
const userDataDir = mkdtempSync(join(scratch, "profile-"));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--lang=en-US", "--force-color-profile=srgb"],
});

mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(ogFile), { recursive: true });
let manifest = {};
try {
  manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
} catch {
  // First run: start a new manifest.
}

try {
  for (const shot of SHOTS) {
    if (only && !only.includes(shot.name)) continue;
    console.log(shot.name);
    const sizes = {};
    for (const format of Object.keys(FORMATS)) {
      for (const theme of THEMES) {
        const png = await capture(browser, server.url, shot, format, theme);
        sizes[format] = await writeVariants(shot.name, format, theme, png);
        if (shot.name === "library" && format === "wide" && theme === "dark") {
          // Satori (next/og) reads PNG, not WebP.
          await sharp(png).resize({ width: 1280 }).png({ compressionLevel: 9, palette: true, quality: 90 }).toFile(ogFile);
        }
      }
    }
    manifest[shot.name] = sizes;
  }
} finally {
  await Promise.race([browser.close(), sleep(5000)]).catch(() => undefined);
  await server.close();
  for (let i = 0; i < 10 && existsSync(userDataDir); i++) {
    try {
      rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      await sleep(300);
    }
  }
}

const ordered = Object.fromEntries(SHOTS.filter((s) => manifest[s.name]).map((s) => [s.name, manifest[s.name]]));
writeFileSync(manifestFile, `${JSON.stringify(ordered, null, 2)}\n`);
console.log(`Wrote ${manifestFile}`);
