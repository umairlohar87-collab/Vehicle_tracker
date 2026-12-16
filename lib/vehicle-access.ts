import type { SessionContext } from "@/lib/dal";
import type { Vehicle } from "@/lib/generated/prisma/client";
import type { Role } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";

/**
 * Who may see which vehicle.
 *
 * - OWNER / ADMIN see every vehicle in their org.
 * - Everyone sees vehicles they own (vehicles.ownerId) and vehicles shared
 *   with their phone number and accepted (vehicle_shares).
 * - Web roles (MANAGER, VIEWER, DRIVER) also see org vehicles that have no
 *   owner, as before. Self-registered app users (USER) do not: they all land
 *   in the same org, and must never see each other's cars.
 *
 * `sharedRole` is null for full access, otherwise the share role
 * ('viewer' | 'editor').
 */
export type VehicleAccess = { vehicle: Vehicle; sharedRole: string | null };

const isPrivileged = (role: Role) => role === "ADMIN" || role === "OWNER";

async function acceptedShareRole(ctx: SessionContext, vehicleId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { phone: true } });
  if (!user?.phone) return null;
  const share = await prisma.vehicleShare.findFirst({
    where: { vehicleId, sharedWithPhone: user.phone, status: "accepted" },
    select: { role: true },
  });
  return share?.role ?? null;
}

export async function getVehicleAccess(
  ctx: SessionContext,
  vehicleId: string,
): Promise<VehicleAccess | null> {
  const vehicle = await prisma.vehicle.findFirst({ where: { id: vehicleId, orgId: ctx.orgId } });
  if (!vehicle) return null;

  if (isPrivileged(ctx.role) || vehicle.ownerId === ctx.userId) return { vehicle, sharedRole: null };
  if (!vehicle.ownerId && ctx.role !== "USER") return { vehicle, sharedRole: null };

  const sharedRole = await acceptedShareRole(ctx, vehicle.id);
  return sharedRole ? { vehicle, sharedRole } : null;
}

/** The vehicle, if the caller may read it. */
export async function findAccessibleVehicle(ctx: SessionContext, vehicleId: string) {
  return (await getVehicleAccess(ctx, vehicleId))?.vehicle ?? null;
}

/** The vehicle, if the caller may change it or add logs to it (not a viewer share). */
export async function findWritableVehicle(ctx: SessionContext, vehicleId: string) {
  const access = await getVehicleAccess(ctx, vehicleId);
  if (!access) return null;
  return access.sharedRole === null || access.sharedRole === "editor" ? access.vehicle : null;
}

/** The vehicle, only if the caller has full (owner-level) access. */
export async function findOwnedVehicle(ctx: SessionContext, vehicleId: string) {
  const access = await getVehicleAccess(ctx, vehicleId);
  return access && access.sharedRole === null ? access.vehicle : null;
}

/** Every vehicle the caller can see, oldest first. */
export async function listAccessibleVehicles(ctx: SessionContext): Promise<VehicleAccess[]> {
  const ownOr = [
    { ownerId: ctx.userId },
    ...(ctx.role !== "USER" ? [{ ownerId: null }] : []),
  ];
  const own = await prisma.vehicle.findMany({
    where: isPrivileged(ctx.role) ? { orgId: ctx.orgId } : { orgId: ctx.orgId, OR: ownOr },
    orderBy: { createdAt: "asc" },
  });

  const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { phone: true } });
  const shares = user?.phone
    ? await prisma.vehicleShare.findMany({
        where: { sharedWithPhone: user.phone, status: "accepted", vehicle: { orgId: ctx.orgId } },
        select: { vehicleId: true, role: true },
      })
    : [];

  const ownIds = new Set(own.map((v) => v.id));
  const extra = shares.filter((s) => !ownIds.has(s.vehicleId));
  const shared = extra.length
    ? await prisma.vehicle.findMany({ where: { id: { in: extra.map((s) => s.vehicleId) } } })
    : [];
  const roleOf = new Map(extra.map((s) => [s.vehicleId, s.role]));

  return [
    ...own.map((vehicle) => ({ vehicle, sharedRole: null })),
    ...shared.map((vehicle) => ({ vehicle, sharedRole: roleOf.get(vehicle.id) ?? "viewer" })),
  ];
}

export async function accessibleVehicleIds(ctx: SessionContext): Promise<string[]> {
  return (await listAccessibleVehicles(ctx)).map((a) => a.vehicle.id);
}

/**
 * The shape the Flutter app reads. Odometer is stored in metres
 * (vehicles.odometer BigInt) and sent in km.
 */
export function toMobileVehicle({ vehicle: v, sharedRole }: VehicleAccess) {
  return {
    id: v.id,
    ownerId: v.ownerId,
    plate: v.plate,
    make: v.make ?? "",
    model: v.model ?? "",
    year: v.year ?? 0,
    fuelType: v.fuelType ?? "Petrol",
    odometer: Number(v.odometer) / 1000,
    theftAlertEnabled: v.theftAlertEnabled,
    immobilizerLocked: v.immobilizerLocked,
    sharedRole,
    lastLocation:
      v.lastLocationLat != null && v.lastLocationLng != null
        ? {
            lat: v.lastLocationLat,
            lng: v.lastLocationLng,
            speed: v.lastLocationSpeed ?? 0,
            ignition: v.lastIgnition ?? false,
            at: v.lastLocationAt?.toISOString() ?? null,
          }
        : null,
    createdAt: v.createdAt.toISOString(),
  };
}
