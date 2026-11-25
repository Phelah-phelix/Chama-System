"use client";
import { useState } from "react";
import { Plus, Lock, Wallet, Target } from "lucide-react";
import { PageHead, useAsync, Field } from "@/components/feature";
import { Section, Loading, Empty, Badge, Stat, Modal, useModal } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { get, post, ksh } from "@/lib/api";

export default function SavingsView({ groupId, base = "/member" }) {
  const { user } = useAuth();
  const toast = useToast();
  const createModal = useModal();
  const withdrawModal = useModal();
  const key = groupId;
  const { data, loading, error, reload } = useAsync(
    () => (key ? get(`/savings?groupId=${key}`) : Promise.resolve({ generalBalance: 0, targets: [] })),
    [key]
  );
  const targets = data?.targets || [];
  const [generalAmount, setGeneralAmount] = useState("");
  const [phone, setPhone] = useState(user?.contact || "");
  const [depositTarget, setDepositTarget] = useState(null);
  const [depositAmount, setDepositAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [busy, setBusy] = useState(false);

  async function depositGeneral(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await post("/contributions", { groupId: key, amount: Number(generalAmount), phone: phone.trim(), category: "SAVINGS", savingsType: "GENERAL" });
      toast.ok("M-Pesa prompt sent. Enter your PIN to confirm.");
      setGeneralAmount("");
      reload();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  async function submitTargetDeposit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await post("/contributions", { groupId: key, amount: Number(depositAmount), phone: phone.trim(), category: "SAVINGS", savingsType: "TARGET", targetSavingsId: depositTarget.id });
      toast.ok("M-Pesa prompt sent for this target.");
      setDepositTarget(null);
      setDepositAmount("");
      reload();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  async function withdrawGeneral(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await post("/savings/general/withdraw", { groupId: key, amount: Number(withdrawAmount) });
      toast.ok("General savings withdrawal recorded.");
      withdrawModal.close();
      setWithdrawAmount("");
      reload();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  async function withdrawTarget(target) {
    if (!window.confirm(`Withdraw the full ${ksh(target.balance)} from "${target.reason}"?`)) return;
    setBusy(true);
    try {
      await post(`/savings/targets/${target.id}/withdraw`, { groupId: key });
      toast.ok("Target savings withdrawn.");
      reload();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  if (!key) {
    return (
      <div className="reveal">
        <PageHead base={base} baseLabel="Dashboard" title="Savings"
          subtitle="Choose flexible general savings or create a locked target savings plan." />
        <Empty>Select a group to manage its savings.</Empty>
      </div>
    );
  }

  return (
    <div className="reveal">
      <PageHead base={base} baseLabel="Dashboard" title="Savings"
        subtitle="Choose flexible general savings or create a locked target savings plan."
        action={<button className="btn btn--green" onClick={() => createModal.show()}><Plus size={18} /> Create target savings</button>} />

      {loading ? <Loading /> : error ? <Empty>{error}</Empty> : (
        <>
          <div className="stat-row">
            <Stat label="General savings" value={ksh(data?.generalBalance)} foot="Available to withdraw" />
            <Stat label="Active targets" value={targets.filter((t) => t.status === "ACTIVE").length} foot="Locked until target date" />
            <Stat label="Target savings" value={ksh(targets.reduce((sum, t) => sum + t.balance, 0))} foot={`${targets.length} plan(s)`} />
          </div>

          <Section title="General savings" icon={<Wallet size={18} className="muted" />} action={
            <button className="btn btn--ghost" onClick={() => withdrawModal.show()} disabled={!data?.generalBalance}>Withdraw</button>
          }>
            <div className="between" style={{ gap: 16, flexWrap: "wrap" }}>
              <div><Badge kind="ok">Flexible</Badge><p className="muted" style={{ marginTop: 8 }}>Add money or withdraw it at any point.</p></div>
              <form onSubmit={depositGeneral} className="row" style={{ gap: 8 }}>
                <input className="input mono" type="number" min="1" value={generalAmount} onChange={(e) => setGeneralAmount(e.target.value)} placeholder="Amount (KES)" required />
                <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="2547XXXXXXXX" required />
                <button className="btn btn--green" disabled={busy}>Add savings</button>
              </form>
            </div>
          </Section>

          <Section title="Target savings" icon={<Target size={18} className="muted" />} style={{ marginTop: 16 }}>
            {targets.length === 0 ? <Empty>You have no target savings plans yet. Create one to start saving for a goal.</Empty> : (
              <div className="stack" style={{ "--s": "12px" }}>
                {targets.map((target) => (
                  <div className="panel" key={target.id}>
                    <div className="between" style={{ gap: 12 }}>
                      <div>
                        <strong>{target.reason}</strong>
                        <div className="muted" style={{ marginTop: 4 }}>
                          {ksh(target.saved)} of {ksh(target.targetAmount)} · Due {fmt(target.targetDate)}
                        </div>
                      </div>
                      <Badge kind={target.status === "WITHDRAWN" ? "muted" : target.canWithdraw ? "ok" : "warn"}>
                        {target.status === "WITHDRAWN" ? "Withdrawn" : target.canWithdraw ? "Unlocked" : <><Lock size={12} /> Locked</>}
                      </Badge>
                    </div>
                    <div style={{ height: 8, background: "var(--line-soft)", borderRadius: 999, margin: "12px 0" }}>
                      <div style={{ height: "100%", width: `${target.progress}%`, background: "var(--green)", borderRadius: 999 }} />
                    </div>
                    <div className="between">
                      <span className="mono muted">{target.progress}%</span>
                      {target.status !== "WITHDRAWN" && (
                        <div className="row" style={{ gap: 8 }}>
                          {target.status === "ACTIVE" && <button className="btn btn--ghost" onClick={() => setDepositTarget(target)}>Add money</button>}
                          {target.canWithdraw && <button className="btn btn--green" disabled={busy} onClick={() => withdrawTarget(target)}>Withdraw</button>}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </>
      )}

      <CreateTargetModal m={createModal} groupId={key} onDone={reload} />
      <Modal open={withdrawModal.open} onClose={withdrawModal.close} title="Withdraw general savings">
        <form onSubmit={withdrawGeneral} className="stack" style={{ "--s": "16px" }}>
          <Field label="Available balance"><input className="input mono" value={ksh(data?.generalBalance)} readOnly /></Field>
          <Field label="Amount (KES)">
            <input className="input mono" type="number" min="1" max={data?.generalBalance || 0} value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} required />
          </Field>
          <button className="btn btn--green btn--block" disabled={busy}>Withdraw savings</button>
        </form>
      </Modal>
      <Modal open={!!depositTarget} onClose={() => setDepositTarget(null)} title={`Add to: ${depositTarget?.reason || ""}`}>
        <form onSubmit={submitTargetDeposit} className="stack" style={{ "--s": "16px" }}>
          <Field label="Amount (KES)">
            <input className="input mono" type="number" min="1" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} required />
          </Field>
          <Field label="M-Pesa phone number">
            <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} required />
          </Field>
          <button className="btn btn--green btn--block" disabled={busy}>Send M-Pesa prompt</button>
        </form>
      </Modal>
    </div>
  );
}

function CreateTargetModal({ m, groupId, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await post("/savings/targets", { groupId, reason: reason.trim(), targetAmount: Number(targetAmount), targetDate });
      toast.ok("Target savings plan created.");
      m.close();
      setReason(""); setTargetAmount(""); setTargetDate("");
      onDone();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  const minDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  return (
    <Modal open={m.open} onClose={m.close} title="Create target savings">
      <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
        <Field label="Reason for saving" hint="For example: School fees, farm equipment, emergency fund">
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} required />
        </Field>
        <Field label="Target amount (KES)">
          <input className="input mono" type="number" min="1" value={targetAmount} onChange={(e) => setTargetAmount(e.target.value)} required />
        </Field>
        <Field label="Target date" hint="Money remains locked until this date.">
          <input className="input" type="date" min={minDate} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} required />
        </Field>
        <button className="btn btn--green btn--block" disabled={busy}><Lock size={16} /> Create locked savings plan</button>
      </form>
    </Modal>
  );
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" }) : "—");
