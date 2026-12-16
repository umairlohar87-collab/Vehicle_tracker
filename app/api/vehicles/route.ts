import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { mobileVehicleSchema, validationError } from "@/lib/validations/mobile";
import { listAccessibleVehicles, toMobileVehicle } from "@/lib/vehicle-access";

// Flutter app: the caller's own vehicles plus accepted shares.
export const GET = route("vehicle:read", async ({ ctx }) => {
  const vehicles = await listAccessibleVehicles(ctx);
  return Response.json({ vehicles: vehicles.map(toMobileVehicle) });
});

export const POST = route(null, async ({ ctx, request }) => {
  const parsed = mobileVehicleSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { odometer, ...data } = parsed.data;

  const clash = await prisma.vehicle.findFirst({
    where: { orgId: ctx.orgId, plate: data.plate },
    select: { id: true },
  });
  if (clash) {
    return Response.json(
      { error: "PLATE_EXISTS", message: "A vehicle with this plate is already registered." },
      { status: 409 },
    );
  }

  const vehicle = await prisma.vehicle.create({
    data: { ...data, odometer: BigInt(Math.round(odometer * 1000)), orgId: ctx.orgId, ownerId: ctx.userId },
  });
  return Response.json({ vehicle: toMobileVehicle({ vehicle, sharedRole: null }) }, { status: 201 });
});
