import { route } from "@/lib/api";
import { getGeofences, getLiveVehicles } from "@/lib/dal";
import { hasPermission } from "@/lib/rbac";

// Newest position per vehicle plus geofence overlays, for the live map.
export const GET = route("vehicle:read", async ({ ctx }) => {
  const [vehicles, geofences] = await Promise.all([
    getLiveVehicles(),
    hasPermission(ctx.role, "geofence:read") ? getGeofences() : [],
  ]);
  return Response.json({ vehicles, geofences, at: new Date().toISOString() });
});
