import { respond, route } from "@/lib/api";
import { acknowledgeAlert } from "@/lib/mutations";

export const POST = route("alert:acknowledge", async ({ ctx, params }) => respond(await acknowledgeAlert(ctx, params.id)));
