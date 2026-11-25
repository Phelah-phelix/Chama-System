"use client";
import { useState } from "react";
import { AlertTriangle, Send, Siren } from "lucide-react";
import { Field, PageHead, useAsync } from "@/components/feature";
import { Badge, Empty, Loading, Section } from "@/components/ui";
import { useGroup } from "@/context/GroupContext";
import { useToast } from "@/context/ToastContext";
import { get, post } from "@/lib/api";

const TYPES = [
  ["MEDICAL", "Medical emergency"],
  ["BEREAVEMENT", "Bereavement"],
  ["SECURITY", "Security"],
  ["FINANCIAL", "Urgent financial need"],
  ["OTHER", "Other"],
];

export default function MemberEmergencyPage() {
  const { group } = useGroup();
  const locked = group?.membershipStatus === "PENDING";
  const toast = useToast();
  const [type, setType] = useState("MEDICAL");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const groupId = group?.id;
  const { data, loading, error, reload } = useAsync(
    () => (groupId ? get(`/emergency?groupId=${groupId}`) : Promise.resolve({ emergencies: [] })),
    [groupId]
  );
  const emergencies = data?.emergencies || [];

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const { emergency } = await post("/emergency/request", {
        groupId,
        type,
        message: message.trim(),
      });
      toast.ok(
        emergency.notified > 0
          ? `Your request was sent privately to ${emergency.notified} group leader(s).`
          : "Your request was recorded for your group leaders, but no leader could be reached by SMS."
      );
      setMessage("");
      await reload();
    } catch (requestError) {
      toast.bad(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="reveal">
      <PageHead
        base="/member"
        baseLabel="Dashboard"
        title="Emergency"
        subtitle="View group-wide emergency alerts or send a private emergency request to your group leaders."
      />

      <div className="grid-lg">
        <Section title="Request emergency support" icon={<Siren size={18} className="muted" />}>
          <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
            <p className="tiny">
              {locked
                ? "You can send an emergency request after your group membership is approved."
                : "Your request is visible to you and your group leaders only. Leaders with a phone number will also receive an SMS."}
            </p>
            <Field label="Type of emergency">
              <select className="select" value={type} onChange={(event) => setType(event.target.value)}>
                {TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            <Field label="What is happening?" hint="Keep the message clear and concise.">
              <textarea
                className="textarea"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={480}
                required
              />
            </Field>
            <button className="btn btn--spark" disabled={busy || !groupId || locked}>
              <Send size={17} /> {busy ? "Sending request…" : "Send private request"}
            </button>
          </form>
        </Section>

        <Section title="Emergency alerts and your requests" icon={<AlertTriangle size={18} className="muted" />}>
          {loading ? <Loading /> : error ? <Empty>{error}</Empty> : emergencies.length === 0 ? (
            <Empty>No emergency alerts or requests yet.</Empty>
          ) : emergencies.map((emergency) => (
            <div className="list-row" key={emergency.id} style={{ alignItems: "flex-start" }}>
              <div>
                <div className="row wrap" style={{ gap: 8 }}>
                  <Badge kind={emergency.isRequest ? "warn" : "info"}>
                    {emergency.isRequest ? "Your request" : emergency.type}
                  </Badge>
                  {emergency.isRequest && <span className="tiny">{emergency.type}</span>}
                  <span className="tiny">{fmt(emergency.createdAt)}</span>
                </div>
                <p style={{ fontSize: 14, marginTop: 6 }}>{emergency.message}</p>
                <div className="tiny">
                  {emergency.isRequest
                    ? `${emergency.notified} leader(s) notified by SMS`
                    : `Group alert · ${emergency.notified} member(s) notified by SMS`}
                </div>
              </div>
            </div>
          ))}
        </Section>
      </div>
    </div>
  );
}

const fmt = (date) => (
  date
    ? new Date(date).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—"
);
