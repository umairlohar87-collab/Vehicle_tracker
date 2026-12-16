import type { SessionContext } from "@/lib/dal";
import { prisma } from "@/lib/prisma";

/**
 * Verifies the vehicle exists in the caller's org and that the caller is
 * allowed to access it (owner, org admin/owner, or accepted share).
 */
export async function findAccessibleVehicle(ctx: SessionContext, vehicleId: string) {
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: vehicleId, orgId: ctx.orgId },
  });
  if (!vehicle) return null;

  if (ctx.role === "ADMIN" || ctx.role === "OWNER" || !vehicle.ownerId || vehicle.ownerId === ctx.userId) {
    return vehicle;
  }

  const user = await prisma.user.findUnique({
    where: { id: ctx.userId },
    select: { phone: true },
  });
  if (user?.phone) {
    const share = await prisma.vehicleShare.findFirst({
      where: { vehicleId: vehicle.id, sharedWithPhone: user.phone, status: "accepted" },
      select: { id: true },
    });
    if (share) return vehicle;
  }

  return null;
}
