"use client";
import { PageHead, useGroupPicker } from "@/components/feature";
import { Loading } from "@/components/ui";
import MerryGoRoundView from "@/components/MerryGoRoundView";

export default function LeaderMerryGoRoundPage() {
  const { group, picker, loading } = useGroupPicker();
  return (
    <div className="reveal">
      <PageHead
        base="/leader"
        baseLabel="Dashboard"
        title="Merry-go-round"
        subtitle="Select participating members and generate a randomized payout order for the next round."
      />
      {picker}
      {loading ? <Loading /> : <MerryGoRoundView groupId={group?.id} isLeader />}
    </div>
  );
}
