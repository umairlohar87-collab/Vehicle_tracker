import { z } from "zod";
import { route } from "@/lib/api";
import { haversineMeters } from "@/lib/geofence-eval";
import { prisma } from "@/lib/prisma";
import { findAccessibleVehicle, findWritableVehicle } from "@/lib/vehicle-access";

const createGeofenceSchema = z.object({
  name: z.string().trim().min(1).max(100),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusMeters: z.number().int().min(50).max(100_000),
  active: z.boolean().optional().default(true),
});

export const GET = route("geofence:read", async ({ ctx, params }) => {
  const vehicle = await findAccessibleVehicle(ctx, params.id);
  if (!vehicle) {
    return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  }

  const geofences = await prisma.geofence.findMany({
    where: { vehicleId: vehicle.id, orgId: ctx.orgId },
    orderBy: { createdAt: "desc" },
  });

  return Response.json({
    geofences: geofences.map((g) => ({
      id: g.id,
      vehicleId: g.vehicleId,
      name: g.name,
      lat: g.centerLat,
      lng: g.centerLng,
      radiusMeters: g.radiusM,
      active: g.active,
      color: g.color,
      createdAt: g.createdAt,
    })),
  });
});

export const POST = route("geofence:write", async ({ ctx, request, params }) => {
  const vehicle = await findWritableVehicle(ctx, params.id);
  if (!vehicle) {
    return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createGeofenceSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "VALIDATION_ERROR", issues: z.flattenError(parsed.error).fieldErrors },
      { status: 400 },
    );
  }

  const initialInside =
    vehicle.lastLocationLat !== null && vehicle.lastLocationLng !== null
      ? haversineMeters(
          vehicle.lastLocationLat,
          vehicle.lastLocationLng,
          parsed.data.lat,
          parsed.data.lng,
        ) <= parsed.data.radiusMeters
      : null;

  const geofence = await prisma.geofence.create({
    data: {
      orgId: ctx.orgId,
      vehicleId: vehicle.id,
      name: parsed.data.name,
      kind: "CIRCLE",
      centerLat: parsed.data.lat,
      centerLng: parsed.data.lng,
      radiusM: parsed.data.radiusMeters,
      active: parsed.data.active,
      lastInside: initialInside,
      createdBy: ctx.userId,
    },
  });

  return Response.json(
    {
      geofence: {
        id: geofence.id,
        vehicleId: geofence.vehicleId,
        name: geofence.name,
        lat: geofence.centerLat,
        lng: geofence.centerLng,
        radiusMeters: geofence.radiusM,
        active: geofence.active,
        color: geofence.color,
        createdAt: geofence.createdAt,
      },
    },
    { status: 201 },
  );
});
