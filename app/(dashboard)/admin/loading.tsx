import { UserRowsSkeleton } from "@/app/(dashboard)/admin/admin-users";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function AdminLoading() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-20 w-full rounded-2xl" />
      <Skeleton className="h-8 w-72" />
      <Card className="py-0">
        <UserRowsSkeleton />
      </Card>
    </div>
  );
}
