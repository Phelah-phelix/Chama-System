"use client";
import { PageHead, useGroupPicker } from "@/components/feature";
import { Loading } from "@/components/ui";
import PaymentsView from "@/components/PaymentsView";

export default function LeaderPaymentsPage() {
  const { group, picker, loading } = useGroupPicker();
  return (
    <div className="reveal">
      <PageHead
        base="/leader"
        baseLabel="Dashboard"
        title="Make a payment"
        subtitle="Pay chama contributions, savings, merry-go-round contributions, fines, and your approved loans."
      />
      {picker}
      {loading ? <Loading /> : <PaymentsView groupId={group?.id} isLeader={group?.role === "LEADER"} />}
    </div>
  );
}
