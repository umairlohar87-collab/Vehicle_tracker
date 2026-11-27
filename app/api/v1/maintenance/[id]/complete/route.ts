import { respond, route } from "@/lib/api";
import { completeMaintenance } from "@/lib/mutations";

export const POST = route("vehicle:write", async ({ ctx, params }) => respond(await completeMaintenance(ctx, params.id)));
