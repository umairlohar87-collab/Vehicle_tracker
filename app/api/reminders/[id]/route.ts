import { z } from "zod";
import { route } from "@/lib/api";
import { toMobileReminder } from "@/lib/mobile-dto";
import { prisma } from "@/lib/prisma";
import { findWritableVehicle } from "@/lib/vehicle-access";

async function findEditable(ctx: Parameters<typeof findWritableVehicle>[0], id: string) {
  const row = await prisma.reminder.findUnique({ where: { id } });
  if (!row || !(await findWritableVehicle(ctx, row.vehicleId))) return null;
  return row;
}

const patchSchema = z.object({ isDone: z.boolean() });

export const PATCH = route(null, async ({ ctx, params, request }) => {
  const row = await findEditable(ctx, params.id);
  if (!row) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  const updated = await prisma.reminder.update({ where: { id: row.id }, data: { isDone: parsed.data.isDone } });
  return Response.json({ reminder: toMobileReminder(updated) });
});

export const DELETE = route(null, async ({ ctx, params }) => {
  const row = await findEditable(ctx, params.id);
  if (!row) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  await prisma.reminder.delete({ where: { id: row.id } });
  return Response.json({ ok: true });
});
