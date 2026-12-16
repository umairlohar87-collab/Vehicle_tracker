import { z } from "zod";
import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const schema = z.object({ accept: z.boolean() });

// The recipient accepts or rejects a pending invitation.
export const POST = route(null, async ({ ctx, params, request }) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "VALIDATION_ERROR" }, { status: 400 });

  const me = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { phone: true } });
  const { count } = await prisma.vehicleShare.updateMany({
    where: { id: params.id, sharedWithPhone: me?.phone ?? "\u0000", status: "pending" },
    data: { status: parsed.data.accept ? "accepted" : "rejected" },
  });
  if (count === 0) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  return Response.json({ ok: true });
});
