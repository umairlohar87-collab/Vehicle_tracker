import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";

// The owner revokes a share, or the recipient leaves it.
export const DELETE = route(null, async ({ ctx, params }) => {
  const me = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { phone: true } });
  const { count } = await prisma.vehicleShare.deleteMany({
    where: {
      id: params.id,
      OR: [{ ownerId: ctx.userId }, ...(me?.phone ? [{ sharedWithPhone: me.phone }] : [])],
    },
  });
  if (count === 0) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  return Response.json({ ok: true });
});
