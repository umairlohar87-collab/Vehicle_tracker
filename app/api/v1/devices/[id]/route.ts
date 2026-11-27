import { badBody, readJson, respond, route } from "@/lib/api";
import { deleteDevice, saveDevice } from "@/lib/mutations";

export const PATCH = route("device:write", async ({ ctx, request, params }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveDevice(ctx, body, params.id));
});

export const DELETE = route("device:write", async ({ ctx, params }) =>
  respond(await deleteDevice(ctx, params.id)),
);
