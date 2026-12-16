import { route } from "@/lib/api";
import { toMobileExpense } from "@/lib/mobile-dto";
import { prisma } from "@/lib/prisma";
import { expenseSchema, validationError } from "@/lib/validations/mobile";
import { accessibleVehicleIds, findWritableVehicle } from "@/lib/vehicle-access";

export const GET = route(null, async ({ ctx }) => {
  const ids = await accessibleVehicleIds(ctx);
  const rows = await prisma.expense.findMany({
    where: { vehicleId: { in: ids } },
    orderBy: { date: "desc" },
  });
  return Response.json({ expenses: rows.map(toMobileExpense) });
});

export const POST = route(null, async ({ ctx, request }) => {
  const parsed = expenseSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);

  if (!(await findWritableVehicle(ctx, parsed.data.vehicleId))) {
    return Response.json({ error: "VEHICLE_NOT_FOUND" }, { status: 404 });
  }
  const row = await prisma.expense.create({
    data: { ...parsed.data, receiptPath: parsed.data.receiptPath ?? null, userId: ctx.userId },
  });
  return Response.json({ expense: toMobileExpense(row) }, { status: 201 });
});
