import {
  AiCallError,
  DEFAULT_AI_MODEL,
  NVIDIA_API_BASE,
  requestCategorization,
  type ApiErrorCode,
  type CategorizeApiRequest,
  type CategorizeApiResponse,
} from "@twtdash/shared";
import { ClientGoneError, upstreamRetryAfter, withAiSlot, type AiCallContext } from "./server/ai-call";
import { AiBusyError } from "./server/ai-gate";

/**
 * Hosted twtdash Pro categorization, powered by NVIDIA's free API catalog.
 *
 * Uses the exact same prompt builder, transport and output parser as the
 * extension's bring-your-own-key path (`@twtdash/shared`), so results are
 * identical whichever path a user takes. Post contents are never logged.
 *
 * `AI_BASE_URL` can point at any OpenAI-compatible chat-completions server
 * (for example a paid provider once you outgrow NVIDIA's free tier).
 */

export function isAiConfigured(): boolean {
  return Boolean(process.env.NVIDIA_API_KEY?.trim());
}

export function getModel(): string {
  return process.env.TWTDASH_AI_MODEL?.trim() || DEFAULT_AI_MODEL;
}

function getBaseUrl(): string {
  return process.env.AI_BASE_URL?.trim() || NVIDIA_API_BASE;
}

/** A failure that maps directly onto an `ApiErrorBody` response. */
export class CategorizeError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "CategorizeError";
  }
}

export async function categorizeWithAi(request: CategorizeApiRequest, ctx: AiCallContext): Promise<CategorizeApiResponse> {
  const apiKey = process.env.NVIDIA_API_KEY?.trim();
  if (!apiKey) {
    throw new CategorizeError(500, "unavailable", "This feature is not available right now.");
  }

  const model = getModel();
  try {
    return await withAiSlot(ctx, (signal) => requestCategorization({ ...request, apiKey, model, baseUrl: getBaseUrl(), signal }));
  } catch (err) {
    if (err instanceof ClientGoneError) throw err;
    throw mapUpstreamError(err, model);
  }
}

/** For one-off failures. If they are not, the next answer comes from the circuit breaker, with its own time. */
export const RETRY_SOON = { "Retry-After": "5" };

type ErrorParts = [status: number, code: ApiErrorCode, message: string, headers: Record<string, string>];

/** No slot: 429 when it is up to this license (too much running, or its share used), 503 when everyone has to wait. */
export function busyResponse(err: AiBusyError): ErrorParts {
  const headers = { "Retry-After": String(err.retryAfterSeconds) };
  return err.reason === "capacity" ? [503, "busy", err.message, headers] : [429, "rate_limited", err.message, headers];
}

/** The provider's own 429: our shared key is over its limit, which is not the user's doing. */
export function upstreamLimited(err: AiCallError): ErrorParts {
  return [503, "busy", "The AI service is busy right now. Please try again shortly.", { "Retry-After": String(upstreamRetryAfter(err)) }];
}

/**
 * The provider turned down this very request: sending it again would only get the same answer.
 * Not so for NVIDIA's 400 "DEGRADED function cannot be invoked": that is the model being down for everyone.
 */
export function upstreamRejected(err: AiCallError): boolean {
  if (/\bDEGRADED function\b/i.test(err.message)) return false;
  return err.status === 400 || err.status === 413 || err.status === 422;
}

/** Map transport errors onto API error codes. */
function mapUpstreamError(err: unknown, model: string): CategorizeError {
  // Not logged: under load this is the normal answer to most requests.
  if (err instanceof AiBusyError) return new CategorizeError(...busyResponse(err));
  if (!(err instanceof AiCallError)) {
    console.error("[categorize] unexpected error", { model, name: err instanceof Error ? err.name : typeof err });
    return new CategorizeError(502, "upstream_error", "Something went wrong while categorizing. Please try again.", RETRY_SOON);
  }
  // Status and error kind only — never request contents or keys.
  console.error("[categorize] upstream failure", { model, kind: err.kind, status: err.status });
  switch (err.kind) {
    case "refusal":
      return new CategorizeError(422, "refusal", "The AI declined to categorize this batch of posts.");
    case "truncated":
      return new CategorizeError(502, "truncated", "The AI response was truncated — send fewer posts per request.");
    case "invalid_output":
      return new CategorizeError(502, "invalid_output", "The AI returned an unexpected response. Please try again.", RETRY_SOON);
    case "network":
      return new CategorizeError(502, "upstream_error", "Could not reach the AI service. Please try again.", RETRY_SOON);
    case "http":
      if (err.status === 429) {
        return new CategorizeError(...upstreamLimited(err));
      }
      if (err.status === 401 || err.status === 403 || err.status === 404) {
        return new CategorizeError(500, "unavailable", "This feature is not available right now.");
      }
      if (upstreamRejected(err)) {
        return new CategorizeError(422, "bad_request", "The AI service did not accept these posts.");
      }
      return new CategorizeError(502, "upstream_error", "The AI service returned an error. Please try again.", RETRY_SOON);
  }
}
