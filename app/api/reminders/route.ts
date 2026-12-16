import { route } from "@/lib/api";
import { toMobileReminder } from "@/lib/mobile-dto";
import { prisma } from "@/lib/prisma";
import { reminderSchema, validationError } from "@/lib/validations/mobile";
import { accessibleVehicleIds, findWritableVehicle } from "@/lib/vehicle-access";

// Open reminders first, then by due date, then by due odometer.
export const GET = route(null, async ({ ctx }) => {
  const ids = await accessibleVehicleIds(ctx);
  const rows = await prisma.reminder.findMany({
    where: { vehicleId: { in: ids } },
    orderBy: [
      { isDone: "asc" },
      { dueDate: { sort: "asc", nulls: "last" } },
      { dueOdometer: { sort: "asc", nulls: "last" } },
    ],
  });
  return Response.json({ reminders: rows.map(toMobileReminder) });
});

export const POST = route(null, async ({ ctx, request }) => {
  const parsed = reminderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  if (!(await findWritableVehicle(ctx, parsed.data.vehicleId))) {
    return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  }
  const row = await prisma.reminder.create({
    data: {
      ...parsed.data,
      dueDate: parsed.data.dueDate ?? null,
      dueOdometer: parsed.data.dueOdometer ?? null,
      userId: ctx.userId,
    },
  });
  return Response.json({ reminder: toMobileReminder(row) }, { status: 201 });
});
