import { z } from "zod";

/** Request bodies sent by the Flutter app. Distances are km, money is rupees. */

export const mobileVehicleSchema = z.object({
  make: z.string().trim().min(1).max(60),
  model: z.string().trim().min(1).max(60),
  year: z.number().int().min(1950).max(2100),
  plate: z.string().trim().min(1).max(20).transform((s) => s.toUpperCase()),
  fuelType: z.string().trim().min(1).max(20),
  odometer: z.number().min(0).max(10_000_000),
});

export const refuelingSchema = z.object({
  vehicleId: z.string().min(1),
  date: z.coerce.date(),
  liters: z.number().positive().max(10_000),
  pricePerLiter: z.number().min(0).max(100_000),
  totalCost: z.number().min(0).max(100_000_000),
  odometer: z.number().min(0).max(10_000_000),
  station: z.string().trim().max(120).optional().default(""),
});

export const expenseSchema = z.object({
  vehicleId: z.string().min(1),
  date: z.coerce.date(),
  category: z.string().trim().min(1).max(40),
  amount: z.number().positive().max(100_000_000),
  note: z.string().trim().max(500).optional().default(""),
  receiptPath: z.string().max(500).nullable().optional(),
});

export const reminderSchema = z
  .object({
    vehicleId: z.string().min(1),
    title: z.string().trim().min(1).max(120),
    type: z.string().trim().min(1).max(40),
    dueDate: z.coerce.date().nullable().optional(),
    dueOdometer: z.number().min(0).max(10_000_000).nullable().optional(),
  })
  .refine((r) => r.dueDate != null || r.dueOdometer != null, {
    message: "Set a due date or a due odometer reading.",
  });

export const shareSchema = z.object({
  vehicleId: z.string().min(1),
  phone: z.string().min(10),
  role: z.enum(["viewer", "editor"]),
});

export function validationError(error: z.ZodError) {
  return Response.json(
    { error: "VALIDATION_ERROR", message: error.issues[0]?.message ?? "Invalid input.", issues: z.flattenError(error).fieldErrors },
    { status: 400 },
  );
}
