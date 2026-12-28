#!/usr/bin/env node
/**
 * twtdash website check: a re-runnable end-to-end QA pass over the marketing
 * site and the hosted API.
 *
 *   node tests/site-check.mjs [baseUrl] [--only=pages,downloads,video]   (default http://localhost:3302, every stage)
 *
 * Run it against a production build (`npx next build && npx next start -p 3302`).
 * Exit code is 1 when any check fails. Results: tests/results/site-check.json.
 *
 * Page matrix — every page × dark/light × desktop 1440×900 / phone 390×844:
 *   HTTP 200 · no console/page errors · no failed same-origin requests ·
 *   no unused preloads · no horizontal overflow ·
 *   axe-core WCAG 2.1 AA (no critical/serious; also with the mobile menu open) ·
 *   SEO basics · image alt text · accessible names for links and buttons.
 * Widths: every page at 320, 360, 390 and 430 px, on a phone and in a computer's small window.
 * Site-wide: internal links and #anchors resolve, sitemap/robots, 404 page.
 * Functional: the same price for everybody, whatever their time zone and
 *   language, with nothing kept in the browser; language switcher, FAQ keyboard + expanded state, mobile
 *   menu, install-page downloads.
 * Landing: section order, one ink button in the first screen, the live search
 *   (server-rendered, typing, categories, keyboard, one change of height, static
 *   without JavaScript), the phone's "send the link" action, the real product
 *   captures (right theme and size, every file present, no layout shift),
 *   12px radii, structured data (SoftwareApplication + FAQPage, no
 *   invented ratings), the share image, and the launch video block (absent
 *   without the file; lazy, muted and labelled with it).
 * Trust: honest install buttons, no paid plan on the public pages, /api/version
 *   matches the published zips (SHA-256), checksums and permissions on the
 *   pages that promise them.
 * API: /api/health shape, CORS preflight, auth, malformed/oversized bodies,
 *   wrong methods, unknown routes, no 500s, no HTML or stack traces.
 *
 * Optional environment:
 *   For the license checks, start the server with LEMONSQUEEZY_STORE_ID=1 and
 *   LEMONSQUEEZY_API_BASE=http://127.0.0.1:9 (nothing there: the junk keys then
 *   never reach the real LemonSqueezy). Without a store id the suite checks that
 *   every license is refused, and warns.
 *   SITE_CHECK_DEV_LICENSE  the server's TWTDASH_DEV_LICENSE (test value), so
 *                           body validation behind auth on /api/categorize and
 *                           /api/ask is exercised too.
 *   SITE_CHECK_CONCURRENCY  parallel pages for the matrix (default 4).
 *   CHROME_PATH             Chrome executable (default: the Windows install path).
 *
 * Dependencies are borrowed from apps/extension/node_modules (puppeteer-core,
 * axe-core) so the web app needs no extra installs.
 */

import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MIN_DETAIL, sharpShare } from "../scripts/product-shots.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const extensionRequire = createRequire(resolve(here, "../../extension/package.json"));
const sharp = createRequire(resolve(here, "../package.json"))("sharp");
const puppeteer = extensionRequire("puppeteer-core");
const AXE_SOURCE = readFileSync(extensionRequire.resolve("axe-core/axe.min.js"), "utf8");

/** --only=pages,downloads runs just those stages (see main) and leaves tests/results alone. */
const ONLY = (process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "").split(",").filter(Boolean);
const BASE = (process.argv.slice(2).find((a) => !a.startsWith("--")) || "http://localhost:3302").replace(/\/+$/, "");
const ORIGIN = new URL(BASE).origin;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const CONCURRENCY = Math.max(1, Number(process.env.SITE_CHECK_CONCURRENCY) || 4);
const DEV_LICENSE = process.env.SITE_CHECK_DEV_LICENSE?.trim() || "";
const RESULTS_DIR = join(here, "results");

/** Production origin baked into canonical / og:image URLs; mapped onto BASE for fetching. */
const PROD_ORIGINS = new Set(["https://twtdash.vercel.app"]);

const PAGES = [
  { path: "/", lang: "en", hreflang: true },
  { path: "/install", lang: "en" },
  { path: "/privacy", lang: "en" },
  { path: "/terms", lang: "en" },
  { path: "/hi", lang: "hi", hreflang: true },
  { path: "/hi/install", lang: "hi" },
  { path: "/hi/privacy", lang: "hi" },
];
/** The two landing pages, which share every section. */
const LANDINGS = [
  { path: "/", lang: "en" },
  { path: "/hi", lang: "hi" },
];
const SCHEMES = ["dark", "light"];
const VIEWPORTS = {
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  phone: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
/** The page asks the browser what it is (lib/head-script.ts): a small window alone is not a phone. */
const PHONE_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36";
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/* -------------------------------------------------------------------------- */
/* Result bookkeeping                                                          */
/* -------------------------------------------------------------------------- */

const results = [];

/** Record one check. status: "pass" | "fail" | "warn". */
function record(group, name, status, details = "", context = {}) {
  results.push({ group, name, status, details: typeof details === "string" ? details : JSON.stringify(details), ...context });
}
const check = (group, name, ok, details, context) => record(group, name, ok ? "pass" : "fail", ok ? "" : details, context);

function toBaseUrl(url) {
  const u = new URL(url, BASE);
  if (PROD_ORIGINS.has(u.origin)) return `${BASE}${u.pathname}${u.search}`;
  return u.href;
}

function isInternal(url) {
  const u = new URL(url, BASE);
  return u.origin === ORIGIN || PROD_ORIGINS.has(u.origin);
}

const fetchCache = new Map();
/** GET once per URL (the response body is read so the connection is released). */
function cachedGet(url) {
  if (!fetchCache.has(url)) {
    fetchCache.set(
      url,
      fetch(url, { redirect: "follow" })
        .then(async (res) => ({ status: res.status, type: res.headers.get("content-type") || "", url: res.url, body: await res.text() }))
        .catch((err) => ({ status: 0, type: "", url, body: "", error: String(err) })),
    );
  }
  return fetchCache.get(url);
}

async function pool(items, limit, worker) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await worker(queue.shift());
  });
  await Promise.all(runners);
}

/* -------------------------------------------------------------------------- */
/* Browser helpers                                                             */
/* -------------------------------------------------------------------------- */

async function newPage(context, { viewport = "desktop", scheme = "dark", timezone = "America/New_York" } = {}) {
  const page = await context.newPage();
  await page.setViewport(VIEWPORTS[viewport]);
  if (viewport === "phone") await page.setUserAgent(PHONE_AGENT);
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
  await page.emulateTimezone(timezone);
  await page.setExtraHTTPHeaders({ "Accept-Language": "en-US,en;q=0.9" });
  page.setDefaultTimeout(20_000);
  return page;
}

/** Collects console errors, uncaught exceptions and failed same-origin requests. */
function watch(page) {
  const log = { console: [], pageErrors: [], failed: [], aborted: [], unusedPreloads: [] };
  page.on("console", (msg) => {
    if (msg.type() === "error") log.console.push(`${msg.text()} ${msg.location()?.url ?? ""}`.trim());
    // Chrome warns ~3 s after load when a <link rel=preload> resource went unused (wasted bandwidth).
    if (/preloaded using link preload but not used/i.test(msg.text())) log.unusedPreloads.push(msg.text().slice(0, 200));
  });
  page.on("pageerror", (err) => log.pageErrors.push(String(err?.message ?? err)));
  page.on("response", (res) => {
    if (new URL(res.url()).origin === ORIGIN && res.status() >= 400) log.failed.push(`${res.status()} ${res.url()}`);
  });
  page.on("requestfailed", (req) => {
    if (new URL(req.url()).origin !== ORIGIN) return;
    const reason = req.failure()?.errorText ?? "failed";
    (reason === "net::ERR_ABORTED" ? log.aborted : log.failed).push(`${reason} ${req.url()}`);
  });
  return log;
}

async function waitForHydration(page, selector) {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel);
      return Boolean(el && Object.keys(el).some((k) => k.startsWith("__reactFiber") || k.startsWith("__reactProps")));
    },
    { timeout: 15_000 },
    selector,
  );
}

/** Scroll the whole page so reveal-on-scroll and lazy sections render, then go back up. */
async function scrollThrough(page) {
  await page.evaluate(async () => {
    const step = Math.max(200, Math.floor(window.innerHeight * 0.7));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo({ top: y, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await new Promise((r) => setTimeout(r, 150));
    window.scrollTo({ top: 0, behavior: "instant" });
    // Reveal animations are 0.45s plus small stagger delays.
    await new Promise((r) => setTimeout(r, 900));
  });
}

async function runAxe(page) {
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.evaluate(AXE_SOURCE);
  return page.evaluate(async (tags) => {
    // Render every content-visibility:auto section so contrast is computed everywhere (stricter, not looser).
    const style = document.createElement("style");
    style.textContent = ".cv-auto{content-visibility:visible!important}";
    document.head.appendChild(style);
    try {
      // Sections that were skipped restyle now; let their color transitions settle before measuring.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await Promise.race([Promise.allSettled(document.getAnimations().map((a) => a.finished)), new Promise((r) => setTimeout(r, 2000))]);
      const r = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
      return r.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(" "), summary: (n.failureSummary || "").slice(0, 300) })),
        count: v.nodes.length,
      }));
    } finally {
      style.remove();
    }
  }, AXE_TAGS);
}

/** axe in an interactive state (menu open, toggles flipped…), in both color schemes. Leaves the page dark. */
async function axeInBothSchemes(page, group, name, ctx) {
  for (const scheme of SCHEMES) {
    // runAxe waits for the color transitions this live theme switch starts.
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    const severe = (await runAxe(page)).filter((v) => v.impact === "critical" || v.impact === "serious");
    check(group, `${name}: axe WCAG 2.1 AA (critical/serious)`, severe.length === 0, severe, { ...ctx, scheme });
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
}

/** Links/buttons/images without an accessible name, from Chrome's computed accessibility tree. */
async function unnamedControls(page) {
  const cdp = await page.createCDPSession();
  try {
    await cdp.send("Accessibility.enable");
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const bad = [];
    for (const n of nodes) {
      if (n.ignored) continue;
      const role = n.role?.value;
      if (!["link", "button", "image", "img", "menuitem", "tab", "checkbox", "switch", "DisclosureTriangle"].includes(role)) continue;
      const name = String(n.name?.value ?? "").trim();
      if (name) continue;
      let html = "";
      if (n.backendDOMNodeId) {
        try {
          const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: n.backendDOMNodeId });
          const { result } = await cdp.send("Runtime.callFunctionOn", {
            objectId: object.objectId,
            functionDeclaration: "function(){return (this.outerHTML||String(this)).slice(0,160)}",
            returnByValue: true,
          });
          html = result.value;
        } catch {
          // Node went away; the role is still reported.
        }
      }
      bad.push(`${role}: ${html}`);
    }
    return bad;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* Page matrix                                                                 */
/* -------------------------------------------------------------------------- */

/** Rendered DOM data per page path (ids for anchor checks, hrefs for the crawl). */
const rendered = new Map();

async function checkPageCombo(browser, spec, scheme, viewport) {
  const ctx = { page: spec.path, scheme, viewport };
  const group = "page";
  const context = await browser.createBrowserContext();
  try {
    const page = await newPage(context, { viewport, scheme });
    const log = watch(page);
    const res = await page.goto(`${BASE}${spec.path}`, { waitUntil: "networkidle0", timeout: 45_000 });
    const loadedAt = Date.now();
    check(group, "HTTP 200", res?.status() === 200, `status ${res?.status()}`, ctx);

    await scrollThrough(page);

    // Overflow (after everything has rendered).
    const overflow = await page.evaluate(() => {
      const de = document.documentElement;
      const vw = window.innerWidth;
      const offenders = [];
      if (de.scrollWidth > vw + 1) {
        for (const el of document.body.querySelectorAll("*")) {
          const r = el.getBoundingClientRect();
          if (r.width && r.right > vw + 1) {
            let clipped = false;
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
              const ox = getComputedStyle(p).overflowX;
              if (ox !== "visible") {
                clipped = true;
                break;
              }
            }
            if (!clipped) offenders.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(r.right)}`);
          }
          if (offenders.length >= 5) break;
        }
      }
      return { scrollWidth: de.scrollWidth, innerWidth: vw, offenders };
    });
    check(
      group,
      "no horizontal overflow",
      overflow.scrollWidth <= overflow.innerWidth + 1,
      `scrollWidth ${overflow.scrollWidth} > innerWidth ${overflow.innerWidth}; ${overflow.offenders.join(" | ")}`,
      ctx,
    );

    // axe-core WCAG 2.1 AA.
    const violations = await runAxe(page);
    const severe = violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    check(group, "axe WCAG 2.1 AA (critical/serious)", severe.length === 0, severe, ctx);
    const minor = violations.filter((v) => !(v.impact === "critical" || v.impact === "serious"));
    if (minor.length) record(group, "axe WCAG 2.1 AA (moderate/minor)", "warn", minor, ctx);

    // SEO basics.
    const seo = await page.evaluate(() => {
      const meta = (sel) => document.querySelector(sel)?.getAttribute("content")?.trim() ?? "";
      return {
        h1: document.querySelectorAll("h1").length,
        title: document.title.trim(),
        description: meta('meta[name="description"]'),
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "",
        alternates: [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => ({
          hreflang: l.getAttribute("hreflang"),
          href: l.getAttribute("href"),
        })),
        ogImage: meta('meta[property="og:image"]'),
        twitterImage: meta('meta[name="twitter:image"]'),
        lang: document.documentElement.lang,
        robots: meta('meta[name="robots"]'),
      };
    });
    check(group, "SEO: exactly one <h1>", seo.h1 === 1, `${seo.h1} <h1> elements`, ctx);
    check(group, "SEO: <title>", seo.title.length > 0, "empty <title>", ctx);
    check(group, "SEO: meta description", seo.description.length >= 50, `description "${seo.description}"`, ctx);
    let canonicalPath = "";
    try {
      canonicalPath = new URL(seo.canonical).pathname.replace(/\/$/, "") || "/";
    } catch {
      // Reported below.
    }
    check(group, "SEO: canonical", canonicalPath === spec.path, `canonical "${seo.canonical}" for ${spec.path}`, ctx);
    check(group, "SEO: html lang", seo.lang === spec.lang, `lang="${seo.lang}", expected "${spec.lang}"`, ctx);
    check(group, "SEO: indexable", !/noindex/i.test(seo.robots), `robots "${seo.robots}"`, ctx);
    if (spec.hreflang || seo.alternates.length) {
      const langs = new Set(seo.alternates.map((a) => a.hreflang));
      const missing = ["en", "hi", "x-default"].filter((l) => !langs.has(l));
      const targets = await Promise.all(seo.alternates.map(async (a) => ({ ...a, res: await cachedGet(toBaseUrl(a.href)) })));
      const broken = targets.filter((t) => t.res.status !== 200).map((t) => `${t.hreflang} ${t.href} → ${t.res.status}`);
      const selfRef = seo.alternates.some((a) => (new URL(a.href).pathname.replace(/\/$/, "") || "/") === spec.path);
      check(
        group,
        "SEO: hreflang alternates",
        missing.length === 0 && broken.length === 0 && selfRef,
        `missing ${missing.join(",") || "none"}; broken ${broken.join(",") || "none"}; self-reference ${selfRef}`,
        ctx,
      );
    }
    for (const [label, url] of [
      ["og:image", seo.ogImage],
      ["twitter:image", seo.twitterImage],
    ]) {
      if (!url) {
        check(group, `SEO: ${label}`, false, `no ${label}`, ctx);
        continue;
      }
      const r = await cachedGet(toBaseUrl(url));
      check(group, `SEO: ${label} returns 200`, r.status === 200 && r.type.startsWith("image/"), `${url} → ${r.status} ${r.type}`, ctx);
    }

    // Images and accessible names.
    const imgs = await page.evaluate(() =>
      [...document.querySelectorAll("img, input[type=image]")].filter((i) => !i.hasAttribute("alt")).map((i) => i.outerHTML.slice(0, 160)),
    );
    check(group, "images have alt text", imgs.length === 0, imgs, ctx);
    const unnamed = await unnamedControls(page);
    check(group, "links/buttons/images have accessible names", unnamed.length === 0, unnamed, ctx);

    // Collect DOM data for the link crawl (once per page path).
    if (!rendered.has(spec.path)) {
      const dom = await page.evaluate(() => ({
        ids: [...document.querySelectorAll("[id]")].map((e) => e.id),
        links: [...document.querySelectorAll("a[href], area[href]")].map((a) => ({ raw: a.getAttribute("href"), abs: a.href })),
      }));
      rendered.set(spec.path, dom);
    }

    // Let late requests (prefetches) and Chrome's unused-preload warning (~3 s after load) arrive, then judge.
    await new Promise((r) => setTimeout(r, Math.max(300, 3500 - (Date.now() - loadedAt))));
    check(group, "no unused preloads", log.unusedPreloads.length === 0, log.unusedPreloads, ctx);
    check(group, "no console errors", log.console.length === 0, log.console, ctx);
    check(group, "no page errors", log.pageErrors.length === 0, log.pageErrors, ctx);
    check(group, "no failed same-origin requests", log.failed.length === 0, log.failed, ctx);
    await page.close();
  } catch (err) {
    check(group, "page run", false, String(err?.stack ?? err), ctx);
  } finally {
    await context.close();
  }
}

/** Phone widths, and a computer's window made that small: the two show different parts of a page (data-device). */
const WIDTHS = [320, 360, 390, 430];

/**
 * Nothing sticks out sideways. Judged against the width that was asked for: a phone zooms out to fit a page that is
 * too wide, so its innerWidth grows with the mistake.
 */
async function checkWidths(browser) {
  const group = "widths";
  const jobs = PAGES.flatMap((spec) => ["computer", "phone"].map((device) => ({ path: spec.path, device })));
  await pool(jobs, CONCURRENCY, async ({ path, device }) => {
    const context = await browser.createBrowserContext();
    try {
      const page = await context.newPage();
      const phone = device === "phone";
      await page.setUserAgent(phone ? PHONE_AGENT : AGENTS.chrome);
      for (const width of WIDTHS) {
        await page.setViewport({ width, height: 844, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
        await page.goto(`${BASE}${path}`, { waitUntil: "load", timeout: 45_000 });
        const got = await page.evaluate((want) => {
          // The folded steps count too.
          for (const d of document.querySelectorAll("details")) d.open = true;
          const scrolls = (el) => {
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
            return false;
          };
          const out = [...document.body.querySelectorAll("*")]
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 1 && r.height > 1 && (r.right > want + 1 || r.left < -1) && !scrolls(el);
            })
            .map((el) => `${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().right)}px`);
          return { device: document.documentElement.dataset.device, page: document.documentElement.scrollWidth, out: out.slice(0, 5) };
        }, width);
        check(group, `fits ${width} px`, got.page <= width && got.out.length === 0 && got.device === (phone ? "phone" : "chrome"), got, { page: path, viewport: device });
      }
    } catch (err) {
      check(group, "widths run", false, String(err?.stack ?? err), { page: path, viewport: device });
    } finally {
      await context.close();
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Links & anchors                                                             */
/* -------------------------------------------------------------------------- */

async function idsOf(path) {
  if (rendered.has(path)) return new Set(rendered.get(path).ids);
  const r = await cachedGet(`${BASE}${path}`);
  return new Set([...r.body.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
}

async function checkLinks() {
  const group = "links";
  const targets = new Map(); // url (no hash) -> Set(source pages)
  const anchors = []; // { from, path, hash }
  const external = new Set();
  for (const [from, dom] of rendered) {
    for (const { raw, abs } of dom.links) {
      if (!raw || raw === "#") {
        check(group, "no empty href", false, `href="${raw}" on ${from}`, { page: from });
        continue;
      }
      if (/^javascript:/i.test(raw)) {
        check(group, "no javascript: links", false, `${raw} on ${from}`, { page: from });
        continue;
      }
      if (/^(mailto|tel):/i.test(raw)) continue;
      if (!isInternal(abs)) {
        external.add(abs);
        continue;
      }
      const url = new URL(toBaseUrl(abs));
      const key = `${url.origin}${url.pathname}${url.search}`;
      if (!targets.has(key)) targets.set(key, new Set());
      targets.get(key).add(from);
      if (url.hash && url.hash !== "#") anchors.push({ from, path: url.pathname.replace(/\/$/, "") || "/", hash: decodeURIComponent(url.hash.slice(1)) });
    }
  }

  for (const [url, from] of targets) {
    const r = await cachedGet(url);
    check(group, `internal link resolves: ${new URL(url).pathname}`, r.status === 200, `${r.status} ${r.error ?? ""} (linked from ${[...from].join(", ")})`, {
      page: [...from].join(", "),
    });
  }

  const seen = new Set();
  for (const a of anchors) {
    const key = `${a.path}#${a.hash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ids = await idsOf(a.path);
    check(group, `anchor exists: ${key}`, ids.has(a.hash), `#${a.hash} not found on ${a.path} (linked from ${a.from})`, { page: a.from });
  }
  record(group, "external links (not fetched)", "pass", [...external].sort().join(" "));
}

/* -------------------------------------------------------------------------- */
/* Site-wide extras: sitemap, robots, 404                                      */
/* -------------------------------------------------------------------------- */

async function checkSiteFiles(browser) {
  const group = "site";
  const sitemap = await cachedGet(`${BASE}/sitemap.xml`);
  const locs = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const paths = locs.map((l) => new URL(l).pathname.replace(/\/$/, "") || "/");
  const missing = PAGES.map((p) => p.path).filter((p) => !paths.includes(p));
  check(group, "sitemap.xml lists every page", sitemap.status === 200 && missing.length === 0, `status ${sitemap.status}; missing ${missing.join(", ")}`);
  const brokenLocs = [];
  for (const l of locs) {
    const r = await cachedGet(toBaseUrl(l));
    if (r.status !== 200) brokenLocs.push(`${l} → ${r.status}`);
  }
  check(group, "sitemap.xml URLs return 200", brokenLocs.length === 0, brokenLocs);

  const robots = await cachedGet(`${BASE}/robots.txt`);
  check(group, "robots.txt references the sitemap", robots.status === 200 && /sitemap:\s*\S+\/sitemap\.xml/i.test(robots.body), robots.body.slice(0, 300));
  check(group, "robots.txt keeps /api out of the index", /disallow:\s*\/api/i.test(robots.body), robots.body.slice(0, 300));

  // Unknown page: a real 404 with a working, accessible page.
  const context = await browser.createBrowserContext();
  try {
    const page = await newPage(context, { viewport: "phone", scheme: "light" });
    const log = watch(page);
    const res = await page.goto(`${BASE}/does-not-exist`, { waitUntil: "networkidle0" });
    check(group, "unknown page returns 404", res?.status() === 404, `status ${res?.status()}`);
    const info = await page.evaluate(() => ({
      h1: document.querySelectorAll("h1").length,
      robots: document.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "",
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      home: Boolean(document.querySelector('a[href="/"]')),
    }));
    check(group, "404 page: one <h1>, link home, noindex", info.h1 === 1 && info.home && /noindex/.test(info.robots), info);
    check(group, "404 page: no overflow", !info.overflow, "horizontal overflow");
    const severe = (await runAxe(page)).filter((v) => v.impact === "critical" || v.impact === "serious");
    check(group, "404 page: axe (critical/serious)", severe.length === 0, severe);
    const failed = log.failed.filter((f) => !f.includes("/does-not-exist"));
    const consoleErrs = log.console.filter((c) => !/404/.test(c));
    check(group, "404 page: no errors", consoleErrs.length === 0 && log.pageErrors.length === 0 && failed.length === 0, {
      console: consoleErrs,
      pageErrors: log.pageErrors,
      failed,
    });
  } finally {
    await context.close();
  }
}

/* -------------------------------------------------------------------------- */
/* Functional checks                                                           */
/* -------------------------------------------------------------------------- */

/** Prices were once in rupees for visitors from India: now everybody reads the same words, and twtdash is free. */
async function checkPricing(browser) {
  const group = "functional";
  const seen = [];
  for (const [timezone, languages] of [["America/New_York", "en-US"], ["Asia/Kolkata", "hi-IN,en-IN"], ["Europe/Berlin", "de-DE"]]) {
    const ctx = { page: "/", timezone, languages };
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context, { timezone });
      await page.evaluateOnNewDocument((list) => Object.defineProperty(navigator, "languages", { get: () => list }), languages.split(","));
      await page.goto(`${BASE}/`, { waitUntil: "networkidle0" });
      const got = await page.evaluate(() => ({
        text: document.getElementById("pricing").textContent,
        rupees: /₹/.test(document.querySelector("main").textContent),
        buttons: document.querySelectorAll("#pricing button").length,
        paid: document.querySelector("main").textContent.match(/\bPro\b|\$\d+/g) ?? [],
        links: document.querySelectorAll('a[href*="checkout"], a[href*="lemonsqueezy"], a[href$="#pricing"]').length,
        currency: document.documentElement.getAttribute("data-currency"),
        kept: Object.keys(localStorage).length + Object.keys(sessionStorage).length + document.cookie.length,
      }));
      seen.push(got.text);
      check(group, "pricing: free, no rupees and nothing to switch", /^Free, with limits\..*cost nothing/.test(got.text) && !got.rupees && got.buttons === 0 && got.currency === null, got, ctx);
      check(group, "pricing: no paid plan, amount or checkout link on the page", got.paid.length === 0 && got.links === 0, got, ctx);
      check(group, "the home page keeps nothing in the browser", got.kept === 0, got.kept, ctx);
    } catch (err) {
      check(group, "pricing run", false, String(err?.stack ?? err), ctx);
    } finally {
      await context.close();
    }
  }
  check(group, "pricing: the same words in every country", new Set(seen).size === 1, seen);
  for (const [from, to] of [["/pricing", "/#pricing"], ["/hi/pricing", "/hi#pricing"]]) {
    const res = await fetch(`${BASE}${from}`, { redirect: "manual" });
    const landed = await fetch(`${BASE}${from}`);
    check(group, `an old pricing address leads to the price: ${from}`, res.status === 307 && res.headers.get("location")?.endsWith(to) && landed.status === 200 && /id="pricing"/.test(await landed.text()), `${res.status} ${res.headers.get("location")}`);
  }
}

async function visibleHandle(page, selector) {
  for (const h of await page.$$(selector)) {
    if (await h.isVisible()) return h;
  }
  return null;
}

async function checkLanguageSwitch(browser) {
  const group = "functional";
  for (const viewport of ["desktop", "phone"]) {
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context, { viewport });
      for (const [from, to, hreflang] of [
        ["/", "/hi", "hi"],
        ["/hi", "/", "en"],
        ["/install", "/hi/install", "hi"],
        ["/hi/install", "/install", "en"],
      ]) {
        const ctx = { page: from, viewport };
        await page.goto(`${BASE}${from}`, { waitUntil: "networkidle0" });
        const link = await visibleHandle(page, `header a[hreflang="${hreflang}"]`);
        if (!link) {
          check(group, `language switcher ${from} → ${to}`, false, "no visible switcher link in the header", ctx);
          continue;
        }
        await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), link.click()]);
        const now = await page.evaluate(() => ({ path: location.pathname, lang: document.documentElement.lang }));
        check(group, `language switcher ${from} → ${to}`, now.path === to && now.lang === hreflang, now, ctx);
      }
    } catch (err) {
      check(group, "language switcher run", false, String(err?.stack ?? err), { viewport });
    } finally {
      await context.close();
    }
  }
}

async function axExpanded(page, handle) {
  const snap = await page.accessibility.snapshot({ root: handle, interestingOnly: false });
  return snap?.expanded === true;
}

async function checkFaq(browser) {
  const group = "functional";
  for (const path of ["/", "/hi"]) {
    const ctx = { page: path };
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context, { viewport: "desktop" });
      await page.goto(`${BASE}${path}#faq`, { waitUntil: "networkidle0" });
      const items = await page.$$("#faq details");
      check(group, "FAQ: has items", items.length >= 3, `${items.length} items`, ctx);
      if (items.length < 2) continue;
      const summaries = await page.$$("#faq details > summary");
      const state = async (i) => ({
        open: await items[i].evaluate((d) => d.open),
        expanded: await axExpanded(page, summaries[i]),
        attr: await summaries[i].evaluate((s) => s.getAttribute("aria-expanded")),
      });
      const consistent = (s) => s.open === s.expanded && (s.attr === null || s.attr === String(s.open));

      const first = await state(0);
      check(group, "FAQ: first item open with expanded=true", first.open && consistent(first), first, ctx);
      const second = await state(1);
      check(group, "FAQ: other items closed with expanded=false", !second.open && consistent(second), second, ctx);

      await summaries[1].focus();
      await page.keyboard.press("Enter");
      await new Promise((r) => setTimeout(r, 150));
      const afterEnter = await state(1);
      check(group, "FAQ: Enter opens an item (expanded=true)", afterEnter.open && consistent(afterEnter), afterEnter, ctx);

      await page.keyboard.press("Space");
      await new Promise((r) => setTimeout(r, 150));
      const afterSpace = await state(1);
      check(group, "FAQ: Space closes it again (expanded=false)", !afterSpace.open && consistent(afterSpace), afterSpace, ctx);

      await page.keyboard.press("Space");
      await new Promise((r) => setTimeout(r, 150));
      const reopened = await state(1);
      check(group, "FAQ: Space opens it", reopened.open && consistent(reopened), reopened, ctx);

      const focusVisible = await summaries[1].evaluate((s) => s.matches(":focus-visible") && getComputedStyle(s).outlineStyle !== "none");
      check(group, "FAQ: keyboard focus is visible", focusVisible, "summary has no visible focus outline", ctx);
    } catch (err) {
      check(group, "FAQ run", false, String(err?.stack ?? err), ctx);
    } finally {
      await context.close();
    }
  }
}

async function checkMobileMenu(browser) {
  const group = "functional";
  for (const path of ["/", "/hi/install"]) {
    const ctx = { page: path, viewport: "phone" };
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context, { viewport: "phone" });
      const log = watch(page);
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle0" });
      const toggleSel = 'button[aria-controls="mobile-nav"]';
      await waitForHydration(page, toggleSel);
      const menuState = () =>
        page.evaluate((sel) => {
          const btn = document.querySelector(sel);
          const nav = document.getElementById("mobile-nav");
          return {
            expanded: btn.getAttribute("aria-expanded"),
            label: btn.getAttribute("aria-label"),
            visible: nav.checkVisibility(),
            focusInMenu: nav.contains(document.activeElement),
            focusOnToggle: document.activeElement === btn,
            active: document.activeElement?.outerHTML.slice(0, 80) ?? "",
            bodyOverflow: getComputedStyle(document.body).overflow + "/" + getComputedStyle(document.documentElement).overflow,
          };
        }, toggleSel);

      const closed = await menuState();
      check(group, "mobile menu: starts closed", closed.expanded === "false" && !closed.visible && Boolean(closed.label), closed, ctx);

      await page.click(toggleSel);
      const open = await menuState();
      check(group, "mobile menu: opens (aria-expanded=true, visible)", open.expanded === "true" && open.visible && open.label !== closed.label, open, ctx);
      check(group, "mobile menu: page scroll not locked", !/hidden/.test(open.bodyOverflow), open.bodyOverflow, ctx);
      await axeInBothSchemes(page, group, "mobile menu open", ctx);

      // Focus moves through the menu and out of it: nothing is trapped.
      const focusables = await page.$$eval("#mobile-nav a, #mobile-nav button", (els) => els.length);
      await page.focus(toggleSel);
      for (let i = 0; i < focusables; i++) await page.keyboard.press("Tab");
      const lastInMenu = await menuState();
      await page.keyboard.press("Tab");
      const outside = await menuState();
      check(group, "mobile menu: Tab walks the menu then leaves it (no trap)", lastInMenu.focusInMenu && !outside.focusInMenu && !outside.focusOnToggle, { lastInMenu: lastInMenu.active, after: outside.active }, ctx);

      // Escape from inside the menu closes it and returns focus to the toggle.
      await page.keyboard.down("Shift");
      await page.keyboard.press("Tab");
      await page.keyboard.up("Shift");
      await page.keyboard.press("Escape");
      const escaped = await menuState();
      check(group, "mobile menu: Escape closes and returns focus to the toggle", escaped.expanded === "false" && !escaped.visible && escaped.focusOnToggle, escaped, ctx);

      // Toggle button closes it too.
      await page.click(toggleSel);
      await page.click(toggleSel);
      const toggled = await menuState();
      check(group, "mobile menu: toggle button closes it", toggled.expanded === "false" && !toggled.visible, toggled, ctx);

      // Following a link closes the menu.
      await page.click(toggleSel);
      const firstLink = await page.$("#mobile-nav a");
      const href = await firstLink.evaluate((a) => a.getAttribute("href"));
      await firstLink.click();
      await new Promise((r) => setTimeout(r, 800));
      const afterNav = await menuState();
      check(group, `mobile menu: closes after following a link (${href})`, afterNav.expanded === "false" && !afterNav.visible, afterNav, ctx);
      check(group, "mobile menu: no errors", log.console.length === 0 && log.pageErrors.length === 0, { console: log.console, pageErrors: log.pageErrors }, ctx);
    } catch (err) {
      check(group, "mobile menu run", false, String(err?.stack ?? err), ctx);
    } finally {
      await context.close();
    }
  }
}

/** The zips this page starts to download, without saving any of them. */
async function countDownloads(page) {
  const zips = [];
  const client = await page.createCDPSession();
  await client.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId: page.browserContext().id, eventsEnabled: true });
  client.on("Browser.downloadWillBegin", (e) => zips.push(e.url));
  return zips;
}

const AGENTS = {
  chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0",
  firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0",
  safari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  phone: "Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
};

/** Each browser gets its own words, right from the first paint, and only Chrome and Edge start a download. */
async function checkBrowsers(browser) {
  const group = "browsers";
  for (const [device, agent] of Object.entries(AGENTS)) {
    for (const home of ["/", "/hi"]) {
      const ctx = { page: home, device };
      const context = await browser.createBrowserContext();
      try {
        const page = await newPage(context);
        await page.setUserAgent(agent);
        const zips = await countDownloads(page);
        const seen = () =>
          page.evaluate(() => ({
            device: document.documentElement.dataset.device,
            text: document.querySelector("main").innerText,
            header: [...document.querySelectorAll("header:not(main header) a")].filter((a) => a.getClientRects().length).at(-1)?.innerText ?? "",
            cta: [...document.querySelectorAll('main a[href*="/install?start=chrome"], main a[download].bg-ink')].filter((a) => a.getClientRects().length).map((a) => a.innerText.trim()),
            send: [...document.querySelectorAll('main a[href^="mailto:"]')].filter((a) => a.getClientRects().length).length,
          }));
        await page.goto(`${BASE}${home}`, { waitUntil: "networkidle0" });
        const landing = await seen();
        await page.goto(`${BASE}${home === "/" ? "" : home}/install`, { waitUntil: "networkidle0" });
        const guide = await seen();
        const want = { chrome: /Chrome के लिए डाउनलोड|Download for Chrome/, edge: /Edge के लिए डाउनलोड|Download for Edge/, firefox: /Install on Chrome|Chrome में इंस्टॉल/, safari: /Install on Chrome|Chrome में इंस्टॉल/ }[device];
        check(group, "the page knows the browser", landing.device === device, landing.device, ctx);
        if (want) check(group, "the button has this browser's words", landing.cta.length > 0 && landing.cta.every((c) => want.test(c)), landing.cta, ctx);
        else check(group, "tablet: sends the link to a computer, at any width", landing.cta.length === 0 && landing.send > 0 && guide.cta.length === 0 && guide.send > 0, { landing: landing.cta, guide: guide.cta }, ctx);
        for (const [name, words] of [["firefox", /You’re in Firefox|आप Firefox में हैं/], ["safari", /run in Safari|Safari में नहीं चलता/]])
          check(group, `the ${name} notice shows in ${name} only`, words.test(landing.text) === (device === name) && words.test(guide.text) === (device === name), "", ctx);
        // Asked for from the site itself: only Chrome and Edge get the file.
        if (want) {
          await page.goto(`${BASE}${home}`, { waitUntil: "networkidle0" });
          await page.click('main a[href$="/install?start=chrome#chrome"]');
          await page.waitForFunction(() => location.hash === "#chrome" && !location.search, { timeout: 10_000 });
          await new Promise((r) => setTimeout(r, 600));
          check(group, "the download starts by itself in Chrome and Edge only", zips.length === (device === "chrome" || device === "edge" ? 1 : 0), zips, ctx);
        }
      } catch (err) {
        check(group, "browser run", false, String(err?.stack ?? err), ctx);
      } finally {
        await context.close();
      }
    }
  }
  // Without JavaScript nothing can start by itself, so no button says so.
  const context = await browser.createBrowserContext();
  try {
    const page = await newPage(context);
    await page.setJavaScriptEnabled(false);
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    const label = await page.$eval('main a[href$="/install?start=chrome#chrome"]', (a) => a.innerText);
    check(group, "without JavaScript the button is “Install on Chrome”", label.trim() === "Install on Chrome", label);
  } finally {
    await context.close();
  }
  // Half a laptop's screen, next to File Explorer, or 200% zoom: still a computer, so the downloads and the steps are there.
  for (const path of ["/install", "/hi/install", "/", "/hi"]) {
    const ctx = { page: path, device: "chrome", width: 683 };
    const narrow = await browser.createBrowserContext();
    try {
      const page = await newPage(narrow);
      await page.setUserAgent(AGENTS.chrome);
      await page.setViewport({ width: 683, height: 700 });
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle0" });
      const got = await page.evaluate(() => {
        const seen = (sel) => [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length).length;
        return {
          chrome: seen('#chrome a[href$=".zip"]'),
          update: seen('#update a[href$=".zip"]'),
          cta: seen('main a[href*="/install?start=chrome"]'),
          steps: [...document.querySelectorAll("details.fold")].filter((d) => d.querySelector("li")?.checkVisibility({ contentVisibilityAuto: true })).length,
          summaries: seen("details.fold > summary"),
          send: seen('main a[href^="mailto:"]'),
          header: seen('header:not(main header) a[href*="start=chrome"], header:not(main header) a[download]'),
          over: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      const guide = path.endsWith("/install");
      const right = guide ? got.chrome > 0 && got.update === 2 && got.steps === 4 && got.summaries === 0 : got.cta > 0;
      check(group, "a narrow window on a computer: the downloads and the open steps, not the phone's page", right && got.send === 0 && got.header === 0 && got.over <= 0, got, ctx);
    } catch (err) {
      check(group, "narrow window run", false, String(err?.stack ?? err), ctx);
    } finally {
      await narrow.close();
    }
  }
  // The guide on a phone: the steps are folded, a link into them opens them, and an email with the link is offered again at the end.
  for (const path of ["/install", "/hi/install"]) {
    const ctx = { page: path, viewport: "phone" };
    const phone = await browser.createBrowserContext();
    try {
      const page = await newPage(phone, { viewport: "phone" });
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle0" });
      const state = () =>
        page.evaluate(() => {
          const folds = [...document.querySelectorAll("details.fold")];
          return {
            folds: folds.length,
            open: folds.filter((d) => d.open).length,
            zips: [...document.querySelectorAll('a[href$=".zip"]')].filter((a) => a.getClientRects().length).length,
            mails: [...document.querySelectorAll('main a[href^="mailto:?"]')].filter((a) => a.getClientRects().length).length,
            others: document.querySelectorAll('a[href*="wa.me"]').length,
          };
        });
      const closed = await state();
      check(group, "phone: the steps are folded, no download is offered, an email with the link is there at both ends", closed.folds === 4 && closed.open === 0 && closed.zips === 0 && closed.mails === 2 && closed.others === 0, closed, ctx);
      await page.click("#chrome details.fold > summary");
      const open = await state();
      const steps = await page.$eval("#chrome", (s) => s.innerText);
      check(group, "phone: one tap shows the steps, for the computer", open.open === 1 && open.zips === 0 && /Do this on your computer|यह अपने कंप्यूटर पर करें/.test(steps) && /Load unpacked/.test(steps), open, ctx);
      const severe = (await runAxe(page)).filter((violation) => ["critical", "serious"].includes(violation.impact));
      check(group, "phone: axe with the steps open", severe.length === 0, severe, ctx);
      const direct = await newPage(phone, { viewport: "phone" });
      await direct.goto(`${BASE}${path}#verify`, { waitUntil: "networkidle0" });
      check(group, "phone: a link to the checksum opens the steps around it", await direct.$eval("#verify code", (c) => c.getClientRects().length > 0), "", ctx);
      // Copying refused, and a browser without a clipboard: the address is there to copy by hand.
      for (const how of ["refused", "missing"]) {
        const plain = await newPage(phone, { viewport: "phone" });
        await plain.evaluateOnNewDocument((h) => {
          const clipboard = h === "missing" ? undefined : { writeText: () => Promise.reject(new DOMException("no", "NotAllowedError")) };
          Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => clipboard });
        }, how);
        await plain.goto(`${BASE}${path}`, { waitUntil: "networkidle0" });
        await plain.evaluate(() => [...document.querySelectorAll("main button")].find((b) => /^(Copy link|लिंक कॉपी करें)$/.test(b.textContent.trim()) && b.getClientRects().length).click());
        const shown = await plain.waitForSelector("[data-copy-failed]", { timeout: 2000 }).then((e) => e.evaluate((p) => ({ text: p.innerText, select: getComputedStyle(p.querySelector("span")).userSelect, over: document.documentElement.scrollWidth - innerWidth }))).catch(() => null);
        check(group, `phone: with the clipboard ${how}, "Copy link" shows the address`, !!shown && shown.text.includes(path) && shown.select === "all" && shown.over <= 0, shown, ctx);
        await plain.close();
      }
    } catch (err) {
      check(group, "phone guide run", false, String(err?.stack ?? err), ctx);
    } finally {
      await phone.close();
    }
  }
}

async function checkDownloads(browser) {
  const group = "functional";
  const expected = ["/downloads/twtdash-chrome.zip", "/downloads/twtdash-firefox.zip"];
  for (const path of ["/install", "/hi/install"]) {
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context);
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle0" });
      const hrefs = await page.$$eval('a[href$=".zip"]', (as) => as.map((a) => ({ href: a.getAttribute("href"), download: a.hasAttribute("download") })));
      const got = [...new Set(hrefs.map((h) => h.href))].sort();
      check(group, "install: download links point at the zips", JSON.stringify(got) === JSON.stringify(expected), got, { page: path });
      check(group, "install: download links carry the download attribute", hrefs.every((h) => h.download), hrefs, { page: path });
    } finally {
      await context.close();
    }
  }
  // “Download for Chrome” on the home page leads to a button that downloads, and so does the header's on the guide.
  for (const home of ["/", "/hi"]) {
    const ctx = { page: home, viewport: "desktop" };
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context);
      const zips = await countDownloads(page);
      await page.goto(`${BASE}${home}`, { waitUntil: "networkidle0" });
      const cta = 'main a[href$="/install?start=chrome#chrome"], main a[href^="https://chromewebstore"]';
      if (!(await page.$eval(cta, (a) => a.getAttribute("href"))).startsWith("https:")) {
        await page.click(cta);
        await page.waitForFunction(() => location.hash === "#chrome" && !location.search && document.querySelector("#chrome [role=status] a[download]"), { timeout: 10_000 });
        // The page scrolls there smoothly, and the site header's button goes quiet once this one is in view: judge the end state.
        await page
          .waitForFunction(
            () => {
              const top = document.querySelector("#chrome a[download]").getBoundingClientRect().top;
              const still = top === window.__top;
              window.__top = top;
              return still && top > 56 && top < innerHeight && document.querySelector("header:not(main header) a[download]")?.className.includes("bg-panel");
            },
            { timeout: 8_000, polling: 300 },
          )
          .catch(() => undefined);
        await new Promise((r) => setTimeout(r, 300));
        const landed = await page.evaluate(() => {
          const button = document.querySelector("#chrome a[download]");
          const r = button.getBoundingClientRect();
          const header = [...document.querySelectorAll("header:not(main header) a")].find((a) => /\.zip$|\/install\?start=chrome#chrome$/.test(a.getAttribute("href") ?? ""));
          return {
            inView: r.top > 56 && r.bottom < innerHeight,
            says: document.querySelector("#chrome [role=status]").textContent,
            url: location.href,
            header: header && { href: header.getAttribute("href"), download: header.hasAttribute("download"), filled: header.className.split(" ").includes("bg-ink") },
            checksum: document.querySelector("#verify details")?.open,
          };
        });
        check(group, "“Download for Chrome” lands on the steps, says that the download has started and offers it again", landed.inView && /Didn’t start\?|नहीं हुआ\?/.test(landed.says) && landed.checksum === false && !/start=/.test(landed.url), landed, ctx);
        await new Promise((r) => setTimeout(r, 800));
        check(group, "one click starts exactly one download", zips.length === 1 && zips[0].endsWith(expected[0]), zips, ctx);
        await page.reload({ waitUntil: "networkidle0" });
        await page.goBack({ waitUntil: "networkidle0" });
        await page.goForward({ waitUntil: "networkidle0" });
        check(group, "reloading, or going back and forward, downloads nothing more", zips.length === 1, zips, ctx);
        // The same address from outside the site: the button, and no file.
        await page.goto("about:blank");
        await page.goto(`${BASE}${home === "/" ? "" : home}/install?start=chrome#chrome`, { waitUntil: "networkidle0" });
        const outside = await page.evaluate(() => ({ button: document.querySelector("#chrome a[download].bg-ink")?.getClientRects().length, search: location.search }));
        check(group, "a link from elsewhere shows the filled button and downloads nothing", zips.length === 1 && outside.button === 1 && outside.search === "", { zips, outside }, ctx);
        // From there, the button on the home page is this site's own again.
        await page.click(`header a[href="${home}"]`);
        await page.waitForFunction((path) => location.pathname === path, { timeout: 10_000 }, home);
        await page.waitForSelector(cta, { visible: true });
        await page.click(cta);
        await page.waitForSelector("#chrome [role=status] a[download]", { timeout: 10_000 });
        await new Promise((r) => setTimeout(r, 800));
        check(group, "after opening such a link, the button on the home page still downloads", zips.length === 2, zips, ctx);
        check(group, "the header's button on the guide downloads the zip, and stays quiet", landed.header?.href === expected[0] && landed.header.download && !landed.header.filled, landed, ctx);
      }
    } catch (err) {
      check(group, "download path run", false, String(err?.stack ?? err), ctx);
    } finally {
      await context.close();
    }
  }
  // A link to the checksum shows the checksum: clicked through from the home page, and opened directly.
  for (const [home, target] of [["/", "/install#verify"], ["/hi", "/hi/install#verify"]]) {
    const ctx = { page: home, viewport: "desktop" };
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context);
      const shown = () =>
        page
          .waitForFunction(
            () => {
              const code = document.querySelector("#verify code")?.getBoundingClientRect();
              return location.hash === "#verify" && document.querySelector("#verify details")?.open && code.height > 0 && code.top > 56 && code.bottom < innerHeight;
            },
            { timeout: 8_000, polling: 200 },
          )
          .then(() => true, () => false);
      await page.goto(`${BASE}${home}`, { waitUntil: "networkidle0" });
      await page.evaluate(() => (window.__sameDocument = true));
      await page.waitForFunction((href) => document.querySelector(`main a[href="${href}"]`)?.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true }), { timeout: 5_000 }, target);
      await new Promise((r) => setTimeout(r, 400));
      await page.click(`main a[href="${target}"]`);
      const clicked = await shown();
      check(group, "The checksum link shows the checksum", clicked, page.url(), ctx);
      check(group, "The checksum link navigates without a full reload", await page.evaluate(() => window.__sameDocument === true), page.url(), ctx);
      const direct = await context.newPage();
      await direct.setViewport(VIEWPORTS.desktop);
      await direct.goto(`${BASE}${target}`, { waitUntil: "networkidle0" });
      check(group, "a direct link to the checksum shows it", await direct.$eval("#verify details", (d) => d.open), target, ctx);
    } catch (err) {
      check(group, "checksum link run", false, String(err?.stack ?? err), ctx);
    } finally {
      await context.close();
    }
  }
  for (const file of expected) {
    const res = await fetch(`${BASE}${file}`);
    const type = res.headers.get("content-type") || "";
    const bytes = new Uint8Array(await res.arrayBuffer());
    const magic = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK"
    check(group, `download ${file}: 200, zip type, zip bytes`, res.status === 200 && /zip/.test(type) && magic, `${res.status} ${type} ${bytes.length}B magic=${magic}`);
  }
}

/* -------------------------------------------------------------------------- */
/* API                                                                         */
/* -------------------------------------------------------------------------- */

const API_ROUTES = ["/api/health", "/api/categorize", "/api/ask", "/api/license/activate", "/api/license/validate"];
const POST_ROUTES = API_ROUTES.slice(1);
const AUTH_ROUTES = ["/api/categorize", "/api/ask"];
const STACK_RE = /\n\s+at\s|\bat\s+\S+\s+\([^)]*:\d+:\d+\)|node_modules|webpack-internal|\.(?:ts|js|mjs):\d+:\d+|<!DOCTYPE|<html/i;

async function api(path, { method = "GET", headers = {}, body, duplex } = {}) {
  try {
    const res = await fetch(`${BASE}${path}`, { method, headers, body, duplex, redirect: "manual" });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: res.status, headers: res.headers, type: res.headers.get("content-type") || "", text, json };
  } catch (err) {
    return { status: 0, headers: new Headers(), type: "", text: String(err), json: undefined };
  }
}

const isErrorBody = (r) => typeof r.json?.error?.code === "string" && typeof r.json?.error?.message === "string" && r.json.error.message.length > 0;
const short = (r) => `${r.status} ${r.type} ${r.text.slice(0, 200)}`;

/** Every API response, good or bad: no 5xx for bad input, JSON (or empty), no HTML, no stack trace. */
function checkClean(group, name, r, { allowStatuses } = {}) {
  const htmlish = /text\/html/i.test(r.type) || /<!DOCTYPE|<html/i.test(r.text);
  const ok =
    r.status !== 0 &&
    (allowStatuses ? allowStatuses.includes(r.status) : r.status < 500) &&
    !htmlish &&
    !STACK_RE.test(r.text) &&
    (r.text === "" || /application\/json/i.test(r.type));
  check(group, name, ok, short(r));
}

async function checkApi() {
  const group = "api";
  const json = { "content-type": "application/json" };
  const auth = DEV_LICENSE ? { authorization: `Bearer ${DEV_LICENSE}`, "x-twtdash-instance": "site-check" } : null;

  // Health.
  const health = await api("/api/health");
  check(
    group,
    "GET /api/health → {ok:true} and nothing about the setup",
    health.status === 200 && /application\/json/.test(health.type) && JSON.stringify(health.json) === '{"ok":true}',
    short(health),
  );
  check(group, "GET /api/health is not cached", /no-store/.test(health.headers.get("cache-control") || ""), health.headers.get("cache-control"));
  check(group, "GET /api/health sends CORS headers", health.headers.get("access-control-allow-origin") === "*", health.headers.get("access-control-allow-origin"));

  // Without LEMONSQUEEZY_STORE_ID the server can't tell our licenses from other stores', so it must refuse every
  // one with this exact error. Which of the two servers this is, is asked once; all four routes must then agree.
  const misconfigured = (r) => r.status === 500 && r.json?.error?.code === "unavailable";
  const probe = await api("/api/license/validate", { method: "POST", headers: json, body: JSON.stringify({ licenseKey: "JUNK-0000-0000-0000" }) });
  const noStore = misconfigured(probe);
  if (noStore) record(group, "license checks against a configured store", "warn", "this server has no LEMONSQUEEZY_STORE_ID: checked that it refuses every license instead");
  const checkLicenseAnswer = (name, r, allowStatuses) =>
    noStore ? check(group, `${name} (no store: 500 unavailable)`, misconfigured(r) && !STACK_RE.test(r.text), short(r)) : checkClean(group, name, r, { allowStatuses });

  // CORS preflight on every route.
  for (const route of API_ROUTES) {
    const r = await api(route, {
      method: "OPTIONS",
      headers: {
        origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,authorization,x-twtdash-instance",
      },
    });
    const allowHeaders = (r.headers.get("access-control-allow-headers") || "").toLowerCase();
    const allowMethods = (r.headers.get("access-control-allow-methods") || "").toUpperCase();
    check(
      group,
      `OPTIONS ${route} → CORS preflight`,
      (r.status === 204 || r.status === 200) &&
        r.headers.get("access-control-allow-origin") === "*" &&
        allowMethods.includes("POST") &&
        ["content-type", "authorization", "x-twtdash-instance"].every((h) => allowHeaders.includes(h)),
      `${r.status} ACAO=${r.headers.get("access-control-allow-origin")} ACAM=${allowMethods} ACAH=${allowHeaders}`,
    );
  }

  // Auth on the Pro endpoints.
  const minimalCategorize = JSON.stringify({ categories: [{ id: "a", name: "A" }], tweets: [{ id: "1", author: "x", text: "hi" }] });
  for (const route of AUTH_ROUTES) {
    const noAuth = await api(route, { method: "POST", headers: json, body: minimalCategorize });
    check(group, `POST ${route} without auth → 401 {error:{code,message}}`, noAuth.status === 401 && isErrorBody(noAuth), short(noAuth));
    check(group, `POST ${route} 401 carries CORS headers`, noAuth.headers.get("access-control-allow-origin") === "*", noAuth.headers.get("access-control-allow-origin"));
    const noInstance = await api(route, { method: "POST", headers: { ...json, authorization: "Bearer not-a-real-key" }, body: minimalCategorize });
    check(group, `POST ${route} without instance header → 401`, noInstance.status === 401 && isErrorBody(noInstance), short(noInstance));
    const badScheme = await api(route, { method: "POST", headers: { ...json, authorization: "Basic Zm9vOmJhcg==", "x-twtdash-instance": "x" }, body: minimalCategorize });
    check(group, `POST ${route} with a non-Bearer scheme → 401`, badScheme.status === 401 && isErrorBody(badScheme), short(badScheme));
    const hugeKey = await api(route, { method: "POST", headers: { ...json, authorization: `Bearer ${"k".repeat(5000)}`, "x-twtdash-instance": "x" }, body: minimalCategorize });
    check(group, `POST ${route} with an absurd key → 401`, hugeKey.status === 401 && isErrorBody(hugeKey), short(hugeKey));
    // Junk credentials: the license check answers (401 invalid, or 502 if the license server is unreachable), or the store is not set.
    const junk = await api(route, { method: "POST", headers: { ...json, authorization: "Bearer junk-license-key", "x-twtdash-instance": "junk" }, body: minimalCategorize });
    checkLicenseAnswer(`POST ${route} with junk credentials → clean JSON error`, junk, [401, 502]);
    check(group, `POST ${route} with junk credentials → error body`, isErrorBody(junk), short(junk));
  }

  // Bad bodies. Every POST route must answer 400/401/413 with JSON — never 500, never HTML.
  const big = JSON.stringify({ licenseKey: "x", instanceName: "y", pad: "a".repeat(2_100_000) });
  const badBodies = [
    ["malformed JSON", "{not json"],
    ["truncated JSON", '{"licenseKey": "abc"'],
    ["empty body", ""],
    ["JSON array", "[1,2,3]"],
    ["JSON string", '"hello"'],
    ["JSON null", "null"],
    ["wrong field types", JSON.stringify({ licenseKey: 42, instanceName: ["x"], categories: "nope", tweets: {}, question: 7 })],
    ["deeply nested JSON", `${"[".repeat(5000)}${"]".repeat(5000)}`],
    ["invalid UTF-8", Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d])],
  ];
  for (const route of POST_ROUTES) {
    const headerSets = !AUTH_ROUTES.includes(route)
      ? [["", json]]
      : [...(auth ? [["authorized", { ...json, ...auth }]] : []), ["unauthenticated", json]];
    for (const [who, headers] of headerSets) {
      const tag = who ? ` (${who})` : "";
      const expect400 = !AUTH_ROUTES.includes(route) || who === "authorized";
      for (const [label, body] of badBodies) {
        const r = await api(route, { method: "POST", headers, body });
        checkClean(group, `POST ${route} ${label}${tag} → clean 4xx`, r, { allowStatuses: expect400 ? [400] : [400, 401] });
        if (r.status >= 400) check(group, `POST ${route} ${label}${tag} → error body`, isErrorBody(r), short(r));
      }
      // Oversized: declared length and streamed (chunked, no content-length).
      const declared = await api(route, { method: "POST", headers, body: big });
      checkClean(group, `POST ${route} oversized body${tag} → 400/413`, declared, { allowStatuses: expect400 ? [400, 413] : [400, 401, 413] });
      // A 64 MB chunked upload must be refused once it passes the cap, not buffered in full.
      let pulled = 0;
      const chunk = new TextEncoder().encode("a".repeat(64 * 1024));
      const stream = new ReadableStream({
        pull(controller) {
          if (pulled >= 64 * 1024 * 1024) return controller.close();
          pulled += chunk.byteLength;
          controller.enqueue(chunk);
        },
      });
      const chunked = await api(route, { method: "POST", headers, body: stream, duplex: "half" });
      checkClean(group, `POST ${route} oversized chunked body${tag} → 400/413`, chunked, { allowStatuses: expect400 ? [400, 413] : [400, 401, 413] });
      check(
        group,
        `POST ${route} oversized chunked body${tag} is cut off early`,
        pulled < 8 * 1024 * 1024,
        `server read ${(pulled / 1048576).toFixed(1)} MB of a 64 MB upload before answering`,
      );
    }
  }

  // Authorized but semantically invalid payloads (needs the server's dev license).
  if (auth) {
    for (const [route, body] of [
      ["/api/categorize", { categories: [], tweets: [] }],
      ["/api/categorize", { categories: [{ id: "a", name: "A" }], tweets: Array.from({ length: 500 }, (_, i) => ({ id: String(i), author: "", text: "" })) }],
      ["/api/ask", { question: "" }],
      ["/api/ask", { question: "q".repeat(100_000), posts: [] }],
      ["/api/ask", { mode: "translate" }],
    ]) {
      const r = await api(route, { method: "POST", headers: { ...json, ...auth }, body: JSON.stringify(body) });
      checkClean(group, `POST ${route} invalid payload (authorized) → 400`, r, { allowStatuses: [400] });
    }
  } else {
    record(group, "authorized body validation (/api/categorize, /api/ask)", "warn", "skipped: set SITE_CHECK_DEV_LICENSE to the server's TWTDASH_DEV_LICENSE");
  }

  // License endpoints with junk keys: a clean JSON answer.
  const activate = await api("/api/license/activate", { method: "POST", headers: json, body: JSON.stringify({ licenseKey: "JUNK-0000-0000-0000", instanceName: "site-check" }) });
  checkLicenseAnswer("POST /api/license/activate with a junk key → clean JSON", activate, [200, 400, 401, 502]);
  check(
    group,
    "POST /api/license/activate with a junk key → valid:false or an error body",
    activate.json?.valid === false || isErrorBody(activate),
    short(activate),
  );
  const validate = await api("/api/license/validate", { method: "POST", headers: json, body: JSON.stringify({ licenseKey: "JUNK-0000-0000-0000", instanceId: "nope" }) });
  checkLicenseAnswer("POST /api/license/validate with a junk key → clean JSON", validate, [200, 400, 401, 502]);
  check(group, "POST /api/license/validate with a junk key → valid:false or an error body", validate.json?.valid === false || isErrorBody(validate), short(validate));
  const longKey = await api("/api/license/activate", { method: "POST", headers: json, body: JSON.stringify({ licenseKey: "x".repeat(5000), instanceName: "y" }) });
  checkClean(group, "POST /api/license/activate with a 5,000-char key → 400", longKey, { allowStatuses: [400] });

  // Wrong methods and unknown routes.
  for (const route of POST_ROUTES) {
    for (const method of ["GET", "PUT", "DELETE", "PATCH"]) {
      const r = await api(route, { method, headers: method === "GET" ? {} : json, body: method === "GET" ? undefined : "{}" });
      checkClean(group, `${method} ${route} → 405, no HTML`, r, { allowStatuses: [405] });
    }
  }
  const healthPost = await api("/api/health", { method: "POST", headers: json, body: "{}" });
  checkClean(group, "POST /api/health → 405, no HTML", healthPost, { allowStatuses: [405] });
  for (const route of ["/api/does-not-exist", "/api/license", "/api/license/does-not-exist"]) {
    for (const method of ["GET", "POST"]) {
      const r = await api(route, { method, headers: method === "POST" ? json : {}, body: method === "POST" ? "{}" : undefined });
      checkClean(group, `${method} ${route} → JSON 404`, r, { allowStatuses: [404] });
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Output                                                                      */
/* -------------------------------------------------------------------------- */

const pad = (s, n) => String(s).padEnd(n).slice(0, n);
const mark = (s) => (s === "pass" ? "PASS" : s === "fail" ? "FAIL" : "warn");

function printReport(durationMs) {
  const pass = results.filter((r) => r.status === "pass").length;
  const fail = results.filter((r) => r.status === "fail").length;
  const warn = results.filter((r) => r.status === "warn").length;

  // Page matrix: one row per page × scheme × viewport, one column per check family.
  const families = [
    ["HTTP", (n) => n === "HTTP 200"],
    ["console", (n) => n === "no console errors" || n === "no page errors"],
    ["requests", (n) => n === "no failed same-origin requests" || n === "no unused preloads"],
    ["overflow", (n) => n === "no horizontal overflow"],
    ["axe", (n) => n === "axe WCAG 2.1 AA (critical/serious)"],
    ["SEO", (n) => n.startsWith("SEO:")],
    ["names/alt", (n) => n.startsWith("images") || n.startsWith("links/buttons")],
  ];
  const rows = results.filter((r) => r.group === "page");
  const order = (p) => PAGES.findIndex((x) => x.path === p);
  const combos = [...new Set(rows.map((r) => `${r.page}|${r.scheme}|${r.viewport}`))].sort((a, b) => {
    const [pa, ...ra] = a.split("|");
    const [pb, ...rb] = b.split("|");
    return order(pa) - order(pb) || ra.join().localeCompare(rb.join());
  });
  console.log("\nPage matrix");
  console.log(`${pad("page", 13)}${pad("scheme", 7)}${pad("viewport", 9)}${families.map(([f]) => pad(f, 10)).join("")}`);
  for (const combo of combos) {
    const [p, s, v] = combo.split("|");
    const mine = rows.filter((r) => r.page === p && r.scheme === s && r.viewport === v);
    const cells = families.map(([, match]) => {
      const rs = mine.filter((r) => match(r.name));
      if (!rs.length) return "-";
      return rs.some((r) => r.status === "fail") ? "FAIL" : "PASS";
    });
    const crashed = mine.some((r) => r.name === "page run" && r.status === "fail");
    console.log(`${pad(p, 13)}${pad(s, 7)}${pad(v, 9)}${cells.map((c) => pad(crashed ? "CRASH" : c, 10)).join("")}`);
  }

  for (const group of ["links", "site", "functional", "api"]) {
    const rs = results.filter((r) => r.group === group);
    if (!rs.length) continue;
    const gp = rs.filter((r) => r.status === "pass").length;
    console.log(`\n${group} (${gp}/${rs.length} pass)`);
    for (const r of rs) {
      const where = [r.page, r.viewport].filter(Boolean).join(" ");
      console.log(`  ${mark(r.status)}  ${r.name}${where ? `  [${where}]` : ""}`);
    }
  }

  const failures = results.filter((r) => r.status === "fail");
  if (failures.length) {
    console.log("\nFailures");
    for (const r of failures) {
      const where = [r.page, r.scheme, r.viewport].filter(Boolean).join(" ");
      console.log(`  - [${r.group}] ${r.name}${where ? ` (${where})` : ""}\n      ${r.details.slice(0, 2500)}`);
    }
  }
  console.log(`\n${pass} passed, ${fail} failed, ${warn} warnings in ${(durationMs / 1000).toFixed(1)}s`);
  return { pass, fail, warn };
}

/* -------------------------------------------------------------------------- */
/* Landing page: structure, real product captures, structured data, video      */
/* -------------------------------------------------------------------------- */

const SECTION_ORDER = ["hero-title", "features-title", "use-title", "privacy-title", "how-title", "pricing-title", "faq-title", "cta-title"];
const VIDEO_FILE = join(here, "../public/media/twtdash-launch.mp4");

const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function checkLanding(browser) {
  const group = "landing";
  for (const spec of LANDINGS) {
    for (const scheme of SCHEMES) {
      for (const viewport of Object.keys(VIEWPORTS)) {
        const ctx = { page: spec.path, scheme, viewport };
        const context = await browser.createBrowserContext();
        try {
          const page = await newPage(context, { viewport, scheme });
          const log = watch(page);
          const requests = [];
          page.on("request", (r) => requests.push(r.url()));
          await page.goto(`${BASE}${spec.path}`, { waitUntil: "networkidle0", timeout: 45_000 });

          // First screen, before any scrolling.
          const first = await page.evaluate(() => {
            const vh = window.innerHeight;
            const inView = (el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && r.top < vh && r.bottom > 0;
            };
            const probe = document.createElement("i");
            probe.style.color = "var(--ink)";
            document.body.append(probe);
            const inkRgb = getComputedStyle(probe).color;
            probe.remove();
            const filled = [...document.querySelectorAll("a, button")].filter((el) => inView(el) && getComputedStyle(el).backgroundColor === inkRgb);
            const box = document.querySelector("main input[type=search]");
            return {
              filled: filled.map((el) => el.textContent.trim().slice(0, 40)),
              filledHref: filled[0]?.getAttribute("href") ?? "",
              searchBottom: box ? Math.round(box.getBoundingClientRect().bottom) : -1,
              query: box?.value ?? "",
              results: document.querySelectorAll(".demo li").length,
              marks: document.querySelectorAll(".demo mark").length,
              vh,
            };
          });
          check(group, "first screen: exactly one filled button", first.filled.length === 1, first.filled, ctx);
          const variant = `-${viewport === "phone" ? "narrow" : "wide"}-${scheme}-`;
          if (viewport === "phone") check(group, "phone: the primary action sends the install link to a computer", /^mailto:\?.*install/.test(first.filledHref), first, ctx);
          else check(group, "desktop: the primary action installs", /\/install\?start=chrome#chrome$|^https:\/\//.test(first.filledHref), first, ctx);
          check(group, "hero: a live search with a query, the one post it finds and highlights", first.query.length > 0 && first.results === 1 && first.marks > 0, first, ctx);
          if (viewport === "desktop") check(group, "hero: the search is visible without scrolling", first.searchBottom > 0 && first.searchBottom < first.vh - 120, first, ctx);
          // The film is the next thing down: its still may come once the page has loaded, the film itself only when it is in view.
          const early = await page.evaluate(() => {
            const loaded = performance.getEntriesByType("navigation")[0].loadEventStart;
            return performance.getEntriesByType("resource").filter((r) => /\.(mp4|webm)(\?|$)/.test(r.name) || (/launch-poster/.test(r.name) && r.startTime < loaded)).map((r) => r.name);
          });
          check(group, "nothing from the video is fetched before the page has loaded", early.length === 0, early, ctx);
          // The library picture is just below the first screen, and is fetched once the page has loaded (components/ui/after-load.tsx). Nothing further down may be.
          const shots = requests.filter((u) => /\/media\/product\//.test(u) && !/\/library-/.test(u));
          const eager = await page.$$eval('main img[src^="/media/product/"]', (imgs) => imgs.filter((img) => img.loading !== "lazy" || (img.getClientRects().length > 0 && img.getBoundingClientRect().top < window.innerHeight)).map((img) => img.getAttribute("src")));
          check(group, "captures are lazy and below the first screen; only the next one down may load early", shots.length === 0 && eager.length === 0, { shots, eager }, ctx);

          // Scroll through so lazy images load, watching for layout shift.
          await page.evaluate(() => {
            window.__cls = 0;
            new PerformanceObserver((list) => {
              for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
            }).observe({ type: "layout-shift", buffered: true });
          });
          const height = await page.evaluate(() => document.documentElement.scrollHeight);
          for (let y = 0; y < height; y += 500) {
            await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
            await new Promise((r) => setTimeout(r, 80));
          }
          await page.waitForFunction(() => [...document.images].every((img) => !img.getClientRects().length || (img.complete && img.currentSrc)), { timeout: 15_000 }).catch(() => undefined);
          const after = await page.evaluate((order) => {
            const ids = order.map((id) => ({ id, top: document.getElementById(id)?.getBoundingClientRect().top ?? null }));
            const shots = [...document.querySelectorAll('main img[src^="/media/product/"]')].filter((img) => img.getClientRects().length).map((img) => ({
              src: new URL(img.currentSrc).pathname,
              ok: img.complete && img.naturalWidth > 0,
              alt: img.alt.length,
            }));
            // 12px (sheets, tiles) is the largest corner in the design; fully round shapes (dots, switches) are fine.
            const bigRadius = [...document.querySelectorAll("main *, header *, footer *")]
              .filter((el) => {
                const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
                const box = el.getBoundingClientRect();
                return r > 12 && r < Math.min(box.width, box.height) / 2 - 0.5;
              })
              .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)}`);
            const decor = [...document.querySelectorAll("main *")].filter((el) => {
              const cs = getComputedStyle(el);
              return /gradient/.test(cs.backgroundImage) || (cs.boxShadow !== "none" && cs.boxShadow !== "") || (cs.backdropFilter && cs.backdropFilter !== "none");
            }).length;
            return { ids, shots, bigRadius: [...new Set(bigRadius)].slice(0, 8), decor, cls: window.__cls, text: document.querySelector("main").textContent };
          }, SECTION_ORDER);
          const missing = after.ids.filter((s) => s.top === null).map((s) => s.id);
          const sorted = after.ids.every((s, i) => i === 0 || s.top === null || after.ids[i - 1].top === null || s.top > after.ids[i - 1].top);
          check(group, "sections: promise → sorting → use → privacy → steps → price → FAQ → install", missing.length === 0 && sorted, after.ids, ctx);
          const wrong = after.shots.filter((s) => !s.ok || !s.src.includes(variant) || s.alt < 40);
          check(group, "three real captures (two on a phone), right theme and size, all described", after.shots.length === (viewport === "phone" ? 2 : 3) && wrong.length === 0, { count: after.shots.length, wrong }, ctx);
          check(group, "design: no corner larger than 12px", after.bigRadius.length === 0, after.bigRadius, ctx);
          check(group, "design: no gradients, shadows or blur", after.decor === 0, `${after.decor} elements`, ctx);
          check(group, "no layout shift while images load", after.cls < 0.02, `CLS ${after.cls.toFixed(4)}`, ctx);
          const fake = after.text.match(/testimonial|trusted by|rated \d|\d[\d,.]*\+? (users|customers|people)|★|⭐/i);
          check(group, "no invented social proof", !fake, fake?.[0], ctx);
          check(group, "landing: no errors", log.console.length === 0 && log.pageErrors.length === 0 && log.failed.length === 0, log, ctx);
        } catch (err) {
          check(group, "landing run", false, String(err?.stack ?? err), ctx);
        } finally {
          await context.close();
        }
      }
    }
  }

  // Header links must land on their section, on a direct visit and on a jump from the top of the page.
  for (const spec of LANDINGS) {
    for (const viewport of Object.keys(VIEWPORTS)) {
      const ctx = { page: spec.path, viewport };
      const context = await browser.createBrowserContext();
      try {
        const page = await newPage(context, { viewport });
        await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
        const off = [];
        for (const id of ["features", "use", "privacy", "how", "pricing", "faq"]) {
          const top = () => page.evaluate((target) => Math.round(document.getElementById(target)?.getBoundingClientRect().top ?? -9999), id);
          await page.goto(`${BASE}${spec.path}#${id}`, { waitUntil: "networkidle0", timeout: 45_000 });
          await new Promise((r) => setTimeout(r, 400));
          const direct = await top();
          await page.goto(`${BASE}${spec.path}`, { waitUntil: "networkidle0", timeout: 45_000 });
          await page.evaluate((target) => {
            location.hash = target;
          }, id);
          await new Promise((r) => setTimeout(r, 600));
          const jump = await top();
          // Under the sticky header (56px) with the page's scroll padding, never off screen.
          if (direct < 40 || direct > 120 || jump < 40 || jump > 120) off.push(`#${id}: direct ${direct}px, jump ${jump}px`);
        }
        check(group, "nav links land on their section (direct visit and in-page jump)", off.length === 0, off, ctx);
      } catch (err) {
        check(group, "anchor run", false, String(err?.stack ?? err), ctx);
      } finally {
        await context.close();
      }
    }
  }

  for (const spec of LANDINGS) {
    const html = (await cachedGet(`${BASE}${spec.path}`)).body;

    // Every file a <picture> can ask for exists (a missing variant would only show up on some devices).
    const files = [...new Set([...html.matchAll(/\/media\/product\/[a-z-]+-(?:wide|narrow)-(?:dark|light)-[12]x\.webp/g)].map((m) => m[0]))];
    const broken = [];
    await pool(files, 8, async (file) => {
      const res = await fetch(`${BASE}${file}`, { method: "HEAD" });
      if (res.status !== 200 || !/image\/webp/.test(res.headers.get("content-type") || "")) broken.push(`${file} → ${res.status}`);
    });
    check(group, "every capture variant exists (3 screens × 2 sizes × 2 themes × 2 densities)", files.length === 24 && broken.length === 0, broken.length ? broken : `${files.length} files`, { page: spec.path });

    // Structured data.
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => {
      try {
        return JSON.parse(m[1]);
      } catch {
        return null;
      }
    });
    const graph = blocks.flatMap((b) => (b?.["@graph"] ? b["@graph"] : b ? [b] : []));
    const app = graph.find((n) => n["@type"] === "SoftwareApplication");
    const faq = graph.find((n) => n["@type"] === "FAQPage");
    check(group, "JSON-LD parses", blocks.length > 0 && blocks.every(Boolean), `${blocks.length} blocks`, { page: spec.path });
    const version = (await api("/api/version")).json?.version;
    check(
      group,
      "JSON-LD: SoftwareApplication with real offers, version and screenshot",
      Boolean(app) &&
        app.offers?.some((o) => o.price === "0") &&
        // twtdash is free: that is the only offer.
        app.offers?.every((o) => o.priceCurrency === "USD" && o.price === "0") &&
        app.softwareVersion === version &&
        /\/media\/product\//.test(app.screenshot?.url ?? ""),
      app,
      { page: spec.path },
    );
    check(group, "JSON-LD: no invented ratings or reviews", Boolean(app) && !/aggregateRating|"review"|ratingValue/.test(JSON.stringify(graph)), "", { page: spec.path });
    const onPage = (html.match(/<details[^>]*faq-item/g) ?? []).length;
    const answers = faq?.mainEntity ?? [];
    check(
      group,
      "JSON-LD: FAQPage has every question on the page, with its answer",
      answers.length >= 5 && answers.length === onPage && answers.every((q) => q.name && (q.acceptedAnswer?.text ?? "").length > 40),
      { structuredData: answers.length, page: onPage },
      { page: spec.path },
    );
  }

  await checkPrivacyFold(browser, group);

  // Share images: real 1200×630 PNGs.
  for (const path of ["/opengraph-image", "/twitter-image", "/media/share/home-hi.png", "/media/share/install-en.png", "/media/share/install-hi.png"]) {
    const res = await fetch(`${BASE}${path}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const png = bytes.subarray(1, 4).toString("latin1") === "PNG";
    const width = png ? bytes.readUInt32BE(16) : 0;
    const height = png ? bytes.readUInt32BE(20) : 0;
    check(group, `${path}: 1200×630 PNG under 1 MB`, res.status === 200 && width === 1200 && height === 630 && bytes.length < 1_000_000, `${res.status} ${width}×${height} ${bytes.length}B`);
  }
}

/** Highest a phone's home page may get, in CSS px at 390 wide. About 7,900 and 8,200 px when this was written, plus 5%. */
const PHONE_HEIGHT = { "/": 8_300, "/hi": 8_600 };

/** "What leaves your device": all eight rows on a computer; on a phone five wait behind a line that says so. */
async function checkPrivacyFold(browser, group) {
  for (const spec of LANDINGS) {
    for (const viewport of Object.keys(VIEWPORTS)) {
      const ctx = { page: spec.path, viewport };
      const context = await browser.createBrowserContext();
      try {
        const page = await newPage(context, { viewport });
        await page.goto(`${BASE}${spec.path}`, { waitUntil: "networkidle0", timeout: 45_000 });
        await scrollThrough(page);
        const look = () =>
          page.evaluate(() => {
            const rows = [...document.querySelectorAll("#privacy th[scope=row]")];
            return {
              open: document.querySelector("#privacy details").open,
              rows: rows.length,
              visible: rows.filter((th) => th.checkVisibility({ contentVisibilityAuto: true }) && th.getBoundingClientRect().height > 0).length,
              columns: [...document.querySelectorAll("#privacy table")].map((t) => [...t.querySelector("tbody tr").children].map((c) => Math.round(c.getBoundingClientRect().left))),
              height: document.documentElement.scrollHeight,
            };
          });
        const seen = await look();
        if (viewport === "desktop") {
          const [first, second] = seen.columns;
          check(group, "privacy: all eight rows on a computer, in columns that line up", seen.rows === 8 && seen.visible === 8 && first.every((left, i) => Math.abs(left - second[i]) <= 1), seen, ctx);
        } else {
          check(group, "privacy: three rows on a phone, the other five behind a line", !seen.open && seen.rows === 8 && seen.visible === 3, seen, ctx);
          check(group, `phone: the page stays under ${PHONE_HEIGHT[spec.path]} px`, seen.height < PHONE_HEIGHT[spec.path], `${seen.height} px`, ctx);
          await page.focus("#privacy summary");
          await page.keyboard.press("Enter");
          const opened = await look();
          check(group, "privacy: the line opens with the keyboard and shows all eight", opened.open && opened.visible === 8, opened, ctx);
          await axeInBothSchemes(page, group, "privacy rows open", ctx);
        }
      } catch (err) {
        check(group, "privacy rows run", false, String(err?.stack ?? err), ctx);
      } finally {
        await context.close();
      }
    }
  }
}

/** The live search on the home page: keyboard and pointer, constant height, and a static view without JavaScript. */
async function checkLiveSearch(browser) {
  const group = "live search";
  const box = "main input[type=search]";
  for (const spec of LANDINGS) {
    for (const viewport of Object.keys(VIEWPORTS)) {
      const ctx = { page: spec.path, viewport };
      const context = await browser.createBrowserContext();
      try {
        const page = await newPage(context, { viewport });
        const log = watch(page);
        await page.goto(`${BASE}${spec.path}`, { waitUntil: "networkidle0", timeout: 45_000 });
        await waitForHydration(page, box);
        const state = () =>
          page.evaluate((sel) => ({
            value: document.querySelector(sel).value,
            cards: document.querySelectorAll(".demo li").length,
            marks: [...document.querySelectorAll(".demo mark")].map((m) => m.textContent.toLowerCase()),
            text: document.querySelector(".demo").textContent,
            status: document.querySelector(".demo [role=status]").textContent,
            pressed: [...document.querySelectorAll(".demo [aria-pressed=true]")].map((b) => b.textContent),
            height: document.documentElement.scrollHeight,
            focused: document.activeElement === document.querySelector(sel),
          }), box);
        const replace = async (text) => {
          await page.click(box, { count: 3 });
          await page.keyboard.type(text);
          await new Promise((r) => setTimeout(r, 150));
        };
        const first = await state();
        check(group, "the first results are over the whole sample library", / 64 |^64 /.test(first.status), first.status, ctx);
        check(group, "opens on the 2017 paper alone, marked in the title, and says why it was found", first.value === "2017 attention paper" && first.cards === 1 && first.marks.includes("attention") && /never says “attention”|“attention” कहीं नहीं/.test(first.text), first, ctx);
        for (const [i, query] of ["postgres diff", "annual pricing", "earnings cash flow", "2017 attention paper"].entries()) {
          await page.evaluate((n) => document.querySelectorAll(".demo [aria-labelledby=remember] button")[n].click(), (i + 1) % 4);
          await new Promise((r) => setTimeout(r, 250));
          const got = await state();
          check(group, "each half-memory finds one post, with a word marked", got.value === query && got.cards === 1 && got.marks.length > 0 && got.pressed.length === 1, got, ctx);
        }
        await replace("naukri");
        const cross = await state();
        check(group, "“naukri” still finds the hiring posts and marks the word", cross.cards === 3 && cross.marks.includes("hiring"), cross, ctx);
        await replace("jobs in bangalore");
        const loose = await state();
        check(group, "a phrase: marks no “in”, and says when no post has every word", loose.cards > 0 && !loose.marks.includes("in") && /No post contains all|ये सारे शब्द नहीं/.test(loose.text), loose, ctx);
        check(group, "a phrase: same page height", loose.height === cross.height, [cross.height, loose.height], ctx);
        await replace("a");
        const reach = await page.evaluate(async () => {
          const shown = () => [...document.querySelectorAll(".demo li")].filter((li) => li.getClientRects().length).length;
          const total = document.querySelectorAll(".demo li").length;
          const before = shown();
          const more = [...document.querySelectorAll(".demo button")].find((b) => b.className.includes("sm:hidden") && b.getClientRects().length);
          const sheet = document.querySelector(".demo .sheet").getBoundingClientRect();
          const buttonInside = !more || more.getBoundingClientRect().bottom <= sheet.bottom + 1;
          more?.click();
          await new Promise((r) => setTimeout(r, 200));
          const list = document.querySelector(".demo [role=region]");
          list.scrollTo(0, list.scrollHeight);
          await new Promise((r) => setTimeout(r, 50));
          const end = Math.max(...[...document.querySelectorAll(".demo li")].map((li) => li.getBoundingClientRect().bottom));
          return { total, before, after: shown(), button: more?.textContent ?? null, buttonInside, reached: end <= list.getBoundingClientRect().bottom + 1 };
        });
        check(group, "every result can be reached: a button on phones, scrolling elsewhere", reach.total > 3 && reach.after === reach.total && reach.reached && reach.buttonInside && (viewport === "phone") === !!reach.button, reach, ctx);
        await replace("zzzz");
        const none = await state();
        check(group, "no match: says so, with no posts left behind", none.cards === 0 && none.text.includes("zzzz"), none, ctx);
        const offers = await page.$$(".demo .sheet button.border-line-strong");
        await offers[1]?.click();
        await new Promise((r) => setTimeout(r, 150));
        const offered = await state();
        const at = await page.evaluate(() => document.activeElement?.getAttribute("role") ?? document.activeElement?.tagName);
        check(group, "no match: after choosing one of them the focus is on the posts", at === "region", at, ctx);
        check(group, "no match: three searches that work, one click away", offers.length === 3 && offered.cards > 0 && offered.value.length > 0, { offers: offers.length, offered }, ctx);
        for (const word of ["constructor", "constructors"]) {
          await replace(word);
          const odd = await state();
          check(group, `“${word}” is searched for like any other word`, odd.value === word && log.pageErrors.length === 0, { odd, errors: log.pageErrors }, ctx);
        }
        await replace("zzzz");
        await page.$eval(box, (input) => input.select());
        await page.evaluate(() => document.execCommand("insertText", false, "zq".repeat(1500)));
        await new Promise((r) => setTimeout(r, 150));
        const fits = await page.evaluate(() => {
          const sheet = document.querySelector(".demo .sheet");
          return { over: sheet.scrollHeight - sheet.clientHeight, height: document.documentElement.scrollHeight };
        });
        check(group, "a very long search leaves the buttons in view and the page as it was", fits.over <= 0 && fits.height === none.height, { fits, height: none.height }, ctx);
        await replace("zzzz");
        check(group, "the page grows once, for the first search with more posts, and then keeps its height", first.height < cross.height && cross.height === none.height, [first.height, cross.height, none.height], ctx);
        await page.focus(box);
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await new Promise((r) => setTimeout(r, 150));
        const cleared = await state();
        check(group, "keyboard: Tab reaches Clear, Enter empties the box and returns focus to it", cleared.value === "" && cleared.cards === 64 && cleared.focused, cleared, ctx);
        if (viewport === "desktop") {
          const buttons = await page.$$(".demo [aria-pressed]");
          await buttons[1].focus();
          await page.keyboard.press("Enter");
          await new Promise((r) => setTimeout(r, 150));
          const filtered = await state();
          check(group, "categories: Enter narrows to one category", filtered.cards > 0 && filtered.cards < 64 && filtered.pressed.length === 1, filtered, ctx);
        }
        await axeInBothSchemes(page, group, "after searching", ctx);
        check(group, "live search: no errors", log.console.length === 0 && log.pageErrors.length === 0, log, ctx);

        const plain = await newPage(context, { viewport });
        await plain.setJavaScriptEnabled(false);
        await plain.goto(`${BASE}${spec.path}`, { waitUntil: "load" });
        const cards = (await plain.$$(".demo li")).length;
        const marks = (await plain.$$(".demo mark")).length;
        let dead = 0;
        for (const b of await plain.$$(".demo button")) if (await b.isVisible()) dead++;
        check(group, "without JavaScript: results are shown and no button is dead", cards === 1 && marks > 0 && dead === 0, { cards, marks, dead }, ctx);
      } catch (err) {
        check(group, "live search run", false, String(err?.stack ?? err), ctx);
      } finally {
        await context.close();
      }
    }
  }
  // The sample posts come after the page. If they can't, the box says so, and searching again tries again.
  const context = await browser.createBrowserContext();
  try {
    const page = await newPage(context, { viewport: "phone" });
    await page.setCacheEnabled(false);
    await page.setRequestInterception(true);
    let offline = false;
    page.on("request", (r) => (offline && r.resourceType() === "script" ? r.abort() : r.continue()));
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    offline = true;
    await waitForHydration(page, box);
    const search = (nth) => page.evaluate((n) => document.querySelectorAll(".demo [aria-labelledby=remember] button")[n].click(), nth);
    await search(2);
    const says = await page.waitForFunction(() => /didn’t load/.test(document.querySelector(".demo").textContent), { timeout: 10_000 }).then(() => true, () => false);
    const left = await page.evaluate(() => ({ cards: document.querySelectorAll(".demo li").length, showAll: /Show all/.test(document.querySelector(".demo").textContent) }));
    check(group, "sample posts that don't load: says so, with no other search's posts left behind", says && left.cards === 0 && !left.showAll, { says, left });
    const heard = await page.$$eval(".demo [role=status]", (all) => all.map((s) => s.textContent).join(" "));
    check(group, "sample posts that don't load: a screen reader hears it", /didn’t load/.test(heard), heard);
    offline = false;
    await search(2);
    const works = await page.waitForFunction(() => [...document.querySelectorAll(".demo mark")].some((m) => m.textContent.toLowerCase() === "annual"), { timeout: 10_000 }).then(() => true, () => false);
    check(group, "sample posts that didn't load: the next search tries again", works);
  } catch (err) {
    check(group, "offline run", false, String(err?.stack ?? err));
  } finally {
    await context.close();
  }
}

/** The launch video is optional: the page must be right with and without the file. */
async function checkVideo(browser) {
  const group = "video";
  const present = existsSync(VIDEO_FILE);
  for (const spec of LANDINGS) {
    for (const viewport of Object.keys(VIEWPORTS)) {
      const ctx = { page: spec.path, viewport };
      const context = await browser.createBrowserContext();
      try {
        const page = await newPage(context, { viewport });
        const log = watch(page);
        const media = [];
        page.on("request", (r) => {
          if (/\.mp4(\?|$)/.test(r.url())) media.push(r.url());
        });
        await page.goto(`${BASE}${spec.path}`, { waitUntil: "networkidle0", timeout: 45_000 });
        const info = await page.evaluate(() => {
          const section = document.querySelector("[data-launch-video]");
          const video = document.querySelector("main video");
          const poster = section?.querySelector("img");
          return {
            section: Boolean(section),
            video: Boolean(video),
            preload: video?.getAttribute("preload") ?? null,
            muted: video?.muted ?? null,
            inline: video?.playsInline ?? null,
            label: video?.getAttribute("aria-label") ?? "",
            button: section?.querySelector("button")?.textContent.trim() ?? "",
            posterLazy: poster ? poster.loading === "lazy" : null,
            afterHero: section ? section.previousElementSibling?.getAttribute("aria-labelledby") === "hero-title" : null,
            beforeSteps: section ? Boolean(section.compareDocumentPosition(document.getElementById("how-title")) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
          };
        });
        if (!present) {
          check(group, "no video file: the block is left out", !info.section && !info.video, info, ctx);
          continue;
        }
        check(group, "video block sits right after the first screen", info.section && info.video && info.afterHero === true, info, ctx);
        check(
          group,
          "video: preload=none, muted, inline, labelled, with a named play button",
          info.preload === "none" && info.muted === true && info.inline === true && info.label.length > 0 && info.button.length > 0,
          info,
          ctx,
        );
        check(group, "video: poster is lazy", info.posterLazy !== false, info, ctx);
        check(group, "video: not fetched before it is played or scrolled to", media.length === 0, media, ctx);
        await page.evaluate(() => document.querySelector("[data-launch-video] button").click());
        await page
          .waitForFunction(
            () => {
              const v = document.querySelector("main video");
              return v && !v.paused && v.currentTime > 0;
            },
            { timeout: 15_000 },
          )
          .catch(() => undefined);
        const playing = await page.evaluate(() => {
          const v = document.querySelector("main video");
          return { playing: Boolean(v && !v.paused && v.currentTime > 0), muted: v?.muted, controls: v?.controls, button: Boolean(document.querySelector("[data-launch-video] button")) };
        });
        check(group, "video: the play button starts it muted, with the browser's controls", playing.playing && playing.muted === true && playing.controls === true && !playing.button, playing, ctx);
        // Scrolling away pauses it and coming back goes on; a pause by the visitor stays.
        const paused = () => page.$eval("main video", (v) => v.paused);
        const go = async (where) => {
          await page.evaluate((id) => document.querySelector(id).scrollIntoView({ block: "center", behavior: "instant" }), where);
          await new Promise((r) => setTimeout(r, 700));
        };
        await go("main video");
        await go("#faq-title");
        const awayPaused = await paused();
        await go("main video");
        const back = await paused();
        await page.$eval("main video", (v) => v.pause());
        await go("#faq-title");
        await go("main video");
        const kept = await paused();
        check(group, "video: scrolling away pauses it, coming back goes on, and the visitor's own pause stays", awayPaused && !back && kept, { awayPaused, playsAgain: !back, ownPauseStays: kept }, ctx);
        // Paused by scrolling, then played and paused by hand while it is only partly in view: that pause is the visitor's.
        await page.$eval("main video", (v) => v.play());
        await page.evaluate(() => {
          const r = document.querySelector("main video").getBoundingClientRect();
          window.scrollBy({ top: r.top + r.height * 0.7, behavior: "instant" });
        });
        const partly = await page.waitForFunction(() => document.querySelector("main video").paused, { timeout: 10_000 }).then(() => true, () => false);
        await page.$eval("main video", (v) => v.play());
        await new Promise((r) => setTimeout(r, 300));
        await page.$eval("main video", (v) => v.pause());
        await go("main video");
        const byHand = await paused();
        check(group, "video: a pause by hand while partly in view stays too", partly && byHand, { pausedByScrolling: partly, ownPauseStays: byHand }, ctx);
        const still = await newPage(context, { viewport });
        await still.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
        await still.goto(`${BASE}${spec.path}`, { waitUntil: "networkidle0", timeout: 45_000 });
        await still.evaluate(() => document.querySelector("main video").scrollIntoView({ block: "center", behavior: "instant" }));
        await new Promise((r) => setTimeout(r, 1200));
        const calm = await still.evaluate(() => ({ paused: document.querySelector("main video").paused, still: Boolean(document.querySelector("[data-launch-video] img")), button: Boolean(document.querySelector("[data-launch-video] button")) }));
        check(group, "video: with reduced motion it never starts by itself, and its still and button are there", calm.paused && calm.still && calm.button, calm, ctx);
        await still.close();
        const severe = (await runAxe(page)).filter((violation) => ["critical", "serious"].includes(violation.impact));
        check(group, "video playing: axe WCAG 2.1 AA (critical/serious)", severe.length === 0, severe, ctx);
        check(group, "video: no errors", log.console.length === 0 && log.pageErrors.length === 0 && log.failed.length === 0, log, ctx);
      } catch (err) {
        check(group, "video run", false, String(err?.stack ?? err), ctx);
      } finally {
        await context.close();
      }
    }
  }
  for (const film of ["", "-hi"]) {
    const still = VIDEO_FILE.replace(/\.mp4$/, `${film}-poster.webp`);
    if (!existsSync(still)) continue;
    // With reduced motion or data saver this picture is all of the film that is seen.
    const { data, info } = await sharp(still).resize({ width: 1280 }).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
    const share = sharpShare(data, info.width, info.height);
    record(group, "the film's still shows the product, not a blur" + (film && " (Hindi)"), share >= MIN_DETAIL ? "pass" : "warn", `only ${Math.round(share * 100)}% of it is sharp: export another second (video/films/render.mjs)`);
  }
  if (!present) record(group, "launch video checks", "warn", "public/media/twtdash-launch.mp4 is not there yet: only its absence was checked");
}

/* -------------------------------------------------------------------------- */
/* Trust: honest buttons, checksums, permissions                               */
/* -------------------------------------------------------------------------- */

async function checkTrust(browser) {
  const group = "trust";

  // GET /api/version describes exactly the zips the site serves.
  const version = await api("/api/version");
  const v = version.json ?? {};
  check(
    group,
    "GET /api/version → 200 JSON with version, date, notes, downloads and checksums",
    version.status === 200 && /^\d+\.\d+\.\d+/.test(v.version ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(v.released ?? "") && typeof v.notes === "string",
    short(version),
  );
  check(group, "GET /api/version sends CORS headers", version.headers.get("access-control-allow-origin") === "*", version.headers.get("access-control-allow-origin"));
  for (const name of ["chrome", "firefox"]) {
    const url = v.downloads?.[name] ?? "";
    const absolute = /^https?:\/\//.test(url);
    const res = absolute ? await fetch(toBaseUrl(url)) : null;
    const sum = res ? sha256Hex(Buffer.from(await res.arrayBuffer())) : "";
    check(group, `/api/version: the ${name} link is absolute and its SHA-256 is the file's`, absolute && res.status === 200 && sum === v.sha256?.[name], `${url} → ${res?.status}; file ${sum}; listed ${v.sha256?.[name]}`);
  }

  for (const path of LANDINGS.map((l) => l.path)) {
    const context = await browser.createBrowserContext();
    try {
      const page = await newPage(context);
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle0" });
      const info = await page.evaluate(() => {
        const links = [...document.querySelectorAll("a")].map((a) => ({ href: a.getAttribute("href") ?? "", text: a.textContent.trim() }));
        const pricing = document.getElementById("pricing");
        return {
          install: links.filter((l) => /\/install(\?start=chrome)?#(chrome|firefox)$/.test(l.href)),
          inPricing: pricing.querySelectorAll("a, button").length,
          // textContent: innerText leaves out sections that content-visibility has not rendered yet.
          main: document.querySelector("main").textContent,
        };
      });
      const dishonest = info.install.filter((l) => /add to (chrome|firefox)|में जोड़ें/i.test(l.text));
      check(group, "buttons that lead to a manual download never say “Add to Chrome”", dishonest.length === 0, dishonest, { page: path });
      if (info.install.length) check(group, "manual install is said plainly next to the button", /You install it by hand, from a zip\.|ज़िप फ़ाइल से ख़ुद इंस्टॉल करना होता है/.test(info.main), "", { page: path });
      check(group, "not a word about a paid plan, now or later", info.inPricing === 0 && !/\bPro\b|coming soon|opens soon|isn’t on sale|जल्द/i.test(info.main), info.main.match(/.{30}\bPro\b.{30}/)?.[0], { page: path });
      check(group, "landing says what leaves the device and how to check the download", /NVIDIA/.test(info.main) && /SHA-256/.test(info.main), "", { page: path });
      check(group, "landing says that pictures load from X and that updates are checked here", /pbs\.twimg\.com/.test(info.main) && /twtdash\.vercel\.app/.test(info.main), "", { page: path });
    } finally {
      await context.close();
    }
  }

  for (const path of ["/install", "/hi/install"]) {
    const html = (await cachedGet(`${BASE}${path}`)).body;
    const shown = ["chrome", "firefox"].every((name) => html.includes(v.sha256?.[name] ?? "missing"));
    check(group, "install page shows the version and both SHA-256 checksums", shown && html.includes(v.version ?? "missing"), "", { page: path });
    const anchors = ["chrome", "firefox", "first-sync", "update", "verify", "permissions", "nvidia-key", "languages"].filter((id) => !html.includes(`id="${id}"`));
    check(group, "install page has #chrome #firefox #first-sync #update #verify #permissions #nvidia-key #languages", anchors.length === 0, anchors, { page: path });
  }
  for (const path of ["/privacy", "/hi/privacy"]) {
    const html = (await cachedGet(`${BASE}${path}`)).body;
    check(group, "privacy page explains permissions, media from X and the update check", html.includes('id="permissions"') && html.includes('id="media-from-x"') && html.includes('id="update-check"') && /video\.twimg\.com/.test(html), "", { page: path });
    check(group, "privacy page says how long sorting results are kept", /ten minutes|दस मिनट/.test(html), "", { page: path });
  }
}

/* -------------------------------------------------------------------------- */
/* Main                                                                        */
/* -------------------------------------------------------------------------- */

async function main() {
  const started = Date.now();
  const up = await api("/api/health");
  if (up.status === 0) {
    console.error(`Cannot reach ${BASE}. Start the site first: npx next build && npx next start -p 3302`);
    process.exit(2);
  }

  const profile = mkdtempSync(join(tmpdir(), "twtdash-site-check-"));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profile,
    args: ["--no-first-run", "--no-default-browser-check", "--lang=en-US", "--accept-lang=en-US", "--disable-features=Translate", "--hide-scrollbars"],
  });
  let summary;
  try {
    const version = await browser.version();
    console.log(`site-check ${BASE} · ${version}`);

    const stages = {
      pages: async () => {
        const combos = [];
        for (const spec of PAGES) for (const scheme of SCHEMES) for (const viewport of Object.keys(VIEWPORTS)) combos.push([spec, scheme, viewport]);
        let done = 0;
        await pool(combos, CONCURRENCY, async ([spec, scheme, viewport]) => {
          await checkPageCombo(browser, spec, scheme, viewport);
          done++;
          process.stdout.write(`\r  page matrix ${done}/${combos.length}`);
        });
        process.stdout.write("\n");
        // The crawl reads the links that the page matrix collected.
        await checkLinks();
      },
      widths: () => checkWidths(browser),
      files: () => checkSiteFiles(browser),
      pricing: () => checkPricing(browser),
      language: () => checkLanguageSwitch(browser),
      faq: () => checkFaq(browser),
      menu: () => checkMobileMenu(browser),
      downloads: () => checkDownloads(browser),
      browsers: () => checkBrowsers(browser),
      landing: () => checkLanding(browser),
      search: () => checkLiveSearch(browser),
      video: () => checkVideo(browser),
      trust: () => checkTrust(browser),
      api: () => checkApi(),
    };
    const unknown = ONLY.filter((name) => !stages[name]);
    if (unknown.length) throw new Error(`No such stage: ${unknown.join(", ")}. There are ${Object.keys(stages).join(", ")}.`);
    for (const [name, run] of Object.entries(stages)) {
      if (ONLY.length && !ONLY.includes(name)) continue;
      console.log(`  ${name}…`);
      await run();
    }

    const durationMs = Date.now() - started;
    summary = printReport(durationMs);
    if (ONLY.length) {
      process.exitCode = summary.fail ? 1 : 0;
      return;
    }
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(
      join(RESULTS_DIR, "site-check.json"),
      `${JSON.stringify(
        {
          baseUrl: BASE,
          finishedAt: new Date().toISOString(),
          durationMs,
          browser: version,
          devLicenseChecks: Boolean(DEV_LICENSE),
          summary: { total: results.length, passed: summary.pass, failed: summary.fail, warnings: summary.warn },
          checks: results,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`Results written to ${join(RESULTS_DIR, "site-check.json")}`);
  } finally {
    await browser.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
  process.exit(summary.fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
