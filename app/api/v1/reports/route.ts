import { route } from "@/lib/api";
import { getReport } from "@/lib/dal";

const RANGES = new Set([7, 30, 90]);

// ?days=7|30|90
export const GET = route("report:read", async ({ request }) => {
  const days = Number(new URL(request.url).searchParams.get("days"));
  return Response.json(await getReport(RANGES.has(days) ? days : 30));
});
