import bcrypt from "bcryptjs";
import { z } from "zod";
import { normalizePakistanPhone } from "@/lib/phone";
import { prisma } from "@/lib/prisma";

const registerSchema = z.object({
  phone: z.string().min(10),
  password: z.string().min(6, "Password must be at least 6 characters"),
  name: z.string().trim().min(1, "Name is required").max(100),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "VALIDATION_ERROR", issues: z.flattenError(parsed.error).fieldErrors },
      { status: 400 },
    );
  }

  const phone = normalizePakistanPhone(parsed.data.phone);
  if (!phone) {
    return Response.json(
      { error: "INVALID_PHONE", message: "Enter a valid Pakistani phone number (+92XXXXXXXXXX)." },
      { status: 400 },
    );
  }

  const existing = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
  if (existing) {
    return Response.json(
      { error: "PHONE_EXISTS", message: "An account with this phone number already exists." },
      { status: 409 },
    );
  }

  const org = await prisma.organization.upsert({
    where: { slug: "demo-fleet" },
    update: {},
    create: { name: "Demo Fleet", slug: "demo-fleet", timezone: "Asia/Karachi" },
  });

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);

  const user = await prisma.user.create({
    data: {
      phone,
      name: parsed.data.name,
      passwordHash,
      role: "USER",
      approvalStatus: "PENDING",
      orgId: org.id,
      subscription: {
        create: { plan: "free", status: "active" },
      },
    },
    select: {
      id: true,
      phone: true,
      name: true,
      role: true,
      approvalStatus: true,
      createdAt: true,
    },
  });

  return Response.json({ ok: true, user }, { status: 201 });
}
