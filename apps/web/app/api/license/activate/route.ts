import type { LicenseActivateRequest } from "@twtdash/shared";
import { apiError, isRecord, json, preflight, readJsonBody } from "@/lib/cors";
import { activateLicense, throttleLicenseEndpoint } from "@/lib/license";
import { clientToken } from "@/lib/server/client-ip";
import { licenseFailure } from "@/lib/server/pro-auth";
import { requireString } from "@/lib/validate";

export const runtime = "nodejs";
// At most two calls of 8 s each.
export const maxDuration = 30;

/**
 * POST /api/license/activate
 * Body: LicenseActivateRequest → LicenseResponse.
 * License problems (unknown key, activation limit…) return 200 with `valid: false`.
 * Throttled per network (429 with Retry-After).
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request, 10_000);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return apiError(400, "bad_request", "Body must be a JSON object.");

  const licenseKey = requireString(body.data, "licenseKey");
  if (!licenseKey.ok) return apiError(400, "bad_request", licenseKey.message);
  const instanceName = requireString(body.data, "instanceName");
  if (!instanceName.ok) return apiError(400, "bad_request", instanceName.message);

  const input: LicenseActivateRequest = { licenseKey: licenseKey.value, instanceName: instanceName.value };

  try {
    const client = clientToken(request);
    await throttleLicenseEndpoint(client);
    return json(await activateLicense(input.licenseKey, input.instanceName, client));
  } catch (err) {
    return licenseFailure(err, "license/activate", "Could not activate the license. Try again in a moment.");
  }
}

export function OPTIONS() {
  return preflight();
}
