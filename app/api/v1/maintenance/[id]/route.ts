import { badBody, readJson, respond, route } from "@/lib/api";
import { deleteMaintenance, saveMaintenance } from "@/lib/mutations";

export const PATCH = route("vehicle:write", async ({ ctx, request, params }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveMaintenance(ctx, body, params.id));
});

export const DELETE = route("vehicle:write", async ({ ctx, params }) =>
  respond(await deleteMaintenance(ctx, params.id)),
);
