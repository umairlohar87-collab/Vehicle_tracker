import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { accessibleVehicleIds } from "@/lib/vehicle-access";

export const POST = route(null, async ({ ctx }) => {
  const ids = await accessibleVehicleIds(ctx);
  const { count } = await prisma.alert.updateMany({
    where: { vehicleId: { in: ids }, readAt: null },
    data: { readAt: new Date() },
  });
  return Response.json({ ok: true, updated: count });
});
