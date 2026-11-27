import { respond, route } from "@/lib/api";
import { toggleGeofence } from "@/lib/mutations";

export const POST = route("geofence:write", async ({ ctx, params }) => respond(await toggleGeofence(ctx, params.id)));
