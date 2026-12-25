/**
 * Unit tests for the API's server code. The web app has no test runner of its
 * own, so it borrows the extension's (from apps/web):
 *
 *   node ../extension/node_modules/vitest/vitest.mjs run --config tests/unit/vitest.config.mjs
 */
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../..", import.meta.url));

const config = {
  root: web,
  resolve: { alias: { "@": web.replace(/[\\/]$/, "") } },
  test: { globals: true, environment: "node", include: ["tests/unit/**/*.test.mjs"], testTimeout: 15_000 },
};

export default config;
