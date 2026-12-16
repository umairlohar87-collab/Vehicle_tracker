import type { Prisma } from "@/lib/generated/prisma/client";

export const shareInclude = {
  vehicle: { select: { make: true, model: true, plate: true } },
  owner: { select: { name: true, phone: true } },
} satisfies Prisma.VehicleShareInclude;

type ShareRow = Prisma.VehicleShareGetPayload<{ include: typeof shareInclude }>;

export function toMobileShare(s: ShareRow) {
  return {
    id: s.id,
    vehicleId: s.vehicleId,
    vehicleName: [s.vehicle.make, s.vehicle.model].filter(Boolean).join(" ") || s.vehicle.plate,
    plate: s.vehicle.plate,
    ownerId: s.ownerId,
    ownerName: s.owner.name ?? s.owner.phone ?? "",
    sharedWithPhone: s.sharedWithPhone,
    role: s.role,
    status: s.status,
    createdAt: s.createdAt.toISOString(),
  };
}
