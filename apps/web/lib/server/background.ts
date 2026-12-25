import { after } from "next/server";

/** Run `task` once the response is sent, keeping the function alive for it. Failures are the task's business. */
export function inBackground(task: () => Promise<unknown>): void {
  const run = () => task().catch(() => undefined);
  try {
    after(run);
  } catch {
    // Not inside a request (unit tests, scripts).
    void run();
  }
}
