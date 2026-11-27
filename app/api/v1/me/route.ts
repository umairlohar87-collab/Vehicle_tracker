import { badBody, readJson, respond, route } from "@/lib/api";
import { getCurrentUser } from "@/lib/dal";
import { updateProfile } from "@/lib/mutations";
import { permissionsFor } from "@/lib/rbac";

// The signed-in user, their organization, and what their role may do.
export const GET = route(null, async ({ ctx }) => {
  const user = await getCurrentUser();
  return Response.json({ user, permissions: permissionsFor(ctx.role) });
});

// { name }
export const PATCH = route(null, async ({ ctx, request }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await updateProfile(ctx, body));
});
