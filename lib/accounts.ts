import "server-only";

import bcrypt from "bcryptjs";

import { prisma } from "@/lib/prisma";
import type { RegisterInput } from "@/lib/validations/auth";

/**
 * Sign-in and sign-up logic shared by the web (NextAuth credentials provider,
 * register server action) and the mobile API (/api/v1/auth/*), so both paths
 * hash, compare and create accounts the same way.
 */

// A bcrypt hash of a throwaway value. Verified against when no user matches so
// that a wrong email and a wrong password take the same amount of time.
const DUMMY_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKcEe.7Z5Wm0bH5C5tDKNa1nM1mQqPEXk3zAK";

export type VerifiedUser = {
  id: string;
  email: string | null;
  name: string | null;
  image: string | null;
  role: import("@/lib/generated/prisma/enums").Role;
  orgId: string;
};

/** Returns the user for a correct email + password, else null. Records the login. */
export async function verifyCredentials(
  email: string,
  password: string,
): Promise<VerifiedUser | null> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      name: true,
      image: true,
      role: true,
      orgId: true,
      passwordHash: true,
    },
  });

  if (!user?.passwordHash) {
    await bcrypt.compare(password, DUMMY_HASH);
    return null;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return null;

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  const { passwordHash: _omit, ...safe } = user;
  return safe;
}

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

async function uniqueSlug(name: string) {
  const base = slugify(name) || "org";
  let candidate = base;

  for (let suffix = 2; suffix < 100; suffix++) {
    const taken = await prisma.organization.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
    candidate = `${base}-${suffix}`;
  }

  return `${base}-${Date.now()}`;
}

/**
 * Creates an organization with the registering user as its OWNER.
 * Returns "email_taken" instead of throwing when the address is in use.
 */
export async function registerAccount(
  input: Omit<RegisterInput, "confirmPassword">,
): Promise<{ userId: string } | "email_taken"> {
  const { organizationName, name, email, password } = input;

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) return "email_taken";

  const passwordHash = await bcrypt.hash(password, 12);
  const slug = await uniqueSlug(organizationName);

  const org = await prisma.organization.create({
    data: {
      name: organizationName,
      slug,
      users: {
        create: { email, name, passwordHash, role: "OWNER" },
      },
    },
    select: { users: { select: { id: true } } },
  });

  return { userId: org.users[0].id };
}
