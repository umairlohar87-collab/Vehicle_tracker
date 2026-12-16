"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Users, X } from "lucide-react";

import { EmptyState } from "@/components/dashboard/page-header";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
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

type Action = "approve" | "reject";

const RESULT_STATUS: Record<Action, ApprovalStatus> = {
  approve: "APPROVED",
  reject: "REJECTED",
};

export function AdminUsers({ currentUserId }: { currentUserId: string }) {
  const [filter, setFilter] = useState<StatusFilter>("PENDING");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);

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

  /**
   * Optimistic: the row takes its new status at once (and leaves a filtered
   * tab it no longer belongs to). A failed request puts the previous list
   * back; either way the list is then re-read so it matches the server.
   */
  async function act(user: AdminUser, action: Action) {
    const next = RESULT_STATUS[action];
    const previous = users;

    setActionError(null);
    setBusy((b) => new Set(b).add(user.id));
    setUsers((list) =>
      filter === "ALL"
        ? list.map((u) => (u.id === user.id ? { ...u, approvalStatus: next } : u))
        : list.filter((u) => u.id !== user.id),
    );

    try {
      const res = await fetch(`/api/admin/users/${user.id}/${action}`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      setUsers(previous);
      setActionError(
        `Could not ${action} ${user.name ?? user.phone ?? "this user"}. Try again.`,
      );
    } finally {
      setBusy((b) => {
        const copy = new Set(b);
        copy.delete(user.id);
        return copy;
      });
      void load(filter);
    }
  }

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

      {actionError && (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      )}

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
                <TableHead className="w-44" />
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
                  <TableCell className="pr-2">
                    {u.id !== currentUserId && (
                      <span className="flex items-center justify-end gap-1">
                        {u.approvalStatus !== "APPROVED" && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy.has(u.id)}
                            onClick={() => act(u, "approve")}
                          >
                            <Check data-icon="inline-start" />
                            Approve
                          </Button>
                        )}
                        {u.approvalStatus !== "REJECTED" && (
                          <Button
                            size="xs"
                            variant="ghost"
                            className="text-destructive"
                            disabled={busy.has(u.id)}
                            onClick={() => act(u, "reject")}
                          >
                            <X data-icon="inline-start" />
                            Reject
                          </Button>
                        )}
                      </span>
                    )}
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
