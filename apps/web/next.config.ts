import path from "node:path";
import type { NextConfig } from "next";

/**
 * `@twtdash/shared` is raw TypeScript living in `packages/shared`, outside
 * this app's directory (linked via `file:../../packages/shared`). Point both
 * Turbopack and output file tracing at the monorepo root so the linked
 * sources resolve in `next dev`, `next build` and the traced server output.
 */
const monorepoRoot = path.resolve(__dirname, "../..");

const dev = process.env.NODE_ENV === "development";

/**
 * Everything the site loads comes from itself. Scripts need 'unsafe-inline':
 * the pages are static files, so the theme script and Next.js's inline page
 * data can't carry a per-request nonce, and Next.js has no hashes for them.
 * What the policy does stop is code, frames, forms and data going to or
 * coming from any other host.
 */
const pagePolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self'",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: pagePolicy },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), interest-cohort=()" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@twtdash/shared"],
  experimental: {
    // English (app/(en)) and Hindi (app/hi) have separate root layouts, so
    // unmatched URLs need a standalone 404: app/global-not-found.tsx.
    globalNotFound: true,
  },
  outputFileTracingRoot: monorepoRoot,
  turbopack: {
    root: monorepoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  /** Addresses people may have kept or guess: the price is said on the home page. */
  async redirects() {
    return [
      { source: "/pricing", destination: "/#pricing", permanent: false },
      { source: "/hi/pricing", destination: "/hi#pricing", permanent: false },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Later entries win: API answers are data and may load nothing at all.
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }] },
    ];
  },
};

export default nextConfig;
