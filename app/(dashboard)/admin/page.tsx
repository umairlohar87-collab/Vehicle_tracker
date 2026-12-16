import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AdminUsers } from "@/app/(dashboard)/admin/admin-users";
import { PageHeader } from "@/components/dashboard/page-header";
import { verifySession } from "@/lib/dal";

export const metadata: Metadata = {
  title: "User approvals",
};

/**
 * The approval queue for accounts created from the mobile app. The API behind
 * it (/api/admin/users) answers ADMIN only, so the page applies the same exact
 * role check and sends everyone else back to the dashboard rather than showing
 * them a table that could only ever 403.
 */
export default async function AdminPage() {
  const session = await verifySession();
  if (session.role !== "ADMIN") redirect("/dashboard");

  return (
    <div data-tone="brand" className="flex flex-col gap-4">
      <PageHeader
        module="admin"
        title="User approvals"
        description="Approve or reject accounts registered from the mobile app."
      />
      <AdminUsers currentUserId={session.userId} />
    </div>
  );
}
