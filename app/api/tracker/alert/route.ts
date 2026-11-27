import { z } from "zod";

import { AlertKind, AlertSeverity, Role } from "@/lib/generated/prisma/enums";
import { sendExpoPush } from "@/lib/expo-push";
import { prisma } from "@/lib/prisma";

// Called by tracker-tcp (tracker-tcp/src/alert-client.ts). It retries 5xx/429
// and drops 4xx, so validation and unknown-device errors are 4xx on purpose.
//
// TODO(auth): unauthenticated for now. tracker-tcp already sends an
// `x-api-key` header (TRACKER_API_KEY), to be verified here once real auth lands.

const bodySchema = z.object({
  imei: z.string().regex(/^\d{15}$/),
  event: z.literal("ignition_on"),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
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
  const { imei, lat, lng } = parsed.data;
  const ts = new Date(parsed.data.ts);

  const device = await prisma.device.findUnique({
    where: { imei },
    include: { vehicle: true },
  });
  if (!device) {
    return Response.json({ error: "unknown device" }, { status: 404 });
  }
  const vehicle = device.vehicle;

  // tracker-tcp retries when it doesn't get a response, so the same event can
  // arrive twice. (deviceId, kind, ts) identifies it.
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
      ? [prisma.vehicle.update({ where: { id: vehicle.id }, data: { lastIgnitionAt: ts } })]
      : []),
  ]);

  // The alert is recorded regardless; the toggle only controls the push.
  let push = { sent: 0, failed: 0 };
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
  }

  return Response.json({ alertId: alert.id, push }, { status: 201 });
}
