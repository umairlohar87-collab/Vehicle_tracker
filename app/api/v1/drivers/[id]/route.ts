import { badBody, readJson, respond, route } from "@/lib/api";
import { deleteDriver, saveDriver } from "@/lib/mutations";

export const PATCH = route("driver:write", async ({ ctx, request, params }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveDriver(ctx, body, params.id));
});

export const DELETE = route("driver:write", async ({ ctx, params }) =>
  respond(await deleteDriver(ctx, params.id)),
);
