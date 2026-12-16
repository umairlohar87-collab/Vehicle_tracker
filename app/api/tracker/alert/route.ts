import { z } from "zod";

import { AlertKind, AlertSeverity, Role } from "@/lib/generated/prisma/enums";
import { sendExpoPush } from "@/lib/expo-push";
import { sendFcmPush } from "@/lib/fcm";
import { evaluateVehicleGeofences } from "@/lib/geofence-eval";
import { prisma } from "@/lib/prisma";

const bodySchema = z.object({
  imei: z.string().regex(/^\d{15}$/),
  event: z.enum(["ignition_on", "location"]),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  speed: z.number().min(0).max(400).optional(),
  ignition: z.boolean().optional(),
  ts: z.iso.datetime({ offset: true }),
});

export async function POST(request: Request) {
  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return Response.json(
      { error: "invalid payload", issues: z.flattenError(parsed.error).fieldErrors },
      { status: 400 },
    );
  }
  const { imei, event, lat, lng, speed, ignition } = parsed.data;
  const ts = new Date(parsed.data.ts);

  const device = await prisma.device.findUnique({
    where: { imei },
    include: { vehicle: true },
  });
  if (!device) {
    return Response.json({ error: "unknown device" }, { status: 404 });
  }
  const vehicle = device.vehicle;

  if (event === "location") {
    await prisma.$transaction([
      prisma.device.update({
        where: { id: device.id },
        data: { lastSeenAt: new Date(), status: "ONLINE" },
      }),
      ...(lat !== null && lng !== null
        ? [
            prisma.position.create({
              data: {
                deviceId: device.id,
                vehicleId: vehicle?.id ?? null,
                ts,
                lat,
                lng,
                speed: speed ?? null,
                ignition: ignition ?? null,
              },
            }),
          ]
        : []),
      ...(vehicle && lat !== null && lng !== null
        ? [
            prisma.vehicle.update({
              where: { id: vehicle.id },
              data: {
                lastLocationLat: lat,
                lastLocationLng: lng,
                lastLocationSpeed: speed ?? null,
                lastLocationAt: ts,
                ...(ignition !== undefined ? { lastIgnition: ignition } : {}),
              },
            }),
          ]
        : []),
    ]);

    let geofence = { triggered: 0 };
    if (vehicle && lat !== null && lng !== null) {
      geofence = await evaluateVehicleGeofences({
        vehicleId: vehicle.id,
        orgId: device.orgId,
        ownerId: vehicle.ownerId,
        plate: vehicle.plate,
        deviceId: device.id,
        lat,
        lng,
        ts,
      });
    }

    return Response.json({ ok: true, geofence }, { status: 200 });
  }

  // event === "ignition_on"
  const existing = await prisma.alert.findFirst({
    where: { deviceId: device.id, kind: AlertKind.IGNITION_ON, ts },
    select: { id: true },
  });
  if (existing) {
    return Response.json({ alertId: existing.id, duplicate: true }, { status: 200 });
  }

  const label = vehicle?.plate ?? `device ${imei.slice(-4)}`;
  const severity = vehicle?.immobilizerLocked ? AlertSeverity.CRITICAL : AlertSeverity.WARNING;

  const [alert] = await prisma.$transaction([
    prisma.alert.create({
      data: {
        orgId: device.orgId,
        deviceId: device.id,
        vehicleId: vehicle?.id ?? null,
        kind: AlertKind.IGNITION_ON,
        severity,
        message: `Ignition turned on: ${label}`,
        ts,
        lat,
        lng,
      },
      select: { id: true },
    }),
    prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } }),
    ...(vehicle
      ? [
          prisma.vehicle.update({
            where: { id: vehicle.id },
            data: {
              lastIgnitionAt: ts,
              lastIgnition: true,
              ...(lat !== null && lng !== null
                ? { lastLocationLat: lat, lastLocationLng: lng, lastLocationAt: ts }
                : {}),
            },
          }),
        ]
      : []),
  ]);

  if (vehicle && lat !== null && lng !== null) {
    await evaluateVehicleGeofences({
      vehicleId: vehicle.id,
      orgId: device.orgId,
      ownerId: vehicle.ownerId,
      plate: vehicle.plate,
      deviceId: device.id,
      lat,
      lng,
      ts,
    });
  }

  // The alert is recorded regardless; the toggle only controls the push.
  let push = { sent: 0, failed: 0 };
  let fcm = { sent: 0, failed: 0 };
  if (vehicle?.theftAlertEnabled) {
    const owners = await prisma.user.findMany({
      where: { orgId: device.orgId, role: Role.OWNER, pushToken: { not: null } },
      select: { pushToken: true },
    });
    push = await sendExpoPush(
      owners.map((o) => ({
        to: o.pushToken!,
        title: "Theft alert",
        body: `Ignition turned on: ${label}`,
        sound: "default",
        priority: "high",
        data: { alertId: alert.id, vehicleId: vehicle.id, kind: AlertKind.IGNITION_ON },
      })),
    );

    const fcmUsers = await prisma.user.findMany({
      where: {
        fcmToken: { not: null },
        OR: [
          ...(vehicle.ownerId ? [{ id: vehicle.ownerId }] : []),
          { orgId: device.orgId, role: { in: [Role.OWNER, Role.ADMIN] } },
        ],
      },
      select: { fcmToken: true },
    });
    fcm = await sendFcmPush(
      fcmUsers.map((u) => u.fcmToken!).filter(Boolean),
      {
        title: "Theft alert",
        body: `Ignition turned on: ${label}`,
        data: { alertId: alert.id, vehicleId: vehicle.id, kind: AlertKind.IGNITION_ON },
      },
    );
  }

  return Response.json({ alertId: alert.id, push, fcm }, { status: 201 });
}
