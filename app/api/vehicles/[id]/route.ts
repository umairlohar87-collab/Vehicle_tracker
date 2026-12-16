import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { mobileVehicleSchema, validationError } from "@/lib/validations/mobile";
import {
  findOwnedVehicle,
  findWritableVehicle,
  getVehicleAccess,
  toMobileVehicle,
} from "@/lib/vehicle-access";

export const GET = route("vehicle:read", async ({ ctx, params }) => {
  const access = await getVehicleAccess(ctx, params.id);
  if (!access) return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  return Response.json({ vehicle: toMobileVehicle(access) });
});

export const PATCH = route(null, async ({ ctx, params, request }) => {
  const existing = await findWritableVehicle(ctx, params.id);
  if (!existing) return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });

  const parsed = mobileVehicleSchema.partial().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { odometer, ...data } = parsed.data;

  if (data.plate && data.plate !== existing.plate) {
    const clash = await prisma.vehicle.findFirst({
      where: { orgId: existing.orgId, plate: data.plate, NOT: { id: existing.id } },
      select: { id: true },
    });
    if (clash) {
      return Response.json(
        { error: "PLATE_EXISTS", message: "A vehicle with this plate is already registered." },
        { status: 409 },
      );
    }
  }

  await prisma.vehicle.update({
    where: { id: existing.id },
    data: { ...data, ...(odometer !== undefined ? { odometer: BigInt(Math.round(odometer * 1000)) } : {}) },
  });
  const access = await getVehicleAccess(ctx, existing.id);
  return Response.json({ vehicle: access ? toMobileVehicle(access) : null });
});

// Only the owner (or an org admin) may delete. Refuelings, expenses,
// reminders, shares, geofences and alerts cascade with the vehicle.
export const DELETE = route(null, async ({ ctx, params }) => {
  const vehicle = await findOwnedVehicle(ctx, params.id);
  if (!vehicle) return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  await prisma.vehicle.delete({ where: { id: vehicle.id } });
  return Response.json({ ok: true });
});
