import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { SessionContext } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { hasPermission, type Permission } from "@/lib/rbac";
import {
  deviceSchema,
  driverSchema,
  geofenceSchema,
  maintenanceSchema,
  memberRoleSchema,
  organizationSchema,
  profileSchema,
  vehicleSchema,
} from "@/lib/validations/fleet";

/**
 * Every write the app can make, shared by the web server actions
 * (app/(dashboard)/actions.ts) and the mobile REST API (app/api/v1/**).
 *
 * The rules each function enforces, whichever door the request came through:
 *
 *  - The caller's permission is asserted here, not only by the caller, so a
 *    new entry point cannot forget it. A failure throws `PermissionError`.
 *  - orgId comes from the session context and sits in the `where` of every
 *    read, update and delete. A row id arriving from a client is never enough
 *    on its own to touch another tenant's data.
 *  - Input is parsed by the same zod schemas the web forms use. Values are
 *    strings (or null) exactly as an HTML form would submit them.
 */

export type MutationResult =
  | { ok: true; id?: string }
  | {
      ok: false;
      status: number;
      error?: string;
      fieldErrors?: Record<string, string[] | undefined>;
    };

type Input = Record<string, unknown>;

export class PermissionError extends Error {
  constructor(public readonly permission: Permission) {
    super(`Missing permission: ${permission}`);
    this.name = "PermissionError";
  }
}

function assertCan(ctx: SessionContext, permission: Permission) {
  if (!hasPermission(ctx.role, permission)) throw new PermissionError(permission);
}

function invalid(error: z.ZodError): MutationResult {
  return { ok: false, status: 422, fieldErrors: z.flattenError(error).fieldErrors };
}

function notFound(what: string): MutationResult {
  return { ok: false, status: 404, error: `${what} not found.` };
}

function fieldError(field: string, message: string, status = 422): MutationResult {
  return { ok: false, status, fieldErrors: { [field]: [message] } };
}

/** Prisma's unique-constraint code, without importing the error class. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

function revalidate(...paths: string[]) {
  for (const path of paths) revalidatePath(path);
}

// --- Vehicles ---------------------------------------------------------------

export async function saveVehicle(
  ctx: SessionContext,
  input: Input,
  id?: string | null,
): Promise<MutationResult> {
  assertCan(ctx, "vehicle:write");
  const { orgId } = ctx;

  const parsed = vehicleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { driverId, ...data } = parsed.data;

  // A driver id from the client must belong to this org before it can be linked.
  if (driverId) {
    const owned = await prisma.driver.findFirst({
      where: { id: driverId, orgId },
      select: { id: true },
    });
    if (!owned) return fieldError("driverId", "Unknown driver");
  }

  let savedId: string;
  try {
    if (id) {
      const existing = await prisma.vehicle.findFirst({
        where: { id, orgId },
        select: { id: true },
      });
      if (!existing) return notFound("Vehicle");

      await prisma.vehicle.update({ where: { id }, data: { ...data, driverId } });
      savedId = id;
    } else {
      const created = await prisma.vehicle.create({
        data: { ...data, driverId, orgId },
        select: { id: true },
      });
      savedId = created.id;
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      return fieldError("plate", "That plate is already registered.", 409);
    }
    throw error;
  }

  revalidate("/vehicles", "/map");
  return { ok: true, id: savedId };
}

export async function deleteVehicle(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "vehicle:write");
  const { count } = await prisma.vehicle.deleteMany({ where: { id, orgId: ctx.orgId } });
  if (count === 0) return notFound("Vehicle");
  revalidate("/vehicles", "/map");
  return { ok: true, id };
}

/** Theft-alert push toggle for one vehicle (vehicles.theftAlertEnabled). */
export async function setTheftAlert(
  ctx: SessionContext,
  id: string,
  enabled: boolean,
): Promise<MutationResult> {
  assertCan(ctx, "vehicle:write");
  const { count } = await prisma.vehicle.updateMany({
    where: { id, orgId: ctx.orgId },
    data: { theftAlertEnabled: enabled },
  });
  if (count === 0) return notFound("Vehicle");
  return { ok: true, id };
}

// --- Drivers ----------------------------------------------------------------

export async function saveDriver(
  ctx: SessionContext,
  input: Input,
  id?: string | null,
): Promise<MutationResult> {
  assertCan(ctx, "driver:write");
  const { orgId } = ctx;

  const parsed = driverSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  if (id) {
    const existing = await prisma.driver.findFirst({
      where: { id, orgId },
      select: { id: true },
    });
    if (!existing) return notFound("Driver");

    await prisma.driver.update({ where: { id }, data: parsed.data });
    revalidate("/drivers");
    return { ok: true, id };
  }

  const created = await prisma.driver.create({
    data: { ...parsed.data, orgId },
    select: { id: true },
  });
  revalidate("/drivers");
  return { ok: true, id: created.id };
}

export async function deleteDriver(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "driver:write");
  const { count } = await prisma.driver.deleteMany({ where: { id, orgId: ctx.orgId } });
  if (count === 0) return notFound("Driver");
  revalidate("/drivers");
  return { ok: true, id };
}

// --- Geofences --------------------------------------------------------------

export async function saveGeofence(
  ctx: SessionContext,
  input: Input,
  id?: string | null,
): Promise<MutationResult> {
  assertCan(ctx, "geofence:write");
  const { orgId } = ctx;

  // An HTML checkbox sends "on" or nothing at all; JSON sends a boolean.
  // Both must end up as a real boolean, never `undefined`.
  const active = input.active === true || input.active === "on" || input.active === "true";
  const parsed = geofenceSchema.safeParse({ ...input, active });
  if (!parsed.success) return invalid(parsed.error);

  if (id) {
    const existing = await prisma.geofence.findFirst({
      where: { id, orgId },
      select: { id: true },
    });
    if (!existing) return notFound("Geofence");

    await prisma.geofence.update({ where: { id }, data: { ...parsed.data, kind: "CIRCLE" } });
    revalidate("/geofences", "/map");
    return { ok: true, id };
  }

  const created = await prisma.geofence.create({
    data: { ...parsed.data, kind: "CIRCLE", orgId },
    select: { id: true },
  });
  revalidate("/geofences", "/map");
  return { ok: true, id: created.id };
}

export async function deleteGeofence(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "geofence:write");
  const { count } = await prisma.geofence.deleteMany({ where: { id, orgId: ctx.orgId } });
  if (count === 0) return notFound("Geofence");
  revalidate("/geofences", "/map");
  return { ok: true, id };
}

export async function toggleGeofence(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "geofence:write");

  const fence = await prisma.geofence.findFirst({
    where: { id, orgId: ctx.orgId },
    select: { id: true, active: true },
  });
  if (!fence) return notFound("Geofence");

  await prisma.geofence.update({ where: { id: fence.id }, data: { active: !fence.active } });
  revalidate("/geofences", "/map");
  return { ok: true, id };
}

// --- Alerts -----------------------------------------------------------------

export async function acknowledgeAlert(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "alert:acknowledge");

  // updateMany, not update: it takes the orgId filter, so an id from another
  // tenant matches nothing instead of throwing a "record not found" that would
  // confirm the row exists. Already-acknowledged alerts are left untouched.
  const now = new Date();
  await prisma.alert.updateMany({
    where: { id, orgId: ctx.orgId, acknowledgedAt: null },
    data: { acknowledgedAt: now, acknowledgedById: ctx.userId, readAt: now },
  });

  revalidate("/alerts", "/dashboard");
  return { ok: true, id };
}

export async function acknowledgeAllAlerts(ctx: SessionContext): Promise<MutationResult> {
  assertCan(ctx, "alert:acknowledge");

  const now = new Date();
  await prisma.alert.updateMany({
    where: { orgId: ctx.orgId, acknowledgedAt: null },
    data: { acknowledgedAt: now, acknowledgedById: ctx.userId, readAt: now },
  });

  revalidate("/alerts", "/dashboard");
  return { ok: true };
}

export async function toggleAlertRule(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "alert:configure");

  const rule = await prisma.alertRule.findFirst({
    where: { id, orgId: ctx.orgId },
    select: { id: true, active: true },
  });
  if (!rule) return notFound("Alert rule");

  await prisma.alertRule.update({ where: { id: rule.id }, data: { active: !rule.active } });
  revalidate("/alerts");
  return { ok: true, id };
}

// --- Maintenance ------------------------------------------------------------

export async function saveMaintenance(
  ctx: SessionContext,
  input: Input,
  id?: string | null,
): Promise<MutationResult> {
  assertCan(ctx, "vehicle:write");
  const { orgId } = ctx;

  const parsed = maintenanceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { vehicleId, dueOdometerKm, costMajor, ...rest } = parsed.data;

  const owned = await prisma.vehicle.findFirst({
    where: { id: vehicleId, orgId },
    select: { id: true },
  });
  if (!owned) return fieldError("vehicleId", "Unknown vehicle");

  const data = {
    ...rest,
    vehicleId,
    // Input is kilometres and major currency units; the columns hold metres
    // and cents, so the conversion happens once, here.
    dueOdometer: dueOdometerKm === null ? null : BigInt(dueOdometerKm * 1000),
    costCents: costMajor === null ? null : Math.round(costMajor * 100),
    completedAt: rest.status === "COMPLETED" ? new Date() : null,
  };

  if (id) {
    const existing = await prisma.maintenanceRecord.findFirst({
      where: { id, orgId },
      select: { id: true, completedAt: true },
    });
    if (!existing) return notFound("Record");

    await prisma.maintenanceRecord.update({
      where: { id },
      data: {
        ...data,
        // Keep the original completion time if it was already completed.
        completedAt:
          rest.status === "COMPLETED" ? (existing.completedAt ?? new Date()) : null,
      },
    });
    revalidate("/maintenance");
    return { ok: true, id };
  }

  const created = await prisma.maintenanceRecord.create({
    data: { ...data, orgId },
    select: { id: true },
  });
  revalidate("/maintenance");
  return { ok: true, id: created.id };
}

export async function completeMaintenance(
  ctx: SessionContext,
  id: string,
): Promise<MutationResult> {
  assertCan(ctx, "vehicle:write");

  const record = await prisma.maintenanceRecord.findFirst({
    where: { id, orgId: ctx.orgId },
    select: { id: true, vehicle: { select: { odometer: true } } },
  });
  if (!record) return notFound("Record");

  await prisma.maintenanceRecord.update({
    where: { id: record.id },
    data: {
      status: "COMPLETED",
      completedAt: new Date(),
      completedOdometer: record.vehicle.odometer,
    },
  });

  revalidate("/maintenance");
  return { ok: true, id };
}

export async function deleteMaintenance(
  ctx: SessionContext,
  id: string,
): Promise<MutationResult> {
  assertCan(ctx, "vehicle:write");
  const { count } = await prisma.maintenanceRecord.deleteMany({
    where: { id, orgId: ctx.orgId },
  });
  if (count === 0) return notFound("Record");
  revalidate("/maintenance");
  return { ok: true, id };
}

// --- Devices ----------------------------------------------------------------

export async function saveDevice(
  ctx: SessionContext,
  input: Input,
  id?: string | null,
): Promise<MutationResult> {
  assertCan(ctx, "device:write");
  const { orgId } = ctx;

  const parsed = deviceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { vehicleId, ...data } = parsed.data;

  if (vehicleId) {
    const owned = await prisma.vehicle.findFirst({
      where: { id: vehicleId, orgId },
      select: { id: true },
    });
    if (!owned) return fieldError("vehicleId", "Unknown vehicle");
  }

  const status = vehicleId ? "OFFLINE" : "UNASSIGNED";
  let savedId: string;

  try {
    if (id) {
      const existing = await prisma.device.findFirst({
        where: { id, orgId },
        select: { id: true },
      });
      if (!existing) return notFound("Device");

      await prisma.device.update({ where: { id }, data: { ...data, vehicleId, status } });
      savedId = id;
    } else {
      const created = await prisma.device.create({
        data: { ...data, vehicleId, orgId, status },
        select: { id: true },
      });
      savedId = created.id;
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      return fieldError(
        "imei",
        "That IMEI is already registered, possibly to another fleet.",
        409,
      );
    }
    throw error;
  }

  revalidate("/settings", "/vehicles");
  return { ok: true, id: savedId };
}

export async function deleteDevice(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "device:write");
  const { count } = await prisma.device.deleteMany({ where: { id, orgId: ctx.orgId } });
  if (count === 0) return notFound("Device");
  revalidate("/settings");
  return { ok: true, id };
}

// --- Settings ---------------------------------------------------------------

export async function updateOrganization(
  ctx: SessionContext,
  input: Input,
): Promise<MutationResult> {
  assertCan(ctx, "org:manage");

  const parsed = organizationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await prisma.organization.update({ where: { id: ctx.orgId }, data: parsed.data });
  revalidate("/settings");
  return { ok: true, id: ctx.orgId };
}

export async function updateProfile(ctx: SessionContext, input: Input): Promise<MutationResult> {
  assertCan(ctx, "vehicle:read");

  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await prisma.user.update({ where: { id: ctx.userId }, data: parsed.data });
  revalidate("/settings");
  return { ok: true, id: ctx.userId };
}

export async function updateMemberRole(
  ctx: SessionContext,
  input: Input,
): Promise<MutationResult> {
  assertCan(ctx, "user:manage");
  const { orgId, userId } = ctx;

  const parsed = memberRoleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  if (parsed.data.userId === userId) {
    return { ok: false, status: 409, error: "You cannot change your own role." };
  }

  const member = await prisma.user.findFirst({
    where: { id: parsed.data.userId, orgId },
    select: { id: true, role: true },
  });
  if (!member) return notFound("Member");

  // Demoting the last owner would leave the org with nobody who can manage it.
  if (member.role === "OWNER" && parsed.data.role !== "OWNER") {
    const owners = await prisma.user.count({ where: { orgId, role: "OWNER" } });
    if (owners <= 1) {
      return { ok: false, status: 409, error: "An organization must keep at least one owner." };
    }
  }

  await prisma.user.update({ where: { id: member.id }, data: { role: parsed.data.role } });
  revalidate("/settings");
  return { ok: true, id: member.id };
}

export async function removeMember(ctx: SessionContext, id: string): Promise<MutationResult> {
  assertCan(ctx, "user:manage");
  const { orgId, userId } = ctx;

  if (id === userId) {
    return { ok: false, status: 409, error: "You cannot remove yourself." };
  }

  const member = await prisma.user.findFirst({
    where: { id, orgId },
    select: { id: true, role: true },
  });
  if (!member) return notFound("Member");

  if (member.role === "OWNER") {
    const owners = await prisma.user.count({ where: { orgId, role: "OWNER" } });
    if (owners <= 1) {
      return { ok: false, status: 409, error: "An organization must keep at least one owner." };
    }
  }

  await prisma.user.delete({ where: { id: member.id } });
  revalidate("/settings");
  return { ok: true, id };
}

// --- Push -------------------------------------------------------------------

/** Registers (or with null, clears) the caller's Expo push token. */
export async function setPushToken(
  ctx: SessionContext,
  pushToken: string | null,
): Promise<MutationResult> {
  await prisma.$transaction([
    // A phone that switches accounts keeps its token, so take it off the
    // previous user or they'd keep getting this phone's alerts.
    ...(pushToken
      ? [
          prisma.user.updateMany({
            where: { pushToken, id: { not: ctx.userId } },
            data: { pushToken: null },
          }),
        ]
      : []),
    prisma.user.update({ where: { id: ctx.userId }, data: { pushToken } }),
  ]);
  return { ok: true, id: ctx.userId };
}
