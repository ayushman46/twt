import { json, preflight } from "@/lib/cors";
import { releaseForApi } from "@/lib/release";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/version — the extension release on the site, for the extension's
 * daily "is there an update?" check (manual installs don't auto-update):
 * { version, released, notes, downloads: { chrome, firefox }, sha256: { chrome, firefox } }.
 * Download links are absolute URLs.
 */
export function GET() {
  return json(releaseForApi());
}

export function OPTIONS() {
  return preflight();
}
