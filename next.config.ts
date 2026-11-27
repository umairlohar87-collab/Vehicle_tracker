import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Required by `forbidden()` / `unauthorized()`, which lib/dal.ts uses to turn
  // a failed RBAC check into a real 403 instead of a redirect.
  experimental: {
    authInterrupts: true,
  },
  // The Prisma client is generated TypeScript that must not be bundled for the
  // browser or traced as a serverless dependency twice.
  serverExternalPackages: ["@prisma/adapter-pg"],
  // CORS for the mobile app's API. Native builds don't need it; the Expo web
  // build runs on another origin and does. These routes authenticate with a
  // bearer header, never a cookie, so allowing any origin exposes nothing a
  // caller couldn't already reach with their own token. NextAuth's
  // cookie-based /api/auth routes are deliberately not included.
  async headers() {
    const cors = [
      { key: "Access-Control-Allow-Origin", value: process.env.MOBILE_CORS_ORIGIN || "*" },
      { key: "Access-Control-Allow-Methods", value: "GET, POST, PATCH, DELETE, OPTIONS" },
      { key: "Access-Control-Allow-Headers", value: "Content-Type, Authorization" },
      { key: "Access-Control-Max-Age", value: "86400" },
    ];
    return ["/api/v1/:path*", "/api/vehicles/:path*", "/api/users/:path*"].map((source) => ({
      source,
      headers: cors,
    }));
  },
};

export default nextConfig;
