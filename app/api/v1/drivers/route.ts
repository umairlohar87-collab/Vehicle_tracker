import { badBody, readJson, respond, route } from "@/lib/api";
import { getDrivers } from "@/lib/dal";
import { saveDriver } from "@/lib/mutations";

export const GET = route("driver:read", async () => Response.json({ drivers: await getDrivers() }));

// { name, email, phone, licenseNumber, licenseExpiry (YYYY-MM-DD), status }
export const POST = route("driver:write", async ({ ctx, request }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveDriver(ctx, body), 201);
});
