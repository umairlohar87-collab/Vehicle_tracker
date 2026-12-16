import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { findAccessibleVehicle } from "@/lib/vehicle-access";

export const GET = route("vehicle:read", async ({ ctx, params }) => {
  const vehicle = await findAccessibleVehicle(ctx, params.id);
  if (!vehicle) {
    return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  }

  if (vehicle.lastLocationLat !== null && vehicle.lastLocationLng !== null) {
    return Response.json({
      lat: vehicle.lastLocationLat,
      lng: vehicle.lastLocationLng,
      speed: vehicle.lastLocationSpeed ?? 0,
      ignition: vehicle.lastIgnition ?? false,
      at: vehicle.lastLocationAt?.toISOString() ?? null,
    });
  }

  const latest = await prisma.position.findFirst({
    where: { vehicleId: vehicle.id },
    orderBy: { ts: "desc" },
    select: { lat: true, lng: true, speed: true, ignition: true, ts: true },
  });

  if (!latest) {
    return Response.json({ lat: null, lng: null, speed: 0, ignition: false, at: null });
  }

  return Response.json({
    lat: latest.lat,
    lng: latest.lng,
    speed: latest.speed ?? 0,
    ignition: latest.ignition ?? false,
    at: latest.ts.toISOString(),
  });
});
