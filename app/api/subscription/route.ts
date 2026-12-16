import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";

// The caller's plan; a Free plan is created the first time it is asked for.
export const GET = route(null, async ({ ctx }) => {
  const s = await prisma.subscription.upsert({
    where: { userId: ctx.userId },
    update: {},
    create: { userId: ctx.userId, plan: "free", status: "active" },
  });
  return Response.json({
    subscription: {
      id: s.id,
      userId: s.userId,
      plan: s.plan,
      status: s.status,
      startedAt: s.startedAt.toISOString(),
      expiresAt: s.expiresAt?.toISOString() ?? null,
    },
  });
});
