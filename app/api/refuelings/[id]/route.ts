import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { findWritableVehicle } from "@/lib/vehicle-access";

export const DELETE = route(null, async ({ ctx, params }) => {
  const row = await prisma.refueling.findUnique({ where: { id: params.id }, select: { id: true, vehicleId: true } });
  if (!row || !(await findWritableVehicle(ctx, row.vehicleId))) {
    return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  await prisma.refueling.delete({ where: { id: row.id } });
  return Response.json({ ok: true });
});
