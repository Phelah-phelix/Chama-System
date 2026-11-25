"use client";
import { PageHead } from "@/components/feature";
import { Empty } from "@/components/ui";
import MerryGoRoundView from "@/components/MerryGoRoundView";
import { useGroup } from "@/context/GroupContext";

export default function MemberMerryGoRoundPage() {
  const { group } = useGroup();
  return (
    <div className="reveal">
      <PageHead
        base="/member"
        baseLabel="Dashboard"
        title="Merry-go-round"
        subtitle="View your number and the randomized payout order for your group."
      />
      {group ? <MerryGoRoundView groupId={group.id} isLeader={false} /> : <Empty>Join a group to view its merry-go-round.</Empty>}
    </div>
  );
}
