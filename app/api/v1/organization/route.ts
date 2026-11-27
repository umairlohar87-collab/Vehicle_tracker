import { badBody, readJson, respond, route } from "@/lib/api";
import { getOrganization } from "@/lib/dal";
import { updateOrganization } from "@/lib/mutations";

export const GET = route(null, async () =>
  Response.json({ organization: await getOrganization() }),
);

// { name, timezone }
export const PATCH = route("org:manage", async ({ ctx, request }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await updateOrganization(ctx, body));
});
