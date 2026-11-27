import { badBody, readJson, respond, route } from "@/lib/api";
import { getVehicles } from "@/lib/dal";
import { saveVehicle } from "@/lib/mutations";

export const GET = route("vehicle:read", async () => Response.json({ vehicles: await getVehicles() }));

// Fields as strings, like the web form: plate, make, model, year, vin, color, fuelType, status, driverId, notes
export const POST = route("vehicle:write", async ({ ctx, request }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveVehicle(ctx, body), 201);
});
