import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { accessibleVehicleIds } from "@/lib/vehicle-access";

const TITLES: Record<string, string> = {
  IGNITION_ON: "Vehicle started",
  IGNITION_OFF: "Vehicle stopped",
  UNAUTHORIZED_START_ATTEMPT: "Unauthorized start attempt",
  IMMOBILIZER_ENGAGED: "Immobilizer engaged",
  IMMOBILIZER_DISENGAGED: "Immobilizer released",
  GEOFENCE_ENTER: "Entered geofence",
  GEOFENCE_EXIT: "Left geofence",
  SPEEDING: "Overspeed",
  POWER_CUT: "Power cut",
  SOS: "SOS",
  LOW_BATTERY: "Low battery",
  DEVICE_OFFLINE: "Device offline",
};

/**
 * The app's Notification screen: alerts on vehicles the caller can see, newest
 * first. Read state is alerts.readAt.
 */
export const GET = route(null, async ({ ctx }) => {
  const ids = await accessibleVehicleIds(ctx);
  const alerts = await prisma.alert.findMany({
    where: { vehicleId: { in: ids } },
    orderBy: { ts: "desc" },
    take: 200,
    include: { vehicle: { select: { make: true, model: true, plate: true } } },
  });
  return Response.json({
    notifications: alerts.map((a) => ({
      id: a.id,
      vehicleId: a.vehicleId,
      vehicleName: a.vehicle ? [a.vehicle.make, a.vehicle.model].filter(Boolean).join(" ") || a.vehicle.plate : null,
      kind: a.kind,
      severity: a.severity,
      title: TITLES[a.kind] ?? a.kind.replaceAll("_", " "),
      message: a.message,
      lat: a.lat,
      lng: a.lng,
      isRead: a.readAt != null,
      createdAt: a.ts.toISOString(),
    })),
  });
});
