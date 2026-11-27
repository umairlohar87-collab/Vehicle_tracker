import { apiError, badBody, readJson, respond, route } from "@/lib/api";
import { getVehicle, getVehicleTrack } from "@/lib/dal";
import { deleteVehicle, saveVehicle } from "@/lib/mutations";
import { prisma } from "@/lib/prisma";

// Vehicle detail with recent trips, maintenance, its recent track and the
// anti-theft state the app's controls need.
export const GET = route("vehicle:read", async ({ ctx, params }) => {
  const vehicle = await getVehicle(params.id);
  if (!vehicle) return apiError(404, "not_found", { message: "Vehicle not found." });

  const [track, extra] = await Promise.all([
    getVehicleTrack(params.id),
    prisma.vehicle.findFirst({
      where: { id: params.id, orgId: ctx.orgId },
      select: {
        immobilizerLocked: true,
        theftAlertEnabled: true,
        lastIgnitionAt: true,
      },
    }),
  ]);

  return Response.json({ vehicle: { ...vehicle, ...extra }, track });
});

export const PATCH = route("vehicle:write", async ({ ctx, request, params }) => {
  const body = await readJson(request);
  if (!body) return badBody();
  return respond(await saveVehicle(ctx, body, params.id));
});

export const DELETE = route("vehicle:write", async ({ ctx, params }) =>
  respond(await deleteVehicle(ctx, params.id)),
);
