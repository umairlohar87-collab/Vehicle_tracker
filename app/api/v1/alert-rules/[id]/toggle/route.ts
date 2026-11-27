import { respond, route } from "@/lib/api";
import { toggleAlertRule } from "@/lib/mutations";

export const POST = route("alert:configure", async ({ ctx, params }) => respond(await toggleAlertRule(ctx, params.id)));
