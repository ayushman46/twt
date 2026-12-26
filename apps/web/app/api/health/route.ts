import { json, preflight } from "@/lib/cors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/health — liveness, and nothing about how the server is set up.
 *
 * Browsers must not keep it (`no-store`); Vercel's CDN may for a minute, so a
 * monitor or a refresh storm costs one function call. The CDN-only header has
 * priority there and is stripped before the response leaves Vercel.
 */
const CDN_CACHE = { "Vercel-CDN-Cache-Control": "max-age=60, stale-while-revalidate=300" };

export function GET() {
  return json({ ok: true }, { headers: CDN_CACHE });
}

export function OPTIONS() {
  return preflight();
}
