import { route } from "@/lib/api";
import { getAlertRules } from "@/lib/dal";

export const GET = route("alert:read", async () => Response.json({ rules: await getAlertRules() }));
