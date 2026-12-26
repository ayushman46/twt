/**
 * What may be released: the zips, the licence notices, and what git and the
 * Firefox sources zip leave out.
 *
 *   node ../extension/node_modules/vitest/vitest.mjs run --config tests/unit/vitest.config.mjs tests/unit/release.test.mjs
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { deflateRawSync } from "node:zlib";
import { APPS, components, isCurrent, notices } from "../../../extension/scripts/third-party-licenses.mjs";
import wxtConfig from "../../../extension/wxt.config.ts";
import { packageProblems, unzip } from "../../scripts/check-package.mjs";

const repo = join(import.meta.dirname, "../../../..");
const HOME_PATH = String.raw`[A-Za-z]:(\\\\?|/)Users(\\\\?|/)[A-Za-z]`;
const KEYS = ["key.pem", "signing.key", "id.p12", "id.pfx", "twtdash.crx", "x.har"];

/** A small zip, written by hand: { name: text }. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

describe("check before publishing a zip", () => {
  const expected = { version: "2.0.0", licenses: "Notices\n" };
  const good = { "manifest.json": '{"version":"2.0.0"}', "chunks/app.js": 'fetch("https://twtdash.vercel.app/api/ask")', "THIRD_PARTY_LICENSES.txt": "Notices\r\n" };
  const problems = (more = {}) => packageProblems(zip({ ...good, ...more }), expected).join("\n");

  it("lets a good build through", () => expect(problems()).toBe(""));
  it("refuses a build that talks to a local server", () => {
    expect(problems({ "chunks/app.js": 'const api="http://localhost:3000"' })).toMatch(/chunks\/app\.js talks to a server on localhost/);
    expect(problems({ "chunks/app.js": 'const api="http://127.0.0.1:3000"' })).toMatch(/localhost/);
  });
  it("refuses another version, a key file, old notices and something that is no zip", () => {
    expect(problems({ "manifest.json": '{"version":"1.9.9"}' })).toMatch(/version 1\.9\.9, not 2\.0\.0/);
    for (const name of KEYS) expect(problems({ [name]: "secret" })).toMatch(/must not be published/);
    expect(problems({ "THIRD_PARTY_LICENSES.txt": "Old" })).toMatch(/out of date/);
    expect(packageProblems(Buffer.from("PK, but not really"), expected).join()).toMatch(/can't be read/);
  });
  it("reads the zips WXT writes", () => {
    const files = unzip(readFileSync(join(repo, "apps/web/public/downloads/twtdash-chrome.zip")));
    const { version } = JSON.parse(readFileSync(join(repo, "apps/web/public/downloads/version.json"), "utf8"));
    expect(JSON.parse(files.get("manifest.json").toString()).version).toBe(version);
    expect(files.size).toBeGreaterThan(50);
  });
});

describe("production builds", () => {
  const resolve = (mode) => wxtConfig.hooks["config:resolved"]({ config: { mode } });
  afterEach(() => vi.unstubAllEnvs());
  it("stop when a leftover .env points at another server, and dev builds don't", () => {
    vi.stubEnv("WXT_API_BASE", "http://localhost:3000");
    expect(() => resolve("production")).toThrow(/WXT_API_BASE/);
    expect(() => resolve("development")).not.toThrow();
  });
  it("go ahead with no server set, or the real one", () => {
    for (const base of ["", "https://twtdash.vercel.app", "https://twtdash.vercel.app/"]) {
      vi.stubEnv("WXT_API_BASE", base);
      expect(() => resolve("production")).not.toThrow();
    }
  });
});

describe("keys stay out", () => {
  it("of git", () => {
    const paths = [...KEYS, "release/twtdash-extension.pem", "apps/extension/key.pem", ".npmrc", "video/films/launch/out/film.mp4", "video/films/assets/card.jpg"];
    const ignored = execFileSync("git", ["check-ignore", "--no-index", ...paths], { cwd: repo, encoding: "utf8" }).trim().split(/\r?\n/);
    expect(ignored).toEqual(paths);
  });
  it("of the sources sent to Mozilla", () => {
    const left = (path) => wxtConfig.zip.excludeSources.some((glob) => matchesGlob(path, glob));
    for (const name of KEYS) for (const dir of ["", "apps/extension/", "packages/shared/src/"]) expect(left(dir + name), dir + name).toBe(true);
    expect(left("apps/extension/src/lib/ai.ts")).toBe(false);
  });
  it("and so do home folders", () => {
    // git grep exits with 1 when it finds nothing, so ask for its output and not its status.
    const { stdout } = spawnSync("git", ["grep", "-lIE", HOME_PATH, "--", "apps", "packages", "release", "docs", "*.md"], { cwd: repo, encoding: "utf8" });
    expect(stdout.trim()).toBe("");
  });
});

describe("licence notices", () => {
  // Read once: that is a few hundred small files.
  let shipped;
  beforeAll(() => {
    shipped = APPS.map((app) => {
      const parts = components(app);
      return { app, parts, file: notices(app, parts) };
    });
  }, 60_000);

  it("are up to date with the installed packages", () => {
    // Fails after a dependency change: run `node apps/extension/scripts/third-party-licenses.mjs`.
    for (const { app, file } of shipped) expect(isCurrent(app, file), app).toBe(true);
  });
  it("name every shipped package with its licence text", () => {
    for (const { file, parts } of shipped) {
      for (const c of parts) {
        expect(file).toContain(`${c.name} (${c.license})`);
        expect(c.text, c.name).toMatch(/Copyright|Creative Commons/i);
      }
    }
    const extension = shipped.find((s) => s.app === "extension").file;
    expect(extension).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/);
    for (const tool of ["tailwindcss", "wxt", "@wxt-dev/storage", "superlock", "vite", "rolldown"]) expect(extension).toMatch(new RegExp(`^${tool} \\d`, "m"));
    expect(extension).not.toMatch(/puppeteer|@twtdash/);
  });
  it("are where LICENSE says they are", () => {
    expect(readFileSync(join(repo, "LICENSE"), "utf8")).toContain("THIRD_PARTY_LICENSES.txt");
    for (const app of APPS) expect(existsSync(join(repo, "apps", app, "public/THIRD_PARTY_LICENSES.txt"))).toBe(true);
  });
});
