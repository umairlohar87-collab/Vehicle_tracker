import { apiError, route } from "@/lib/api";
import { getTrip } from "@/lib/dal";

// Trip summary plus the position fixes that make up its route.
export const GET = route("trip:read", async ({ params }) => {
  const result = await getTrip(params.id);
  if (!result) return apiError(404, "not_found", { message: "Trip not found." });
  return Response.json(result);
});
