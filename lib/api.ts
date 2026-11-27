import "server-only";

import { getBearerSession, type SessionContext } from "@/lib/dal";
import { PermissionError, type MutationResult } from "@/lib/mutations";
import { hasPermission, type Permission } from "@/lib/rbac";

/**
 * Plumbing for the mobile REST API (app/api/v1/**, plus the older
 * app/api/vehicles/** and app/api/users/** routes the app also uses).
 *
 * These routes accept **only** a bearer token, never the dashboard's session
 * cookie. A cookie is sent by the browser automatically, so a cookie-authed
 * JSON endpoint would be open to cross-site request forgery; a bearer header
 * is only ever sent on purpose.
 */

type Params = Record<string, string>;

type Handler = (args: {
  ctx: SessionContext;
  request: Request;
  params: Params;
}) => Promise<Response>;

export function apiError(status: number, error: string, extra: Record<string, unknown> = {}) {
  return Response.json({ error, ...extra }, { status });
}

/**
 * Wraps a route handler with authentication and an optional permission check.
 *
 *   export const GET = route("vehicle:read", async ({ ctx, params }) => ...)
 */
export function route(permission: Permission | null, handler: Handler) {
  return async (request: Request, context: { params: Promise<Params> }) => {
    const ctx = await getBearerSession();
    if (!ctx) {
      return apiError(401, "unauthorized", { message: "Sign in again to continue." });
    }
    if (permission && !hasPermission(ctx.role, permission)) {
      return apiError(403, "forbidden", {
        message: "Your role does not allow this.",
        permission,
      });
    }

    try {
      return await handler({ ctx, request, params: await context.params });
    } catch (error) {
      if (error instanceof PermissionError) {
        return apiError(403, "forbidden", {
          message: "Your role does not allow this.",
          permission: error.permission,
        });
      }
      console.error("[api]", request.method, new URL(request.url).pathname, error);
      return apiError(500, "server_error", { message: "Something went wrong." });
    }
  };
}

/** Reads a JSON object body. Null for a missing, malformed or non-object body. */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

export function badBody() {
  return apiError(400, "invalid_body", { message: "Expected a JSON object body." });
}

/** Turns a mutation result into its HTTP response. */
export function respond(result: MutationResult, successStatus = 200): Response {
  if (result.ok) return Response.json({ ok: true, id: result.id ?? null }, { status: successStatus });
  return Response.json(
    {
      error: result.error ?? "validation_failed",
      message: result.error ?? "Some fields need attention.",
      fieldErrors: result.fieldErrors ?? {},
    },
    { status: result.status },
  );
}

/** Positive integer from a query string, or the fallback. */
export function intParam(value: string | null, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** A valid Date from a query string, or undefined. */
export function dateParam(value: string | null): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
