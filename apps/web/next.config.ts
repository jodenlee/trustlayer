import type { NextConfig } from "next";
import path from "node:path";

const config: NextConfig = {
  transpilePackages: ["@trustlayer/contracts"],
  turbopack: {
    root: path.resolve(import.meta.dirname, "../.."),
    // Keep the SDK's NodeNext .js specifiers intact for Hardhat/tsx consumers.
    resolveAlias: {
      "../generated/abis.js": "../../packages/contracts/generated/abis.ts",
      "./names.js": "../../packages/contracts/src/names.ts",
    },
  },
  // `next build` type-checks the deployed application only. Hardhat-backed
  // integration scripts and tests are checked by `npm run typecheck`, which
  // needs the root workspace (not installed on hosting providers).
  typescript: { tsconfigPath: "tsconfig.build.json" },
  // API routes read the published deployment manifest at runtime. Hosting
  // providers serve public/ from a CDN, so include it in function bundles.
  outputFileTracingIncludes: {
    "/api/**/*": ["./public/deployments/*.json"],
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
          // Structural CSP only: blocks framing, <base> hijacking, plugins and
          // off-site form posts without restricting wallet scripts/styles.
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
          },
          // Ignored by browsers on plain-HTTP local development.
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
        ],
      },
    ];
  },
};
export default config;
