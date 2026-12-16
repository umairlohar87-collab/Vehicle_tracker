import { requireAdmin } from "@/lib/admin-auth";
import { ApprovalStatus } from "@/lib/generated/prisma/enums";
import { prisma } from "@/lib/prisma";

const VALID_STATUSES = new Set<string>(["PENDING", "APPROVED", "REJECTED"]);

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status")?.toUpperCase() ?? "ALL";

  const where =
    statusParam !== "ALL" && VALID_STATUSES.has(statusParam)
      ? { approvalStatus: statusParam as ApprovalStatus }
      : {};

  const users = await prisma.user.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      role: true,
      approvalStatus: true,
      approvedBy: true,
      approvedAt: true,
      createdAt: true,
    },
  });

  return Response.json({ users });
}
