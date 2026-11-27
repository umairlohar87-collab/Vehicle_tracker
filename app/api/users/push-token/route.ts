import { z } from "zod";

import { route } from "@/lib/api";
import { isExpoPushToken } from "@/lib/expo-push";
import { setPushToken } from "@/lib/mutations";

// The mobile app registers its Expo push token here after login, and clears
// it (pushToken: null) on logout. The user is the bearer token's user; an
// `email` field from older clients is ignored.

const bodySchema = z.object({
  pushToken: z.string().refine(isExpoPushToken, "not an Expo push token").nullable(),
});

export const POST = route(null, async ({ ctx, request }) => {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "invalid payload", issues: z.flattenError(parsed.error).fieldErrors },
      { status: 400 },
    );
  }

  await setPushToken(ctx, parsed.data.pushToken);
  return Response.json({ ok: true });
});
