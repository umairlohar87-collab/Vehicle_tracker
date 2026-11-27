import { route } from "@/lib/api";
import { getDashboardTrend, getFleetSummary, getRecentAlerts } from "@/lib/dal";
import { hasPermission } from "@/lib/rbac";

// Fleet counters, recent alerts and the 14-day distance trend. Sections the
// caller's role cannot read come back as null rather than failing the request.
export const GET = route("vehicle:read", async ({ ctx }) => {
  const [summary, recentAlerts, trend] = await Promise.all([
    getFleetSummary(),
    hasPermission(ctx.role, "alert:read") ? getRecentAlerts(6) : null,
    hasPermission(ctx.role, "report:read") ? getDashboardTrend(14) : null,
  ]);
  return Response.json({ summary, recentAlerts, trend });
});
