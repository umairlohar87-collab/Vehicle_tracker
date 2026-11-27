import { z } from "zod";

import { route } from "@/lib/api";
import { setTheftAlert } from "@/lib/mutations";
import { prisma } from "@/lib/prisma";

// Read/toggle a vehicle's theft-alert push (vehicles.theftAlertEnabled).
// Auth: mobile bearer token; the vehicle must belong to the caller's org.

export const GET = route("vehicle:read", async ({ ctx, params }) => {
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: params.id, orgId: ctx.orgId },
    select: { id: true, plate: true, theftAlertEnabled: true },
  });
  if (!vehicle) {
    return Response.json({ error: "vehicle not found" }, { status: 404 });
  }
  return Response.json(vehicle);
});

const bodySchema = z.object({ enabled: z.boolean() });

export const PATCH = route("vehicle:write", async ({ ctx, request, params }) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "body must be { enabled: boolean }" }, { status: 400 });
  }

  const result = await setTheftAlert(ctx, params.id, parsed.data.enabled);
  if (!result.ok) {
    return Response.json({ error: "vehicle not found" }, { status: 404 });
  }
  return Response.json({ id: params.id, theftAlertEnabled: parsed.data.enabled });
});
