import { dateParam, intParam, route } from "@/lib/api";
import { getTrips } from "@/lib/dal";

// ?vehicleId=&from=&to=&page=
export const GET = route("trip:read", async ({ request }) => {
  const q = new URL(request.url).searchParams;
  const result = await getTrips({
    vehicleId: q.get("vehicleId") || undefined,
    from: dateParam(q.get("from")),
    to: dateParam(q.get("to")),
    page: intParam(q.get("page"), 1),
  });
  return Response.json(result);
});
