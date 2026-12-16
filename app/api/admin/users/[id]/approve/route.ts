import { requireAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    return Response.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  const user = await prisma.user.update({
    where: { id },
    data: {
      approvalStatus: "APPROVED",
      approvedBy: auth.ctx.userId,
      approvedAt: new Date(),
    },
    select: {
      id: true,
      name: true,
      phone: true,
      role: true,
      approvalStatus: true,
      approvedBy: true,
      approvedAt: true,
    },
  });

  return Response.json({ ok: true, user });
}
