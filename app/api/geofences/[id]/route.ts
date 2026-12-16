import { z } from "zod";
import { route } from "@/lib/api";
import type { SessionContext } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { findWritableVehicle } from "@/lib/vehicle-access";

const patchGeofenceSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  radiusMeters: z.number().int().min(50).max(100_000).optional(),
  active: z.boolean().optional(),
});

/** The geofence, if it belongs to a vehicle the caller may change. */
async function findEditableGeofence(ctx: SessionContext, id: string) {
  const geofence = await prisma.geofence.findFirst({ where: { id, orgId: ctx.orgId } });
  if (!geofence) return null;
  if (geofence.vehicleId && !(await findWritableVehicle(ctx, geofence.vehicleId))) return null;
  if (!geofence.vehicleId && ctx.role !== "ADMIN" && ctx.role !== "OWNER") return null;
  return geofence;
}

export const PATCH = route("geofence:write", async ({ ctx, request, params }) => {
  const existing = await findEditableGeofence(ctx, params.id);
  if (!existing) {
    return Response.json({ error: "GEOFENCE_NOT_FOUND" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchGeofenceSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "VALIDATION_ERROR", issues: z.flattenError(parsed.error).fieldErrors },
      { status: 400 },
    );
  }

  const updated = await prisma.geofence.update({
    where: { id: existing.id },
    data: {
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.lat !== undefined ? { centerLat: parsed.data.lat } : {}),
      ...(parsed.data.lng !== undefined ? { centerLng: parsed.data.lng } : {}),
      ...(parsed.data.radiusMeters !== undefined ? { radiusM: parsed.data.radiusMeters } : {}),
      ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
    },
  });

  return Response.json({
    geofence: {
      id: updated.id,
      vehicleId: updated.vehicleId,
      name: updated.name,
      lat: updated.centerLat,
      lng: updated.centerLng,
      radiusMeters: updated.radiusM,
      active: updated.active,
      color: updated.color,
      createdAt: updated.createdAt,
    },
  });
});

export const DELETE = route("geofence:write", async ({ ctx, params }) => {
  const existing = await findEditableGeofence(ctx, params.id);
  if (!existing) {
    return Response.json({ error: "GEOFENCE_NOT_FOUND" }, { status: 404 });
  }

  await prisma.geofence.delete({ where: { id: existing.id } });
  return Response.json({ ok: true });
});
