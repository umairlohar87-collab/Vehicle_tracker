import "dotenv/config";
import { existsSync } from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { PrismaClient } from "../lib/generated/prisma/client";

for (const file of [".env", ".env.local"]) {
  const full = path.join(process.cwd(), file);
  if (existsSync(full)) process.loadEnvFile(full);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

export function normalizePakistanPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("92") && digits.length === 12) return `+${digits}`;
  if (digits.startsWith("03") && digits.length === 11) return `+92${digits.slice(1)}`;
  if (digits.startsWith("3") && digits.length === 10) return `+92${digits}`;
  throw new Error(`Invalid Pakistan phone number: ${raw}`);
}

async function main() {
  const rawPhone = process.env.ADMIN_PHONE ?? "+923001234567";
  const password = process.env.ADMIN_PASSWORD ?? "Admin@12345";
  const phone = normalizePakistanPhone(rawPhone);

  const org = await prisma.organization.upsert({
    where: { slug: "demo-fleet" },
    update: {},
    create: { name: "Demo Fleet", slug: "demo-fleet", timezone: "Asia/Karachi" },
  });

  const passwordHash = await bcrypt.hash(password, 12);

  const admin = await prisma.user.upsert({
    where: { phone },
    update: {
      role: "ADMIN",
      approvalStatus: "APPROVED",
      passwordHash,
      approvedAt: new Date(),
    },
    create: {
      phone,
      name: "System Admin",
      email: "admin-pk@vehicletracker.local",
      role: "ADMIN",
      approvalStatus: "APPROVED",
      passwordHash,
      approvedAt: new Date(),
      orgId: org.id,
    },
  });

  console.log(`Seeded ADMIN user: id=${admin.id}, phone=${admin.phone}, role=${admin.role}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
