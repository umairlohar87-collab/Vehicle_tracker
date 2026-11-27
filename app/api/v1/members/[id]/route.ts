import { badBody, readJson, respond, route } from "@/lib/api";
import { removeMember, updateMemberRole } from "@/lib/mutations";

// { role }
export const PATCH = route("user:manage", async ({ ctx, request, params }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await updateMemberRole(ctx, { role: body.role, userId: params.id }));
});

export const DELETE = route("user:manage", async ({ ctx, params }) =>
  respond(await removeMember(ctx, params.id)),
);
