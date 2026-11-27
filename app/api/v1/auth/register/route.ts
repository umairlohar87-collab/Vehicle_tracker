import { z } from "zod";

import { registerAccount, verifyCredentials } from "@/lib/accounts";
import { issueMobileToken } from "@/lib/mobile-token";
import { registerSchema } from "@/lib/validations/auth";

// Mobile sign-up: creates an organization with the caller as OWNER, then signs in.
export async function POST(request: Request) {
  const parsed = registerSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "validation_failed", fieldErrors: z.flattenError(parsed.error).fieldErrors },
      { status: 422 },
    );
  }

  const { organizationName, name, email, password } = parsed.data;
  const created = await registerAccount({ organizationName, name, email, password });
  if (created === "email_taken") {
    return Response.json(
      {
        error: "validation_failed",
        fieldErrors: { email: ["An account with this email already exists."] },
      },
      { status: 409 },
    );
  }

  const user = await verifyCredentials(email, password);
  if (!user) {
    return Response.json(
      { error: "server_error", message: "Account created; please sign in." },
      { status: 500 },
    );
  }
  return Response.json({ ...issueMobileToken(user.id), user }, { status: 201 });
}
