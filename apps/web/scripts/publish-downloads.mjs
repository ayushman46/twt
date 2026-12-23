#!/usr/bin/env node
/**
 * Publish the extension zips on the website and describe the release.
 *
 *   node apps/web/scripts/publish-downloads.mjs [--notes "What changed"] [--hash-only]
 *
 * Run by the root `npm run release` after `ext:zip`:
 *   1. copies apps/extension/.output/twtdash-extension-<version>-{chrome,firefox}.zip
 *      to apps/web/public/downloads/twtdash-{chrome,firefox}.zip;
 *   2. writes apps/web/public/downloads/version.json:
 *      { version, released, notes, downloads: { chrome, firefox }, sha256: { chrome, firefox } }
 *      with the version read from apps/extension/package.json.
 *
 * The /install page shows the version and SHA-256 checksums from that file,
 * and GET /api/version serves it to the extension's daily update check.
 *
 * --hash-only  skip the copy and describe the zips already in public/downloads
 *              (their modification date becomes the release date).
 * --notes      one or two plain sentences for people updating (or set RELEASE_NOTES,
 *              e.g. `RELEASE_NOTES="Faster sync" npm run release`). Without either,
 *              the previous notes are kept when the version is unchanged.
 */

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const extensionDir = join(repo, "apps/extension");
const downloadsDir = join(repo, "apps/web/public/downloads");
const versionFile = join(downloadsDir, "version.json");

const args = process.argv.slice(2);
const hashOnly = args.includes("--hash-only");
const notesIndex = args.indexOf("--notes");
const notesArg = notesIndex >= 0 ? (args[notesIndex + 1] ?? "").trim() : process.env.RELEASE_NOTES?.trim() || null;

const { version } = JSON.parse(readFileSync(join(extensionDir, "package.json"), "utf8"));
if (!/^\d+\.\d+\.\d+/.test(version ?? "")) throw new Error(`apps/extension/package.json has no usable version (got ${JSON.stringify(version)})`);

const BROWSERS = ["chrome", "firefox"];
const published = (browser) => join(downloadsDir, `twtdash-${browser}.zip`);

mkdirSync(downloadsDir, { recursive: true });
if (!hashOnly) {
  for (const browser of BROWSERS) {
    const built = join(extensionDir, ".output", `twtdash-extension-${version}-${browser}.zip`);
    if (!existsSync(built)) throw new Error(`Missing ${built}. Run \`npm run ext:zip\` first.`);
    copyFileSync(built, published(browser));
  }
}

const sha256 = {};
let newest = 0;
for (const browser of BROWSERS) {
  const file = published(browser);
  if (!existsSync(file)) throw new Error(`Missing ${file}.`);
  const bytes = readFileSync(file);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error(`${file} is not a zip file.`);
  sha256[browser] = createHash("sha256").update(bytes).digest("hex");
  newest = Math.max(newest, statSync(file).mtimeMs);
}

let previous = null;
try {
  previous = JSON.parse(readFileSync(versionFile, "utf8"));
} catch {
  // First release, or an unreadable file: start fresh.
}

const notes = notesArg ?? (previous?.version === version ? (previous.notes ?? "") : "");
/** YYYY-MM-DD in the releasing machine's own time zone (the date the owner sees on their calendar). */
const localDate = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
const released = localDate(hashOnly ? new Date(newest) : new Date());

const info = {
  version,
  released,
  notes,
  downloads: { chrome: "/downloads/twtdash-chrome.zip", firefox: "/downloads/twtdash-firefox.zip" },
  sha256,
};

writeFileSync(versionFile, `${JSON.stringify(info, null, 2)}\n`);
console.log(`Wrote ${versionFile}`);
console.log(`  twtdash ${version}, released ${released}`);
for (const browser of BROWSERS) console.log(`  ${browser.padEnd(7)} sha256 ${sha256[browser]}`);
