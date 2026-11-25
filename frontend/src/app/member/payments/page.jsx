"use client";
import { PageHead } from "@/components/feature";
import PaymentsView from "@/components/PaymentsView";
import { useGroup } from "@/context/GroupContext";

export default function MemberPaymentsPage() {
  const { group } = useGroup();
  return (
    <div className="reveal">
      <PageHead
        base="/member"
        baseLabel="Dashboard"
        title="Make a payment"
        subtitle="Pay chama contributions, savings, merry-go-round contributions, fines, and approved loans."
      />
      <PaymentsView groupId={group?.id} />
    </div>
  );
}
