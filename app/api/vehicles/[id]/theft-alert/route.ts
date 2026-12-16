import { z } from "zod";

import { route } from "@/lib/api";
import { setTheftAlert } from "@/lib/mutations";
import { findAccessibleVehicle, findWritableVehicle } from "@/lib/vehicle-access";

// Read/toggle a vehicle's theft-alert push (vehicles.theftAlertEnabled).
// Auth: mobile bearer token; the caller must own the vehicle or hold a share.

export const GET = route("vehicle:read", async ({ ctx, params }) => {
  const vehicle = await findAccessibleVehicle(ctx, params.id);
  if (!vehicle) {
    return Response.json({ error: "vehicle not found" }, { status: 404 });
  }
  return Response.json({ id: vehicle.id, plate: vehicle.plate, theftAlertEnabled: vehicle.theftAlertEnabled });
});

const bodySchema = z.object({ enabled: z.boolean() });

export const PATCH = route("vehicle:write", async ({ ctx, request, params }) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "body must be { enabled: boolean }" }, { status: 400 });
  }

  if (!(await findWritableVehicle(ctx, params.id))) {
    return Response.json({ error: "vehicle not found" }, { status: 404 });
  }
  const result = await setTheftAlert(ctx, params.id, parsed.data.enabled);
  if (!result.ok) {
    return Response.json({ error: "vehicle not found" }, { status: 404 });
  }
  return Response.json({ id: params.id, theftAlertEnabled: parsed.data.enabled });
});
