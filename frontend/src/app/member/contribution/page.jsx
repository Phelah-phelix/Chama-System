"use client";
import { useState } from "react";
import { Wallet, Plus, TrendingUp } from "lucide-react";
import { PageHead, useAsync, Field } from "@/components/feature";
import { Section, Loading, Empty, Badge, Stat, Modal, useModal } from "@/components/ui";
import { useGroup } from "@/context/GroupContext";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { get, post, ksh } from "@/lib/api";

export default function MemberContribution({ initialCategory = "CHAMA" }) {
  const { group } = useGroup();
  const { user } = useAuth();
  const modal = useModal();
  const key = group?.id;
  const { data, loading, reload } = useAsync(
    () => (key ? get(`/contributions/mine?groupId=${key}&category=${initialCategory}`) : Promise.resolve({ contributions: [], total: 0 })), [key, initialCategory]
  );

  const rows = data?.contributions || [];
  const mine = data?.total || 0;
  const locked = group?.membershipStatus === "PENDING";

  return (
    <div className="reveal">
      <PageHead base="/member" baseLabel="Dashboard" title={initialCategory === "SAVINGS" ? "Savings" : "Chama contributions"}
        subtitle={`View your ${initialCategory === "SAVINGS" ? "savings" : "chama contribution"} history and make a new payment via M-Pesa.`}
        action={<button className="btn btn--green" disabled={locked} onClick={() => modal.show()}>
          <Plus size={18} /> {initialCategory === "SAVINGS" ? "Add savings" : "Make contribution"}
        </button>} />

      {loading ? <Loading /> : (
        <>
          <div className="stat-row">
            <Stat label={initialCategory === "SAVINGS" ? "My savings" : "My chama contributions"} value={ksh(mine)} foot={`${rows.length} payment(s)`} />
            <Stat label="Per cycle" value={ksh(group?.contributionAmount)} foot={(group?.cycle || "").toLowerCase()} />
            <Stat label="This cycle" value={data?.paidThisCycle ? "Paid" : "Due"} foot={data?.paidThisCycle ? "thank you" : "not yet paid"} />
          </div>

          <Section title="My contributions" icon={<Wallet size={18} className="muted" />}
            action={<Badge kind="info"><TrendingUp size={13} /> {ksh(mine)} saved</Badge>}>
            {rows.length === 0 ? <Empty>You haven't contributed yet. Tap “Make contribution” to start saving.</Empty> : (
              <table className="table">
                <thead><tr><th>Amount</th><th>Area</th><th>Date</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id}>
                      <td className="mono">{ksh(c.amount)}</td>
                      <td>{categoryLabel(c.category)}</td>
                      <td>{fmt(c.createdAt)}</td>
                      <td><Badge kind={c.status === "PAID" ? "ok" : c.status === "PENDING" ? "warn" : "bad"}>{c.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </>
      )}

      <ContributeModal m={modal} group={group} phone={user?.contact} initialCategory={initialCategory} onDone={reload} />
    </div>
  );
}

function ContributeModal({ m, group, phone: initialPhone, initialCategory, onDone }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState(initialPhone || "");
  const [category, setCategory] = useState(initialCategory);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault(); setBusy(true);
    try {
      await post("/contributions", { groupId: group.id, amount: Number(amount), phone: phone.trim(), category });
      toast.ok("An M-Pesa prompt for your selected contribution area has been sent. Enter your PIN to confirm.");
      m.close(); setAmount(""); setCategory(initialCategory); onDone();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal open={m.open} onClose={m.close} title="Make a contribution">
      <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
        <Field label="Contribution area" hint={category === "MERRY_GO_ROUND" ? "You must be included in the current round to contribute." : undefined}>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="CHAMA">Regular chama contribution</option>
            <option value="SAVINGS">Savings</option>
            <option value="MERRY_GO_ROUND">Merry-go-round contribution</option>
          </select>
        </Field>
        <Field label="Amount (KES)">
          <input className="input mono" type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)}
            placeholder={group ? String(group.contributionAmount) : "1000"} required />
        </Field>
        <Field label="M-Pesa phone number" hint="An STK push is sent to this number — enter your PIN to confirm.">
          <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="2547XXXXXXXX" required />
        </Field>
        <button className="btn btn--green btn--block" disabled={busy}>{busy ? "Sending prompt…" : "Send M-Pesa prompt"}</button>
      </form>
    </Modal>
  );
}

function categoryLabel(category) {
  return {
    CHAMA: "Chama contribution",
    SAVINGS: "Savings",
    MERRY_GO_ROUND: "Merry-go-round",
  }[category] || "Chama contribution";
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" }) : "—");
