import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Bearer tokens for the mobile app (VehicleTrackerApp).
 *
 * The web dashboard authenticates with NextAuth's session cookie. A native app
 * has no cookie jar worth relying on, so it gets a compact HS256 JWT instead,
 * sent as `Authorization: Bearer <token>`.
 *
 * The token carries only the user id. Role and orgId are re-read from the
 * database on every request (see `getBearerSession` in lib/dal.ts), so a role
 * change or a removed member takes effect immediately rather than when the
 * token expires.
 *
 * The signing key is derived from AUTH_SECRET with a fixed label, so a mobile
 * token can never be replayed as a NextAuth cookie or vice versa.
 */

const AUDIENCE = "vehicle-tracker:mobile";
const KEY_LABEL = "vehicle-tracker:mobile-token:v1";
export const MOBILE_TOKEN_TTL_S = 60 * 60 * 24 * 30; // 30 days

type Payload = { sub: string; aud: string; iat: number; exp: number };

function signingKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(KEY_LABEL).digest();
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string): Buffer {
  return createHmac("sha256", signingKey()).update(data).digest();
}

export function issueMobileToken(userId: string): { token: string; expiresAt: string } {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + MOBILE_TOKEN_TTL_S;
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ sub: userId, aud: AUDIENCE, iat, exp } satisfies Payload));
  const signature = b64url(sign(`${header}.${body}`));
  return {
    token: `${header}.${body}.${signature}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

/** Returns the user id, or null for a malformed, forged or expired token. Never throws. */
export function verifyMobileToken(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, signature] = parts;

    const expected = sign(`${header}.${body}`);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

    const { alg } = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    if (alg !== "HS256") return null;

    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<Payload>;
    if (payload.aud !== AUDIENCE || typeof payload.sub !== "string") return null;
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) return null;

    return payload.sub;
  } catch {
    return null;
  }
}
