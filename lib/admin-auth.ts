import { optionalSession, type SessionContext } from "@/lib/dal";

export async function requireAdmin(): Promise<
  | { ok: true; ctx: SessionContext }
  | { ok: false; response: Response }
> {
  const ctx = await optionalSession();
  if (!ctx) {
    return { ok: false, response: Response.json({ error: "unauthorized" }, { status: 401 }) };
  }
  if (ctx.role !== "ADMIN") {
    return {
      ok: false,
      response: Response.json({ error: "forbidden", message: "Admin access required." }, { status: 403 }),
    };
  }
  return { ok: true, ctx };
}
