/** Start and stop a production build (`next start`) on 127.0.0.1 for a test. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

export async function startNext(app, port, env) {
  // Otherwise the readiness check below would be answered by, and the test run against, somebody else's server.
  if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) throw new Error(`port ${port} is in use`);
  const next = createRequire(join(app, "package.json")).resolve("next/dist/bin/next");
  const child = spawn(process.execPath, [next, "start", "-p", String(port), "-H", "127.0.0.1", "--keepAliveTimeout", "70000"], {
    cwd: app,
    env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const server = {
    url: `http://127.0.0.1:${port}`,
    pid: child.pid,
    log: "",
    stop: () => (child.exitCode !== null ? Promise.resolve() : new Promise((done) => (child.once("exit", done), child.kill()))),
  };
  child.stdout.on("data", (d) => (server.log += d));
  child.stderr.on("data", (d) => (server.log += d));
  for (let i = 0; ; i++) {
    if (await fetch(`${server.url}/api/health`).then((r) => r.ok, () => false)) return server;
    if (i > 120 || child.exitCode !== null) {
      await server.stop();
      throw new Error(`next start failed:\n${server.log}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}
