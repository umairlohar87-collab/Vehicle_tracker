import { route } from "@/lib/api";
import { getMembers } from "@/lib/dal";

export const GET = route("user:manage", async () => Response.json({ members: await getMembers() }));
