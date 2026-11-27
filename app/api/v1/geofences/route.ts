import { badBody, readJson, respond, route } from "@/lib/api";
import { getGeofences } from "@/lib/dal";
import { saveGeofence } from "@/lib/mutations";

export const GET = route("geofence:read", async () => Response.json({ geofences: await getGeofences() }));

// { name, centerLat, centerLng, radiusM, color, active }
export const POST = route("geofence:write", async ({ ctx, request }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveGeofence(ctx, body), 201);
});
