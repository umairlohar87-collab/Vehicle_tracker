import { intParam, route } from "@/lib/api";
import { getAlerts } from "@/lib/dal";
import { AlertKind, AlertSeverity } from "@/lib/generated/prisma/enums";

const SEVERITIES = new Set<string>(Object.values(AlertSeverity));
const KINDS = new Set<string>(Object.values(AlertKind));

// ?severity=&kind=&vehicleId=&open=1&page=
export const GET = route("alert:read", async ({ request }) => {
  const q = new URL(request.url).searchParams;
  const severity = q.get("severity") ?? "";
  const kind = q.get("kind") ?? "";
  const result = await getAlerts({
    severity: SEVERITIES.has(severity) ? severity : undefined,
    kind: KINDS.has(kind) ? kind : undefined,
    vehicleId: q.get("vehicleId") || undefined,
    unacknowledgedOnly: q.get("open") === "1",
    page: intParam(q.get("page"), 1),
  });
  return Response.json(result);
});
