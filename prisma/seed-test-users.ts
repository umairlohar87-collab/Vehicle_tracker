import { existsSync } from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { PrismaClient } from "../lib/generated/prisma/client";
import { normalizePakistanPhone } from "./seed-admin";

for (const file of [".env", ".env.local"]) {
  const full = path.join(process.cwd(), file);
  if (existsSync(full)) process.loadEnvFile(full);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  const org = await prisma.organization.upsert({
    where: { slug: "demo-fleet" },
    update: {},
    create: { name: "Demo Fleet", slug: "demo-fleet", timezone: "Asia/Karachi" },
  });

  const passwordHash = await bcrypt.hash(process.env.TEST_USER_PASSWORD ?? "Test@12345", 12);
  const pendingPhone = normalizePakistanPhone(process.env.PENDING_USER_PHONE ?? "+923009990001");
  const approvedPhone = normalizePakistanPhone(process.env.APPROVED_USER_PHONE ?? "+923009990002");
  const c32Imei = process.env.C32_IMEI ?? "358480000000001";

  const pendingUser = await prisma.user.upsert({
    where: { phone: pendingPhone },
    update: {
      role: "USER",
      approvalStatus: "PENDING",
      passwordHash,
      orgId: org.id,
    },
    create: {
      phone: pendingPhone,
      name: "Pending Test User",
      role: "USER",
      approvalStatus: "PENDING",
      passwordHash,
      orgId: org.id,
    },
  });

  const approvedUser = await prisma.user.upsert({
    where: { phone: approvedPhone },
    update: {
      role: "USER",
      approvalStatus: "APPROVED",
      passwordHash,
      approvedAt: new Date(),
      orgId: org.id,
    },
    create: {
      phone: approvedPhone,
      name: "Approved Test User",
      role: "USER",
      approvalStatus: "APPROVED",
      passwordHash,
      approvedAt: new Date(),
      orgId: org.id,
    },
  });

  const vehicle = await prisma.vehicle.upsert({
    where: { orgId_plate: { orgId: org.id, plate: "PK-C32-001" } },
    update: {
      ownerId: approvedUser.id,
      make: "Honda",
      model: "Civic",
      year: 2023,
      theftAlertEnabled: true,
    },
    create: {
      orgId: org.id,
      ownerId: approvedUser.id,
      plate: "PK-C32-001",
      make: "Honda",
      model: "Civic",
      year: 2023,
      color: "White",
      fuelType: "Petrol",
      theftAlertEnabled: true,
      lastLocationLat: 24.8607,
      lastLocationLng: 67.0011,
      lastLocationAt: new Date(),
    },
  });

  const device = await prisma.device.upsert({
    where: { imei: c32Imei },
    update: {
      orgId: org.id,
      vehicleId: vehicle.id,
      protocol: "gt06",
      model: "C32",
      status: "ONLINE",
    },
    create: {
      orgId: org.id,
      vehicleId: vehicle.id,
      imei: c32Imei,
      protocol: "gt06",
      model: "C32",
      status: "ONLINE",
    },
  });

  console.log({
    pendingUser: { id: pendingUser.id, phone: pendingUser.phone, status: pendingUser.approvalStatus },
    approvedUser: { id: approvedUser.id, phone: approvedUser.phone, status: approvedUser.approvalStatus },
    vehicle: { id: vehicle.id, plate: vehicle.plate },
    device: { id: device.id, imei: device.imei },
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
