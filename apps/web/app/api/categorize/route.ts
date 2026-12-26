import type { CategorizeApiResponse } from "@twtdash/shared";
import { CategorizeError, categorizeWithAi, isAiConfigured } from "@/lib/llm";
import { apiError, json, preflight, readJsonBody } from "@/lib/cors";
import { licenseFingerprint } from "@/lib/license";
import { reserveQuota } from "@/lib/rate-limit";
import { ClientGoneError } from "@/lib/server/ai-call";
import { authorizePro } from "@/lib/server/pro-auth";
import { runOnce } from "@/lib/server/replay";
import { validateCategorizeRequest } from "@/lib/validate";

export const runtime = "nodejs";
// Up to 10 s in the queue plus 90 s for the batch; normally well inside that.
export const maxDuration = 120;

/**
 * POST /api/categorize — twtdash Pro hosted AI categorization.
 *
 * Headers: `Authorization: Bearer <licenseKey>`, `x-twtdash-instance: <instanceId>`
 * Body:    CategorizeApiRequest → CategorizeApiResponse
 *
 * Order: auth → license → body → server config → rate limit (reserved; refunded if we fail or the AI was never asked) → AI slot → AI.
 *
 * A repeated `requestId` from the same license gets the stored answer (ten
 * minutes) or joins the run in flight, free of charge: see lib/server/replay.ts.
 * Post contents and license keys are never logged.
 */
export async function POST(request: Request) {
  // 1–2. Credentials and license
  const auth = await authorizePro(request, "categorize");
  if ("response" in auth) return auth.response;

  // 3. Body
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = validateCategorizeRequest(body.data);
  if (!parsed.ok) return apiError(400, "bad_request", parsed.message);
  const payload = parsed.value;

  // 4. Server configuration (checked before consuming any quota)
  if (!isAiConfigured()) {
    return apiError(500, "server_misconfigured", "AI categorization is not configured on this server.");
  }

  const user = licenseFingerprint(auth.licenseKey);
  const { requestId, ...batch } = payload;

  const run = async (client: AbortSignal): Promise<CategorizeApiResponse> => {
    // 5. Rate limits (per license — see lib/rate-limit.ts)
    const limit = await reserveQuota(user, batch.tweets.length);
    if (!limit.ok) throw new CategorizeError(429, "rate_limited", limit.message, { "Retry-After": String(limit.retryAfterSeconds) });
    // 6. AI (NVIDIA API catalog by default)
    try {
      return await categorizeWithAi(batch, { user, client });
    } catch (err) {
      // Leaving once the AI is at work is not free: else quota-less batches could be fired and dropped all day.
      if (!(err instanceof ClientGoneError && err.started)) await limit.refund();
      throw err;
    }
  };

  try {
    return json(requestId ? await runOnce({ licenseKey: auth.licenseKey, requestId, payload: batch, client: request.signal }, run) : await run(request.signal));
  } catch (err) {
    if (err instanceof ClientGoneError) return new Response(null, { status: 499 });
    if (err instanceof CategorizeError) return apiError(err.status, err.code, err.message, err.headers);
    console.error("[categorize] unexpected error", { name: err instanceof Error ? err.name : typeof err });
    return apiError(502, "upstream_error", "Something went wrong while categorizing. Please try again.");
  }
}

export function OPTIONS() {
  return preflight();
}
