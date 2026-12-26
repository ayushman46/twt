# twtdash — web

The marketing site and hosted Pro API for **twtdash**, the browser extension that syncs your X bookmarks,
auto-categorizes them and gives you a fast, local-first library.

- **Site:** landing page (`/`), install guide (`/install`), privacy policy (`/privacy`), terms (`/terms`), plus
  Open Graph/Twitter images, `sitemap.xml`, `robots.txt` and icons.
- **API:** the endpoints the extension calls, implementing the contract in
  [`packages/shared/src/api.ts`](../../packages/shared/src/api.ts): health, license activation/validation
  (LemonSqueezy) and hosted AI categorization (NVIDIA's free API catalog).

Stack: Next.js 16 (App Router, Turbopack) · React 19 · TypeScript · Tailwind CSS v4. AI calls use plain `fetch` against
NVIDIA's OpenAI-compatible endpoint — no SDK, and every service in the stack has a free tier.

## Project layout

```
app/
  page.tsx                    landing page
  install/ privacy/ terms/    secondary pages
  api/health/                 GET  /api/health
  api/license/activate/       POST /api/license/activate
  api/license/validate/       POST /api/license/validate
  api/categorize/             POST /api/categorize
  opengraph-image.tsx, twitter-image.tsx, apple-icon.tsx, icon.svg, sitemap.ts, robots.ts
components/                   site chrome, landing sections, UI primitives
lib/
  cors.ts                     CORS headers, JSON + ApiErrorBody helpers, body parsing
  license.ts                  LemonSqueezy License API + dev license + validation cache
  rate-limit.ts               in-memory sliding-window limits
  llm.ts                      NVIDIA (OpenAI-compatible) call + error mapping
  validate.ts                 request-body validation
  site.ts                     public env-driven config (store URLs, checkout, site URL)
public/downloads/             drop twtdash-chrome.zip / twtdash-firefox.zip here
```

`@twtdash/shared` is consumed as raw TypeScript via `"file:../../packages/shared"`. `next.config.ts` sets
`transpilePackages`, and points `turbopack.root` and `outputFileTracingRoot` at the monorepo root so the linked
package resolves in `next dev`, `next build` and the traced server output.

## Run locally

This app has its own `package.json` / `package-lock.json` (it is not an npm workspace). Run npm inside `apps/web`:

```bash
cd apps/web
npm install
cp .env.example .env.local   # fill in what you need
npm run dev                  # http://localhost:3000
```

Other scripts:

```bash
npm run build      # production build
npm run start      # serve the production build
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
```

## Deploy to Vercel

1. Import the repository in Vercel and set **Root Directory** to `apps/web`. Framework preset: Next.js.
2. Keep **"Include files outside the root directory in the Build Step"** enabled (the default) — the build needs
   `packages/shared`.
3. Add the environment variables below (at least `NVIDIA_API_KEY`, `LEMONSQUEEZY_STORE_ID` and
   `NEXT_PUBLIC_CHECKOUT_URL` for production), then deploy.

`/api/categorize` exports `maxDuration = 120` seconds; a 50-post batch normally finishes well inside that.

## Environment variables

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NVIDIA_API_KEY` | server | Free `nvapi-…` key from [build.nvidia.com](https://build.nvidia.com). Enables hosted AI; without it `/api/categorize` returns `500 server_misconfigured`. |
| `TWTDASH_AI_MODEL` | server | Model id on NVIDIA's catalog. Default `nvidia/nemotron-3.5-lightning-30b-a3b`. |
| `AI_BASE_URL` | server | Optional OpenAI-compatible base URL. Default `https://integrate.api.nvidia.com/v1`. |
| `AI_MAX_RPM`, `AI_MAX_CONCURRENCY`, `AI_QUEUE_MS` | server | How hard to push the AI provider: calls started per minute (default 40), calls at once (12), longest wait for a turn (10,000 ms). Raise them after moving to a paid provider. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | server | Optional shared store, so limits, the AI budget and the license cache count across all server instances. |
| `LEMONSQUEEZY_STORE_ID` | server | **Required for Pro** (this or the next one). Only license keys from your store are accepted; while both are empty, every license is refused with `500 server_misconfigured`. |
| `LEMONSQUEEZY_PRODUCT_IDS` | server | Optional comma list of product IDs that count as Pro. |
| `TWTDASH_DEV_LICENSE` | server | A key that is always valid (`plan: "Pro (dev)"`) without calling LemonSqueezy. Dev only. |
| `NEXT_PUBLIC_CHECKOUT_URL` | public | LemonSqueezy checkout link for Pro. Ignored until `SUPPORT_EMAIL` in `lib/site.ts` is set. |
| `NEXT_PUBLIC_CHROME_STORE_URL` | public | Chrome Web Store listing. Unset → buttons go to the manual-install steps. |
| `NEXT_PUBLIC_FIREFOX_ADDON_URL` | public | Firefox Add-ons listing. Unset → buttons go to the manual-install steps. |
| `NEXT_PUBLIC_SITE_URL` | public | Canonical URL for metadata, OG images, sitemap (default `https://twtdash.vercel.app`). |

`NEXT_PUBLIC_*` values are inlined at build time — redeploy after changing them.

## API

All `/api/*` routes speak JSON, allow CORS from any origin (`Access-Control-Allow-Origin: *`; allowed headers
`content-type, authorization, x-twtdash-instance`; methods `GET, POST, OPTIONS`), answer `OPTIONS` preflights and
return errors as `ApiErrorBody`:

```json
{ "error": { "code": "license_invalid", "message": "This license has expired." } }
```

| Code | Status | When |
| --- | --- | --- |
| `bad_request` | 400 | Invalid JSON or body |
| `unauthorized` | 401 | Missing `Authorization` or `x-twtdash-instance` |
| `license_invalid` | 401 | License not found, inactive instance, expired, disabled, or wrong store/product |
| `refusal` | 422 | The model's content filter declined the batch |
| `rate_limited` | 429 | This license's own limit is used up (`Retry-After` is set) |
| `server_misconfigured` | 500 | No / rejected `NVIDIA_API_KEY`, the configured model isn't available, or no store or product ID is set |
| `busy` | 503 | Hosted AI is at capacity or the provider is rate limiting; `Retry-After` and `error.retryAfter` say how long to wait |
| `upstream_error` | 502 | LemonSqueezy or NVIDIA unreachable/failed, truncated or unparseable output |

### `GET /api/health`

```json
{ "ok": true, "ai": true, "licensing": true }
```

`ai` is true when `NVIDIA_API_KEY` is set. `licensing` is true when license checks are locked to your store
(`LEMONSQUEEZY_STORE_ID` / `LEMONSQUEEZY_PRODUCT_IDS`) or a dev license is configured.

### Licensing — `POST /api/license/activate` and `POST /api/license/validate`

Pro is sold through LemonSqueezy with license keys enabled on the product. The extension never talks to
LemonSqueezy directly; it calls these endpoints, which call LemonSqueezy's public
[License API](https://docs.lemonsqueezy.com/api/license-api) (form-encoded, no LemonSqueezy API key needed):

- **activate** `{ licenseKey, instanceName }` → `POST https://api.lemonsqueezy.com/v1/licenses/activate`
  (`license_key`, `instance_name`). Returns the new `instanceId`, which the extension stores and sends as
  `x-twtdash-instance` from then on. When store/product restrictions are configured the key is validated first, so a
  foreign key never consumes an activation.
- **validate** `{ licenseKey, instanceId? }` → `POST https://api.lemonsqueezy.com/v1/licenses/validate`
  (`license_key`, `instance_id`).

Both return a `LicenseResponse` (`valid`, `status`, `instanceId`, `plan` from the variant name, `customerName`,
`customerEmail`, `expiresAt`, `error`). License problems — unknown key, activation limit reached, expired — come back
as **200 with `valid: false`** and an `error` message; only malformed requests (400) and LemonSqueezy outages (502)
use `ApiErrorBody`. If `LEMONSQUEEZY_STORE_ID` is set, keys whose `meta.store_id` differs are rejected; if
`LEMONSQUEEZY_PRODUCT_IDS` is set, `meta.product_id` must be in the list.

### Hosted AI — `POST /api/categorize`

Headers: `Authorization: Bearer <licenseKey>` and `x-twtdash-instance: <instanceId>`. Body: `CategorizeApiRequest`
(1–50 tweets, ≤ 40 categories, string ids, bounded string lengths). Response: `CategorizeApiResponse` with `results`,
`model` and token `usage`.

Pipeline: auth headers → license validation (cached for 10 minutes, and usable for up to 6 hours if LemonSqueezy can't be reached) → body validation →
server config check → per-license limit → AI queue (`lib/server/ai-gate.ts`) → NVIDIA chat completion → `parseCategorizeOutput`.

The request goes through the same `requestCategorization` the extension uses for bring-your-own-key
(`packages/shared/src/ai.ts`), so results match either way. Open models occasionally wrap JSON in fences or add
reasoning text; `extractJson` strips those before validation. `finish_reason` is checked (`content_filter` → 422,
`length` → 502). Post contents and license keys are never logged.

> **Free-tier note.** NVIDIA's API catalog is free but governed by the NVIDIA API Trial Terms, which are aimed at
> development and evaluation; serving paying customers from one shared key counts as production use. The
> bring-your-own-key path (each user's own free key) has no such issue. Before charging for hosted AI, move
> `AI_BASE_URL` / `NVIDIA_API_KEY` to a production-licensed OpenAI-compatible provider.

**Limits.** Each license gets 30 requests per rolling minute and 3,000 posts per rolling 24 hours. All licenses share one
AI budget (`AI_MAX_RPM`), because they share one provider key: calls wait up to `AI_QUEUE_MS` for a turn, then get
`503 busy` with a wait time. One license cannot use the last quarter of the shared minute, and a request that is
dropped after the AI has started still counts. When the provider keeps failing, calls to it pause for a while instead of piling up.
Without Redis these limits apply to each server instance; with it, to all of them together. If Redis is down or slow,
the API falls back to per-instance limits.

A request that carries a `requestId` can be retried safely for ten minutes: it returns the same result without a second
AI call.

**What 1,000 people at once looks like** (`node tests/load.mjs`, one server, providers simulated with their real
limits): pages and version checks are all served; hosted AI serves about 40 calls a minute, the limit users report for
NVIDIA's free tier, and everyone else is told within seconds how long to wait. To serve more, use a paid provider and
raise `AI_MAX_RPM`.

#### Tests

```bash
npm run build
npm run test:api                            # activation, sorting, Ask, limits and failures against local stand-ins
npx next start -p 3302                      # then, in another terminal:
node tests/site-check.mjs http://localhost:3302
```

#### Try it with the dev license

```bash
# .env.local
TWTDASH_DEV_LICENSE=sm-dev-123
NVIDIA_API_KEY=nvapi-...         # omit to see 500 server_misconfigured
```

```bash
curl -s http://localhost:3000/api/categorize \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer sm-dev-123" \
  -H "x-twtdash-instance: dev" \
  -d '{
    "summaries": true,
    "categories": [
      { "id": "ai", "name": "AI & ML", "description": "Artificial intelligence, LLMs, machine learning, AI products, prompting and agents." },
      { "id": "dev", "name": "Programming", "description": "Software engineering, code, languages, frameworks and devtools." },
      { "id": "other", "name": "Other", "description": "Anything that does not clearly fit another category." }
    ],
    "tweets": [
      { "id": "1", "author": "@mayabuilds (Maya Chen)", "text": "Spent the weekend turning our support tickets into an eval set. Biggest lesson: write the grader before the prompt." },
      { "id": "2", "author": "@diegoships (Diego Alvarez)", "text": "Most React performance problems are just state living too high in the tree.", "links": ["https://react.dev/learn"] }
    ]
  }'
```

```json
{
  "results": [
    { "id": "1", "category": "ai", "tags": ["evals", "prompting"], "summary": "Write evaluation graders before prompts when building eval sets." },
    { "id": "2", "category": "dev", "tags": ["react", "performance", "state management"], "summary": "" }
  ],
  "model": "nvidia/nemotron-3.5-lightning-30b-a3b",
  "usage": { "input_tokens": 1234, "output_tokens": 210 }
}
```

(Output above is illustrative.)

## Downloads

Put the built extension archives in `public/downloads/` — the install page links to
`/downloads/twtdash-chrome.zip` and `/downloads/twtdash-firefox.zip`.

`npm run release` (repo root) does this for you: it runs `scripts/publish-downloads.mjs`, which refuses a zip that is not fit to publish (`scripts/check-package.mjs`), copies the zips and
writes `public/downloads/version.json` (version, date, notes in English and Hindi, SHA-256 of each zip). The install page shows those
checksums and `GET /api/version` serves the same file to the extension's daily update check.

## Product images

Every picture of the product on the site is a capture of the real dashboard, never a drawn mock-up:

```
node scripts/capture-product.mjs            # builds the extension preview, captures every screen
node scripts/capture-product.mjs --only=library,library-hi --skip-build --out=/tmp/trial   # look first, change nothing
```

It writes `public/media/product/<shot>-<wide|narrow>-<dark|light>-<1x|2x>.webp`, and `lib/product-shots.json` (sizes).
Run it again whenever the dashboard's look changes, then rebuild the site. A shot whose screen is blank, cut off,
covered or overlapping is not written: the script says why and exits with 1. The shots, and the checks, are in
`scripts/product-shots.mjs`; `tests/unit/site.test.mjs` fails when an image is missing or left over. `components/landing/product-shot.tsx` picks the right file with `<picture>`.

## Launch video

Drop these into `public/media/` and rebuild; the block under the hero appears on its own and is left out while the
video is missing:

| File | |
| --- | --- |
| `twtdash-launch.mp4` | 16:9, with sound. Export with the index at the front (`-movflags +faststart`) so it starts quickly. |
| `twtdash-launch-poster.webp` | optional poster frame |
| `twtdash-launch.vtt` | optional captions; add them if the video has speech |

Nothing from the video is fetched until it scrolls into view or is played, and it always starts muted.

## Checks

```
npx next build && npx next start -p 3410
node tests/site-check.mjs http://localhost:3410     # pages, a11y, SEO, landing, video, trust, API
node tests/lighthouse.mjs http://localhost:3410     # mobile Lighthouse, median of 3
```
