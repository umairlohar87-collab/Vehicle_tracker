"use client";

import { useCallback, useEffect, useState } from "react";
import { Users } from "lucide-react";

import { EmptyState } from "@/components/dashboard/page-header";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDateTime } from "@/lib/format";

export const STATUS_FILTERS = ["PENDING", "APPROVED", "REJECTED", "ALL"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export type ApprovalStatus = Exclude<StatusFilter, "ALL">;

export type AdminUser = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  role: string;
  approvalStatus: ApprovalStatus;
  createdAt: string;
};

const FILTER_LABELS: Record<StatusFilter, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  ALL: "All",
};

export function AdminUsers() {
  const [filter, setFilter] = useState<StatusFilter>("PENDING");
  const [users, setUsers] = useState<AdminUser[]>([]);

  const load = useCallback(async (status: StatusFilter) => {
    const res = await fetch(`/api/admin/users?status=${status}`, {
      cache: "no-store",
    });
    const body = (await res.json()) as { users: AdminUser[] };
    setUsers(body.users);
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  return (
    <div className="flex flex-col gap-4">
      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(value as StatusFilter)}
      >
        <TabsList>
          {STATUS_FILTERS.map((s) => (
            <TabsTrigger key={s} value={s} className="px-3">
              {FILTER_LABELS[s]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <Card className="py-0">
        {users.length === 0 ? (
          <EmptyState
            icon={Users}
            title={
              filter === "ALL" ? "No users yet" : `No ${FILTER_LABELS[filter].toLowerCase()} users`
            }
            description="Accounts registered from the mobile app appear here."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="pl-4 font-medium">
                    {u.name ?? "—"}
                    {u.role === "ADMIN" && (
                      <span className="ml-2 text-xs text-muted-foreground">
                        admin
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">
                    {u.phone ?? u.email ?? "—"}
                  </TableCell>
                  <TableCell>
                    <StatusBadge value={u.approvalStatus} />
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDateTime(u.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
