"use client";
import { useEffect, useState } from "react";
import { Shuffle, Users, Wallet } from "lucide-react";
import { Field, useAsync } from "@/components/feature";
import { Badge, Empty, Loading, Modal, Section, Stat } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { get, post } from "@/lib/api";

export default function MerryGoRoundView({ groupId, isLeader }) {
  const { user } = useAuth();
  const toast = useToast();
  const [selectedIds, setSelectedIds] = useState([]);
  const [starting, setStarting] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState(user?.contact || "");
  const [paying, setPaying] = useState(false);
  const { data, loading, error, reload } = useAsync(
    () => (groupId ? get(`/merry-go-round?groupId=${groupId}`) : Promise.resolve(null)),
    [groupId]
  );
  const members = data?.members || [];
  const round = data?.round;

  useEffect(() => setSelectedIds([]), [groupId]);

  function toggleMember(id) {
    setSelectedIds((ids) => ids.includes(id) ? ids.filter((memberId) => memberId !== id) : [...ids, id]);
  }

  async function startRound() {
    setStarting(true);
    try {
      await post("/merry-go-round", { groupId, membershipIds: selectedIds });
      toast.ok("Merry-go-round started. Random member numbers are now available to the group.");
      setSelectedIds([]);
      await reload();
    } catch (error) {
      toast.bad(error.message);
    } finally {
      setStarting(false);
    }
  }

  async function payRound(event) {
    event.preventDefault();
    setPaying(true);
    try {
      await post("/contributions", {
        groupId,
        amount: Number(amount),
        phone: phone.trim(),
        category: "MERRY_GO_ROUND",
      });
      toast.ok("Your merry-go-round M-Pesa prompt has been sent.");
      setPaymentOpen(false);
      setAmount("");
    } catch (error) {
      toast.bad(error.message);
    } finally {
      setPaying(false);
    }
  }

  if (!groupId) return <Empty>Select a group to manage its merry-go-round.</Empty>;
  if (loading) return <Loading />;
  if (error) return <Empty>{error}</Empty>;

  return (
    <div className="stack" style={{ "--s": "20px" }}>
      {round ? (
        <>
          <div className="stat-row">
            <Stat label="Round status" value="In progress" foot={fmt(round.createdAt)} />
            <Stat label="Members selected" value={round.members.length} foot="randomized positions assigned" />
            {!isLeader && <Stat label="Your number" value={round.myNumber ?? "Not selected"} foot="for this round" />}
          </div>
          <Section
            title="Randomized payout order"
            icon={<Shuffle size={18} className="muted" />}
            action={round.myNumber != null && (
              <button className="btn btn--green btn--sm" onClick={() => setPaymentOpen(true)}>
                <Wallet size={15} /> Pay contribution
              </button>
            )}
          >
            <div className="stack" style={{ "--s": "8px" }}>
              {round.members.map((member) => (
                <div className="list-row" key={member.membershipId} style={{ padding: "10px 0" }}>
                  <div className="row">
                    <div className="avatar-sm">{member.number}</div>
                    <b>{member.name}{member.isMe ? " (you)" : ""}</b>
                  </div>
                  {member.number === 1 && <Badge kind="info">First payout</Badge>}
                </div>
              ))}
            </div>
          </Section>
        </>
      ) : (
        <Section title="No merry-go-round round yet" icon={<Users size={18} className="muted" />}>
          <Empty>{isLeader ? "Select participating members below and start a round to assign everyone a randomized number." : "Your group leader has not started a round yet."}</Empty>
        </Section>
      )}

      {isLeader && (
        <Section title={round ? "Start another round" : "Choose participating members"} icon={<Users size={18} className="muted" />}>
          {members.length < 2 ? (
            <Empty>At least two active members are needed to start a round.</Empty>
          ) : (
            <>
              <p className="tiny" style={{ margin: "0 0 12px" }}>
                Select the active members for this round. Starting a new round replaces the current order; previous contributions remain in reports.
              </p>
              <div className="stack" style={{ "--s": "8px", marginBottom: 16 }}>
                {members.map((member) => (
                  <label className="row" key={member.id} style={{ gap: 10, padding: "8px 0", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(member.id)}
                      onChange={() => toggleMember(member.id)}
                    />
                    <span>{member.name}</span>
                  </label>
                ))}
              </div>
              <button
                className="btn btn--green"
                onClick={startRound}
                disabled={starting || selectedIds.length < 2}
              >
                <Shuffle size={17} /> {starting ? "Starting…" : `Generate numbers for ${selectedIds.length} member(s)`}
              </button>
            </>
          )}
        </Section>
      )}

      <Modal open={paymentOpen} onClose={() => setPaymentOpen(false)} title="Pay merry-go-round contribution">
        <form onSubmit={payRound} className="stack" style={{ "--s": "16px" }}>
          <p className="tiny">Your assigned number is <b>{round?.myNumber}</b>. Your payment will be recorded for this round.</p>
          <Field label="Amount (KES)">
            <input className="input mono" type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </Field>
          <Field label="M-Pesa phone number">
            <input className="input" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="2547XXXXXXXX" required />
          </Field>
          <button className="btn btn--green btn--block" disabled={paying}>
            {paying ? "Sending prompt…" : `Pay ${amount ? ksh(amount) : "merry-go-round contribution"}`}
          </button>
        </form>
      </Modal>
    </div>
  );
}

const fmt = (date) => new Date(date).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
