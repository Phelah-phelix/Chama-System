"use client";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { PageHead, useGroupPicker } from "@/components/feature";
import { Empty, Loading } from "@/components/ui";
import PredictionView from "@/components/PredictionView";

export default function LeaderPredictionPage() {
  const { group, picker, loading } = useGroupPicker();
  const [scope, setScope] = useState("me");

  return (
    <div className="reveal">
      <PageHead base="/leader" baseLabel="Dashboard" title="Contribution Prediction"
        subtitle="Compare your personal contribution forecast with the group forecast to plan the months ahead." />
      {picker}
      {loading ? <Loading /> : !group ? (
        <Empty icon={<Sparkles size={40} />}>Create or select a group to see your contribution forecast.</Empty>
      ) : (
        <>
          <div className="pill-tabs" style={{ marginBottom: 18 }}>
            <button className={scope === "me" ? "active" : ""} onClick={() => setScope("me")}>My forecast</button>
            <button className={scope === "group" ? "active" : ""} onClick={() => setScope("group")}>Group forecast</button>
          </div>
          <PredictionView key={scope} groupId={group.id} memberScope={scope === "me"} />
        </>
      )}
    </div>
  );
}
