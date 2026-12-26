/**
 * Stand-ins for the three services the API talks to, for tests on this machine
 * only: NVIDIA's chat completions, LemonSqueezy's License API and a Redis with
 * an Upstash-style REST API. Dependency-free. Every server listens on
 * 127.0.0.1 and exposes `state` (knobs) and `stats` (what it saw).
 */
import { createServer } from "node:http";

const MINUTE = 60_000;

function listen(handler, port = 0) {
  const server = createServer(handler);
  server.keepAliveTimeout = 60_000;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", 4096, () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        port: server.address().port,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

async function readBody(req) {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
}

function reply(res, status, body, headers = {}) {
  if (res.destroyed) return;
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

/** Most events in any rolling 60 seconds. */
export function peakPerMinute(times) {
  let peak = 0;
  for (let i = 0, j = 0; i < times.length; i++) {
    while (times[j] <= times[i] - MINUTE) j++;
    peak = Math.max(peak, i - j + 1);
  }
  return peak;
}

/** mode: "ok" | "limited" (always 429) | "error" (500). rpm: 0 = unlimited. */
export async function fakeNvidia({ latencyMs = 2_500, rpm = 40, mode = "ok" } = {}) {
  const state = { latencyMs, rpm, mode };
  const stats = { active: 0, peak: 0, total: 0, served: 0, limited: 0, aborted: 0, starts: [], byUser: new Map() };
  let window = [];
  const handler = async (req, res) => {
    const now = Date.now();
    stats.total++;
    stats.starts.push(now);
    stats.active++;
    stats.peak = Math.max(stats.peak, stats.active);
    let open = true;
    const timers = [];
    res.on("close", () => {
      if (!open) return;
      open = false;
      stats.active--;
      timers.forEach(clearTimeout);
      if (!res.writableFinished) stats.aborted++;
      else if (res.statusCode === 200) stats.served++;
    });
    const raw = await readBody(req).catch(() => "");
    if (state.mode === "error") return reply(res, 500, { detail: "boom" });
    if (state.mode === "rejected") return reply(res, state.status, { detail: state.detail ?? "no" });
    window = window.filter((t) => t > now - MINUTE);
    if (state.mode === "limited" || (state.rpm && window.length >= state.rpm)) {
      stats.limited++;
      return reply(res, 429, { detail: "Too Many Requests" }, state.mode === "limited" ? { "retry-after": "20" } : {});
    }
    window.push(now);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(res, 400, { detail: "bad json" });
    }
    const prompt = body.messages.map((m) => m.content).join("\n");
    const usage = { prompt_tokens: 100, completion_tokens: 20 };
    if (body.stream) {
      timers.push(
        setTimeout(() => {
          res.writeHead(200, { "content-type": "text/event-stream" });
          const words = ["You saved ", "three posts ", "about this ", "[1]."];
          words.forEach((w, i) =>
            timers.push(
              setTimeout(() => {
                res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content: w } }] })}\n\n`);
                if (i === words.length - 1 && state.mode === "cut") res.end();
                else if (i === words.length - 1) res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage })}\n\ndata: [DONE]\n\n`);
              }, (i * state.latencyMs) / 5),
            ),
          );
        }, state.latencyMs / 5),
      );
      return;
    }
    const ids = [...new Set([...prompt.matchAll(/id="(\d+)"/g)].map((m) => m[1]))];
    if (state.mode === "truncated" || state.mode === "garbled") {
      return reply(res, 200, { choices: [{ finish_reason: state.mode === "truncated" ? "length" : "stop", message: { content: '{"results":[{"id":"1"' } }], usage });
    }
    const content = ids.length > 0 ? JSON.stringify({ results: ids.map((id) => ({ id, category: "other", tags: ["load"], summary: "" })) }) : "अनुवाद";
    timers.push(setTimeout(() => reply(res, 200, { model: body.model, choices: [{ finish_reason: "stop", message: { content } }], usage }), state.latencyMs));
  };
  return { ...(await listen(handler)), state, stats };
}

/**
 * Keys starting with "LOAD-" are valid licenses of store 1; "…foreign" belongs
 * to another store, "…expired" has run out, and anything else is unknown. mode: "ok" | "down" | "hang".
 * `state.revoked` is one key that has since been disabled.
 */
export async function fakeLemonSqueezy({ rpm = 60, latencyMs = 120, mode = "ok" } = {}) {
  const state = { rpm, latencyMs, mode };
  const stats = { total: 0, validate: 0, activate: 0, limited: 0, starts: [] };
  let window = [];
  const handler = async (req, res) => {
    const now = Date.now();
    const form = new URLSearchParams(await readBody(req).catch(() => ""));
    const action = req.url.split("/").pop();
    stats.total++;
    stats[action]++;
    stats.starts.push(now);
    if (state.mode === "hang") return;
    if (state.mode === "down") return reply(res, 503, { error: "unavailable" });
    window = window.filter((t) => t > now - MINUTE);
    if (state.rpm && window.length >= state.rpm) {
      stats.limited++;
      return reply(res, 429, { error: "Too Many Requests" });
    }
    window.push(now);
    await new Promise((r) => setTimeout(r, state.latencyMs));
    const key = form.get("license_key") ?? "";
    if (!key.startsWith("LOAD-")) return reply(res, 404, { valid: false, activated: false, error: "license_key not found.", license_key: null });
    const instance = action === "activate" ? { id: `inst-${stats.activate}` } : form.get("instance_id") ? { id: form.get("instance_id") } : null;
    if (key === state.revoked) return reply(res, 200, { valid: false, activated: false, error: null, license_key: { status: "disabled", expires_at: null }, instance, meta: { store_id: 1, product_id: 1 } });
    reply(res, 200, {
      valid: !key.endsWith("expired"),
      activated: !key.endsWith("expired"),
      error: null,
      license_key: key.endsWith("expired") ? { status: "expired", expires_at: "2026-01-01T00:00:00.000000Z" } : { status: "active", expires_at: null },
      instance,
      meta: { store_id: key.endsWith("foreign") ? 999 : 1, product_id: 1, product_name: "twtdash Pro", variant_name: "Default", customer_name: "Test Person", customer_email: "person@example.test" },
    });
  };
  return { ...(await listen(handler)), state, stats };
}

/** The Redis commands the API uses, with Redis semantics, one MULTI at a time. mode: "ok" | "error" | "hang". */
export async function fakeRedis({ token = "test-token", mode = "ok", port = 0 } = {}) {
  const state = { mode };
  const stats = { requests: 0, commands: 0 };
  const data = new Map(); // key → { v, exp }
  const live = (k) => {
    const e = data.get(k);
    if (e?.exp && e.exp <= Date.now()) {
      data.delete(k);
      return undefined;
    }
    return e;
  };
  const collection = (k) => {
    if (!live(k)) data.set(k, { v: new Map() });
    return data.get(k).v;
  };
  const sorted = (k) => [...(live(k)?.v ?? [])].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  const bound = (x) => (x === "-inf" ? -Infinity : x === "+inf" ? Infinity : Number(x));
  const run = {
    GET: (k) => live(k)?.v ?? null,
    SET: (k, v, px, ms) => (data.set(k, { v: String(v), exp: px === "PX" ? Date.now() + Number(ms) : undefined }), "OK"),
    DEL: (k) => (data.delete(k) ? 1 : 0),
    PEXPIRE: (k, ms) => (live(k) ? ((data.get(k).exp = Date.now() + Number(ms)), 1) : 0),
    PTTL: (k) => (live(k) ? (data.get(k).exp ? data.get(k).exp - Date.now() : -1) : -2),
    ZADD: (k, score, m) => {
      const isNew = !collection(k).has(String(m));
      collection(k).set(String(m), Number(score));
      return isNew ? 1 : 0;
    },
    ZREM: (k, m) => (live(k)?.v.delete(String(m)) ? 1 : 0),
    ZCARD: (k) => live(k)?.v.size ?? 0,
    ZREMRANGEBYSCORE: (k, lo, hi) => {
      const gone = sorted(k).filter(([, s]) => s >= bound(lo) && s <= bound(hi));
      gone.forEach(([m]) => data.get(k).v.delete(m));
      return gone.length;
    },
    ZRANGE: (k, from, to) => sorted(k).slice(from, to === -1 ? undefined : to + 1).flatMap(([m, s]) => [m, String(s)]),
    ZRANGEBYSCORE: (k, lo, hi) => sorted(k).filter(([, s]) => s >= bound(lo) && s <= bound(hi)).flatMap(([m, s]) => [m, String(s)]),
    HINCRBY: (k, f, n) => {
      const next = (collection(k).get(String(f)) ?? 0) + Number(n);
      collection(k).set(String(f), next);
      return next;
    },
    HGETALL: (k) => [...(live(k)?.v ?? [])].flatMap(([f, v]) => [f, String(v)]),
    HDEL: (k, ...fields) => fields.filter((f) => live(k)?.v.delete(String(f))).length,
  };
  const handler = async (req, res) => {
    const body = await readBody(req).catch(() => "");
    stats.requests++;
    if (state.mode === "hang") return;
    if (state.mode === "error") return reply(res, 500, { error: "ERR down" });
    if (req.headers.authorization !== `Bearer ${token}`) return reply(res, 401, { error: "Unauthorized" });
    if (req.url !== "/multi-exec") return reply(res, 404, { error: "unsupported path" });
    const commands = JSON.parse(body);
    stats.commands += commands.length;
    reply(res, 200, commands.map(([name, ...args]) => (run[name] ? { result: run[name](...args) } : { error: `ERR unknown command ${name}` })));
  };
  return { ...(await listen(handler, port)), state, stats, data, token };
}
