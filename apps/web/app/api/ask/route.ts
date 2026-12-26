import { ASK_COST, AskError, TRANSLATE_COST, answerQuestion, streamQuestion, translatePost, validateAskRequest } from "@/lib/ask";
import { CORS_HEADERS, apiError, json, preflight, readJsonBody } from "@/lib/cors";
import { licenseFingerprint } from "@/lib/license";
import { isAiConfigured } from "@/lib/llm";
import { reserveQuota } from "@/lib/rate-limit";
import { ClientGoneError, type AiCallContext } from "@/lib/server/ai-call";
import { authorizePro } from "@/lib/server/pro-auth";

export const runtime = "nodejs";
// Up to 10 s in the queue plus 90 s for the answer; normally well under a minute.
export const maxDuration = 120;

/** Ask bodies are small: 20 posts × 2,500 characters plus a little history. */
const MAX_ASK_BODY_BYTES = 200_000;

/**
 * POST /api/ask — twtdash Pro "Ask your bookmarks" and post translation.
 *
 * Headers: `Authorization: Bearer <licenseKey>`, `x-twtdash-instance: <instanceId>`
 * Body:    AskApiRequest → AskApiResponse, or SSE when `stream: true`
 *          TranslateApiRequest (`mode: "translate"`) → TranslateApiResponse
 *
 * Order: auth → license → body → server config → rate limit (reserved; refunded if we fail or the AI was never asked) → AI slot → AI.
 * Questions, posts, answers and license keys are never logged.
 */
export async function POST(request: Request) {
  // 1–2. Credentials and license
  const auth = await authorizePro(request, "ask");
  if ("response" in auth) return auth.response;

  // 3. Body
  const body = await readJsonBody(request, MAX_ASK_BODY_BYTES);
  if (!body.ok) return body.response;
  const parsed = validateAskRequest(body.data);
  if (!parsed.ok) return apiError(400, "bad_request", parsed.message);
  const payload = parsed.value;

  // 4. Server configuration (checked before consuming any quota)
  if (!isAiConfigured()) return apiError(500, "server_misconfigured", "AI is not configured on this server.");

  // 5. Rate limits — a separate budget from categorization, same limiter (see lib/rate-limit.ts)
  const user = licenseFingerprint(auth.licenseKey);
  const cost = payload.mode === "translate" ? TRANSLATE_COST : ASK_COST;
  const limit = await reserveQuota(`ask:${user}`, cost);
  if (!limit.ok) {
    const minutes = Math.ceil(limit.retryAfterSeconds / 60);
    const message =
      limit.retryAfterSeconds <= 60
        ? `Too many AI requests. Try again in ${limit.retryAfterSeconds} seconds.`
        : `Daily Pro AI limit reached. Try again in ${minutes >= 90 ? `about ${Math.round(minutes / 60)} hours` : `${minutes} minutes`}.`;
    return apiError(429, "rate_limited", message, { "Retry-After": String(limit.retryAfterSeconds) });
  }

  // 6. AI (NVIDIA API catalog by default)
  const ctx: AiCallContext = { user, client: request.signal, kind: "interactive" };
  try {
    if (payload.mode === "translate") return json(await translatePost(payload, ctx));
    if (!payload.stream) return json(await answerQuestion(payload, ctx));
    const stream = await streamQuestion(payload, ctx, limit.refund);
    return new Response(stream, {
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    // Leaving once the AI is at work is not free (see /api/categorize).
    if (!(err instanceof ClientGoneError && err.started)) await limit.refund();
    if (err instanceof ClientGoneError) return new Response(null, { status: 499 });
    if (err instanceof AskError) return apiError(err.status, err.code, err.message, err.headers);
    console.error("[ask] unexpected error", { name: err instanceof Error ? err.name : typeof err });
    return apiError(502, "upstream_error", "Something went wrong. Please try again.");
  }
}

export function OPTIONS() {
  return preflight();
}
