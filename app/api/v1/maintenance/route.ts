import { badBody, readJson, respond, route } from "@/lib/api";
import { getMaintenanceRecords } from "@/lib/dal";
import { saveMaintenance } from "@/lib/mutations";

export const GET = route("vehicle:read", async () => Response.json({ records: await getMaintenanceRecords() }));

// { vehicleId, kind, status, title, vendor, notes, dueAt, dueOdometerKm, costMajor }
export const POST = route("vehicle:write", async ({ ctx, request }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveMaintenance(ctx, body), 201);
});
