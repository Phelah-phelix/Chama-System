"use client";
import { PageHead } from "@/components/feature";
import { Empty } from "@/components/ui";
import ReportsView from "@/components/ReportsView";
import { useGroup } from "@/context/GroupContext";

export default function MemberReportsPage() {
  const { group } = useGroup();
  return (
    <div className="reveal">
      <PageHead
        base="/member"
        baseLabel="Dashboard"
        title="Report"
        subtitle="Review transparent group and member breakdowns for contributions, savings, fines, loans, and merry-go-round."
      />
      {group ? <ReportsView groupId={group.id} /> : <Empty>Join a group to view its reports.</Empty>}
    </div>
  );
}
