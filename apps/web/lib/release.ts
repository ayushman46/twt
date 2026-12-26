import versionJson from "@/public/downloads/version.json";
import { SITE_URL } from "./site";

/**
 * The extension release that public/downloads holds, as written by
 * scripts/publish-downloads.mjs (run by the root `npm run release`).
 * Bundled at build time, so the /install page and GET /api/version always
 * describe the zips that were deployed with them.
 */
export interface ReleaseInfo {
  version: string;
  /** YYYY-MM-DD */
  released: string;
  notes: string;
  /** The same in Hindi, when it was written (publish-downloads.mjs --notes-hi). */
  notesHi?: string;
  downloads: { chrome: string; firefox: string };
  sha256: { chrome: string; firefox: string };
}

const SHA256 = /^[0-9a-f]{64}$/;

function parse(raw: unknown): ReleaseInfo {
  const r = raw as Partial<ReleaseInfo> | null;
  const ok =
    r &&
    typeof r.version === "string" &&
    typeof r.released === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.released) &&
    typeof r.notes === "string" &&
    (r.notesHi === undefined || typeof r.notesHi === "string") &&
    typeof r.downloads?.chrome === "string" &&
    typeof r.downloads?.firefox === "string" &&
    SHA256.test(r.sha256?.chrome ?? "") &&
    SHA256.test(r.sha256?.firefox ?? "");
  if (!ok) throw new Error("public/downloads/version.json is malformed. Regenerate it with `node apps/web/scripts/publish-downloads.mjs`.");
  return r as ReleaseInfo;
}

export const RELEASE: ReleaseInfo = parse(versionJson);

/** What changed, in the page's language. Never English on a Hindi page: without a translation there is no note. */
export function releaseNotes(locale: "en" | "hi"): string {
  return (locale === "hi" ? RELEASE.notesHi : RELEASE.notes)?.trim() ?? "";
}

/** The release as the extension's update check reads it: download links are absolute. */
export function releaseForApi(): ReleaseInfo {
  const absolute = (path: string) => (/^https?:/.test(path) ? path : `${SITE_URL}${path}`);
  return {
    ...RELEASE,
    downloads: { chrome: absolute(RELEASE.downloads.chrome), firefox: absolute(RELEASE.downloads.firefox) },
  };
}

/** "28 October 2026" / "28 अक्तूबर 2026" — parsed as a calendar date, so no time zone can shift it. */
export function formatReleaseDate(locale: "en" | "hi"): string {
  const [y, m, d] = RELEASE.released.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}
