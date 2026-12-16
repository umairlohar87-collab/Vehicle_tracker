import { z } from "zod";
import { route } from "@/lib/api";
import { evaluateVehicleGeofences } from "@/lib/geofence-eval";
import { prisma } from "@/lib/prisma";
import { findWritableVehicle } from "@/lib/vehicle-access";

const schema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speed: z.number().min(0).max(400).optional(),
  ignition: z.boolean().optional(),
});

export const POST = route("vehicle:read", async ({ ctx, request, params }) => {
  if (process.env.NODE_ENV === "production" && process.env.ENABLE_SIMULATE !== "true") {
    return Response.json({ error: "SIMULATE_DISABLED" }, { status: 403 });
  }

  // Simulating moves the vehicle and raises alerts (and theft pushes) on the
  // owner's phone, so a viewer share must not be able to call it.
  const vehicle = await findWritableVehicle(ctx, params.id);
  if (!vehicle) {
    return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const ts = new Date();
  const { lat, lng, speed, ignition } = parsed.data;

  await prisma.vehicle.update({
    where: { id: vehicle.id },
    data: {
      lastLocationLat: lat,
      lastLocationLng: lng,
      lastLocationSpeed: speed ?? 0,
      lastLocationAt: ts,
      ...(ignition !== undefined ? { lastIgnition: ignition } : {}),
    },
  });

  const geofence = await evaluateVehicleGeofences({
    vehicleId: vehicle.id,
    orgId: vehicle.orgId,
    ownerId: vehicle.ownerId ?? ctx.userId,
    plate: vehicle.plate,
    deviceId: null,
    lat,
    lng,
    ts,
  });

  return Response.json({ ok: true, lat, lng, at: ts.toISOString(), geofence });
});
