"use client";
import { useEffect, useState } from "react";
import { Gavel, Plus, Undo2, PauseCircle, Wallet } from "lucide-react";
import { PageHead, useAsync, useGroupPicker, Field } from "@/components/feature";
import { Section, Loading, Empty, Badge, Modal, useModal } from "@/components/ui";
import { useToast } from "@/context/ToastContext";
import { get, post, put, ksh } from "@/lib/api";
import PaymentsView from "@/components/PaymentsView";

const REASONS = ["Late contribution", "Missed meeting", "Missed contribution", "Late loan repayment", "Other"];

export default function LeaderFinesPage() {
  const toast = useToast();
  const { group, picker, loading: gl } = useGroupPicker();
  const modal = useModal();
  const key = group?.id;
  const [waivingId, setWaivingId] = useState(null);
  const [stoppingId, setStoppingId] = useState(null);
  const [paying, setPaying] = useState(false);
  const { data, loading, reload } = useAsync(
    () => (key ? get(`/fines?groupId=${key}`) : Promise.resolve({ fines: [], members: [], policy: {} })), [key]
  );
  const [policyForm, setPolicyForm] = useState({
    dailyIncrease: "0",
    graceDays: "0",
    remindersEnabled: true,
  });
  const [savingPolicy, setSavingPolicy] = useState(false);

  useEffect(() => {
    const p = data?.policy || {};
    setPolicyForm({
      dailyIncrease: String(p.fineDailyIncrease ?? group?.fineDailyIncrease ?? 0),
      graceDays: String(p.fineGraceDays ?? group?.fineGraceDays ?? 0),
      remindersEnabled: Boolean(p.fineRemindersEnabled ?? group?.fineRemindersEnabled ?? true),
    });
  }, [data?.policy, group?.fineDailyIncrease, group?.fineGraceDays, group?.fineRemindersEnabled]);

  async function waive(id) {
    setWaivingId(id);
    try {
      await post(`/fines/${id}/waive`);
      toast.ok("Fine waived.");
      await reload();
    } catch (e) {
      toast.bad(e.message);
    } finally {
      setWaivingId(null);
    }
  }

  async function stopAccrual(id) {
    setStoppingId(id);
    try {
      await post(`/fines/${id}/stop`);
      toast.ok("Future daily increases are paused; the debt remains due.");
      await reload();
    } catch (e) {
      toast.bad(e.message);
    } finally {
      setStoppingId(null);
    }
  }

  async function savePolicy(e) {
    e.preventDefault();
    if (!group) return;
    setSavingPolicy(true);
    try {
      await put("/fines/policy", {
        groupId: group.id,
        dailyIncrease: Number(policyForm.dailyIncrease || 0),
        graceDays: Number(policyForm.graceDays || 0),
        remindersEnabled: Boolean(policyForm.remindersEnabled),
      });
      toast.ok("Fine policy updated for this group.");
      await reload();
    } catch (e) {
      toast.bad(e.message);
    } finally {
      setSavingPolicy(false);
    }
  }

  const fines = data?.fines || [];
  const outstanding = fines.filter((f) => f.status === "UNPAID").reduce((s, f) => s + f.amount, 0);

  return (
    <div className="reveal">
      <PageHead base="/leader" baseLabel="Dashboard" title="Fines"
        subtitle="Issue fines for late or missed contributions, set the default accrual policy for the group, and stop future daily increases when needed."
        action={group && (
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn--ghost" onClick={() => setPaying((visible) => !visible)}><Wallet size={17} /> {paying ? "Close payment" : "Pay my fine"}</button>
            <button className="btn" onClick={() => modal.show()}><Plus size={18} /> Issue fine</button>
          </div>
        )} />
      {picker}
      {paying && group && <PaymentsView groupId={group.id} initialArea="FINE" />}

      {gl || loading ? <Loading /> : !group ? null : (
        <>
          <div className="stat-row">
            <div className="stat"><div className="stat__label">Outstanding fines</div><div className="stat__value">{ksh(outstanding)}</div></div>
            <div className="stat"><div className="stat__label">Total issued</div><div className="stat__value">{fines.length}</div></div>
            <div className="stat"><div className="stat__label">Daily fine rate</div><div className="stat__value">{ksh(Number(policyForm.dailyIncrease || 0))}/day</div></div>
          </div>

          <Section title="Default fine policy" icon={<Gavel size={18} className="muted" />}>
            <form onSubmit={savePolicy} className="stack" style={{ "--s": "16px" }}>
              <div className="field-2">
                <Field label="Fine increase per overdue day (KES)">
                  <input className="input mono" type="number" min="5" step="5" value={policyForm.dailyIncrease} onChange={(e) => setPolicyForm({ ...policyForm, dailyIncrease: e.target.value })} required />
                </Field>
                <Field label="Grace period (days)">
                  <input className="input mono" type="number" min="0" max="365" step="1" value={policyForm.graceDays} onChange={(e) => setPolicyForm({ ...policyForm, graceDays: e.target.value })} required />
                </Field>
              </div>
              <label className="row" style={{ gap: 10, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={policyForm.remindersEnabled}
                  onChange={(e) => setPolicyForm({ ...policyForm, remindersEnabled: e.target.checked })}
                />
                <span>Send daily SMS nudges for unpaid fines</span>
              </label>
              <button className="btn" type="submit" disabled={savingPolicy}>{savingPolicy ? "Saving…" : "Save fine policy"}</button>
            </form>
          </Section>

          <Section title="Fines ledger" icon={<Gavel size={18} className="muted" />}>
            {fines.length === 0 ? <Empty>No fines issued. A well-run chama!</Empty> : (
              <table className="table">
                <thead><tr><th>Member</th><th>Current</th><th>Reason</th><th>Accrual</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {fines.map((f) => (
                    <tr key={f.id}>
                      <td><b>{f.memberName}</b><div className="tiny">{fmt(f.createdAt)}</div></td>
                      <td className="mono">{ksh(f.amount)}</td>
                      <td>{f.reason}</td>
                      <td>
                        {f.accrualStopped ? "Paused" : `+${ksh(f.dailyIncrease)}/day`}<div className="tiny">{f.accruedDays} day(s)</div>
                      </td>
                      <td><Badge kind={f.status === "PAID" ? "ok" : f.status === "WAIVED" ? "muted" : "warn"}>{f.status}</Badge></td>
                      <td className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
                        {f.status === "UNPAID" && !f.accrualStopped && (
                          <button className="btn btn--ghost btn--sm" onClick={() => stopAccrual(f.id)} disabled={stoppingId === f.id}>
                            <PauseCircle size={14} /> {stoppingId === f.id ? "Pausing…" : "Stop accrual"}
                          </button>
                        )}
                        {f.status === "UNPAID" && (
                          <button className="btn btn--ghost btn--sm" onClick={() => waive(f.id)} disabled={waivingId === f.id}>
                            <Undo2 size={14} /> {waivingId === f.id ? "Waiving…" : "Waive"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </>
      )}

      <IssueFineModal m={modal} group={group} members={data?.members || []} onDone={reload} toast={toast} />
    </div>
  );
}

function IssueFineModal({ m, group, members, onDone, toast }) {
  const [f, setF] = useState({ membershipId: "", amount: "", reason: REASONS[0] });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setBusy(true);
    try {
      await post("/fines", { groupId: group.id, membershipId: Number(f.membershipId), amount: Number(f.amount), reason: f.reason });
      toast.ok("Fine issued and the member notified.");
      m.close(); setF({ membershipId: "", amount: "", reason: REASONS[0] }); onDone();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open={m.open} onClose={m.close} title="Issue a fine">
      <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
        <Field label="Member">
          <select className="select" value={f.membershipId} onChange={set("membershipId")} required>
            <option value="">Select a member…</option>
            {members.map((mm) => <option key={mm.id} value={mm.id}>{mm.name}</option>)}
          </select>
        </Field>
        <Field label="Amount (KES)"><input className="input mono" type="number" min="5" step="5" value={f.amount} onChange={set("amount")} required /></Field>
        <Field label="Reason">
          <select className="select" value={f.reason} onChange={set("reason")}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
        </Field>
        <button className="btn btn--block" disabled={busy}>{busy ? "Issuing…" : "Issue fine"}</button>
      </form>
    </Modal>
  );
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short" }) : "—");
