/** JSON shapes the Flutter app reads. Dates are ISO strings. */

export function toMobileRefueling(r: {
  id: string; vehicleId: string; userId: string; date: Date; liters: number;
  pricePerLiter: number; totalCost: number; odometer: number; station: string;
}) {
  return {
    id: r.id,
    vehicleId: r.vehicleId,
    userId: r.userId,
    date: r.date.toISOString(),
    liters: r.liters,
    pricePerLiter: r.pricePerLiter,
    totalCost: r.totalCost,
    odometer: r.odometer,
    station: r.station,
  };
}

export function toMobileExpense(e: {
  id: string; vehicleId: string; userId: string; date: Date; category: string;
  amount: number; note: string; receiptPath: string | null;
}) {
  return {
    id: e.id,
    vehicleId: e.vehicleId,
    userId: e.userId,
    date: e.date.toISOString(),
    category: e.category,
    amount: e.amount,
    note: e.note,
    receiptPath: e.receiptPath,
  };
}

export function toMobileReminder(r: {
  id: string; vehicleId: string; userId: string; title: string; type: string;
  dueDate: Date | null; dueOdometer: number | null; isDone: boolean; createdAt: Date;
}) {
  return {
    id: r.id,
    vehicleId: r.vehicleId,
    userId: r.userId,
    title: r.title,
    type: r.type,
    dueDate: r.dueDate?.toISOString() ?? null,
    dueOdometer: r.dueOdometer,
    isDone: r.isDone,
    createdAt: r.createdAt.toISOString(),
  };
}
