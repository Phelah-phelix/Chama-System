"use client";
import { useGroupPicker } from "@/components/feature";
import { Loading } from "@/components/ui";
import ReportsView from "@/components/ReportsView";
import SavingsView from "@/components/SavingsView";

export default function LeaderSavingsPage() {
  const { group, picker, loading } = useGroupPicker();
  return (
    <div className="reveal">
      {picker}
      {loading ? <Loading /> : (
        <>
          <SavingsView groupId={group?.id} base="/leader" />
          <ReportsView groupId={group?.id} initialArea="SAVINGS" />
        </>
      )}
    </div>
  );
}
