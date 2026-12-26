import { INSTANCE_HEADER } from "@twtdash/shared";
import { apiError } from "../cors";
import { LicenseNotConfiguredError, LicenseServerError, LicenseThrottledError, licenseFingerprint, validateLicenseCached } from "../license";
import { busyResponse } from "../llm";
import { AiBusyError, aiGate } from "./ai-gate";
import { clientToken } from "./client-ip";

/** Map a failed license check onto a response. License keys are never logged. */
export function licenseFailure(err: unknown, tag: string, fallback: string): Response {
  if (err instanceof AiBusyError) return apiError(...busyResponse(err));
  if (err instanceof LicenseNotConfiguredError) {
    console.error(`[${tag}] LEMONSQUEEZY_STORE_ID is not set: every license is refused`);
    return apiError(500, "unavailable", "This feature is not available right now.");
  }
  if (err instanceof LicenseThrottledError) return apiError(429, "rate_limited", err.message, { "Retry-After": String(err.retryAfterSeconds) });
  if (err instanceof LicenseServerError) return apiError(502, "upstream_error", err.message, { "Retry-After": String(err.retryAfterSeconds) });
  console.error(`[${tag}] license check failed`, { name: err instanceof Error ? err.name : typeof err });
  return apiError(502, "upstream_error", fallback);
}

/** Credentials and license for the Pro AI routes: the license key, or the response to send instead. */
export async function authorizePro(request: Request, tag: string): Promise<{ licenseKey: string } | { response: Response }> {
  const authorization = request.headers.get("authorization") ?? "";
  const licenseKey = /^Bearer\s+(.+)$/i.exec(authorization.trim())?.[1]?.trim();
  if (!licenseKey || licenseKey.length > 200) {
    return { response: apiError(401, "unauthorized", "Missing license key. Send it as `Authorization: Bearer <licenseKey>`.") };
  }
  const instanceId = request.headers.get(INSTANCE_HEADER)?.trim();
  if (!instanceId || instanceId.length > 200) {
    return { response: apiError(401, "unauthorized", `Missing ${INSTANCE_HEADER} header. Activate your license first.`) };
  }
  try {
    const license = await validateLicenseCached(licenseKey, instanceId, clientToken(request), () => {
      const busy = aiGate().refusal(licenseFingerprint(licenseKey));
      if (busy) throw busy;
    });
    if (!license.valid) return { response: apiError(401, "license_invalid", license.error || "This license is not active.") };
    return { licenseKey };
  } catch (err) {
    return { response: licenseFailure(err, tag, "Could not verify your license. Try again in a moment.") };
  }
}
