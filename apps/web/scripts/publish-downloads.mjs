#!/usr/bin/env node
/**
 * Publish the extension zips on the website and describe the release.
 *
 *   node apps/web/scripts/publish-downloads.mjs [--notes "What changed"] [--notes-hi "क्या बदला"] [--hash-only]
 *
 * Run by the root `npm run release` after `ext:zip`:
 *   1. opens each built zip and refuses it if it is not fit to publish (check-package.mjs: wrong
 *      version, an API on localhost, a key file, missing licence notices);
 *   2. copies apps/extension/.output/twtdash-extension-<version>-{chrome,firefox}.zip
 *      to apps/web/public/downloads/twtdash-{chrome,firefox}.zip;
 *   3. writes apps/web/public/downloads/version.json:
 *      { version, released, notes, notesHi?, downloads: { chrome, firefox }, sha256: { chrome, firefox } }
 *      with the version read from apps/extension/package.json;
 *   4. puts the same build in release/: both zips, and the folder that INSTALL.md says to load.
 *
 * The /install page shows the version and SHA-256 checksums from that file,
 * and GET /api/version serves it to the extension's daily update check.
 *
 * --hash-only  skip the copy and describe the zips already in public/downloads
 *              (their modification date becomes the release date).
 * --notes      one or two plain sentences for people updating (or set RELEASE_NOTES,
 *              e.g. `RELEASE_NOTES="Faster sync" npm run release`). Without either,
 *              the previous notes are kept when the version is unchanged.
 * --notes-hi   the same in Hindi (or RELEASE_NOTES_HI), for the Hindi install page and
 *              the app in Hindi. Without it they show no note rather than an English one.
 */

import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { notices } from "../../extension/scripts/third-party-licenses.mjs";
import { packageProblems } from "./check-package.mjs";
import { releaseNotes } from "./release-notes.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const extensionDir = join(repo, "apps/extension");
const downloadsDir = join(repo, "apps/web/public/downloads");
const versionFile = join(downloadsDir, "version.json");

const args = process.argv.slice(2);
const hashOnly = args.includes("--hash-only");
/** The text after `name`, or the environment variable, or null when neither is given. */
const text = (name, env) => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? "").trim() : process.env[env]?.trim() || null);

const { version } = JSON.parse(readFileSync(join(extensionDir, "package.json"), "utf8"));
if (!/^\d+\.\d+\.\d+/.test(version ?? "")) throw new Error(`apps/extension/package.json has no usable version (got ${JSON.stringify(version)})`);

const BROWSERS = ["chrome", "firefox"];
const published = (browser) => join(downloadsDir, `twtdash-${browser}.zip`);

const built = (browser) => join(extensionDir, ".output", `twtdash-extension-${version}-${browser}.zip`);
const source = hashOnly ? published : built;

/** Check both zips before touching the published ones, so a refused release leaves the old one whole. */
const licenses = notices("extension");
const sha256 = {};
let newest = 0;
for (const browser of BROWSERS) {
  const file = source(browser);
  if (!existsSync(file)) throw new Error(`Missing ${file}. Run \`npm run ext:zip\` first.`);
  const bytes = readFileSync(file);
  const problems = packageProblems(bytes, { version, licenses });
  if (problems.length > 0) throw new Error(`Not publishing ${file}:\n  - ${problems.join("\n  - ")}`);
  sha256[browser] = createHash("sha256").update(bytes).digest("hex");
  newest = Math.max(newest, statSync(file).mtimeMs);
}

mkdirSync(downloadsDir, { recursive: true });
if (!hashOnly) {
  const releaseDir = join(repo, "release");
  const unpacked = join(extensionDir, ".output/chrome-mv3");
  const inFolder = JSON.parse(readFileSync(join(unpacked, "manifest.json"), "utf8")).version;
  if (inFolder !== version) throw new Error(`${unpacked} is ${inFolder}, not ${version}. Run \`npm run ext:zip\` first.`);
  for (const browser of BROWSERS) {
    copyFileSync(built(browser), published(browser));
    copyFileSync(built(browser), join(releaseDir, `twtdash-${browser}.zip`));
  }
  rmSync(join(releaseDir, "twtdash-extension"), { recursive: true, force: true });
  cpSync(unpacked, join(releaseDir, "twtdash-extension"), { recursive: true });
}

let previous = null;
try {
  previous = JSON.parse(readFileSync(versionFile, "utf8"));
} catch {
  // First release, or an unreadable file: start fresh.
}

const written = releaseNotes({ version, previous, notes: text("--notes", "RELEASE_NOTES"), notesHi: text("--notes-hi", "RELEASE_NOTES_HI") });
/** YYYY-MM-DD in the releasing machine's own time zone (the date the owner sees on their calendar). */
const localDate = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
const released = localDate(hashOnly ? new Date(newest) : new Date());

const info = {
  version,
  released,
  ...written,
  downloads: { chrome: "/downloads/twtdash-chrome.zip", firefox: "/downloads/twtdash-firefox.zip" },
  sha256,
};

writeFileSync(versionFile, `${JSON.stringify(info, null, 2)}\n`);
console.log(`Wrote ${versionFile}`);
console.log(`  twtdash ${version}, released ${released}`);
if (written.notes && !written.notesHi) console.warn("  ! No Hindi release notes: the Hindi install page will show none. Add them with --notes-hi.");
for (const browser of BROWSERS) console.log(`  ${browser.padEnd(7)} sha256 ${sha256[browser]}`);
