import { z } from "zod";

import { AlertKind, AlertSeverity } from "@/lib/generated/prisma/enums";
import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { getDeviceLiveStatus, sendEngineCommand } from "@/lib/tracker-command";

// Remote ignition control from the mobile app.
//
//   POST { action: "off" } -> tracker cuts the engine relay (car can't run/start)
//   POST { action: "on" }  -> tracker restores the relay (car can start again)
//
// The command goes app -> here -> tracker-tcp -> tracker over GT06, and this
// waits for the tracker's reply, so a 200 means the device confirmed it.
// `vehicles.immobilizerLocked` is updated only on that confirmation.
//
// Auth: mobile bearer token only (see lib/api.ts). Reading needs vehicle:read;
// sending a command can stop a car, so it needs vehicle:write. The vehicle is
// looked up within the caller's org, so another tenant's id reads as 404.

// tracker-tcp waits up to ~20 s for the device to answer.
export const maxDuration = 60;

async function findVehicle(id: string, orgId: string) {
  return prisma.vehicle.findFirst({
    where: { id, orgId },
    select: {
      id: true,
      orgId: true,
      plate: true,
      immobilizerLocked: true,
      device: { select: { id: true, imei: true } },
    },
  });
}

export const GET = route("vehicle:read", async ({ ctx, params }) => {
  const vehicle = await findVehicle(params.id, ctx.orgId);
  if (!vehicle) {
    return Response.json({ error: "vehicle not found" }, { status: 404 });
  }

  const live = vehicle.device ? await getDeviceLiveStatus(vehicle.device.imei) : null;

  return Response.json({
    vehicleId: vehicle.id,
    plate: vehicle.plate,
    // What the app should show on the button: "on" = engine allowed to run.
    ignition: vehicle.immobilizerLocked ? "off" : "on",
    immobilizerLocked: vehicle.immobilizerLocked,
    hasDevice: vehicle.device !== null,
    // null when tracker-tcp can't be reached; the stored state above still holds.
    device: live,
  });
});

const bodySchema = z.object({ action: z.enum(["on", "off"]) });

export const POST = route("vehicle:write", async ({ ctx, request, params }) => {
  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: 'body must be { action: "on" | "off" }' }, { status: 400 });
  }
  const { action } = parsed.data;

  const vehicle = await findVehicle(params.id, ctx.orgId);
  if (!vehicle) {
    return Response.json({ error: "vehicle not found" }, { status: 404 });
  }
  if (!vehicle.device) {
    return Response.json(
      { error: "no_device", message: "no tracker is paired with this vehicle" },
      { status: 409 },
    );
  }

  const result = await sendEngineCommand(
    vehicle.device.imei,
    action === "off" ? "engine_off" : "engine_on",
  );

  if (!result.ok) {
    return Response.json(
      {
        error: result.error,
        message: result.message,
        ...(result.reply ? { reply: result.reply } : {}),
        // Unchanged: nothing is stored unless the device confirms.
        ignition: vehicle.immobilizerLocked ? "off" : "on",
      },
      { status: result.status },
    );
  }

  const locked = action === "off";
  const now = new Date();
  await prisma.$transaction([
    prisma.vehicle.update({ where: { id: vehicle.id }, data: { immobilizerLocked: locked } }),
    prisma.device.update({ where: { id: vehicle.device.id }, data: { lastSeenAt: now } }),
    prisma.alert.create({
      data: {
        orgId: vehicle.orgId,
        vehicleId: vehicle.id,
        deviceId: vehicle.device.id,
        kind: locked ? AlertKind.IMMOBILIZER_ENGAGED : AlertKind.IMMOBILIZER_DISENGAGED,
        severity: AlertSeverity.INFO,
        message: locked
          ? `Ignition turned off remotely: ${vehicle.plate}`
          : `Ignition turned on remotely: ${vehicle.plate}`,
        ts: now,
      },
    }),
  ]);

  return Response.json({
    vehicleId: vehicle.id,
    ignition: action,
    immobilizerLocked: locked,
    reply: result.reply,
  });
});
