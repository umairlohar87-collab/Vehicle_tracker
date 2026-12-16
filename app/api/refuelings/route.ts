import { route } from "@/lib/api";
import { toMobileRefueling } from "@/lib/mobile-dto";
import { prisma } from "@/lib/prisma";
import { refuelingSchema, validationError } from "@/lib/validations/mobile";
import { accessibleVehicleIds, findWritableVehicle } from "@/lib/vehicle-access";

// Every refueling on every vehicle the caller can see, newest first.
export const GET = route(null, async ({ ctx }) => {
  const ids = await accessibleVehicleIds(ctx);
  const rows = await prisma.refueling.findMany({
    where: { vehicleId: { in: ids } },
    orderBy: { date: "desc" },
  });
  return Response.json({ refuelings: rows.map(toMobileRefueling) });
});

// Also raises the vehicle odometer when this reading is higher (km → metres).
export const POST = route(null, async ({ ctx, request }) => {
  const parsed = refuelingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  const vehicle = await findWritableVehicle(ctx, parsed.data.vehicleId);
  if (!vehicle) return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });

  const metres = BigInt(Math.round(parsed.data.odometer * 1000));
  const [row] = await prisma.$transaction([
    prisma.refueling.create({ data: { ...parsed.data, userId: ctx.userId } }),
    prisma.vehicle.updateMany({
      where: { id: vehicle.id, odometer: { lt: metres } },
      data: { odometer: metres },
    }),
  ]);
  return Response.json({ refueling: toMobileRefueling(row) }, { status: 201 });
});
