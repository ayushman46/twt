#!/usr/bin/env node
/**
 * Regenerate the pictures of the product on the website (features and the India
 * section) from the real dashboard.
 *
 *   node apps/web/scripts/capture-product.mjs [--skip-build] [--only=library,shelf-hi] [--out=<folder>]
 *
 * What it does:
 *   1. builds the extension's preview harness (the real dashboard with a fake
 *      extension API; apps/extension/bench/e2e/lib/server.mjs `buildPreview`);
 *   2. opens it with the built-in sample library (`?demo`) in headless Chrome;
 *   3. screenshots each screen below in dark and light, as a desktop window
 *      ("wide") and a narrow window ("narrow", shown to phones);
 *   4. writes WebP files to apps/web/public/media/product/
 *        <shot>-<wide|narrow>-<dark|light>-<1x|2x>.webp
 *      plus lib/product-shots.json (pixel sizes, read by components/landing/product-shot.tsx).
 *
 * A picture is only taken when the screen passes the checks in product-shots.mjs:
 * cards are there, none is cut off, covered or overlapping, and every photo has
 * loaded. A shot that fails writes nothing (the old files stay), the other shots
 * go on, and the script ends with exit code 1 and the reasons.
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
 *   --out=<folder> write the images and the manifest there, not into the site (for a trial run)
 * Environment:
 *   CAPTURE_SCRATCH  scratch folder for the build and browser profile (default: <tmp>/twtdash-capture)
 *   CAPTURE_PORT     first port to try for the preview server (default: 5380)
 *   CHROME_PATH      Chrome executable (default: the Windows install path)
 *
 * Dependencies are borrowed: puppeteer-core from apps/extension, sharp from apps/web (it ships with Next.js).
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { emptyShare, FORMATS, hasRightMargin, layoutProblems, MAX_EMPTY, readLayout, SHOTS, THEMES, watchLayout } from "./product-shots.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const extRoot = resolve(webRoot, "../extension");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const trial = args.find((a) => a.startsWith("--out="))?.slice(6);
const outDir = trial ? resolve(trial) : join(webRoot, "public/media/product");
const manifestFile = trial ? join(outDir, "product-shots.json") : join(webRoot, "lib/product-shots.json");
const only = args
  .find((a) => a.startsWith("--only="))
  ?.slice(7)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const unknown = only?.filter((name) => !SHOTS.some((s) => s.name === name)) ?? [];
if (unknown.length) throw new Error(`No such shot: ${unknown.join(", ")}. There are ${SHOTS.map((s) => s.name).join(", ")}.`);

const scratch = process.env.CAPTURE_SCRATCH || join(tmpdir(), "twtdash-capture");
mkdirSync(scratch, { recursive: true });
// bench/e2e/lib/env.mjs reads QA_SCRATCH when it is imported: keep this run in its own folder.
process.env.QA_SCRATCH = scratch;

const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const puppeteer = createRequire(join(extRoot, "package.json"))("puppeteer-core");
const sharp = createRequire(join(webRoot, "package.json"))("sharp");
const { buildPreview, serveStatic } = await import(pathToFileURL(join(extRoot, "bench/e2e/lib/server.mjs")).href);

/**
 * Clipped shots sit in a slot about 780px wide. The window is resized until the
 * content column is that wide (whatever the sidebar is doing at that size), so
 * the UI is shown at close to its real size instead of being shrunk to fit.
 */
const CLIPPED_COLUMN = { width: 788, height: 760 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait until nothing is wrong with the screen and it has stopped moving. A busy machine can take seconds to lay a wall out again. */
async function settled(page, shot) {
  const deadline = Date.now() + 15_000;
  let before = "";
  let problems = [];
  while (Date.now() < deadline) {
    await sleep(300);
    const layout = await page.evaluate(readLayout);
    problems = layoutProblems(layout, shot);
    const now = JSON.stringify(layout);
    if (!problems.length && now === before) return;
    before = now;
  }
  throw new Error(problems.length ? [...new Set(problems)].slice(0, 6).join("; ") : "the screen never stopped moving");
}

async function capture(page, base, shot, format, theme) {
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
    // The sample library brings its own pictures: nothing needs another machine.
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
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await settled(page, shot);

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
  // Without captureBeyondViewport: false, a clipped screenshot resizes the page while it is being taken.
  // The card wall then lays itself out for that other size, and is photographed cut off, overlapping or empty.
  await page.evaluate(watchLayout);
  const png = Buffer.from(await page.screenshot({ type: "png", captureBeyondViewport: false, ...(clip ? { clip } : {}) }));
  const moved = await page.evaluate(() => window.__moved);
  if (moved) throw new Error(`the screen moved while it was photographed (${moved})`);
  // The last word belongs to the picture itself: what the browser laid out isn't always what it painted.
  const { data, info } = await sharp(png).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
  const empty = emptyShare(data, info.width, info.height);
  if (empty > MAX_EMPTY) throw new Error(`blank: ${Math.round(empty * 100)}% of the picture's height is one empty band`);
  if (clipped && !hasRightMargin(data, info.width, info.height)) throw new Error("clipped: something in the picture runs into its right edge");
  return png;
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
const server = await serveStatic(built.outDir, Number(process.env.CAPTURE_PORT) || 5380);
const userDataDir = mkdtempSync(join(scratch, "profile-"));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--lang=en-US", "--force-color-profile=srgb"],
});

mkdirSync(outDir, { recursive: true });
let manifest = {};
try {
  manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
} catch {
  // First run: start a new manifest.
}

const failures = [];
try {
  for (const shot of SHOTS) {
    if (only && !only.includes(shot.name)) continue;
    console.log(shot.name);
    const taken = [];
    for (const format of Object.keys(FORMATS)) {
      for (const theme of THEMES) {
        const page = await browser.newPage();
        try {
          taken.push({ format, theme, png: await capture(page, server.url, shot, format, theme) });
        } catch (err) {
          failures.push(`${shot.name}-${format}-${theme}: ${err.message}`);
          console.error(`  ! ${failures.at(-1)}`);
        } finally {
          await page.close();
        }
      }
    }
    // All four or none: a shot must not mix an old look with a new one.
    if (taken.length < Object.keys(FORMATS).length * THEMES.length) continue;
    const sizes = {};
    for (const { format, theme, png } of taken) sizes[format] = await writeVariants(shot.name, format, theme, png);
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
if (failures.length) {
  console.error(`\n${failures.length} captures failed; their shots were not written:\n  ${failures.join("\n  ")}`);
  process.exitCode = 1;
}
