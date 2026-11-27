"use server";

import { redirect } from "next/navigation";

import { requirePermission } from "@/lib/dal";
import * as m from "@/lib/mutations";
import type { Permission } from "@/lib/rbac";

/**
 * Server actions for the web dashboard's forms.
 *
 * The logic lives in lib/mutations.ts, shared with the mobile REST API. These
 * wrappers only adapt FormData in and form state out. `requirePermission` runs
 * first so a missing permission renders the 403 page, exactly as before; the
 * mutation then asserts the same permission again on its own.
 */

export type ActionState = {
  ok?: boolean;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

function toState(result: m.MutationResult): ActionState {
  if (result.ok) return { ok: true };
  return { error: result.error, fieldErrors: result.fieldErrors };
}

/** The hidden `id` field: present when editing, empty when creating. */
function idOf(formData: FormData): string | null {
  const id = formData.get("id");
  return typeof id === "string" && id !== "" ? id : null;
}

function fields(formData: FormData): Record<string, unknown> {
  return Object.fromEntries(formData);
}

async function ctxFor(permission: Permission) {
  return requirePermission(permission);
}

// --- Vehicles ---------------------------------------------------------------

export async function saveVehicle(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await ctxFor("vehicle:write");
  return toState(await m.saveVehicle(ctx, fields(formData), idOf(formData)));
}

export async function deleteVehicle(formData: FormData): Promise<void> {
  const ctx = await ctxFor("vehicle:write");
  await m.deleteVehicle(ctx, String(formData.get("id") ?? ""));
  redirect("/vehicles");
}

// --- Drivers ----------------------------------------------------------------

export async function saveDriver(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await ctxFor("driver:write");
  return toState(await m.saveDriver(ctx, fields(formData), idOf(formData)));
}

export async function deleteDriver(formData: FormData): Promise<void> {
  const ctx = await ctxFor("driver:write");
  await m.deleteDriver(ctx, String(formData.get("id") ?? ""));
}

// --- Geofences --------------------------------------------------------------

export async function saveGeofence(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await ctxFor("geofence:write");
  return toState(await m.saveGeofence(ctx, fields(formData), idOf(formData)));
}

export async function deleteGeofence(formData: FormData): Promise<void> {
  const ctx = await ctxFor("geofence:write");
  await m.deleteGeofence(ctx, String(formData.get("id") ?? ""));
}

export async function toggleGeofence(formData: FormData): Promise<void> {
  const ctx = await ctxFor("geofence:write");
  await m.toggleGeofence(ctx, String(formData.get("id") ?? ""));
}

// --- Alerts -----------------------------------------------------------------

export async function acknowledgeAlert(formData: FormData): Promise<void> {
  const ctx = await ctxFor("alert:acknowledge");
  await m.acknowledgeAlert(ctx, String(formData.get("id") ?? ""));
}

export async function acknowledgeAllAlerts(): Promise<void> {
  const ctx = await ctxFor("alert:acknowledge");
  await m.acknowledgeAllAlerts(ctx);
}

export async function toggleAlertRule(formData: FormData): Promise<void> {
  const ctx = await ctxFor("alert:configure");
  await m.toggleAlertRule(ctx, String(formData.get("id") ?? ""));
}

// --- Maintenance ------------------------------------------------------------

export async function saveMaintenance(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ctx = await ctxFor("vehicle:write");
  return toState(await m.saveMaintenance(ctx, fields(formData), idOf(formData)));
}

export async function completeMaintenance(formData: FormData): Promise<void> {
  const ctx = await ctxFor("vehicle:write");
  await m.completeMaintenance(ctx, String(formData.get("id") ?? ""));
}

export async function deleteMaintenance(formData: FormData): Promise<void> {
  const ctx = await ctxFor("vehicle:write");
  await m.deleteMaintenance(ctx, String(formData.get("id") ?? ""));
}

// --- Devices ----------------------------------------------------------------

export async function saveDevice(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await ctxFor("device:write");
  return toState(await m.saveDevice(ctx, fields(formData), idOf(formData)));
}

export async function deleteDevice(formData: FormData): Promise<void> {
  const ctx = await ctxFor("device:write");
  await m.deleteDevice(ctx, String(formData.get("id") ?? ""));
}

// --- Settings ---------------------------------------------------------------

export async function updateOrganization(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ctx = await ctxFor("org:manage");
  return toState(await m.updateOrganization(ctx, fields(formData)));
}

export async function updateProfile(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await ctxFor("vehicle:read");
  return toState(await m.updateProfile(ctx, fields(formData)));
}

export async function updateMemberRole(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ctx = await ctxFor("user:manage");
  return toState(await m.updateMemberRole(ctx, fields(formData)));
}

export async function removeMember(formData: FormData): Promise<void> {
  const ctx = await ctxFor("user:manage");
  await m.removeMember(ctx, String(formData.get("id") ?? ""));
}
