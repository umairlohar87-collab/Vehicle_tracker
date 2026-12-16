import { route } from "@/lib/api";
import { AlertKind, AlertSeverity, Role } from "@/lib/generated/prisma/enums";
import { sendFcmPush } from "@/lib/fcm";
import { prisma } from "@/lib/prisma";
import { findWritableVehicle } from "@/lib/vehicle-access";

export const POST = route("vehicle:read", async ({ ctx, params }) => {
  if (process.env.NODE_ENV === "production" && process.env.ENABLE_SIMULATE !== "true") {
    return Response.json({ error: "SIMULATE_DISABLED" }, { status: 403 });
  }

  // Simulating moves the vehicle and raises alerts (and theft pushes) on the
  // owner's phone, so a viewer share must not be able to call it.
  const vehicle = await findWritableVehicle(ctx, params.id);
  if (!vehicle) {
    return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  }

  const ts = new Date();
  const severity = vehicle.immobilizerLocked ? AlertSeverity.CRITICAL : AlertSeverity.WARNING;
  const message = `Ignition turned on: ${vehicle.plate}`;

  const [alert] = await prisma.$transaction([
    prisma.alert.create({
      data: {
        orgId: vehicle.orgId,
        vehicleId: vehicle.id,
        kind: AlertKind.IGNITION_ON,
        severity,
        message,
        ts,
        lat: vehicle.lastLocationLat,
        lng: vehicle.lastLocationLng,
      },
      select: { id: true, kind: true, message: true, ts: true },
    }),
    prisma.vehicle.update({
      where: { id: vehicle.id },
      data: { lastIgnitionAt: ts, lastIgnition: true },
    }),
  ]);

  let fcm = { sent: 0, failed: 0 };
  if (vehicle.theftAlertEnabled) {
    const fcmUsers = await prisma.user.findMany({
      where: {
        fcmToken: { not: null },
        OR: [
          { id: ctx.userId },
          ...(vehicle.ownerId ? [{ id: vehicle.ownerId }] : []),
          { orgId: vehicle.orgId, role: { in: [Role.OWNER, Role.ADMIN] } },
        ],
      },
      select: { fcmToken: true },
    });
    fcm = await sendFcmPush(
      fcmUsers.map((u) => u.fcmToken!).filter(Boolean),
      {
        title: "Theft alert",
        body: message,
        data: { alertId: alert.id, vehicleId: vehicle.id, kind: AlertKind.IGNITION_ON },
      },
    );
  }

  return Response.json({ ok: true, alert, fcm }, { status: 201 });
});
