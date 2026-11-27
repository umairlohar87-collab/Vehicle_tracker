import { respond, route } from "@/lib/api";
import { acknowledgeAllAlerts } from "@/lib/mutations";

export const POST = route("alert:acknowledge", async ({ ctx }) => respond(await acknowledgeAllAlerts(ctx)));
