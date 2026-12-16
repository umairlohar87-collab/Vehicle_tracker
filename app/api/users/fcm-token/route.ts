import { z } from "zod";
import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const schema = z.object({
  token: z.string().min(10).max(4096),
});

export const POST = route(null, async ({ ctx, request }) => {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "INVALID_TOKEN" }, { status: 400 });
  }

  await prisma.user.update({
    where: { id: ctx.userId },
    data: { fcmToken: parsed.data.token },
  });

  return Response.json({ ok: true });
});
