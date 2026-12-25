import { json, preflight } from "@/lib/cors";
import { releaseForApi } from "@/lib/release";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/version — the extension release on the site, for the extension's
 * daily "is there an update?" check (manual installs don't auto-update):
 * { version, released, notes, downloads: { chrome, firefox }, sha256: { chrome, firefox } }.
 * Download links are absolute URLs.
 *
 * Every install asks once a day, so the CDN answers: a function runs about
 * once per region every five minutes. A new release still shows up at once,
 * because Vercel's cache key includes the deployment.
 */
const CACHE = { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" };

export function GET() {
  return json(releaseForApi(), { headers: CACHE });
}

export function OPTIONS() {
  return preflight();
}
