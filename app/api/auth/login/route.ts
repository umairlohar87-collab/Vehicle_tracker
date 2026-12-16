import bcrypt from "bcryptjs";
import { z } from "zod";
import { issueMobileToken } from "@/lib/mobile-token";
import { normalizePakistanPhone } from "@/lib/phone";
import { prisma } from "@/lib/prisma";

const loginSchema = z.object({
  phone: z.string().min(10),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "INVALID_CREDENTIALS", message: "Phone number and password are required." },
      { status: 400 },
    );
  }

  const phone = normalizePakistanPhone(parsed.data.phone);
  if (!phone) {
    return Response.json(
      { error: "INVALID_CREDENTIALS", message: "Invalid Pakistani phone number." },
      { status: 401 },
    );
  }

  const user = await prisma.user.findUnique({
    where: { phone },
    select: {
      id: true,
      phone: true,
      email: true,
      name: true,
      role: true,
      approvalStatus: true,
      orgId: true,
      passwordHash: true,
    },
  });

  if (!user || !user.passwordHash) {
    return Response.json(
      { error: "INVALID_CREDENTIALS", message: "Invalid phone number or password." },
      { status: 401 },
    );
  }

  const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!valid) {
    return Response.json(
      { error: "INVALID_CREDENTIALS", message: "Invalid phone number or password." },
      { status: 401 },
    );
  }

  if (user.approvalStatus === "PENDING") {
    return Response.json(
      { error: "PENDING_APPROVAL", message: "Your account is waiting for admin approval." },
      { status: 403 },
    );
  }

  if (user.approvalStatus === "REJECTED") {
    return Response.json(
      { error: "ACCOUNT_REJECTED", message: "Your account was rejected." },
      { status: 403 },
    );
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  const { token, expiresAt } = issueMobileToken(user.id);
  return Response.json({
    token,
    expiresAt,
    user: {
      id: user.id,
      phone: user.phone,
      email: user.email,
      name: user.name,
      role: user.role,
      approvalStatus: user.approvalStatus,
      orgId: user.orgId,
    },
  });
}
