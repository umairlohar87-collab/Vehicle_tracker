import bcrypt from "bcryptjs";
import { z } from "zod";
import { route } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const GET = route(null, async ({ ctx }) => {
  const user = await prisma.user.findUnique({
    where: { id: ctx.userId },
    select: {
      id: true,
      phone: true,
      email: true,
      name: true,
      role: true,
      approvalStatus: true,
      orgId: true,
      fcmToken: true,
      createdAt: true,
    },
  });
  if (!user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (user.approvalStatus === "PENDING") {
    return Response.json({ error: "PENDING_APPROVAL" }, { status: 403 });
  }
  if (user.approvalStatus === "REJECTED") {
    return Response.json({ error: "ACCOUNT_REJECTED" }, { status: 403 });
  }
  return Response.json({ user });
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().email().optional().nullable(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(6).optional(),
});

export const PATCH = route(null, async ({ ctx, request }) => {
  const body = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) data.name = parsed.data.name;
  if (parsed.data.email !== undefined) data.email = parsed.data.email;

  if (parsed.data.newPassword) {
    if (!parsed.data.currentPassword) {
      return Response.json({ error: "CURRENT_PASSWORD_REQUIRED" }, { status: 400 });
    }
    const existing = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { passwordHash: true },
    });
    if (!existing?.passwordHash || !(await bcrypt.compare(parsed.data.currentPassword, existing.passwordHash))) {
      return Response.json({ error: "INVALID_CURRENT_PASSWORD" }, { status: 400 });
    }
    data.passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  }

  const user = await prisma.user.update({
    where: { id: ctx.userId },
    data,
    select: {
      id: true,
      phone: true,
      email: true,
      name: true,
      role: true,
      approvalStatus: true,
      orgId: true,
    },
  });

  return Response.json({ user });
});
