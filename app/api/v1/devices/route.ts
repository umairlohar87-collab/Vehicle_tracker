import { badBody, readJson, respond, route } from "@/lib/api";
import { getDevices } from "@/lib/dal";
import { saveDevice } from "@/lib/mutations";

export const GET = route("device:read", async () => Response.json({ devices: await getDevices() }));

// { imei, simNumber, protocol, model, vehicleId }
export const POST = route("device:write", async ({ ctx, request }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveDevice(ctx, body), 201);
});
