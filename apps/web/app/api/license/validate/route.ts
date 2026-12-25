import type { LicenseValidateRequest } from "@twtdash/shared";
import { apiError, isRecord, json, preflight, readJsonBody } from "@/lib/cors";
import { validateLicense, throttleLicenseEndpoint } from "@/lib/license";
import { clientToken } from "@/lib/server/client-ip";
import { licenseFailure } from "@/lib/server/pro-auth";
import { requireString } from "@/lib/validate";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST /api/license/validate
 * Body: LicenseValidateRequest → LicenseResponse.
 * License problems (expired, disabled, unknown instance…) return 200 with `valid: false`.
 * Throttled per network (429 with Retry-After).
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request, 10_000);
  if (!body.ok) return body.response;
  if (!isRecord(body.data)) return apiError(400, "bad_request", "Body must be a JSON object.");

  const licenseKey = requireString(body.data, "licenseKey");
  if (!licenseKey.ok) return apiError(400, "bad_request", licenseKey.message);

  const input: LicenseValidateRequest = { licenseKey: licenseKey.value };
  const rawInstance = body.data.instanceId;
  if (rawInstance !== undefined && rawInstance !== null && rawInstance !== "") {
    const instanceId = requireString(body.data, "instanceId");
    if (!instanceId.ok) return apiError(400, "bad_request", instanceId.message);
    input.instanceId = instanceId.value;
  }

  try {
    const client = clientToken(request);
    await throttleLicenseEndpoint(client);
    return json(await validateLicense(input.licenseKey, input.instanceId ?? "", client));
  } catch (err) {
    return licenseFailure(err, "license/validate", "Could not validate the license. Try again in a moment.");
  }
}

export function OPTIONS() {
  return preflight();
}
