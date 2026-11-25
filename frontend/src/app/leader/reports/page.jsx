"use client";
import { PageHead, useGroupPicker } from "@/components/feature";
import { Loading } from "@/components/ui";
import ReportsView from "@/components/ReportsView";

export default function LeaderReportsPage() {
  const { group, picker, loading } = useGroupPicker();
  return (
    <div className="reveal">
      <PageHead
        base="/leader"
        baseLabel="Dashboard"
        title="Financial Reports & Statements"
        subtitle="See group totals, each member's balances, and searchable transaction records for contributions, savings, merry-go-round, fines, and loans. Print or save any category as a PDF."
      />
      {picker}
      {loading ? <Loading /> : <ReportsView groupId={group?.id} />}
    </div>
  );
}
