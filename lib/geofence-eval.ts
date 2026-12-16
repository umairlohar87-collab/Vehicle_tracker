import "server-only";
import { AlertKind, AlertSeverity } from "@/lib/generated/prisma/enums";
import { sendFcmPush } from "@/lib/fcm";
import { prisma } from "@/lib/prisma";

const EARTH_RADIUS_M = 6_371_000;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function evaluateVehicleGeofences(args: {
  vehicleId: string;
  orgId: string;
  ownerId: string | null;
  plate: string;
  deviceId: string | null;
  lat: number;
  lng: number;
  ts: Date;
}): Promise<{ triggered: number }> {
  const geofences = await prisma.geofence.findMany({
    where: {
      vehicleId: args.vehicleId,
      active: true,
      kind: "CIRCLE",
      centerLat: { not: null },
      centerLng: { not: null },
      radiusM: { not: null },
    },
  });

  if (geofences.length === 0) return { triggered: 0 };

  let triggered = 0;
  const fcmUsers = await prisma.user.findMany({
    where: {
      fcmToken: { not: null },
      OR: [
        ...(args.ownerId ? [{ id: args.ownerId }] : []),
        { orgId: args.orgId, role: { in: ["OWNER", "ADMIN"] } },
      ],
    },
    select: { fcmToken: true },
  });
  const tokens = fcmUsers.map((u) => u.fcmToken!).filter(Boolean);

  for (const gf of geofences) {
    const dist = haversineMeters(args.lat, args.lng, gf.centerLat!, gf.centerLng!);
    const inside = dist <= gf.radiusM!;

    if (gf.lastInside !== null && gf.lastInside !== inside) {
      const kind = inside ? AlertKind.GEOFENCE_ENTER : AlertKind.GEOFENCE_EXIT;
      const action = inside ? "entered" : "exited";
      const message = `${args.plate} ${action} geofence "${gf.name}"`;

      const alert = await prisma.alert.create({
        data: {
          orgId: args.orgId,
          vehicleId: args.vehicleId,
          deviceId: args.deviceId,
          geofenceId: gf.id,
          kind,
          severity: AlertSeverity.WARNING,
          message,
          ts: args.ts,
          lat: args.lat,
          lng: args.lng,
        },
        select: { id: true },
      });

      await sendFcmPush(tokens, {
        title: inside ? "Geofence Enter" : "Geofence Exit",
        body: message,
        data: {
          alertId: alert.id,
          vehicleId: args.vehicleId,
          geofenceId: gf.id,
          kind,
        },
      });
      triggered++;
    }

    if (gf.lastInside !== inside) {
      await prisma.geofence.update({
        where: { id: gf.id },
        data: { lastInside: inside },
      });
    }
  }

  return { triggered };
}
