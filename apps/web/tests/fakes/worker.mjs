/** Runs the stand-ins on their own thread, so a busy load generator doesn't make them look slow. */
import { parentPort } from "node:worker_threads";
import * as fakes from "./servers.mjs";

const running = new Map();
parentPort.on("message", async ({ id, op, name, value }) => {
  let result;
  if (op === "start") {
    const server = await fakes[name](value);
    running.set(server.url, server);
    result = server.url;
  } else {
    const server = running.get(name);
    if (op === "set") Object.assign(server.state, value);
    if (op === "stats") result = { ...server.stats, byUser: undefined };
    if (op === "close") {
      await server.close();
      running.delete(name);
    }
  }
  parentPort.postMessage({ id, result });
});
