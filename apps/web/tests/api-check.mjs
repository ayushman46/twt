#!/usr/bin/env node
/**
 * The path a paying customer uses, end to end against a production build:
 * activate, check, categorize, ask, translate, limits and failures, plus the
 * response headers. NVIDIA and LemonSqueezy are stand-ins on this machine
 * (tests/fakes): no real key or license is needed, and nothing leaves it.
 *
 *   npx next build && node tests/api-check.mjs [--dir=apps/web] [--port=3990]
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startNext } from "./fakes/next-server.mjs";
import { fakeLemonSqueezy, fakeNvidia } from "./fakes/servers.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const APP = resolve(args.dir || join(dirname(fileURLToPath(import.meta.url)), ".."));
const PORT = Number(args.port) || 3_990;
const KEY = "LOAD-0000-0000-0000-0001";

let failed = 0;
let passed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     ${JSON.stringify(detail)?.slice(0, 600)}`}`);
}

const nvidia = await fakeNvidia({ latencyMs: 200, rpm: 0 });
const lemon = await fakeLemonSqueezy({ latencyMs: 20, rpm: 0 });
const env = {
  AI_BASE_URL: nvidia.url,
  NVIDIA_API_KEY: "nvapi-SECRET",
  AI_MAX_RPM: "0",
  LEMONSQUEEZY_API_BASE: lemon.url,
  LEMONSQUEEZY_STORE_ID: "1",
  LEMONSQUEEZY_PRODUCT_IDS: "",
  LEMONSQUEEZY_MAX_RPM: "0",
  TWTDASH_DEV_LICENSE: "",
  TWTDASH_AI_MODEL: "",
  VERCEL: "",
  UPSTASH_REDIS_REST_URL: "",
  KV_REST_API_URL: "",
};
const servers = [];
try {
  readFileSync(join(APP, ".next/BUILD_ID"));
  const site = await startNext(APP, PORT, env);
  servers.push(site);

  const call = async (base, path, body, headers = {}) => {
    const res = await fetch(`${base}${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      /* a stream or a page */
    }
    return { status: res.status, headers: res.headers, text, json };
  };
  const post = (path, body, headers) => call(site.url, path, body, headers);
  const auth = (key, instance) => ({ authorization: `Bearer ${key}`, "x-twtdash-instance": instance });

  /* License */
  const activated = await post("/api/license/activate", { licenseKey: KEY, instanceName: "twtdash · Chrome on Windows" });
  const instanceId = activated.json?.instanceId;
  check("activate a valid key → valid, active, with an instanceId", activated.status === 200 && activated.json.valid === true && activated.json.status === "active" && Boolean(instanceId), activated.json);
  const validated = await post("/api/license/validate", { licenseKey: KEY, instanceId });
  check("validate it → valid, same device", validated.json?.valid === true && validated.json.instanceId === instanceId && validated.json.plan === "twtdash Pro", validated.json);
  const foreign = await post("/api/license/activate", { licenseKey: "LOAD-0000-0000-0000-foreign", instanceName: "x" });
  check("a key from another store → refused, no activation used", foreign.status === 200 && foreign.json.valid === false && lemon.stats.activate === 1, { ...foreign.json, activations: lemon.stats.activate });
  const expired = await post("/api/license/validate", { licenseKey: "LOAD-0000-0000-0000-expired" });
  check("an expired key → valid:false, status expired", expired.json?.valid === false && expired.json.status === "expired", expired.json);

  /* Categorize */
  const categories = [
    { id: "ai", name: "AI", description: `Models. Keywords: ${"machine learning, ".repeat(60)}` },
    { id: "other", name: "Other", description: "" },
  ];
  const tweets = Array.from({ length: 50 }, (_, i) => ({ id: String(100 + i), author: "@a (A)", text: `Post ${i}`, links: Array(25).fill("example.com") }));
  const batch = { requestId: "0123456789abcdef0123456789abcdef", categories, tweets, summaries: true };
  const pro = auth(KEY, instanceId);
  const sorted = await post("/api/categorize", batch, pro);
  check("categorize 50 posts, with over-long keywords and links → one result each", sorted.status === 200 && sorted.json.results.length === 50 && Boolean(sorted.json.model), sorted.json);
  const callsBefore = nvidia.stats.total;
  const repeated = await post("/api/categorize", batch, pro);
  check("the same requestId again → the same answer, no second AI call", repeated.text === sorted.text && nvidia.stats.total === callsBefore, { calls: nvidia.stats.total - callsBefore });

  /* Ask and translate */
  const posts = [{ id: "1", author: "@a", text: "Write the grader before the prompt." }];
  const streamed = await post("/api/ask", { question: "What about evals?", posts, stream: true }, pro);
  const answer = [...streamed.text.matchAll(/"content":"([^"]*)"/g)].map((m) => m[1]).join("");
  check("ask, streaming → the whole answer as SSE, then [DONE]", /text\/event-stream/.test(streamed.headers.get("content-type")) && answer === "You saved three posts about this [1]." && streamed.text.trimEnd().endsWith("data: [DONE]"), streamed.text);
  const plain = await post("/api/ask", { question: "What about evals?", posts }, pro);
  check("ask without streaming → JSON answer", plain.status === 200 && plain.json.answer?.length > 0 && plain.json.truncated === false, plain.json);
  const translated = await post("/api/ask", { mode: "translate", text: "Hello", target: "hi" }, pro);
  check("translate → text", translated.status === 200 && translated.json.text === "अनुवाद", translated.json);

  /* Limits and failures, each with its own license */
  const second = auth("LOAD-0000-0000-0000-0002", "i");
  const burst = [];
  for (let i = 0; i < 31; i++) burst.push(await post("/api/ask", { mode: "translate", text: `Hello ${i}`, target: "hi" }, second));
  check("the first 30 requests in a minute are served", burst.slice(0, 30).every((r) => r.status === 200), burst.map((r) => r.status));
  check("the 31st → 429 rate_limited with Retry-After", burst[30].status === 429 && burst[30].json.error.code === "rate_limited" && Number(burst[30].headers.get("retry-after")) > 0 && burst[30].json.error.retryAfter > 0, burst[30].json);

  const third = auth("LOAD-0000-0000-0000-0003", "i");
  nvidia.state.mode = "error";
  const failures = [];
  for (let i = 0; i < 4; i++) failures.push(await post("/api/categorize", { categories, tweets, summaries: false }, third));
  check("the AI fails → 502 upstream_error, retryable", failures.every((r) => r.status === 502 && r.json.error.code === "upstream_error" && r.headers.get("retry-after")), failures.map((r) => r.json));
  await post("/api/categorize", { categories, tweets, summaries: false }, third);
  const open = await post("/api/categorize", { categories, tweets, summaries: false }, third);
  check("it keeps failing → 503 busy at once, without another call", open.status === 503 && open.json.error.code === "busy" && nvidia.stats.total === callsBefore + 3 + 30 + 5, { ...open.json, calls: nvidia.stats.total - callsBefore });
  nvidia.state.mode = "ok";

  /* Not configured */
  const open2 = await startNext(APP, PORT + 1, { ...env, LEMONSQUEEZY_STORE_ID: "" });
  servers.push(open2);
  const asked = lemon.stats.total;
  const answers = [
    await call(open2.url, "/api/license/activate", { licenseKey: KEY, instanceName: "x" }),
    await call(open2.url, "/api/license/validate", { licenseKey: KEY }),
    await call(open2.url, "/api/categorize", batch, pro),
    await call(open2.url, "/api/ask", { question: "x", posts }, pro),
  ];
  check("no store configured → 500 server_misconfigured everywhere, LemonSqueezy not asked", answers.every((r) => r.status === 500 && r.json.error.code === "server_misconfigured") && lemon.stats.total === asked, answers.map((r) => r.json));

  /* Headers */
  const version = await call(site.url, "/api/version");
  check("version: cacheable by the CDN", /s-maxage=300, stale-while-revalidate/.test(version.headers.get("cache-control")), version.headers.get("cache-control"));
  const health = await call(site.url, "/api/health");
  check("health: no-store for browsers, a minute on the CDN", health.headers.get("cache-control") === "no-store" && /max-age=60/.test(health.headers.get("vercel-cdn-cache-control")), Object.fromEntries(health.headers));
  check("API answers may load nothing", health.headers.get("content-security-policy") === "default-src 'none'; frame-ancestors 'none'", health.headers.get("content-security-policy"));
  const page = await call(site.url, "/");
  const csp = page.headers.get("content-security-policy") ?? "";
  check("pages: a policy limited to this site", ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"].every((d) => csp.includes(d)) && !/https?:|\*/.test(csp), csp);
  check("pages: the other security headers", page.headers.get("x-content-type-options") === "nosniff" && page.headers.get("x-frame-options") === "DENY" && page.headers.get("cross-origin-opener-policy") === "same-origin" && /max-age=\d{8}/.test(page.headers.get("strict-transport-security")), Object.fromEntries(page.headers));

  const log = servers.map((s) => s.log).join("");
  check("no key, question or post in the server log", !/LOAD-|nvapi-|grader|Post \d|Hello|evals/.test(log), log.slice(0, 500));
} catch (err) {
  check("ran to the end", false, String(err?.stack ?? err));
} finally {
  await Promise.all([...servers.map((s) => s.stop()), nvidia.close(), lemon.close()]);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
