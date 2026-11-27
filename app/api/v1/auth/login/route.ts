import { z } from "zod";

import { verifyCredentials } from "@/lib/accounts";
import { issueMobileToken } from "@/lib/mobile-token";
import { loginSchema } from "@/lib/validations/auth";

// Mobile sign-in: email + password in, bearer token out.
export async function POST(request: Request) {
  const parsed = loginSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "validation_failed", fieldErrors: z.flattenError(parsed.error).fieldErrors },
      { status: 422 },
    );
  }

  const user = await verifyCredentials(parsed.data.email, parsed.data.password);
  if (!user) {
    return Response.json(
      { error: "invalid_credentials", message: "Invalid email or password." },
      { status: 401 },
    );
  }

  return Response.json({ ...issueMobileToken(user.id), user });
}
