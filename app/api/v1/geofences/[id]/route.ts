import { badBody, readJson, respond, route } from "@/lib/api";
import { deleteGeofence, saveGeofence } from "@/lib/mutations";

export const PATCH = route("geofence:write", async ({ ctx, request, params }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveGeofence(ctx, body, params.id));
});

export const DELETE = route("geofence:write", async ({ ctx, params }) =>
  respond(await deleteGeofence(ctx, params.id)),
);
